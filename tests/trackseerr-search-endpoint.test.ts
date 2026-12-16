import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { TrackseerrClient } from "@/lib/trackseerr/client";

describe("TrackseerrClient search endpoints", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const ok = (body: unknown): Response =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });

  const requestUrl = (): string => String(fetchMock.mock.calls[0]?.[0]);
  const requestHeaders = (): Record<string, string> | undefined =>
    (fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.headers as
      | Record<string, string>
      | undefined;

  const newClient = () => new TrackseerrClient("http://trackseerr:5250", "test-feed-token");

  it("searches artists through /api/discovery/search with type=artist", async () => {
    fetchMock.mockResolvedValue(
      ok({
        items: [
          {
            id: "artist-1",
            item_type: "artist",
            title: "The Beatles",
            artist: "The Beatles",
            cover_url: "https://cdn.example/beatles.jpg",
            mbid: "b10bbb98-1c4e-4b9e-9f6d-3a1d2e3f4a5b",
            status: "available"
          },
          { id: "album-9", item_type: "album", title: "Abbey Road", artist: "The Beatles" }
        ],
        query: "beatles",
        type: "artist",
        count: 1
      })
    );

    const client = newClient();
    const results = await client.searchArtists("beatles");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestUrl()).toContain("/api/discovery/search");
    expect(new URL(requestUrl()).searchParams.get("q")).toBe("beatles");
    expect(requestUrl()).toContain("type=artist");
    expect(requestUrl()).toContain("limit=25");
    expect(requestHeaders()).toEqual(
      expect.objectContaining({ "X-Api-Key": "test-feed-token", Accept: "application/json" })
    );

    // Only the artist item survives; discovery fields map to the caller shape.
    expect(results).toEqual([
      {
        artistName: "The Beatles",
        foreignArtistId: "b10bbb98-1c4e-4b9e-9f6d-3a1d2e3f4a5b",
        mbid: "b10bbb98-1c4e-4b9e-9f6d-3a1d2e3f4a5b",
        status: "available",
        images: [{ coverType: "cover", url: "https://cdn.example/beatles.jpg" }]
      }
    ]);
  });

  it("encodes the query and sends a sane limit", async () => {
    fetchMock.mockResolvedValue(ok({ items: [], query: "abbey road", type: "all", count: 0 }));

    const client = newClient();
    await client.searchAlbums("abbey road");

    expect(new URL(requestUrl()).searchParams.get("q")).toBe("abbey road");
    expect(requestUrl()).toContain("type=album");
    expect(requestUrl()).toContain("limit=25");
  });

  it("searches albums through /api/discovery/search with type=album", async () => {
    fetchMock.mockResolvedValue(
      ok({
        items: [
          {
            id: "album-1",
            item_type: "album",
            title: "Abbey Road",
            artist: "The Beatles",
            record_type: "album",
            release_date: "1969-09-26",
            cover_url: "https://cdn.example/abbey.jpg",
            mbid: "mbid-album-1",
            foreign_artist_id: "fa-1"
          },
          { id: "single-2", item_type: "album", title: "Come and Get It", record_type: "single" },
          { id: "track-3", item_type: "track", title: "Something", artist: "The Beatles" }
        ],
        query: "abbey",
        type: "album",
        count: 2
      })
    );

    const client = newClient();
    const results = await client.searchAlbums("abbey");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestUrl()).toContain("type=album");
    expect(results).toEqual([
      {
        title: "Abbey Road",
        artistName: "The Beatles",
        foreignAlbumId: "mbid-album-1",
        foreignArtistId: "fa-1",
        type: "album",
        releaseGroup: "album",
        releaseDate: "1969-09-26",
        images: [{ coverType: "cover", url: "https://cdn.example/abbey.jpg" }]
      },
      {
        title: "Come and Get It",
        artistName: "",
        foreignAlbumId: "single-2",
        type: "single",
        releaseGroup: "single"
      }
    ]);
    // Track items are filtered out by item_type.
    expect(results.some((item) => item.title === "Something")).toBe(false);
  });

  it("searches tracks through /api/discovery/search with type=track", async () => {
    fetchMock.mockResolvedValue(
      ok({
        items: [
          {
            id: "track-1",
            item_type: "track",
            title: "Come Together",
            artist: "The Beatles",
            album: "Abbey Road",
            mbid: "mbid-track-1",
            duration_seconds: 239,
            track_number: 1
          },
          { id: "album-4", item_type: "album", title: "Abbey Road" }
        ],
        query: "come together",
        type: "track",
        count: 1
      })
    );

    const client = newClient();
    const results = await client.searchTracks("come together");

    expect(requestUrl()).toContain("type=track");
    expect(results).toEqual([
      {
        title: "Come Together",
        artistName: "The Beatles",
        albumTitle: "Abbey Road",
        foreignSongId: "mbid-track-1",
        duration: 239,
        trackNumber: 1
      }
    ]);
    // Album items are filtered out by item_type.
    expect(results.some((item) => item.title === "Abbey Road")).toBe(false);
  });

  it("surfaces 401 so callers can distinguish it from a legacy 404", async () => {
    fetchMock.mockResolvedValue(new Response("Unauthorized", { status: 401 }));

    const client = newClient();
    await expect(client.searchArtists("beatles")).rejects.toThrow(
      /Trackseerr API error \(401\): Unauthorized/
    );
  });

  it("treats a missing items envelope as empty results", async () => {
    fetchMock.mockResolvedValue(ok({ query: "ghost", type: "all", count: 0 }));

    const client = newClient();
    expect(await client.searchArtists("ghost")).toEqual([]);
  });

  it("no longer references the legacy /api/search/* endpoints", async () => {
    const source = await readFile(
      new URL("../lib/trackseerr/client.ts", import.meta.url),
      "utf8"
    );
    expect(source).toContain("/api/discovery/search");
    expect(source).not.toMatch(/\/api\/search\/(artist|album|track)\b/);
  });
});
