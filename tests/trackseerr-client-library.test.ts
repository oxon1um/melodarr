import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();

// The cache and outbound-URL guards are exercised by their own suites; the
// library normalization tests only need the loader to pass through.
vi.mock("@/lib/cache/json-cache", () => ({
  clearJsonCache: vi.fn(),
  fromJsonCache: vi.fn(
    async (_namespace: string, _scope: string, _ttlMs: number, loader: () => Promise<unknown>) => loader()
  ),
  fromJsonCacheWithStale: vi.fn(
    async (
      _namespace: string,
      _scope: string,
      _ttlMs: number,
      _staleMs: number,
      loader: () => Promise<unknown>
    ) => loader()
  ),
  invalidateJsonCacheNamespace: vi.fn()
}));

vi.mock("@/lib/http/outbound-url", () => ({
  // The real guard rejects private LAN hosts outside the server environment;
  // the constructor only reads .safe.
  validateOutboundUrl: (_url: string) => ({ safe: true })
}));

import {
  TrackseerrClient,
  trackseerrAlbumIsReady,
  trackseerrItemHasFiles,
  trackseerrItemIsTracked
} from "../lib/trackseerr/client";

const jsonResponse = (body: unknown, init: { status?: number } = {}) => ({
  ok: (init.status ?? 200) < 400,
  status: init.status ?? 200,
  json: async () => body,
  text: async () => JSON.stringify(body)
});

const client = new TrackseerrClient("http://trackseerr:5250", "feed-token");

