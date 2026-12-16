import { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth/session";
import { jsonError, jsonOk } from "@/lib/http";
import { toSafeApiError } from "@/lib/http/upstream-errors";
import { normalizeText } from "@/lib/search/text";
import { withOptimizedImageUrlsForMany } from "@/lib/images";
import { LidarrClient } from "@/lib/lidarr/client";
import {
  TrackseerrClient,
  trackseerrItemHasFiles,
  trackseerrItemIsTracked
} from "@/lib/trackseerr/client";
import type {
  TrackseerrAlbumSearchResult,
  TrackseerrArtistSearchResult,
  TrackseerrSongSearchResult
} from "@/lib/trackseerr/client";
import { enforceSearchRateLimit } from "@/lib/search/rate-limit";
import { getRuntimeConfig } from "@/lib/settings/store";

const LIDARR_SEARCH_ERROR_MESSAGE = "Lidarr search failed. Check Lidarr logs for details.";
const TRACKSEERR_SEARCH_ERROR_MESSAGE = "Trackseerr search failed. Check the Trackseerr logs for details.";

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

    // Follow the Library Manager switch: Trackseerr search only when it is the
    // selected backend, so one toggle controls reads and requests alike.
    if (config.libraryManager === "trackseerr" && config.trackseerrUrl && config.feedToken) {
      const trackseerr = new TrackseerrClient(config.trackseerrUrl, config.feedToken);
      try {
        // Discovery items arrive annotated with library status from Trackseerr,
        // so this mode needs no Lidarr tracking enrichment.
        const [artists, albums, singles] = await Promise.all([
          trackseerr.searchArtists(query),
          trackseerr.searchAlbums(query),
          trackseerr.searchSingles(query)
        ]);
        const withFlags = <T extends { status?: string }>(
          item: T
        ): T & { isTracked: boolean; hasFiles: boolean } => ({
          ...item,
          isTracked: trackseerrItemIsTracked(item.status),
          hasFiles: trackseerrItemHasFiles(item.status)
        });
        return jsonOk({
          artists: await withOptimizedImageUrlsForMany(artists),
          albums: await withOptimizedImageUrlsForMany(albums.map(withFlags)),
          singles: await withOptimizedImageUrlsForMany(singles.map(withFlags))
        });
      } catch (error) {
        const safe = toSafeApiError(error, "Failed to search Trackseerr", TRACKSEERR_SEARCH_ERROR_MESSAGE);
        return jsonError(safe.message, safe.status);
      }
    }

    if (!config.lidarrUrl || !config.lidarrApiKey) {
      return jsonError("Lidarr is not configured", 500);
    }
    const lidarr = new LidarrClient(config.lidarrUrl, config.lidarrApiKey);

    const results = await lidarr.searchDiscover(query, config.lidarrMetadataProfileId);
    const artists: TrackseerrArtistSearchResult[] = results.artists;
    const albums: TrackseerrAlbumSearchResult[] = results.albums;
    const singles: TrackseerrSongSearchResult[] = results.singles;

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

    const mapStatus = (album: {
      title: string;
      artistName: string;
      foreignAlbumId?: string;
    }): AlbumWithStatus => ({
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