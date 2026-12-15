import type { TrackseerClient } from "./client";

export type TrackseerArtistSubmission = {
  trackseerRequestId: number;
  trackseerArtistId: number;
};

export type TrackseerAlbumSubmission = {
  trackseerRequestId: number;
  trackseerArtistId?: number;
  trackseerAlbumId: number;
};

const pickArtist = async (
  client: TrackseerClient,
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
  client: TrackseerClient,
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

export const submitTrackseerArtistRequest = async (input: {
  artistName: string;
  foreignArtistId?: string;
  userId: number;
  client: TrackseerClient;
}): Promise<TrackseerArtistSubmission> => {
  const artist = await pickArtist(input.client, input);
  if (!artist) {
    throw new Error(`Artist "${input.artistName}" was not found in Trackseerr.`);
  }

  const result = await input.client.createRequest("discography", [artist.id], input.userId);
  if (!result.success || result.requestId === undefined) {
    throw new Error(result.error ?? "Trackseerr rejected the artist request.");
  }

  return { trackseerRequestId: result.requestId, trackseerArtistId: artist.id };
};

export const submitTrackseerAlbumRequest = async (input: {
  artistName: string;
  albumTitle: string;
  foreignArtistId?: string;
  foreignAlbumId?: string;
  userId: number;
  client: TrackseerClient;
}): Promise<TrackseerAlbumSubmission> => {
  const album = await pickAlbum(input.client, input);
  if (!album) {
    throw new Error(`Album "${input.albumTitle}" by ${input.artistName} was not found in Trackseerr.`);
  }

  const result = await input.client.createRequest("album", [album.id], input.userId);
  if (!result.success || result.requestId === undefined) {
    throw new Error(result.error ?? "Trackseerr rejected the album request.");
  }

  return {
    trackseerRequestId: result.requestId,
    trackseerArtistId: album.artistId ?? undefined,
    trackseerAlbumId: album.id
  };
};