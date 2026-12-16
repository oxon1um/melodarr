import type { TrackseerrClient } from "./client";

// Trackseerr library and request ids are UUID strings against the real API;
// they stay string-typed here and are bridged at the persistence boundary.
export type TrackseerrArtistSubmission = {
  trackseerrRequestId: string | number;
  trackseerrArtistId: string | number;
};

export type TrackseerrAlbumSubmission = {
  trackseerrRequestId: string | number;
  trackseerrArtistId?: string | number;
  trackseerrAlbumId: string | number;
};

const pickArtist = async (
  client: TrackseerrClient,
  input: { artistName: string; foreignArtistId?: string }
) => {
  if (input.foreignArtistId) {
    const existing = await client.getArtistByForeignId(input.foreignArtistId);
    if (existing) return existing;
  }

  const results = await client.searchArtists(input.artistName);
  const candidate =
    results.find((result) => result.foreignArtistId === input.foreignArtistId) ?? results[0];
  if (!candidate?.foreignArtistId) return null;

  return client.getArtistByForeignId(candidate.foreignArtistId);
};

const pickAlbum = async (
  client: TrackseerrClient,
  input: { artistName: string; albumTitle: string; foreignArtistId?: string; foreignAlbumId?: string }
) => {
  if (input.foreignAlbumId) {
    const existing = await client.getAlbumByForeignId(input.foreignAlbumId);
    if (existing) return existing;
  }

  const results = await client.searchAlbums(`${input.albumTitle} ${input.artistName}`.trim());
  const candidate =
    results.find((result) => result.foreignAlbumId === input.foreignAlbumId) ?? results[0];
  if (!candidate?.foreignAlbumId) return null;

  return client.getAlbumByForeignId(candidate.foreignAlbumId);
};

export const submitTrackseerrArtistRequest = async (input: {
  artistName: string;
  foreignArtistId?: string;
  userId: number;
  client: TrackseerrClient;
}): Promise<TrackseerrArtistSubmission> => {
  const artist = await pickArtist(input.client, input);
  if (!artist) {
    throw new Error(`Artist "${input.artistName}" was not found in Trackseerr.`);
  }

  const result = await input.client.createRequest("discography", [artist.id], input.userId);
  if (!result.success || result.requestId === undefined) {
    throw new Error(result.error ?? "Trackseerr rejected the artist request.");
  }

  return { trackseerrRequestId: result.requestId, trackseerrArtistId: artist.id };
};

export const submitTrackseerrAlbumRequest = async (input: {
  artistName: string;
  albumTitle: string;
  foreignArtistId?: string;
  foreignAlbumId?: string;
  userId: number;
  client: TrackseerrClient;
}): Promise<TrackseerrAlbumSubmission> => {
  const album = await pickAlbum(input.client, input);
  if (!album) {
    throw new Error(`Album "${input.albumTitle}" by ${input.artistName} was not found in Trackseerr.`);
  }

  const result = await input.client.createRequest("album", [album.id], input.userId);
  if (!result.success || result.requestId === undefined) {
    throw new Error(result.error ?? "Trackseerr rejected the album request.");
  }

  return {
    trackseerrRequestId: result.requestId,
    trackseerrArtistId: album.artistId ?? undefined,
    trackseerrAlbumId: album.id
  };
};