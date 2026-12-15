import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { RequestProvider, RequestStatus, RequestType } from "@prisma/client";
import { TrackseerClient } from "@/lib/trackseer/client";
import { cancelTrackseerRequest } from "../lib/requests/service";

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

const trackseerRequest = {
  id: "request-1",
  provider: RequestProvider.TRACKSEER,
  requestType: RequestType.ALBUM,
  status: RequestStatus.SUBMITTED,
  trackseerRequestId: 123,
  artistName: "Doom",
  albumTitle: "Album",
  foreignArtistId: "artist-1",
  foreignAlbumId: "album-1"
};

const trackseerConfig = {
  trackseerUrl: "http://trackseerr:5250",
  feedToken: "test-feed-token"
};

describe("TrackseerClient.cancelRequest", () => {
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

    const client = new TrackseerClient("http://trackseerr:5250", "test-feed-token");
    await expect(client.cancelRequest(123)).resolves.toEqual({ success: true });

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

    const client = new TrackseerClient("http://trackseerr:5250", "test-feed-token");
    await expect(client.cancelRequest(123)).resolves.toEqual({
      success: false,
      error: expect.stringContaining("Trackseer API error (404)")
    });
  });

  it("returns a failure when the request cannot be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    const client = new TrackseerClient("http://trackseerr:5250", "test-feed-token");
    await expect(client.cancelRequest(123)).resolves.toEqual({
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

    const client = new TrackseerClient("http://trackseerr:5250", "test-feed-token");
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

    const client = new TrackseerClient("http://trackseerr:5250", "test-feed-token");
    await expect(client.getRequests()).resolves.toHaveLength(1);
  });
});

describe("cancelTrackseerRequest", () => {
  let cancelRequest: Mock<typeof TrackseerClient.prototype.cancelRequest>;

  beforeEach(() => {
    vi.clearAllMocks();
    cancelRequest = vi.spyOn(TrackseerClient.prototype, "cancelRequest");
  });

  afterEach(() => {
    cancelRequest.mockRestore();
  });

  it("marks the Melodarr request REJECTED when Trackseerr deletes the remote request", async () => {
    prismaRequest.findUnique.mockResolvedValue(trackseerRequest);
    getRuntimeConfig.mockResolvedValue(trackseerConfig);
    cancelRequest.mockResolvedValue({ success: true });
    prismaRequest.update.mockResolvedValue({
      ...trackseerRequest,
      status: RequestStatus.REJECTED,
      failureReason: null
    });

    const result = await cancelTrackseerRequest("request-1");

    expect(cancelRequest).toHaveBeenCalledWith(123);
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
    prismaRequest.findUnique.mockResolvedValue(trackseerRequest);
    getRuntimeConfig.mockResolvedValue(trackseerConfig);
    cancelRequest.mockResolvedValue({
      success: false,
      error: "Trackseer API error (404): {\"detail\":\"Request not found\"}"
    });
    prismaRequest.update.mockResolvedValue({
      ...trackseerRequest,
      status: RequestStatus.FAILED,
      failureReason: "Trackseer API error (404): {\"detail\":\"Request not found\"}"
    });

    const result = await cancelTrackseerRequest("request-1");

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
      ...trackseerRequest,
      provider: RequestProvider.LIDARR
    });

    await expect(cancelTrackseerRequest("request-1")).rejects.toThrow(
      /Only Trackseerr requests/
    );
    expect(cancelRequest).not.toHaveBeenCalled();
    expect(prismaRequest.update).not.toHaveBeenCalled();
  });

  it("does not call Trackseerr when the request has no remote id", async () => {
    prismaRequest.findUnique.mockResolvedValue({
      ...trackseerRequest,
      trackseerRequestId: null
    });

    await expect(cancelTrackseerRequest("request-1")).rejects.toThrow(
      /not linked to a Trackseerr request/
    );
    expect(cancelRequest).not.toHaveBeenCalled();
    expect(prismaRequest.update).not.toHaveBeenCalled();
  });

  it("rejects unknown request ids", async () => {
    prismaRequest.findUnique.mockResolvedValue(null);

    await expect(cancelTrackseerRequest("missing")).rejects.toThrow("Request not found");
    expect(cancelRequest).not.toHaveBeenCalled();
  });

  it("rejects requests that are already terminal", async () => {
    prismaRequest.findUnique.mockResolvedValue({
      ...trackseerRequest,
      status: RequestStatus.COMPLETED
    });

    await expect(cancelTrackseerRequest("request-1")).rejects.toThrow(/cannot be cancelled/);
    expect(cancelRequest).not.toHaveBeenCalled();
    expect(prismaRequest.update).not.toHaveBeenCalled();
  });

  it("throws when Trackseerr is not configured", async () => {
    prismaRequest.findUnique.mockResolvedValue(trackseerRequest);
    getRuntimeConfig.mockResolvedValue({ trackseerUrl: null, feedToken: null });

    await expect(cancelTrackseerRequest("request-1")).rejects.toThrow(/not configured/);
    expect(cancelRequest).not.toHaveBeenCalled();
    expect(prismaRequest.update).not.toHaveBeenCalled();
  });
});