import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaRequest = {
  count: vi.fn()
};

const getRuntimeConfig = vi.fn();
const syncSubmittedAlbumRequests = vi.fn();
const syncSubmittedAlbumRequestsIfStale = vi.fn();
const withOptimizedImageUrlsForMany = vi.fn(async <T>(items: T[]) => items);

const clientInstance = {
  isAvailable: vi.fn(),
  getAllAlbums: vi.fn(),
  getAlbumFileCounts: vi.fn(),
  albumNeedsFileCountFallback: vi.fn(),
  isAlbumFullyAvailable: vi.fn(),
  getRecentImportedAlbums: vi.fn()
};

const LidarrClient = vi.fn(function LidarrClientMock() {
  return clientInstance;
});

vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    request: prismaRequest
  }
}));

vi.mock("@/lib/settings/store", () => ({
  getRuntimeConfig
}));

vi.mock("@/lib/requests/service", () => ({
  syncSubmittedAlbumRequests,
  syncSubmittedAlbumRequestsIfStale
}));

vi.mock("@/lib/images", () => ({
  withOptimizedImageUrlsForMany
}));

vi.mock("@/lib/lidarr/client", () => ({
  LidarrClient
}));

const trackseerrInstance = {
  healthCheck: vi.fn(),
  getAllAlbums: vi.fn(),
  getAllArtists: vi.fn()
};

const TrackseerrClient = vi.fn(function TrackseerrClientMock() {
  return trackseerrInstance;
});

vi.mock("@/lib/trackseerr/client", () => ({
  TrackseerrClient,
  trackseerrAlbumIsReady: (album: {
    statistics?: { trackFileCount?: number; trackCount?: number; totalTrackCount?: number };
  }) => {
    const trackFileCount = album.statistics?.trackFileCount;
    const totalCount = album.statistics?.trackCount ?? album.statistics?.totalTrackCount;
    if (typeof trackFileCount === "number" && typeof totalCount === "number" && totalCount > 0) {
      return trackFileCount >= totalCount;
    }
    return true;
  }
}));

describe("getDiscoverHomeData", () => {
  const configureLidarr = () => {
    getRuntimeConfig.mockResolvedValue({
      lidarrUrl: "http://lidarr",
      lidarrApiKey: "test-key"
    });
    clientInstance.isAvailable.mockResolvedValue(true);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    clientInstance.getAlbumFileCounts.mockResolvedValue({});
    clientInstance.albumNeedsFileCountFallback.mockReturnValue(false);
    clientInstance.getAllAlbums.mockResolvedValue([]);
    clientInstance.getRecentImportedAlbums.mockResolvedValue([]);
    syncSubmittedAlbumRequestsIfStale.mockResolvedValue([]);
    prismaRequest.count.mockResolvedValue(0);
  });

  it("uses cooldown-capped sync and counts the queue after it completes", async () => {
    const callOrder: string[] = [];
    const importedAt = new Date(Date.now() - 60_000).toISOString();

    configureLidarr();
    clientInstance.getAllAlbums.mockResolvedValue([
      {
        id: 99,
        title: "1984",
        foreignAlbumId: "album-1984",
        albumType: "Album",
        artist: {
          artistName: "Van Halen",
          foreignArtistId: "artist-van-halen"
        },
        statistics: {
          trackFileCount: 9,
          trackCount: 9
        }
      },
      {
        id: 100,
        title: "Unavailable",
        artist: {
          artistName: "Van Halen"
        },
        statistics: {
          trackFileCount: 1,
          trackCount: 9
        }
      }
    ]);
    clientInstance.isAlbumFullyAvailable.mockImplementation((album: { id: number; statistics?: { trackFileCount?: number; trackCount?: number } }) =>
      album.id === 99 && album.statistics?.trackFileCount === album.statistics?.trackCount
    );
    clientInstance.getRecentImportedAlbums.mockResolvedValue([
      {
        albumId: 99,
        importedAt: new Date(Date.now() - 120_000).toISOString()
      },
      {
        albumId: 99,
        importedAt
      },
      {
        albumId: 100,
        importedAt
      }
    ]);
    syncSubmittedAlbumRequestsIfStale.mockImplementation(async () => {
      callOrder.push("sync");
      return ["request-1"];
    });
    prismaRequest.count.mockImplementation(async () => {
      callOrder.push("count");
      return 0;
    });

    const { getDiscoverHomeData } = await import("../lib/discover/home");
    const result = await getDiscoverHomeData();

    expect(syncSubmittedAlbumRequests).not.toHaveBeenCalled();
    expect(syncSubmittedAlbumRequestsIfStale).toHaveBeenCalledTimes(1);
    expect(callOrder).toEqual(["sync", "count"]);
    expect(result.queuedRequestCount).toBe(0);
    expect(result.readyToPlayCount).toBe(1);
    expect(result.freshPickCount).toBe(1);
    expect(result.freshThisWeek).toEqual([
      expect.objectContaining({
        id: 99,
        title: "1984",
        artistName: "Van Halen",
        addedAt: importedAt
      })
    ]);
  });

  it("starts library loading while request sync is still in flight", async () => {
    configureLidarr();

    let resolveSync!: (value: string[]) => void;
    let resolveAlbums!: (value: unknown[]) => void;
    const libraryStart = vi.fn();

    syncSubmittedAlbumRequestsIfStale.mockImplementation(() =>
      new Promise<string[]>((resolve) => {
        resolveSync = resolve;
      })
    );
    clientInstance.getAllAlbums.mockImplementation(() => {
      libraryStart();
      return new Promise<unknown[]>((resolve) => {
        resolveAlbums = resolve;
      });
    });

    const { getDiscoverHomeData } = await import("../lib/discover/home");
    const pending = getDiscoverHomeData();

    await vi.waitFor(() => {
      expect(libraryStart).toHaveBeenCalledTimes(1);
    });
    expect(prismaRequest.count).not.toHaveBeenCalled();

    resolveAlbums([]);
    resolveSync([]);
    await pending;

    expect(prismaRequest.count).toHaveBeenCalledTimes(1);
  });

  it("fetches file-count fallbacks and import history in parallel", async () => {
    configureLidarr();
    clientInstance.getAllAlbums.mockResolvedValue([
      { id: 7, title: "No statistics" }
    ]);
    clientInstance.albumNeedsFileCountFallback.mockReturnValue(true);

    let resolveCounts!: (value: Record<number, number>) => void;
    let resolveHistory!: (value: unknown[]) => void;
    const countsStart = vi.fn();
    const historyStart = vi.fn();

    clientInstance.getAlbumFileCounts.mockImplementation(() => {
      countsStart();
      return new Promise<Record<number, number>>((resolve) => {
        resolveCounts = resolve;
      });
    });
    clientInstance.getRecentImportedAlbums.mockImplementation(() => {
      historyStart();
      return new Promise<unknown[]>((resolve) => {
        resolveHistory = resolve;
      });
    });

    const { getDiscoverHomeData } = await import("../lib/discover/home");
    const pending = getDiscoverHomeData();

    await vi.waitFor(() => {
      expect(countsStart).toHaveBeenCalledTimes(1);
      expect(historyStart).toHaveBeenCalledTimes(1);
    });

    resolveCounts({});
    resolveHistory([]);
    await pending;
  });

  it("returns unavailable state with queued count when Lidarr cannot be reached", async () => {
    getRuntimeConfig.mockResolvedValue({
      lidarrUrl: "http://lidarr",
      lidarrApiKey: "test-key"
    });
    clientInstance.isAvailable.mockResolvedValue(false);
    prismaRequest.count.mockResolvedValue(2);

    const { getDiscoverHomeData } = await import("../lib/discover/home");
    const result = await getDiscoverHomeData();

    expect(syncSubmittedAlbumRequestsIfStale).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      freshPickCount: 0,
      queuedRequestCount: 2,
      readyToPlayCount: 0,
      freshThisWeek: [],
      libraryStatus: "unavailable"
    });
  });
});

