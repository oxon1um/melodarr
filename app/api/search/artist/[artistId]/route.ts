import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth/session";
import { jsonError, jsonOk } from "@/lib/http";
import { toSafeApiError } from "@/lib/http/upstream-errors";
import { isValidForeignId } from "@/lib/search/foreign-id";
import { normalizeText } from "@/lib/search/text";

const ARTIST_DETAILS_ERROR_MESSAGE = "Artist details are unavailable. Check the server logs for details.";
import { withOptimizedImageUrls, withOptimizedImageUrlsForMany } from "@/lib/images";
import { LidarrClient } from "@/lib/lidarr/client";
import {
  TrackseerrClient,
  trackseerrAlbumIsReady,
  trackseerrItemHasFiles,
  trackseerrItemIsTracked
} from "@/lib/trackseerr/client";
import type { TrackseerrAlbum, TrackseerrDiscoveryItem } from "@/lib/trackseerr/client";
import { enforceSearchRateLimit } from "@/lib/search/rate-limit";
import { getRuntimeConfig } from "@/lib/settings/store";

export async function GET(req: NextRequest, { params }: { params: Promise<{ artistId: string }> }) {
  try {
    const user = await requireUser(req);
    const limit = await enforceSearchRateLimit(user);
    if (!limit.allowed) {
      return jsonError(`Too many search requests. Retry in ${limit.retryAfterSec}s`, 429);
    }

    const { artistId } = await params;
    if (!isValidForeignId(artistId)) {
      return jsonError("Invalid artist ID", 400);
    }

    const config = await getRuntimeConfig();

    // Follow the Library Manager switch: Trackseerr artist details come from
    // the discovery provider, with a library fallback for library-only artists.
    if (config.libraryManager === "trackseerr" && config.trackseerrUrl && config.feedToken) {
      const trackseerr = new TrackseerrClient(config.trackseerrUrl, config.feedToken);

      const detail = await trackseerr.getDiscoveryArtist(artistId);
      if (detail) {
        const toRelease = (item: TrackseerrDiscoveryItem) => ({
          title: item.title,
          artistName: detail.name,
          foreignAlbumId: item.albumDiscoveryId ?? item.id,
          foreignArtistId: artistId,
          releaseGroup: (item.recordType === "single" ? "single" : "album") as "album" | "single",
          releaseDate: item.releaseDate,
          images: item.coverUrl ? [{ coverType: "cover", url: item.coverUrl }] : undefined,
          isTracked: trackseerrItemIsTracked(item.status),
          hasFiles: trackseerrItemHasFiles(item.status)
        });
        const albums = detail.albums.map(toRelease);
        const singles = [...detail.singlesEps, ...detail.compilations].map(toRelease);
        const releases = [...albums, ...singles];

        return jsonOk({
          artist: await withOptimizedImageUrls({
            artistName: detail.name,
            foreignArtistId: artistId,
            images: detail.imageUrl ? [{ coverType: "poster", url: detail.imageUrl }] : undefined
          }),
          albums: await withOptimizedImageUrlsForMany(albums),
          singles: await withOptimizedImageUrlsForMany(singles),
          trackedCount: releases.filter((release) => release.isTracked).length,
          availableCount: releases.filter((release) => release.hasFiles).length
        });
      }

      // Library fallback: the id may be a library artist identifier
      // (foreign artist id, MBID, discovery id or internal id).
      const libraryArtist = await trackseerr.getArtistByForeignId(artistId);
      if (libraryArtist) {
        const libraryAlbums = (await trackseerr.getAllAlbums()).filter(
          (album) => album.artistId === libraryArtist.id
        );
        const toRelease = (album: TrackseerrAlbum) => ({
          title: album.title,
          artistName: libraryArtist.artistName,
          foreignAlbumId: album.foreignAlbumId ?? album.mbReleaseGroupId,
          foreignArtistId: artistId,
          releaseGroup: (album.albumType === "single" ? "single" : "album") as "album" | "single",
          releaseDate: album.releaseDate,
          images: album.images,
          isTracked: album.monitored === true,
          hasFiles: trackseerrAlbumIsReady(album)
        });
        const albums = libraryAlbums.filter((album) => album.albumType !== "single").map(toRelease);
        const singles = libraryAlbums.filter((album) => album.albumType === "single").map(toRelease);

        return jsonOk({
          artist: await withOptimizedImageUrls({
            artistName: libraryArtist.artistName,
            foreignArtistId: artistId,
            overview: libraryArtist.overview,
            images: libraryArtist.images
          }),
          albums: await withOptimizedImageUrlsForMany(albums),
          singles: await withOptimizedImageUrlsForMany(singles),
          trackedCount: albums.length + singles.length,
          availableCount: [...albums, ...singles].filter((release) => release.hasFiles).length
        });
      }

      return jsonError("Artist not found", 404);
    }

    if (!config.lidarrUrl || !config.lidarrApiKey) {
      return jsonError("Lidarr is not configured", 500);
    }

    const lidarr = new LidarrClient(config.lidarrUrl, config.lidarrApiKey, config.debugMode);

    const url = new URL(req.url);
    const artistName = url.searchParams.get("artistName") || undefined;

    const artist = await lidarr.getArtistByForeignId(artistId, artistName);
    if (!artist) {
      return jsonError("Artist not found", 404);
    }

    const releases = await lidarr.getGroupedReleasesByArtistForeignId(
      artistId,
      artistName,
      artist,
      config.lidarrMetadataProfileId
    );

    const artistInternalId = artist.id;
    const allAlbumsInLibrary = await lidarr.getAllAlbums();
    const trackedAlbums = allAlbumsInLibrary.filter((album) => {
      if (artistInternalId && album.artistId === artistInternalId) {
        return true;
      }

      if (album.artist?.foreignArtistId && album.artist.foreignArtistId === artistId) {
        return true;
      }

      return normalizeText(album.artist?.artistName) === normalizeText(artist.artistName);
    });
    const fallbackTrackedAlbums = trackedAlbums.filter((album) =>
      lidarr.albumNeedsFileCountFallback(album)
    );
    const fileCounts = await lidarr.getAlbumFileCounts(fallbackTrackedAlbums.map((album) => album.id));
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
    const mapStatus = (album: typeof releases.albums[number]) => ({
      ...album,
      ...(function resolveStatus() {
        const trackedAlbum = album.foreignAlbumId
          ? trackedByForeignId.get(album.foreignAlbumId)
          : trackedByName.get(`${normalizeText(album.artistName ?? artist.artistName)}:${normalizeText(album.title)}`);

        return {
          isTracked: trackedAlbum?.monitored === true,
          hasFiles: trackedAlbum
            ? lidarr.isAlbumFullyAvailable(trackedAlbum, fileCounts[trackedAlbum.id] ?? 0)
            : false
        };
      })()
    });
    const mappedAlbums = releases.albums.map(mapStatus);
    const mappedSingles = releases.singles.map(mapStatus);
    const trackedCount = [...mappedAlbums, ...mappedSingles].filter((album) => album.isTracked).length;
    const availableCount = [...mappedAlbums, ...mappedSingles].filter((album) => album.hasFiles).length;

    return jsonOk({
      artist: await withOptimizedImageUrls(artist),
      albums: await withOptimizedImageUrlsForMany(mappedAlbums),
      singles: await withOptimizedImageUrlsForMany(mappedSingles),
      trackedCount,
      availableCount
    });
  } catch (error) {
    const safe = toSafeApiError(error, "Failed to get artist details", ARTIST_DETAILS_ERROR_MESSAGE);
    return jsonError(safe.message, safe.status);
  }
}