describe("TrackseerrClient library normalization", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("normalizes raw library album rows", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse([
        {
          id: "album-uuid-1",
          title: "As I Lay Dying",
          foreign_album_id: "fg-1",
          mb_release_group_id: "rg-1",
          artist_id: "artist-uuid-1",
          artist_name: "Enter Shikari",
          album_type: "album",
          release_date: "2027-02-05",
          created_at: "2026-12-14 21:03:11",
          cover_url: "/api/library/albums/album-uuid-1/cover",
          monitored: true,
          total_tracks: 10,
          track_count: 10,
          track_file_count: 10
        }
      ])
    );

    const albums = await client.getAllAlbums();

    expect(fetchMock).toHaveBeenCalledWith(
      "http://trackseerr:5250/api/library/albums",
      expect.anything()
    );
    expect(albums).toHaveLength(1);
    expect(albums[0]).toMatchObject({
      id: "album-uuid-1",
      title: "As I Lay Dying",
      foreignAlbumId: "fg-1",
      mbReleaseGroupId: "rg-1",
      artistId: "artist-uuid-1",
      artistName: "Enter Shikari",
      albumType: "album",
      releaseDate: "2027-02-05",
      added: "2026-12-14 21:03:11",
      monitored: true,
      statistics: { trackFileCount: 10, trackCount: 10, totalTrackCount: 10 }
    });
    expect(albums[0].artist).toMatchObject({ artistName: "Enter Shikari" });
    expect(albums[0].images?.[0]).toMatchObject({ coverType: "cover" });
    expect(albums[0].images?.[0]?.url).toContain("/api/library/albums/album-uuid-1/cover");
  });

  it("normalizes raw library artist rows", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse([
        {
          id: "artist-uuid-1",
          name: "U2",
          foreign_artist_id: "fa-1",
          mbid: "mb-1",
          discovery_id: "deezer:artist:163",
          bio: "rock band",
          image_url: "/api/library/artists/artist-uuid-1/image",
          album_count: 16
        }
      ])
    );

    const artists = await client.getAllArtists();

    expect(artists[0]).toMatchObject({
      id: "artist-uuid-1",
      artistName: "U2",
      foreignArtistId: "fa-1",
      mbid: "mb-1",
      discoveryId: "deezer:artist:163",
      overview: "rock band",
      albumCount: 16
    });
    expect(artists[0].images?.[0]?.url).toContain("/api/library/artists/artist-uuid-1/image");
  });

  it("maps discovery search results and drops non-matching item types", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        items: [
          {
            id: "deezer:album:161962",
            item_type: "album",
            title: "The Joshua Tree",
            artist: "U2",
            cover_url: "https://cdn/x.jpg",
            release_date: "1987-03-06",
            status: "available",
            artist_discovery_id: "deezer:artist:163",
            library_album_id: "lib-1",
            record_type: "album"
          },
          { id: "deezer:artist:999", item_type: "artist", title: "Other", artist: "Other", status: "none" }
        ]
      })
    );

    const albums = await client.searchAlbums("joshua tree");

    expect(fetchMock).toHaveBeenCalledWith(
      "http://trackseerr:5250/api/discovery/search?q=joshua%20tree&type=album&limit=25",
      expect.anything()
    );
    expect(albums).toHaveLength(1);
    expect(albums[0]).toMatchObject({
      title: "The Joshua Tree",
      artistName: "U2",
      foreignAlbumId: "deezer:album:161962",
      foreignArtistId: "deezer:artist:163",
      releaseGroup: "album",
      status: "available",
      libraryAlbumId: "lib-1"
    });
  });

  it("maps discovery artist details and returns null on 404", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        id: "deezer:artist:163",
        name: "U2",
        image_url: "https://cdn/u.jpg",
        nb_album: 16,
        nb_fan: 100,
        albums: [
          { id: "deezer:album:1", item_type: "album", title: "A", artist: "U2", status: "available", record_type: "album" }
        ],
        singles_eps: [],
        compilations: [{ id: "deezer:album:2", item_type: "album", title: "C", artist: "U2", status: "none" }]
      })
    );

    const detail = await client.getDiscoveryArtist("deezer:artist:163");

    expect(detail).toMatchObject({
      id: "deezer:artist:163",
      name: "U2",
      imageUrl: "https://cdn/u.jpg",
      nbAlbum: 16
    });
    expect(detail?.albums).toHaveLength(1);
    expect(detail?.albums[0]).toMatchObject({ title: "A", status: "available" });
    expect(detail?.compilations).toHaveLength(1);

    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: "Not Found" }, { status: 404 }));
    await expect(client.getDiscoveryArtist("deezer:artist:nope")).resolves.toBeNull();
  });

  it("normalizes library tracks by album id", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse([
        {
          id: "t-1",
          title: "Song One",
          track_number: 1,
          disc_number: 1,
          duration_seconds: 240,
          foreign_track_id: "ft-1",
          artist_name: "U2",
          album_title: "A"
        }
      ])
    );

    const tracks = await client.getAlbumTracks("album-uuid-1");

    expect(fetchMock).toHaveBeenCalledWith(
      "http://trackseerr:5250/api/library/tracks?album_id=album-uuid-1&limit=1000",
      expect.anything()
    );
    expect(tracks).toEqual([
      {
        id: "t-1",
        title: "Song One",
        trackNumber: 1,
        discNumber: 1,
        duration: 240,
        foreignSongId: "ft-1",
        artistName: "U2",
        albumTitle: "A"
      }
    ]);
  });

  it("resolves foreign-id lookups over the cached library lists", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/api/library/albums")) {
        return jsonResponse([{ id: "a-1", title: "T", foreign_album_id: "fg-1" }]);
      }
      if (url.includes("/api/library/artists")) {
        return jsonResponse([{ id: "r-1", name: "R", foreign_artist_id: "fa-1" }]);
      }
      return jsonResponse([]);
    });

    await expect(client.getAlbumByForeignId("fg-1")).resolves.toMatchObject({ id: "a-1", title: "T" });
    await expect(client.getArtistByForeignId("fa-1")).resolves.toMatchObject({ id: "r-1", artistName: "R" });
    await expect(client.getAlbumByForeignId("missing")).resolves.toBeNull();
  });

  it("classifies discovery statuses and library readiness", () => {
    expect(trackseerrItemIsTracked("available")).toBe(true);
    expect(trackseerrItemIsTracked("partial")).toBe(true);
    expect(trackseerrItemIsTracked("none")).toBe(false);
    expect(trackseerrItemIsTracked(undefined)).toBe(false);
    expect(trackseerrItemHasFiles("available")).toBe(true);
    expect(trackseerrItemHasFiles("cutoff_unmet")).toBe(true);
    expect(trackseerrItemHasFiles("partial")).toBe(false);
    expect(trackseerrAlbumIsReady({ statistics: { trackFileCount: 10, trackCount: 10 } })).toBe(true);
    expect(trackseerrAlbumIsReady({ statistics: { trackFileCount: 3, trackCount: 10 } })).toBe(false);
    expect(trackseerrAlbumIsReady({ statistics: {} })).toBe(true);
    expect(trackseerrAlbumIsReady({})).toBe(true);
  });
});

