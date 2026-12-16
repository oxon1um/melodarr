import type { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth/session";
import { jsonError, jsonOk } from "@/lib/http";
import { toSafeApiError } from "@/lib/http/upstream-errors";
import { isValidForeignId } from "@/lib/search/foreign-id";

const ALBUM_DETAILS_ERROR_MESSAGE = "Album details are unavailable. Check the server logs for details.";
import { withOptimizedImageUrls } from "@/lib/images";
import { LidarrClient } from "@/lib/lidarr/client";
import {
  TrackseerrClient,
  trackseerrAlbumIsReady,
  trackseerrItemHasFiles,
  trackseerrItemIsTracked
} from "@/lib/trackseerr/client";
import { enforceSearchRateLimit } from "@/lib/search/rate-limit";
import { getRuntimeConfig } from "@/lib/settings/store";

export async function GET(req: NextRequest, { params }: { params: Promise<{ albumId: string }> }) {
  try {
    const user = await requireUser(req);
    const limit = await enforceSearchRateLimit(user);
    if (!limit.allowed) {
      return jsonError(`Too many search requests. Retry in ${limit.retryAfterSec}s`, 429);
    }

    const { albumId } = await params;
    if (!isValidForeignId(albumId)) {
      return jsonError("Invalid album ID", 400);
    }

    const config = await getRuntimeConfig();

    // Follow the Library Manager switch: library albums resolve through the
    // Trackseerr library, everything else through the discovery provider.
    if (config.libraryManager === "trackseerr" && config.trackseerrUrl && config.feedToken) {
      const trackseerr = new TrackseerrClient(config.trackseerrUrl, config.feedToken);

      const libraryAlbum = (await trackseerr.getAllAlbums()).find(
        (album) =>
          album.foreignAlbumId === albumId ||
          album.mbReleaseGroupId === albumId ||
          album.mbid === albumId ||
          album.id === albumId
      );
      if (libraryAlbum) {
        const tracks = await trackseerr.getAlbumTracks(libraryAlbum.id);

        return jsonOk({
          album: await withOptimizedImageUrls({
            id: libraryAlbum.id,
            title: libraryAlbum.title,
            artistName: libraryAlbum.artist?.artistName ?? libraryAlbum.artistName,
            artist: { artistName: libraryAlbum.artist?.artistName ?? libraryAlbum.artistName },
            foreignAlbumId: libraryAlbum.foreignAlbumId,
            releaseDate: libraryAlbum.releaseDate,
            albumType: libraryAlbum.albumType,
            releaseGroup: libraryAlbum.albumType === "single" ? "single" : "album",
            images: libraryAlbum.images
          }),
          tracks,
          isTracked: libraryAlbum.monitored === true,
          hasFiles: trackseerrAlbumIsReady(libraryAlbum)
        });
      }

      const detail = await trackseerr.getDiscoveryAlbum(albumId);
      if (!detail) {
        return jsonError("Album not found", 404);
      }
      const tracks = detail.tracks.map((track) => ({
        id: track.id,
        title: track.title,
        trackNumber: track.trackNumber,
        discNumber: track.discNumber,
        duration: track.durationSeconds,
        foreignSongId: track.id,
        artistName: track.artist,
        albumTitle: detail.title
      }));

      return jsonOk({
        album: await withOptimizedImageUrls({
          id: detail.id,
          title: detail.title,
          artistName: detail.artist,
          artist: { artistName: detail.artist },
          foreignAlbumId: detail.albumDiscoveryId ?? detail.id,
          foreignArtistId: detail.artistDiscoveryId,
          releaseDate: detail.releaseDate,
          albumType: detail.recordType,
          releaseGroup: detail.recordType === "single" ? "single" : "album",
          images: detail.coverUrl ? [{ coverType: "cover", url: detail.coverUrl }] : undefined
        }),
        tracks,
        isTracked: trackseerrItemIsTracked(detail.status),
        hasFiles: trackseerrItemHasFiles(detail.status)
      });
    }

    if (!config.lidarrUrl || !config.lidarrApiKey) {
      return jsonError("Lidarr is not configured", 500);
    }

    const lidarr = new LidarrClient(config.lidarrUrl, config.lidarrApiKey, config.debugMode);
    const artistName = req.nextUrl.searchParams.get("artistName") || undefined;

    const album = await lidarr.getAlbumByForeignId(albumId, artistName);

    if (!album) {
      return jsonError("Album not found", 404);
    }

    const tracks = await lidarr.getAlbumTracks(albumId, artistName);

    const existingAlbum = await lidarr.getExistingAlbumByForeignId(albumId);
    const fileCounts = existingAlbum && lidarr.albumNeedsFileCountFallback(existingAlbum)
      ? await lidarr.getAlbumFileCounts([existingAlbum.id])
      : {};

    return jsonOk({
      album: await withOptimizedImageUrls(album),
      tracks,
      isTracked: existingAlbum?.monitored === true,
      hasFiles: existingAlbum
        ? lidarr.isAlbumFullyAvailable(existingAlbum, fileCounts[existingAlbum.id] ?? 0)
        : false
    });
  } catch (error) {
    const safe = toSafeApiError(error, "Failed to get album details", ALBUM_DETAILS_ERROR_MESSAGE);
    return jsonError(safe.message, safe.status);
  }
}
