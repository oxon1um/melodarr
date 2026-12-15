import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  submitTrackseerAlbumRequest,
  submitTrackseerArtistRequest
} from "@/lib/trackseer/requests";
import type { TrackseerClient } from "@/lib/trackseer/client";

const getArtistByForeignId = vi.fn();
const searchArtists = vi.fn();
const getAlbumByForeignId = vi.fn();
const searchAlbums = vi.fn();
const createRequest = vi.fn();

const client = {
  getArtistByForeignId,
  searchArtists,
  getAlbumByForeignId,
  searchAlbums,
  createRequest
} as unknown as TrackseerClient;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("submitTrackseerArtistRequest", () => {
  it("submits a discography request for the resolved artist", async () => {
    getArtistByForeignId.mockResolvedValue({ id: 5, artistName: "Doom" });
    createRequest.mockResolvedValue({ success: true, requestId: 99 });

    await expect(
      submitTrackseerArtistRequest({
        artistName: "Doom",
        foreignArtistId: "mbid-1",
        userId: 42,
        client
      })
    ).resolves.toEqual({ trackseerRequestId: 99, trackseerArtistId: 5 });

    expect(createRequest).toHaveBeenCalledWith("discography", [5], 42);
  });

  it("falls back to search and resolves the numeric artist ID", async () => {
    searchArtists.mockResolvedValue([{ foreignArtistId: "mbid-2", artistName: "Doom" }]);
    getArtistByForeignId.mockResolvedValue({ id: 6, artistName: "Doom" });
    createRequest.mockResolvedValue({ success: true, requestId: 100 });

    await submitTrackseerArtistRequest({
      artistName: "Doom",
      userId: 42,
      client
    });

    expect(getArtistByForeignId).toHaveBeenCalledWith("mbid-2");
    expect(createRequest).toHaveBeenCalledWith("discography", [6], 42);
  });

  it("fails when the artist is not found", async () => {
    searchArtists.mockResolvedValue([]);

    await expect(
      submitTrackseerArtistRequest({ artistName: "Nobody", userId: 42, client })
    ).rejects.toThrow(/not found in Trackseerr/);
    expect(createRequest).not.toHaveBeenCalled();
  });
});

describe("submitTrackseerAlbumRequest", () => {
  it("submits an album request for the resolved album", async () => {
    getAlbumByForeignId.mockResolvedValue({ id: 7, artistId: 5, title: "Album" });
    createRequest.mockResolvedValue({ success: true, requestId: 101 });

    await expect(
      submitTrackseerAlbumRequest({
        artistName: "Doom",
        albumTitle: "Album",
        foreignAlbumId: "album-mbid",
        userId: 42,
        client
      })
    ).resolves.toEqual({
      trackseerRequestId: 101,
      trackseerArtistId: 5,
      trackseerAlbumId: 7
    });

    expect(createRequest).toHaveBeenCalledWith("album", [7], 42);
  });

  it("fails when the album is not found", async () => {
    searchAlbums.mockResolvedValue([]);

    await expect(
      submitTrackseerAlbumRequest({
        artistName: "Doom",
        albumTitle: "Missing",
        userId: 42,
        client
      })
    ).rejects.toThrow(/not found in Trackseerr/);
    expect(createRequest).not.toHaveBeenCalled();
  });
});