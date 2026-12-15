import { beforeEach, describe, expect, it, vi } from "vitest";
import { RequestStatus } from "@prisma/client";

const prismaRequest = {
  findMany: vi.fn(),
  updateMany: vi.fn()
};

const getRuntimeConfig = vi.fn();
const getRequests = vi.fn();

const trackseerClient = {
  getRequests
};

const TrackseerClient = vi.fn(function TrackseerClientMock() {
  return trackseerClient;
});

vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    request: prismaRequest
  }
}));

vi.mock("@/lib/settings/store", () => ({
  getRuntimeConfig
}));

vi.mock("@/lib/trackseer/client", () => ({
  TrackseerClient
}));

const tracked = (id: string, status: RequestStatus, trackseerRequestId: number | null) => ({
  id,
  status,
  trackseerRequestId
});

const remote = (id: number, status: string) => ({
  id,
  type: "album",
  status,
  createdAt: "2026-12-14T12:00:00.000Z"
});

describe("syncTrackseerRequests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaRequest.findMany.mockResolvedValue([]);
    prismaRequest.updateMany.mockResolvedValue({ count: 1 });
    getRuntimeConfig.mockResolvedValue({
      trackseerUrl: "http://trackseer.local",
      feedToken: "test-token"
    });
    getRequests.mockResolvedValue([]);
  });

  it("maps completed, failed, and cancelled Trackseerr statuses", async () => {
    prismaRequest.findMany.mockResolvedValue([
      tracked("request-1", RequestStatus.SUBMITTED, 101),
      tracked("request-2", RequestStatus.APPROVED, 102),
      tracked("request-3", RequestStatus.PENDING, 103)
    ]);
    getRequests.mockResolvedValue([
      remote(101, "completed"),
      remote(102, "failed_processing"),
      remote(103, "cancelled")
    ]);

    const { syncTrackseerRequests } = await import("@/lib/requests/service");
    const result = await syncTrackseerRequests();

    expect(prismaRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          provider: "TRACKSEER",
          status: {
            in: [
              RequestStatus.PENDING,
              RequestStatus.APPROVED,
              RequestStatus.SUBMITTED
            ]
          }
        }),
        select: {
          id: true,
          status: true,
          trackseerRequestId: true
        }
      })
    );
    expect(prismaRequest.updateMany).toHaveBeenCalledTimes(3);
    expect(prismaRequest.updateMany).toHaveBeenCalledWith({
      where: { id: "request-1", status: RequestStatus.SUBMITTED },
      data: { status: RequestStatus.COMPLETED, failureReason: null }
    });
    expect(prismaRequest.updateMany).toHaveBeenCalledWith({
      where: { id: "request-2", status: RequestStatus.APPROVED },
      data: { status: RequestStatus.FAILED, failureReason: "failed_processing" }
    });
    expect(prismaRequest.updateMany).toHaveBeenCalledWith({
      where: { id: "request-3", status: RequestStatus.PENDING },
      data: { status: RequestStatus.REJECTED, failureReason: null }
    });
    expect(result).toEqual(["request-1", "request-2", "request-3"]);
  });

  it("ignores unknown Trackseerr statuses", async () => {
    prismaRequest.findMany.mockResolvedValue([
      tracked("request-1", RequestStatus.SUBMITTED, 201),
      tracked("request-2", RequestStatus.APPROVED, 202)
    ]);
    getRequests.mockResolvedValue([remote(201, "weird_status"), remote(202, "???")]);

    const { syncTrackseerRequests } = await import("@/lib/requests/service");
    const result = await syncTrackseerRequests();

    expect(result).toEqual([]);
    expect(prismaRequest.updateMany).not.toHaveBeenCalled();
  });

  it("returns [] when no tracked request has a Trackseerr request id", async () => {
    prismaRequest.findMany.mockResolvedValue([
      tracked("request-1", RequestStatus.SUBMITTED, null),
      tracked("request-2", RequestStatus.APPROVED, null)
    ]);

    const { syncTrackseerRequests } = await import("@/lib/requests/service");
    const result = await syncTrackseerRequests();

    expect(result).toEqual([]);
    expect(getRuntimeConfig).not.toHaveBeenCalled();
    expect(getRequests).not.toHaveBeenCalled();
  });

  it("returns [] when Trackseerr is not configured", async () => {
    prismaRequest.findMany.mockResolvedValue([tracked("request-1", RequestStatus.SUBMITTED, 301)]);

    const { syncTrackseerRequests } = await import("@/lib/requests/service");

    getRuntimeConfig.mockResolvedValue({ trackseerUrl: "", feedToken: "test-token" });
    expect(await syncTrackseerRequests()).toEqual([]);
    expect(getRequests).not.toHaveBeenCalled();

    getRuntimeConfig.mockResolvedValue({ trackseerUrl: "http://trackseer.local" });
    expect(await syncTrackseerRequests()).toEqual([]);
    expect(getRequests).not.toHaveBeenCalled();
  });

  it("updates only rows whose current status still matches", async () => {
    prismaRequest.findMany.mockResolvedValue([
      tracked("request-1", RequestStatus.SUBMITTED, 401),
      tracked("request-2", RequestStatus.APPROVED, 402)
    ]);
    getRequests.mockResolvedValue([remote(401, "completed"), remote(402, "failed")]);
    prismaRequest.updateMany.mockImplementation(async ({ where }: { where: { id: string } }) => ({
      count: where.id === "request-1" ? 1 : 0
    }));

    const { syncTrackseerRequests } = await import("@/lib/requests/service");
    const result = await syncTrackseerRequests();

    expect(prismaRequest.updateMany).toHaveBeenCalledTimes(2);
    expect(result).toEqual(["request-1"]);
  });
});