describe("TrackseerrClient request submission", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  const bodyOf = (callIndex: number): Record<string, unknown> => {
    const init = fetchMock.mock.calls[callIndex]?.[1] as RequestInit;
    return JSON.parse(init.body as string);
  };

  it("submits an album request with the documented payload", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: "req-uuid-1", status: "pending" }));

    const result = await client.createAlbumRequest({
      title: "The Joshua Tree",
      artistName: "U2",
      albumTitle: "The Joshua Tree",
      foreignId: "album-mbid-1"
    });

    expect(result).toEqual({ success: true, requestId: "req-uuid-1" });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://trackseerr:5250/api/requests",
      expect.objectContaining({ method: "POST" })
    );
    expect(bodyOf(0)).toEqual({
      item_type: "album",
      title: "The Joshua Tree",
      artist: "U2",
      album: "The Joshua Tree",
      foreign_id: "album-mbid-1"
    });
  });

  it("submits a discography as a batch of the artist's albums", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          id: "deezer:artist:163",
          name: "U2",
          albums: [
            {
              id: "deezer:album:1",
              item_type: "album",
              title: "War",
              artist: "U2",
              album_discovery_id: "deezer:album:1",
              status: "none",
              release_date: "1983-02-28"
            },
            {
              id: "deezer:album:2",
              item_type: "album",
              title: "Boy",
              artist: "U2",
              album_discovery_id: "deezer:album:2",
              status: "available"
            }
          ],
          singles_eps: [],
          compilations: []
        })
      )
      .mockResolvedValueOnce(jsonResponse({ created: [{ id: "req-uuid-2" }], count: 2 }));

    const result = await client.createDiscographyRequest({
      artistName: "U2",
      artistDiscoveryId: "deezer:artist:163"
    });

    expect(result).toEqual({ success: true, requestId: "req-uuid-2" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const body = bodyOf(1);
    const requests = body.requests as Array<Record<string, unknown>>;
    expect(body.kind).toBe("discography");
    expect(body.artist).toBe("U2");
    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual({
      item_type: "album",
      title: "War",
      artist: "U2",
      album: "War",
      foreign_id: "deezer:album:1",
      release_date: "1983-02-28"
    });
  });

  it("falls back to search when no discovery id is given", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          items: [
            {
              id: "deezer:artist:163",
              item_type: "artist",
              title: "U2",
              artist: "U2",
              artist_discovery_id: "deezer:artist:163"
            }
          ]
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({ id: "deezer:artist:163", name: "U2", albums: [], singles_eps: [], compilations: [] })
      );

    const result = await client.createDiscographyRequest({ artistName: "U2" });

    expect(result).toEqual({ success: false, error: 'No albums found for artist "U2".' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reports failure when the artist cannot be found", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [] }));

    const result = await client.createDiscographyRequest({ artistName: "Nobody" });

    expect(result.success).toBe(false);
    expect(result.error).toBe('Artist "Nobody" was not found in Trackseerr.');
  });
});
