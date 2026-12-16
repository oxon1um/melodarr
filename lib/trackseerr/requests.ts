import type { TrackseerrClient } from "./client";

// Trackseerr library and request ids are UUID strings against the real API.
export type TrackseerrArtistSubmission = {
  trackseerrRequestId: string;
  trackseerrArtistId: string;
};

export type TrackseerrAlbumSubmission = {
  trackseerrRequestId: string;
  trackseerrArtistId?: string;
  trackseerrAlbumId: string;
};

type ResolvedArtist = {
  id: string;
  artistName: string;
  foreignArtistId?: string;
  discoveryId?: string;
};

type ResolvedAlbum = {
  id: string;
  title: string;
  foreignAlbumId?: string;
  artistId?: string;
  artistName?: string;
};

const pickArtist = async (
  client: TrackseerrClient,
  input: { artistName: string; foreignArtistId?: string }
): Promise<ResolvedArtist | null> => {
  if (input.foreignArtistId) {
    const existing = await client.getArtistByForeignId(input.foreignArtistId);
    if (existing) {
      return {
        id: existing.id,
        artistName: existing.artistName,
        foreignArtistId: existing.foreignArtistId,
        discoveryId: existing.discoveryId
      };
    }
  }

  const results = await client.searchArtists(input.artistName);
  const candidate =
    results.find((result) => result.foreignArtistId === input.foreignArtistId) ?? results[0];
  if (!candidate?.foreignArtistId) return null;

  const library = await client.getArtistByForeignId(candidate.foreignArtistId);
  if (library) {
    return {
      id: library.id,
      artistName: library.artistName,
      foreignArtistId: library.foreignArtistId,
      discoveryId: library.discoveryId
    };
  }

  // Discovery-only artist: submit with the provider id as the linkage.
  return {
    id: candidate.foreignArtistId,
    artistName: candidate.artistName,
    foreignArtistId: candidate.foreignArtistId,
    discoveryId: candidate.foreignArtistId
  };
};

const pickAlbum = async (
  client: TrackseerrClient,
  input: { artistName: string; albumTitle: string; foreignArtistId?: string; foreignAlbumId?: string }
): Promise<ResolvedAlbum | null> => {
  if (input.foreignAlbumId) {
    const existing = await client.getAlbumByForeignId(input.foreignAlbumId);
    if (existing) {
      return {
        id: existing.id,
        title: existing.title,
        foreignAlbumId: existing.foreignAlbumId,
        artistId: existing.artistId,
        artistName: existing.artistName
      };
    }
  }

  const results = await client.searchAlbums(`${input.albumTitle} ${input.artistName}`.trim());
  const candidate =
    results.find((result) => result.foreignAlbumId === input.foreignAlbumId) ?? results[0];
  if (!candidate?.foreignAlbumId) return null;

  const library = await client.getAlbumByForeignId(candidate.foreignAlbumId);
  if (library) {
    return {
      id: library.id,
      title: library.title,
      foreignAlbumId: library.foreignAlbumId,
      artistId: library.artistId,
      artistName: library.artistName
    };
  }

  // Discovery-only album: submit with the provider ids as the linkage.
  return {
    id: candidate.foreignAlbumId,
    title: candidate.title,
    foreignAlbumId: candidate.foreignAlbumId,
    artistId: candidate.foreignArtistId,
    artistName: candidate.artistName
  };
};

export const submitTrackseerrArtistRequest = async (input: {
  artistName: string;
  foreignArtistId?: string;
  client: TrackseerrClient;
}): Promise<TrackseerrArtistSubmission> => {
  const artist = await pickArtist(input.client, input);
  if (!artist) {
    throw new Error(`Artist "${input.artistName}" was not found in Trackseerr.`);
  }

  const result = await input.client.createDiscographyRequest({
    artistName: artist.artistName,
    artistDiscoveryId: artist.discoveryId
  });
  if (!result.success || !result.requestId) {
    throw new Error(result.error ?? "Trackseerr rejected the artist request.");
  }

  return { trackseerrRequestId: result.requestId, trackseerrArtistId: artist.id };
};

export const submitTrackseerrAlbumRequest = async (input: {
  artistName: string;
  albumTitle: string;
  foreignArtistId?: string;
  foreignAlbumId?: string;
  client: TrackseerrClient;
}): Promise<TrackseerrAlbumSubmission> => {
  const album = await pickAlbum(input.client, input);
  if (!album) {
    throw new Error(`Album "${input.albumTitle}" by ${input.artistName} was not found in Trackseerr.`);
  }

  const result = await input.client.createAlbumRequest({
    title: album.title,
    artistName: album.artistName ?? input.artistName,
    albumTitle: album.title,
    foreignId: album.foreignAlbumId ?? input.foreignAlbumId
  });
  if (!result.success || !result.requestId) {
    throw new Error(result.error ?? "Trackseerr rejected the album request.");
  }

  return {
    trackseerrRequestId: result.requestId,
    trackseerrArtistId: album.artistId,
    trackseerrAlbumId: album.id
  };
};