describe("getDiscoverHomeData (trackseerr)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("summarizes the Trackseerr library", async () => {
    getRuntimeConfig.mockResolvedValue({
      libraryManager: "trackseerr",
      trackseerrUrl: "http://trackseerr",
      feedToken: "feed-token"
    });
    trackseerrInstance.healthCheck.mockResolvedValue(undefined);
    prismaRequest.count.mockResolvedValue(2);
    const recent = new Date(Date.now() - 60_000).toISOString();
    const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    trackseerrInstance.getAllAlbums.mockResolvedValue([
      {
        id: "alb-1",
        title: "Fresh Album",
        artistId: "art-1",
        artistName: "Fresh Artist",
        albumType: "album",
        added: recent,
        statistics: { trackFileCount: 10, trackCount: 10 }
      },
      {
        id: "alb-2",
        title: "Old Album",
        artistId: "art-1",
        artistName: "Fresh Artist",
        albumType: "album",
        added: old,
        statistics: { trackFileCount: 10, trackCount: 10 }
      },
      {
        id: "alb-3",
        title: "Partial Album",
        artistId: "art-2",
        artistName: "Partial Artist",
        albumType: "single",
        added: recent,
        statistics: { trackFileCount: 3, trackCount: 10 }
      }
    ]);
    trackseerrInstance.getAllArtists.mockResolvedValue([
      { id: "art-1", artistName: "Fresh Artist", discoveryId: "deezer:artist:1" },
      { id: "art-2", artistName: "Partial Artist" }
    ]);

    const { getDiscoverHomeData } = await import("../lib/discover/home");
    const data = await getDiscoverHomeData();

    expect(data.libraryStatus).toBe("connected");
    expect(data.readyToPlayCount).toBe(2);
    expect(data.freshPickCount).toBe(1);
    expect(data.queuedRequestCount).toBe(2);
    expect(data.freshThisWeek).toHaveLength(1);
    expect(data.freshThisWeek[0]).toMatchObject({
      id: "alb-1",
      title: "Fresh Album",
      artistName: "Fresh Artist",
      foreignArtistId: "deezer:artist:1",
      releaseGroup: "album"
    });
  });

  it("reports unavailable when Trackseerr is unreachable", async () => {
    getRuntimeConfig.mockResolvedValue({
      libraryManager: "trackseerr",
      trackseerrUrl: "http://trackseerr",
      feedToken: "feed-token"
    });
    trackseerrInstance.healthCheck.mockRejectedValue(new Error("connect ECONNREFUSED"));
    prismaRequest.count.mockResolvedValue(0);

    const { getDiscoverHomeData } = await import("../lib/discover/home");
    const data = await getDiscoverHomeData();

    expect(data.libraryStatus).toBe("unavailable");
    expect(data.freshThisWeek).toEqual([]);
  });

  it("reports not_configured when the switch lacks Trackseerr credentials", async () => {
    getRuntimeConfig.mockResolvedValue({ libraryManager: "trackseerr" });
    prismaRequest.count.mockResolvedValue(0);

    const { getDiscoverHomeData } = await import("../lib/discover/home");
    const data = await getDiscoverHomeData();

    expect(data.libraryStatus).toBe("not_configured");
    expect(TrackseerrClient).not.toHaveBeenCalled();
  });
});
