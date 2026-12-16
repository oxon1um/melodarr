import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { RequestProvider, RequestStatus, RequestType } from "@prisma/client";
import { TrackseerrClient } from "@/lib/trackseerr/client";
import { cancelTrackseerrRequest } from "../lib/requests/service";

const mocks = vi.hoisted(() => ({
  prismaRequest: {
    findUnique: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn()
  },
  getRuntimeConfig: vi.fn()
}));

vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    request: mocks.prismaRequest
  }
}));

vi.mock("@/lib/settings/store", () => ({
  getRuntimeConfig: mocks.getRuntimeConfig
}));

const prismaRequest = mocks.prismaRequest;
const getRuntimeConfig = mocks.getRuntimeConfig;

const trackseerrRequest = {
  id: "request-1",
  provider: RequestProvider.TRACKSEERR,
  requestType: RequestType.ALBUM,
  status: RequestStatus.SUBMITTED,
  trackseerrRequestId: "123",
  artistName: "Doom",
  albumTitle: "Album",
  foreignArtistId: "artist-1",
  foreignAlbumId: "album-1"
};

const trackseerrConfig = {
  trackseerrUrl: "http://trackseerr:5250",
  feedToken: "test-feed-token"
};

describe("TrackseerrClient.cancelRequest", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends a DELETE for the remote request with the feed token", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ status: "deleted", id: 123 }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    );

    const client = new TrackseerrClient("http://trackseerr:5250", "test-feed-token");
    await expect(client.cancelRequest("123")).resolves.toEqual({ success: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://trackseerr:5250/api/requests/123");
    expect(init.method).toBe("DELETE");
    expect(init.headers).toEqual(
      expect.objectContaining({
        "X-Api-Key": "test-feed-token",
        Accept: "application/json"
      })
    );
  });

  it("returns a failure when Trackseerr rejects the deletion", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ detail: "Request not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" }
      })
    );

    const client = new TrackseerrClient("http://trackseerr:5250", "test-feed-token");
    await expect(client.cancelRequest("123")).resolves.toEqual({
      success: false,
      error: expect.stringContaining("Trackseerr API error (404)")
    });
  });

  it("returns a failure when the request cannot be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    const client = new TrackseerrClient("http://trackseerr:5250", "test-feed-token");
    await expect(client.cancelRequest("123")).resolves.toEqual({
      success: false,
      error: "fetch failed"
    });
  });

  it("returns the request list when the API returns an array", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: 1,
            type: "album",
            status: "completed",
            albumId: 2,
            albumTitle: "Album",
            artistName: "Doom",
            createdAt: "2026-01-01T00:00:00Z"
          }
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const client = new TrackseerrClient("http://trackseerr:5250", "test-feed-token");
    await expect(client.getRequests()).resolves.toHaveLength(1);
  });

  it("unwraps the {requests} envelope used by the live API", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          requests: [
            {
              id: 2,
              type: "artist",
              status: "pending",
              artistName: "Doom",
              createdAt: "2026-01-02T00:00:00Z"
            }
          ],
          count: 1,
          total: 1,
          page: 1,
          page_size: 10
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const client = new TrackseerrClient("http://trackseerr:5250", "test-feed-token");
    await expect(client.getRequests()).resolves.toHaveLength(1);
  });
});

describe("cancelTrackseerrRequest", () => {
  let cancelRequest: Mock<typeof TrackseerrClient.prototype.cancelRequest>;

  beforeEach(() => {
    vi.clearAllMocks();
    cancelRequest = vi.spyOn(TrackseerrClient.prototype, "cancelRequest");
  });

  afterEach(() => {
    cancelRequest.mockRestore();
  });

  it("marks the Melodarr request REJECTED when Trackseerr deletes the remote request", async () => {
    prismaRequest.findUnique.mockResolvedValue(trackseerrRequest);
    getRuntimeConfig.mockResolvedValue(trackseerrConfig);
    cancelRequest.mockResolvedValue({ success: true });
    prismaRequest.update.mockResolvedValue({
      ...trackseerrRequest,
      status: RequestStatus.REJECTED,
      failureReason: null
    });

    const result = await cancelTrackseerrRequest("request-1");

    expect(cancelRequest).toHaveBeenCalledWith("123");
    expect(prismaRequest.update).toHaveBeenCalledWith({
      where: { id: "request-1" },
      data: {
        status: RequestStatus.REJECTED,
        failureReason: null
      }
    });
    expect(result.status).toBe(RequestStatus.REJECTED);
    expect(result.failureReason).toBeNull();
  });

  it("marks the Melodarr request FAILED with the API error when deletion fails", async () => {
    prismaRequest.findUnique.mockResolvedValue(trackseerrRequest);
    getRuntimeConfig.mockResolvedValue(trackseerrConfig);
    cancelRequest.mockResolvedValue({
      success: false,
      error: "Trackseerr API error (404): {\"detail\":\"Request not found\"}"
    });
    prismaRequest.update.mockResolvedValue({
      ...trackseerrRequest,
      status: RequestStatus.FAILED,
      failureReason: "Trackseerr API error (404): {\"detail\":\"Request not found\"}"
    });

    const result = await cancelTrackseerrRequest("request-1");

    expect(result.status).toBe(RequestStatus.FAILED);
    expect(result.failureReason).toContain("404");
    expect(prismaRequest.update).toHaveBeenCalledWith({
      where: { id: "request-1" },
      data: expect.objectContaining({
        status: RequestStatus.FAILED,
        failureReason: expect.stringContaining("404")
      })
    });
  });

  it("does not call Trackseerr for a Lidarr request", async () => {
    prismaRequest.findUnique.mockResolvedValue({
      ...trackseerrRequest,
      provider: RequestProvider.LIDARR
    });

    await expect(cancelTrackseerrRequest("request-1")).rejects.toThrow(
      /Only Trackseerr requests/
    );
    expect(cancelRequest).not.toHaveBeenCalled();
    expect(prismaRequest.update).not.toHaveBeenCalled();
  });

  it("does not call Trackseerr when the request has no remote id", async () => {
    prismaRequest.findUnique.mockResolvedValue({
      ...trackseerrRequest,
      trackseerrRequestId: null
    });

    await expect(cancelTrackseerrRequest("request-1")).rejects.toThrow(
      /not linked to a Trackseerr request/
    );
    expect(cancelRequest).not.toHaveBeenCalled();
    expect(prismaRequest.update).not.toHaveBeenCalled();
  });

  it("rejects unknown request ids", async () => {
    prismaRequest.findUnique.mockResolvedValue(null);

    await expect(cancelTrackseerrRequest("missing")).rejects.toThrow("Request not found");
    expect(cancelRequest).not.toHaveBeenCalled();
  });

  it("rejects requests that are already terminal", async () => {
    prismaRequest.findUnique.mockResolvedValue({
      ...trackseerrRequest,
      status: RequestStatus.COMPLETED
    });

    await expect(cancelTrackseerrRequest("request-1")).rejects.toThrow(/cannot be cancelled/);
    expect(cancelRequest).not.toHaveBeenCalled();
    expect(prismaRequest.update).not.toHaveBeenCalled();
  });

  it("throws when Trackseerr is not configured", async () => {
    prismaRequest.findUnique.mockResolvedValue(trackseerrRequest);
    getRuntimeConfig.mockResolvedValue({ trackseerrUrl: null, feedToken: null });

    await expect(cancelTrackseerrRequest("request-1")).rejects.toThrow(/not configured/);
    expect(cancelRequest).not.toHaveBeenCalled();
    expect(prismaRequest.update).not.toHaveBeenCalled();
  });
});