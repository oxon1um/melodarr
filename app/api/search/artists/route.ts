import { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth/session";
import { jsonError, jsonOk } from "@/lib/http";
import { toSafeApiError } from "@/lib/http/upstream-errors";
import { normalizeText } from "@/lib/search/text";
import { withOptimizedImageUrlsForMany } from "@/lib/images";
import { LidarrClient } from "@/lib/lidarr/client";
import { TrackseerClient } from "@/lib/trackseer/client";
import type { TrackseerArtistSearchResult, TrackseerAlbumSearchResult, TrackseerSongSearchResult } from "@/lib/trackseer/client";
import { enforceSearchRateLimit } from "@/lib/search/rate-limit";
import { getRuntimeConfig } from "@/lib/settings/store";

const LIDARR_SEARCH_ERROR_MESSAGE = "Lidarr search failed. Check Lidarr logs for details.";

type AlbumWithStatus = {
  title: string;
  artistName: string;
  foreignAlbumId?: string;
  foreignArtistId?: string;
  releaseGroup?: "album" | "single";
  releaseDate?: string;
  overview?: string;
  images?: Array<{ coverType?: string; remoteUrl?: string; url?: string }>;
  isTracked?: boolean;
  hasFiles?: boolean;
};

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const limit = await enforceSearchRateLimit(user);
    if (!limit.allowed) {
      return jsonError(`Too many search requests. Retry in ${limit.retryAfterSec}s`, 429);
    }

    const query = req.nextUrl.searchParams.get("q")?.trim();
    if (!query || query.length < 2) {
      return jsonOk({ artists: [], albums: [], singles: [] });
    }

    const config = await getRuntimeConfig();
    const useTrackseer = config.trackseerUrl && config.feedToken;
    const trackseer = useTrackseer
      ? new TrackseerClient(config.trackseerUrl!, config.feedToken!)
      : null;
    const lidarr = new LidarrClient(config.lidarrUrl!, config.lidarrApiKey!);

        let artists: TrackseerArtistSearchResult[];
        let albums: TrackseerAlbumSearchResult[];
        let singles: TrackseerSongSearchResult[];

        if (trackseer) {
          [artists, albums, singles] = await Promise.all([
            trackseer.searchArtists(query),
            trackseer.searchAlbums(query),
            trackseer.searchTracks(query),
          ]);
        } else {
          const results = await lidarr.searchDiscover(query, config.lidarrMetadataProfileId);
          artists = results.artists;
          albums = results.albums;
          singles = results.singles;
        }

        const trackedAlbums = await lidarr.getAllAlbums();
        const trackedByForeignId = new Map(
          trackedAlbums
            .filter((album) => album.foreignAlbumId)
            .map((album) => [album.foreignAlbumId as string, album])
        );
        const trackedByName = new Map(
          trackedAlbums.map((album) => [
            `${normalizeText(album.artist?.artistName)}:${normalizeText(album.title)}`,
            album
          ])
        );
        const relevantTrackedAlbums = [...albums, ...singles]
          .map((album) =>
            album.foreignAlbumId
              ? trackedByForeignId.get(album.foreignAlbumId)
              : trackedByName.get(`${normalizeText(album.artistName)}:${normalizeText(album.title)}`)
          )
          .filter((album): album is NonNullable<typeof album> => Boolean(album));
        const fallbackTrackedAlbums = relevantTrackedAlbums.filter((album) =>
          lidarr.albumNeedsFileCountFallback(album)
        );
        const fileCounts = await lidarr.getAlbumFileCounts(fallbackTrackedAlbums.map((album) => album.id));

        const mapStatus = (album: typeof albums[number]): AlbumWithStatus => ({
          ...album,
          ...(function resolveStatus() {
            const trackedAlbum = album.foreignAlbumId
              ? trackedByForeignId.get(album.foreignAlbumId)
              : trackedByName.get(`${normalizeText(album.artistName)}:${normalizeText(album.title)}`);

            return {
              isTracked: trackedAlbum?.monitored === true,
              hasFiles: trackedAlbum
                ? lidarr.isAlbumFullyAvailable(trackedAlbum, fileCounts[trackedAlbum.id] ?? 0)
                : false
            };
          })()
        });

        const albumsWithStatus: AlbumWithStatus[] = albums.map(mapStatus);
        const singlesWithStatus: AlbumWithStatus[] = singles.map(mapStatus);

        return jsonOk({
          artists: await withOptimizedImageUrlsForMany(artists),
          albums: await withOptimizedImageUrlsForMany(albumsWithStatus),
          singles: await withOptimizedImageUrlsForMany(singlesWithStatus)
        });
  } catch (error) {
    const safe = toSafeApiError(error, "Failed to search discovery results", LIDARR_SEARCH_ERROR_MESSAGE);
    return jsonError(safe.message, safe.status);
  }
}
