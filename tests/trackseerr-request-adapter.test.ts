import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  submitTrackseerrAlbumRequest,
  submitTrackseerrArtistRequest
} from "@/lib/trackseerr/requests";
import type { TrackseerrClient } from "@/lib/trackseerr/client";

const getArtistByForeignId = vi.fn();
const searchArtists = vi.fn();
const getAlbumByForeignId = vi.fn();
const searchAlbums = vi.fn();
const createAlbumRequest = vi.fn();
const createDiscographyRequest = vi.fn();

const client = {
  getArtistByForeignId,
  searchArtists,
  getAlbumByForeignId,
  searchAlbums,
  createAlbumRequest,
  createDiscographyRequest
} as unknown as TrackseerrClient;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("submitTrackseerrArtistRequest", () => {
  it("submits a discography for the resolved library artist", async () => {
    getArtistByForeignId.mockResolvedValue({
      id: "artist-uuid-1",
      artistName: "Doom",
      foreignArtistId: "artist-mbid",
      discoveryId: "deezer:artist:163"
    });
    createDiscographyRequest.mockResolvedValue({ success: true, requestId: "req-uuid-1" });

    await expect(
      submitTrackseerrArtistRequest({
        artistName: "Doom",
        foreignArtistId: "artist-mbid",
        client
      })
    ).resolves.toEqual({ trackseerrRequestId: "req-uuid-1", trackseerrArtistId: "artist-uuid-1" });

    expect(createDiscographyRequest).toHaveBeenCalledWith({
      artistName: "Doom",
      artistDiscoveryId: "deezer:artist:163"
    });
  });

  it("falls back to search and resolves the library artist", async () => {
    searchArtists.mockResolvedValue([{ foreignArtistId: "deezer:artist:164", artistName: "Doom" }]);
    getArtistByForeignId.mockResolvedValue({
      id: "artist-uuid-2",
      artistName: "Doom",
      discoveryId: "deezer:artist:164"
    });
    createDiscographyRequest.mockResolvedValue({ success: true, requestId: "req-uuid-2" });

    await submitTrackseerrArtistRequest({ artistName: "Doom", client });

    expect(getArtistByForeignId).toHaveBeenCalledWith("deezer:artist:164");
    expect(createDiscographyRequest).toHaveBeenCalledWith({
      artistName: "Doom",
      artistDiscoveryId: "deezer:artist:164"
    });
  });

  it("submits with a discovery-only artist when it is not in the library", async () => {
    searchArtists.mockResolvedValue([{ foreignArtistId: "deezer:artist:999", artistName: "New Band" }]);
    getArtistByForeignId.mockResolvedValue(null);
    createDiscographyRequest.mockResolvedValue({ success: true, requestId: "req-uuid-3" });

    await expect(
      submitTrackseerrArtistRequest({ artistName: "New Band", client })
    ).resolves.toEqual({ trackseerrRequestId: "req-uuid-3", trackseerrArtistId: "deezer:artist:999" });

    expect(createDiscographyRequest).toHaveBeenCalledWith({
      artistName: "New Band",
      artistDiscoveryId: "deezer:artist:999"
    });
  });

  it("fails when the artist is not found", async () => {
    searchArtists.mockResolvedValue([]);

    await expect(
      submitTrackseerrArtistRequest({ artistName: "Nobody", client })
    ).rejects.toThrow(/not found in Trackseerr/);
    expect(createDiscographyRequest).not.toHaveBeenCalled();
  });
});

describe("submitTrackseerrAlbumRequest", () => {
  it("submits an album request for the resolved library album", async () => {
    getAlbumByForeignId.mockResolvedValue({
      id: "album-uuid-1",
      artistId: "artist-uuid-1",
      title: "Album",
      foreignAlbumId: "album-mbid",
      artistName: "Doom"
    });
    createAlbumRequest.mockResolvedValue({ success: true, requestId: "req-uuid-4" });

    await expect(
      submitTrackseerrAlbumRequest({
        artistName: "Doom",
        albumTitle: "Album",
        foreignAlbumId: "album-mbid",
        client
      })
    ).resolves.toEqual({
      trackseerrRequestId: "req-uuid-4",
      trackseerrArtistId: "artist-uuid-1",
      trackseerrAlbumId: "album-uuid-1"
    });

    expect(createAlbumRequest).toHaveBeenCalledWith({
      title: "Album",
      artistName: "Doom",
      albumTitle: "Album",
      foreignId: "album-mbid"
    });
  });

  it("falls back to search and submits a discovery-only album", async () => {
    searchAlbums.mockResolvedValue([
      {
        foreignAlbumId: "deezer:album:7",
        title: "New Album",
        artistName: "New Band",
        foreignArtistId: "deezer:artist:9"
      }
    ]);
    getAlbumByForeignId.mockResolvedValue(null);
    createAlbumRequest.mockResolvedValue({ success: true, requestId: "req-uuid-5" });

    await expect(
      submitTrackseerrAlbumRequest({ artistName: "New Band", albumTitle: "New Album", client })
    ).resolves.toEqual({
      trackseerrRequestId: "req-uuid-5",
      trackseerrArtistId: "deezer:artist:9",
      trackseerrAlbumId: "deezer:album:7"
    });

    expect(createAlbumRequest).toHaveBeenCalledWith({
      title: "New Album",
      artistName: "New Band",
      albumTitle: "New Album",
      foreignId: "deezer:album:7"
    });
  });

  it("fails when the album is not found", async () => {
    searchAlbums.mockResolvedValue([]);

    await expect(
      submitTrackseerrAlbumRequest({ artistName: "Doom", albumTitle: "Missing", client })
    ).rejects.toThrow(/not found in Trackseerr/);
    expect(createAlbumRequest).not.toHaveBeenCalled();
  });
});
