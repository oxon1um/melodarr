import { clearJsonCache, fromJsonCache, fromJsonCacheWithStale, invalidateJsonCacheNamespace } from "@/lib/cache/json-cache";
import { validateOutboundUrl } from "@/lib/http/outbound-url";
import { getCoverFallbackImages } from "@/lib/metadata/covers";

export type TrackseerrRequestRow = {
  /** Trackseerr request id (UUID string against the real API) */
  id: string;
  type: string;
  status: string;
  albumId?: string;
  albumTitle?: string;
  artistName?: string;
  createdAt: string;
};

export type TrackseerrImage = {
  coverType?: string;
  remoteUrl?: string;
  url?: string;
};

export type TrackseerrArtistSearchResult = {
  artistName: string;
  foreignArtistId?: string;
  mbid?: string;
  overview?: string;
  status?: string;
  images?: TrackseerrImage[];
};

export type TrackseerrAlbumSearchResult = {
  title: string;
  artistName: string;
  foreignAlbumId?: string;
  foreignArtistId?: string;
  type?: string;
  releaseGroup?: "album" | "single";
  releaseDate?: string;
  secondaryTypes?: string[];
  releaseStatuses?: string[];
  overview?: string;
  /** Discovery status annotation: available | in_library | partial | cutoff_unmet | collecting | monitored | processing | requested | rejected | none */
  status?: string;
  /** Library album id when discovery matched an album already in the library */
  libraryAlbumId?: string;
  images?: TrackseerrImage[];
};

export type TrackseerrSongSearchResult = {
  title: string;
  artistName: string;
  albumTitle?: string;
  foreignAlbumId?: string;
  foreignSongId?: string;
  foreignArtistId?: string;
  duration?: number;
  trackNumber?: number;
  images?: TrackseerrImage[];
};

export type TrackseerrDiscoverSearchResult = {
  artists: TrackseerrArtistSearchResult[];
  albums: TrackseerrAlbumSearchResult[];
  singles: TrackseerrAlbumSearchResult[];
};

export type TrackseerrArtist = {
  /** Library artist id (UUID string in native mode) */
  id: string;
  artistName: string;
  foreignArtistId?: string;
  mbid?: string;
  /** Provider discovery id (e.g. "deezer:artist:163") used by /api/discovery */
  discoveryId?: string;
  overview?: string;
  status?: string;
  images?: TrackseerrImage[];
  albumCount?: number;
};

export type TrackseerrAlbum = {
  /** Library album id (UUID string in native mode) */
  id: string;
  title: string;
  foreignAlbumId?: string;
  mbReleaseGroupId?: string;
  mbid?: string;
  artistId?: string;
  monitored?: boolean;
  albumType?: string;
  releaseDate?: string;
  added?: string;
  images?: TrackseerrImage[];
  statistics?: {
    trackFileCount?: number;
    trackCount?: number;
    totalTrackCount?: number;
    percentOfTracks?: number;
  };
  artistName?: string;
  secondaryTypes?: string[];
  releaseStatuses?: string[];
  artist?: {
    artistName?: string;
    foreignArtistId?: string;
  };
};

/** A normalized track row from the library tracks endpoint */
export type TrackseerrAlbumTrackView = {
  id: string;
  title: string;
  trackNumber?: number;
  discNumber?: number;
  /** Duration in seconds */
  duration?: number;
  foreignSongId?: string;
  artistName?: string;
  albumTitle?: string;
};

/** A discovery (iTunes/Deezer) item as returned by /api/discovery/search and detail routes */
export type TrackseerrDiscoveryItem = {
  id: string;
  itemType?: string;
  title: string;
  artist?: string;
  album?: string;
  coverUrl?: string;
  previewUrl?: string;
  releaseDate?: string;
  status?: string;
  quality?: string;
  requestId?: string;
  requestStatus?: string;
  libraryArtistId?: string;
  libraryAlbumId?: string;
  artistDiscoveryId?: string;
  albumDiscoveryId?: string;
  recordType?: string;
  trackCount?: number;
  /** MBID of the discovery item (artist/album/track) when the provider supplies one. */
  mbid?: string;
  /** Provider foreign artist id, when the discovery payload exposes one. */
  foreignArtistId?: string;
  /** Provider foreign album id, when the discovery payload exposes one. */
  foreignAlbumId?: string;
  /** Provider foreign track id, when the discovery payload exposes one. */
  foreignSongId?: string;
  /** Item description/annotation, when supplied. */
  overview?: string;
  /** Duration in seconds (for track items). */
  duration?: number;
  /** Track position (for track items). */
  trackNumber?: number;
  };

export type TrackseerrDiscoveryAlbumTrack = TrackseerrDiscoveryItem & {
  trackNumber?: number;
  discNumber?: number;
  durationSeconds?: number;
};

export type TrackseerrDiscoveryAlbumDetail = TrackseerrDiscoveryItem & {
  artistId?: string;
  label?: string;
  genres?: string[];
  durationSeconds?: number;
  trackCount?: number;
  tracks: TrackseerrDiscoveryAlbumTrack[];
};

export type TrackseerrDiscoveryArtistDetail = {
  id: string;
  name: string;
  imageUrl?: string;
  nbAlbum?: number;
  nbFan?: number;
  albums: TrackseerrDiscoveryItem[];
  singlesEps: TrackseerrDiscoveryItem[];
  compilations: TrackseerrDiscoveryItem[];
};

type TrackseerrQualityProfile = {
  id: number;
  name?: string;
};

type TrackseerrMetadataProfile = {
  id: number;
  name?: string;
  primaryAlbumTypes?: Array<{
    allowed?: boolean;
    albumType?: { name?: string };
  }>;
  secondaryAlbumTypes?: Array<{
    allowed?: boolean;
    albumType?: { name?: string };
  }>;
  releaseStatuses?: Array<{
    allowed?: boolean;
    releaseStatus?: { name?: string };
  }>;
};

type TrackseerrReleaseFilterRules = {
  allowedPrimaryTypes: Set<string>;
  allowedSecondaryTypes: Set<string>;
  allowedReleaseStatuses: Set<string>;
};

const asRecord = (value: unknown): Record<string, unknown> | null => {
  if (!value || typeof value !== "object") return null;
  return value as Record<string, unknown>;
};

const pickString = (source: Record<string, unknown> | null, ...keys: string[]): string | undefined => {
  if (!source) return undefined;
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }
  return undefined;
};

const pickNumber = (source: Record<string, unknown> | null, ...keys: string[]): number | undefined => {
  if (!source) return undefined;
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number") {
      return value;
    }
  }
  return undefined;
};

const pickStringArray = (source: Record<string, unknown> | null, ...keys: string[]): string[] | undefined => {
  if (!source) return undefined;
  for (const key of keys) {
    const value = source[key];
    if (!Array.isArray(value)) {
      continue;
    }
    const normalized = value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    if (normalized.length > 0) {
      return normalized;
    }
  }
  return undefined;
};

const normalizeImages = (value: unknown): TrackseerrImage[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const images = value
    .map((item) => asRecord(item))
    .filter((item): item is Record<string, unknown> => Boolean(item))
    .map((item) => ({
      coverType: normalizeText(pickString(item, "coverType", "CoverType")),
      remoteUrl: pickString(item, "remoteUrl", "RemoteUrl"),
      url: pickString(item, "url", "Url")
    }));
  return images.length > 0 ? images : undefined;
};

const hasUsableImage = (image: TrackseerrImage | undefined): boolean =>
  Boolean(
    image &&
      ((typeof image.remoteUrl === "string" && image.remoteUrl.trim().length > 0) ||
        (typeof image.url === "string" && image.url.trim().length > 0))
  );

const hasUsableImageSet = (images?: TrackseerrImage[]): boolean =>
  Array.isArray(images) && images.some((image) => hasUsableImage(image));

const normalizeText = (value: string | undefined): string | undefined => {
  if (!value) return undefined;
  const normalized = value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim();
  return normalized.length > 0 ? normalized : undefined;
};

const normalizeReleaseGroup = (type?: string): "album" | "single" => {
  const normalizedType = normalizeText(type);
  return normalizedType === "single" ? "single" : "album";
};

const firstNonEmptyText = (...values: Array<string | undefined>): string | undefined =>
  values.find((value) => typeof value === "string" && value.trim().length > 0);

const firstImageSet = (...values: Array<TrackseerrImage[] | undefined>): TrackseerrImage[] | undefined =>
  values.find((images) => Array.isArray(images) && images.some((img) => hasUsableImage(img)));

const firstNonEmptyArray = (...values: Array<string[] | undefined>): string[] | undefined =>
  values.find((items) => Array.isArray(items) && items.length > 0);

const firstPositiveNumber = (...values: Array<number | undefined>): number | undefined =>
  values.find((value) => typeof value === "number" && value > 0);

const DEFAULT_RELEASE_FILTER_RULES = (): TrackseerrReleaseFilterRules => ({
  allowedPrimaryTypes: new Set(["album"]),
  allowedSecondaryTypes: new Set(["studio"]),
  allowedReleaseStatuses: new Set(["official"]),
});

const normalizedSecondaryTypes = (secondaryTypes?: string[]): string[] => {
  const normalized = (secondaryTypes ?? [])
    .map((item) => normalizeText(item))
    .filter((item): item is string => Boolean(item));
  return normalized.length > 0 ? normalized : ["studio"];
};

const normalizedReleaseStatuses = (releaseStatuses?: string[]): string[] => {
  const normalized = (releaseStatuses ?? [])
    .map((item) => normalizeText(item))
    .filter((item): item is string => Boolean(item));
  return normalized.length > 0 ? normalized : ["official"];
};

const isReleaseAllowedByRules = (
  album: {
    type?: string;
    secondaryTypes?: string[];
    releaseStatuses?: string[];
  },
  rules: TrackseerrReleaseFilterRules
): boolean => {
  const normalizedPrimaryType = normalizeText(album.type) ?? "album";
  if (!rules.allowedPrimaryTypes.has(normalizedPrimaryType)) {
    return false;
  }

  const secondaryTypes = normalizedSecondaryTypes(album.secondaryTypes);
  if (secondaryTypes.some((secondaryType) => !rules.allowedSecondaryTypes.has(secondaryType))) {
    return false;
  }

  const releaseStatuses = normalizedReleaseStatuses(album.releaseStatuses);
  return releaseStatuses.some((releaseStatus) => rules.allowedReleaseStatuses.has(releaseStatus));
};

// Discovery status annotations come from Trackseerr's annotate_item_statuses.
// "Tracked" means the item matches something in the library; "has files" means
// every track is present (cutoff-unmet items still have files on disk).
const TRACKSEERR_TRACKED_STATUSES = new Set([
  "available",
  "in_library",
  "partial",
  "cutoff_unmet",
  "collecting",
  "monitored"
]);
const TRACKSEERR_HAS_FILE_STATUSES = new Set(["available", "cutoff_unmet"]);

export const trackseerrItemIsTracked = (status?: string): boolean =>
  Boolean(status && TRACKSEERR_TRACKED_STATUSES.has(status));

export const trackseerrItemHasFiles = (status?: string): boolean =>
  Boolean(status && TRACKSEERR_HAS_FILE_STATUSES.has(status));

/** True when a library album reports complete files, or reports no file stats at all. */
export const trackseerrAlbumIsReady = (album: {
  statistics?: { trackFileCount?: number; trackCount?: number; totalTrackCount?: number };
}): boolean => {
  const trackFileCount = album.statistics?.trackFileCount;
  const totalCount = album.statistics?.trackCount ?? album.statistics?.totalTrackCount;
  if (typeof trackFileCount === "number" && typeof totalCount === "number" && totalCount > 0) {
    return trackFileCount >= totalCount;
  }
  return true;
};

const coverImage = (url?: string): TrackseerrImage[] | undefined =>
  url ? [{ coverType: "cover", url }] : undefined;

const normalizeLibraryAlbumRow = (value: unknown): TrackseerrAlbum => {
  const row = asRecord(value) ?? {};
  const trackCount = pickNumber(row, "track_count") ?? pickNumber(row, "total_tracks");
  const artistName = pickString(row, "artist_name");
  return {
    id: pickString(row, "id") ?? "",
    title: pickString(row, "title", "clean_title") ?? "",
    foreignAlbumId: pickString(row, "foreign_album_id"),
    mbReleaseGroupId: pickString(row, "mb_release_group_id"),
    mbid: pickString(row, "mbid"),
    artistId: pickString(row, "artist_id"),
    monitored: typeof row.monitored === "boolean" ? row.monitored : undefined,
    albumType: pickString(row, "album_type"),
    releaseDate: pickString(row, "release_date"),
    added: pickString(row, "added_at") ?? pickString(row, "created_at"),
    images: coverImage(pickString(row, "cover_url")),
    statistics: {
      trackFileCount: pickNumber(row, "track_file_count"),
      trackCount,
      totalTrackCount: trackCount
    },
    artistName,
    secondaryTypes: pickStringArray(row, "secondary_types"),
    artist: artistName ? { artistName } : undefined
  };
};

const normalizeLibraryArtistRow = (value: unknown): TrackseerrArtist => {
  const row = asRecord(value) ?? {};
  return {
    id: pickString(row, "id") ?? "",
    artistName: pickString(row, "name", "clean_name") ?? "",
    foreignArtistId: pickString(row, "foreign_artist_id"),
    mbid: pickString(row, "mbid"),
    discoveryId: pickString(row, "discovery_id"),
    overview: pickString(row, "bio"),
    status: pickString(row, "status"),
    images: coverImage(pickString(row, "image_url")),
    albumCount: pickNumber(row, "album_count")
  };
};

const normalizeDiscoveryItem = (value: unknown): TrackseerrDiscoveryItem => {
  const row = asRecord(value) ?? {};
  return {
    id: pickString(row, "id") ?? "",
    itemType: pickString(row, "item_type", "itemType"),
    title: pickString(row, "title", "name") ?? "",
    artist: pickString(row, "artist", "artist_name", "artistName"),
    album: pickString(row, "album", "album_title", "albumTitle"),
    coverUrl: pickString(row, "cover_url", "coverUrl"),
    previewUrl: pickString(row, "preview_url", "previewUrl"),
    releaseDate: pickString(row, "release_date", "releaseDate"),
    status: pickString(row, "status"),
    quality: pickString(row, "quality"),
    requestId: pickString(row, "request_id", "requestId"),
    requestStatus: pickString(row, "request_status", "requestStatus"),
    libraryArtistId: pickString(row, "library_artist_id", "libraryArtistId"),
    libraryAlbumId: pickString(row, "library_album_id", "libraryAlbumId"),
    artistDiscoveryId: pickString(row, "artist_discovery_id", "artistDiscoveryId"),
    albumDiscoveryId: pickString(row, "album_discovery_id", "albumDiscoveryId"),
    recordType: pickString(row, "record_type", "recordType"),
    trackCount: pickNumber(row, "track_count", "trackCount"),
    mbid: pickString(row, "mbid", "mb_id"),
    foreignArtistId: pickString(row, "foreign_artist_id", "foreignArtistId"),
    foreignAlbumId: pickString(row, "foreign_album_id", "foreignAlbumId"),
    foreignSongId: pickString(
      row,
      "foreign_track_id",
      "foreignSongId",
      "foreign_song_id"
    ),
    overview: pickString(row, "overview"),
    duration: pickNumber(row, "duration_seconds", "durationSeconds", "duration"),
    trackNumber: pickNumber(row, "track_number", "trackNumber")
  };
};

const normalizeDiscoveryTrack = (value: unknown): TrackseerrDiscoveryAlbumTrack => {
  const row = asRecord(value) ?? {};
  return {
    ...normalizeDiscoveryItem(row),
    trackNumber: pickNumber(row, "track_number"),
    discNumber: pickNumber(row, "disc_number"),
    durationSeconds: pickNumber(row, "duration_seconds")
  };
};

export type TrackseerrRequestResult = {
  success: boolean;
  requestId?: string;
  error?: string;
};

const MAX_BATCH_ITEMS = 50;

export class TrackseerrClient {
  private static readonly libraryCacheTtlMs = 5 * 60_000;
  private static readonly libraryCacheStaleMs = 30 * 60_000;
  private static readonly searchCacheTtlMs = 20_000;
  private static readonly publicCacheTtlMs = 10 * 60_000;
  private static readonly exactLookupCacheTtlMs = 5 * 60_000;
  private static readonly profileCacheTtlMs = 10 * 60_000;

  constructor(
    private readonly baseUrl: string,
    private readonly feedToken?: string,
    private readonly debug: boolean = false
  ) {
    const safe = validateOutboundUrl(baseUrl);
    if (!safe.safe) {
      throw new Error(`Trackseerr base URL points to an unsafe host: ${baseUrl}`);
    }
  }

  static clearCache(): void {
    clearJsonCache();
  }

  private static async fromCache<T>(
    namespace: string,
    scope: string,
    ttlMs: number,
    loader: () => Promise<T>
  ): Promise<T> {
    return fromJsonCache(namespace, scope, ttlMs, loader);
  }

  private async fromCache<T>(scope: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
    return TrackseerrClient.fromCache(this.getCacheNamespace(), scope, ttlMs, loader);
  }

  private fromCacheWithStale<T>(
    scope: string,
    ttlMs: number,
    staleMs: number,
    loader: () => Promise<T>
  ): Promise<T> {
    return fromJsonCacheWithStale(
      this.getCacheNamespace(),
      scope,
      ttlMs,
      staleMs,
      loader
    );
  }

  private async invalidateCaches(): Promise<void> {
    await invalidateJsonCacheNamespace(this.getCacheNamespace());
  }

  private getCacheNamespace(): string {
    return `trackseerr:${this.baseUrl.replace(/\/$/, "")}`;
  }

  private getHeaders(init?: RequestInit): HeadersInit {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Accept": "application/json",
      ...(init?.headers as Record<string, string> ?? {}),
    };
    if (this.feedToken) {
      headers["X-Api-Key"] = this.feedToken;
    }
    return headers;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const url = `${this.baseUrl.replace(/\/$/, "")}${path}`;
    const response = await fetch(url, {
      ...init,
      headers: this.getHeaders(init),
    });

    if (!response.ok) {
      const text = await response.text();
      const error = new Error(`Trackseerr API error (${response.status}): ${text}`);
      Object.assign(error, { status: response.status });
      throw error;
    }

    return (await response.json()) as T;
  }

  private async tryRequest<T>(path: string, init?: RequestInit): Promise<T | null> {
    try {
      return await this.request<T>(path, init);
    } catch {
      return null;
    }
  }

  private getTimeoutInit(timeoutMs = 2_500): RequestInit | undefined {
    if (typeof AbortSignal === "undefined" || !("timeout" in AbortSignal)) {
      return undefined;
    }
    return { signal: AbortSignal.timeout(timeoutMs) };
  }

  private async requestJson<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await fetch(url, {
      ...init,
      headers: this.getHeaders(init),
      signal: AbortSignal.timeout(5_000)
    });

    if (!response.ok) {
      const text = await response.text();
      const error = new Error(`Trackseerr API error (${response.status}): ${text}`);
      Object.assign(error, { status: response.status });
      throw error;
    }

    return (await response.json()) as T;
  }

  private async tryRequestJson<T>(url: string, init?: RequestInit): Promise<T | null> {
    try {
      return await this.requestJson<T>(url);
    } catch {
      return null;
    }
  }

  private withTransformedImages<T extends { images?: TrackseerrImage[] }>(value: T): T {
    return {
      ...value,
      images: this.transformImages(value.images)
    };
  }

  private transformImages(images: TrackseerrImage[] | undefined): TrackseerrImage[] | undefined {
    if (!images || images.length === 0) return undefined;
    return images.map((img) => ({
      ...img,
      url: this.makeImageUrl(img.url),
      remoteUrl: this.makeImageUrl(img.remoteUrl)
    }));
  }

  private makeImageUrl(relativePath: string | undefined): string | undefined {
    if (!relativePath) return undefined;
    if (relativePath.startsWith("http")) return relativePath;
    return `${this.baseUrl}${relativePath}`;
  }

  private async getEffectiveAddDefaults() {
    const settings = await this.request<{ metadataProfileId?: number }>("/api/settings");
    return { metadataProfileId: settings.metadataProfileId ?? 1 };
  }

  private async getMetadataProfile(profileId: number) {
    const profiles = await this.getMetadataProfiles();
    return profiles.find((p) => p.id === profileId);
  }

  async healthCheck(): Promise<void> {
    await this.request<Record<string, unknown>>(
      "/api/system/status",
      { signal: AbortSignal.timeout(5_000) }
    );
  }

  // Trackseerr has no /api/search/* endpoints; discovery search (iTunes/Deezer
  // backed, annotated with library status) is the real search surface.
  async getDiscoverySearch(
    q: string,
    type: "artist" | "album" | "track" | "single" | "all" = "all",
    limit = 25
  ): Promise<TrackseerrDiscoveryItem[]> {
    // Trackseerr only accepts limits in 1-50; clamp instead of sending a 400.
    const limitValue = Math.min(Math.max(limit, 1), 50);
    const data = await this.request<{ items?: unknown[] }>(
      `/api/discovery/search?q=${encodeURIComponent(q)}&type=${type}&limit=${limitValue}`
    );
    const items = Array.isArray(data?.items) ? data.items : [];
    return items.map((item) => normalizeDiscoveryItem(item));
  }

  async searchArtists(term: string): Promise<TrackseerrArtistSearchResult[]> {
    const items = await this.getDiscoverySearch(term, "artist");
    const sorted = [...items]
      .filter((item) => (normalizeText(item.itemType) ?? "artist") === "artist")
      .map((item) => ({
        artistName: item.artist ?? item.title ?? "",
        foreignArtistId:
          item.mbid ?? item.foreignArtistId ?? item.artistDiscoveryId ?? item.id,
        mbid: item.mbid,
        overview: item.overview,
        status: item.status,
        images: coverImage(item.coverUrl)
      }))
      .sort((left, right) => {
        const leftName = normalizeText(left.artistName);
        const rightName = normalizeText(right.artistName);
        const leftExact = leftName === normalizeText(term) ? 1 : 0;
        const rightExact = rightName === normalizeText(term) ? 1 : 0;
        if (leftExact !== rightExact) {
          return rightExact - leftExact;
        }

        const leftPrefix = leftName?.startsWith(normalizeText(term) ?? "") ? 1 : 0;
        const rightPrefix = rightName?.startsWith(normalizeText(term) ?? "") ? 1 : 0;
        if (leftPrefix !== rightPrefix) {
          return rightPrefix - leftPrefix;
        }

        return (left.artistName ?? "").localeCompare(right.artistName ?? "");
      });

    return sorted.map((artist) => this.withTransformedImages(artist));
  }

  async searchAlbums(term: string): Promise<TrackseerrAlbumSearchResult[]> {
    const items = await this.getDiscoverySearch(term, "album");
    const sorted = [...items]
      .filter((item) => (normalizeText(item.itemType) ?? "album") === "album")
      .map((item) => this.toAlbumSearchResult(item, "album"))
      .sort((left, right) => {
        const leftTitle = normalizeText(left.title);
        const rightTitle = normalizeText(right.title);
        const leftExact = leftTitle === normalizeText(term) ? 1 : 0;
        const rightExact = rightTitle === normalizeText(term) ? 1 : 0;
        if (leftExact !== rightExact) {
          return rightExact - leftExact;
        }

        const leftPrefix = leftTitle?.startsWith(normalizeText(term) ?? "") ? 1 : 0;
        const rightPrefix = rightTitle?.startsWith(normalizeText(term) ?? "") ? 1 : 0;
        if (leftPrefix !== rightPrefix) {
          return rightPrefix - leftPrefix;
        }

        return (left.title ?? "").localeCompare(right.title ?? "");
      });

    return sorted.map((album) => this.withTransformedImages(album));
  }

  async searchSingles(term: string): Promise<TrackseerrAlbumSearchResult[]> {
    const items = await this.getDiscoverySearch(term, "single");
    return items.map((item) => this.toAlbumSearchResult(item, "single"));
  }

  private toAlbumSearchResult(
    item: TrackseerrDiscoveryItem,
    releaseGroup: "album" | "single"
  ): TrackseerrAlbumSearchResult {
    return {
      title: item.title ?? "",
      artistName: item.artist ?? "",
      foreignAlbumId:
        item.mbid ?? item.foreignAlbumId ?? item.albumDiscoveryId ?? item.id,
      foreignArtistId: item.foreignArtistId ?? item.artistDiscoveryId,
      type: item.recordType,
      releaseGroup:
        normalizeReleaseGroup(item.recordType) === "single" ? "single" : releaseGroup,
      releaseDate: item.releaseDate,
      overview: item.overview,
      status: item.status,
      libraryAlbumId: item.libraryAlbumId,
      images: coverImage(item.coverUrl)
    };
  }

  async searchTracks(term: string): Promise<TrackseerrSongSearchResult[]> {
    const items = await this.getDiscoverySearch(term, "track");
    const sorted = [...items]
      .filter((item) => (normalizeText(item.itemType) ?? "track") === "track")
      .map((item) => ({
        title: item.title ?? "",
        artistName: item.artist ?? "",
        albumTitle: item.album,
        foreignAlbumId: item.foreignAlbumId ?? item.albumDiscoveryId,
        foreignSongId: item.mbid ?? item.foreignSongId ?? item.id,
        foreignArtistId: item.foreignArtistId ?? item.artistDiscoveryId,
        duration: item.duration,
        trackNumber: item.trackNumber,
        images: coverImage(item.coverUrl)
      }))
      .sort((left, right) => {
        const leftTitle = normalizeText(left.title);
        const rightTitle = normalizeText(right.title);
        const leftExact = leftTitle === normalizeText(term) ? 1 : 0;
        const rightExact = rightTitle === normalizeText(term) ? 1 : 0;
        if (leftExact !== rightExact) {
          return rightExact - leftExact;
        }

        const leftPrefix = leftTitle?.startsWith(normalizeText(term) ?? "") ? 1 : 0;
        const rightPrefix = rightTitle?.startsWith(normalizeText(term) ?? "") ? 1 : 0;
        if (leftPrefix !== rightPrefix) {
          return rightPrefix - leftPrefix;
        }

        return (left.title ?? "").localeCompare(right.title ?? "");
      });

    return sorted.map((track) => this.withTransformedImages(track));
    }

  async getDiscoveryArtist(artistId: string): Promise<TrackseerrDiscoveryArtistDetail | null> {
    let data: Record<string, unknown> | null;
    try {
      data = await this.request<Record<string, unknown>>(
        `/api/discovery/artist/${encodeURIComponent(artistId)}`
      );
    } catch (error) {
      if ((error as { status?: number }).status === 404) return null;
      throw error;
    }
    const row = asRecord(data) ?? {};
    const items = (key: string): TrackseerrDiscoveryItem[] =>
      Array.isArray(row[key]) ? (row[key] as unknown[]).map(normalizeDiscoveryItem) : [];
    return {
      id: pickString(row, "id") ?? artistId,
      name: pickString(row, "name") ?? "",
      imageUrl: pickString(row, "image_url"),
      nbAlbum: pickNumber(row, "nb_album"),
      nbFan: pickNumber(row, "nb_fan"),
      albums: items("albums"),
      singlesEps: items("singles_eps"),
      compilations: items("compilations")
    };
  }

  async getDiscoveryAlbum(albumId: string): Promise<TrackseerrDiscoveryAlbumDetail | null> {
    let data: Record<string, unknown> | null;
    try {
      data = await this.request<Record<string, unknown>>(
        `/api/discovery/album/${encodeURIComponent(albumId)}`
      );
    } catch (error) {
      if ((error as { status?: number }).status === 404) return null;
      throw error;
    }
    const row = asRecord(data) ?? {};
    const tracks = Array.isArray(row.tracks) ? row.tracks.map(normalizeDiscoveryTrack) : [];
    return {
      ...normalizeDiscoveryItem(row),
      artistId: pickString(row, "artist_id"),
      label: pickString(row, "label"),
      genres: pickStringArray(row, "genres"),
      durationSeconds: pickNumber(row, "duration_seconds"),
      trackCount: pickNumber(row, "track_count") ?? tracks.length,
      tracks
    };
  }

  // The deployed Trackseerr exposes library collections only; foreign-id
  // lookups resolve client-side over the cached library lists.
  async getAlbumByForeignId(foreignAlbumId: string): Promise<TrackseerrAlbum | null> {
    const albums = await this.getAllAlbums();
    return (
      albums.find(
        (album) =>
          album.foreignAlbumId === foreignAlbumId ||
          album.mbReleaseGroupId === foreignAlbumId ||
          album.mbid === foreignAlbumId ||
          album.id === foreignAlbumId
      ) ?? null
    );
  }

  async getArtistByForeignId(foreignArtistId: string): Promise<TrackseerrArtist | null> {
    const artists = await this.getAllArtists();
    return (
      artists.find(
        (artist) =>
          artist.foreignArtistId === foreignArtistId ||
          artist.mbid === foreignArtistId ||
          artist.discoveryId === foreignArtistId ||
          artist.id === foreignArtistId
      ) ?? null
    );
  }

  async getAlbumTracks(albumId: string): Promise<TrackseerrAlbumTrackView[]> {
    const tracks = await this.request<unknown[]>(
      `/api/library/tracks?album_id=${encodeURIComponent(albumId)}&limit=1000`
    );
    return tracks.map((value) => {
      const row = asRecord(value) ?? {};
      return {
        id: pickString(row, "id") ?? "",
        title: pickString(row, "title", "clean_title") ?? "",
        trackNumber: pickNumber(row, "track_number"),
        discNumber: pickNumber(row, "disc_number"),
        duration: pickNumber(row, "duration_seconds"),
        foreignSongId: pickString(row, "foreign_track_id"),
        artistName: pickString(row, "artist_name"),
        albumTitle: pickString(row, "album_title")
      };
    });
  }

  async getAllAlbums(): Promise<TrackseerrAlbum[]> {
    return this.fromCache(
      "all-albums",
      TrackseerrClient.libraryCacheTtlMs,
      async () => {
        const albums = await this.request<unknown[]>("/api/library/albums");
        return albums.map((album) => this.withTransformedImages(normalizeLibraryAlbumRow(album)));
      }
    );
  }

  async getAllArtists(): Promise<TrackseerrArtist[]> {
    return this.fromCache(
      "all-artists",
      TrackseerrClient.libraryCacheTtlMs,
      async () => {
        const artists = await this.request<unknown[]>("/api/library/artists");
        return artists.map((artist) => this.withTransformedImages(normalizeLibraryArtistRow(artist)));
      }
    );
  }

  // Submission payloads follow the real API: single requests take an
  // item_type body, discographies are batches of the artist's album entries.
  async createAlbumRequest(input: {
    title: string;
    artistName: string;
    albumTitle?: string;
    foreignId?: string;
    coverUrl?: string;
    releaseDate?: string;
  }): Promise<TrackseerrRequestResult> {
    try {
      const response = await this.request<{ id?: string; requestId?: string }>("/api/requests", {
        method: "POST",
        body: JSON.stringify({
          item_type: "album",
          title: input.title,
          artist: input.artistName,
          album: input.albumTitle ?? input.title,
          foreign_id: input.foreignId,
          cover_url: input.coverUrl,
          release_date: input.releaseDate
        })
      });
      const requestId = response.id ?? response.requestId;
      return requestId
        ? { success: true, requestId }
        : { success: false, error: "Trackseerr did not return a request id." };
    } catch (error) {
      const err = error as Error;
      return { success: false, error: err.message };
    }
  }

  async createTrackRequest(input: {
    title: string;
    artistName: string;
    albumTitle?: string;
    foreignId?: string;
  }): Promise<TrackseerrRequestResult> {
    try {
      const response = await this.request<{ id?: string; requestId?: string }>("/api/requests", {
        method: "POST",
        body: JSON.stringify({
          item_type: "track",
          title: input.title,
          artist: input.artistName,
          album: input.albumTitle,
          foreign_id: input.foreignId
        })
      });
      const requestId = response.id ?? response.requestId;
      return requestId
        ? { success: true, requestId }
        : { success: false, error: "Trackseerr did not return a request id." };
    } catch (error) {
      const err = error as Error;
      return { success: false, error: err.message };
    }
  }

  async createDiscographyRequest(input: {
    artistName: string;
    artistDiscoveryId?: string;
  }): Promise<TrackseerrRequestResult> {
    try {
      let discoveryId = input.artistDiscoveryId;
      if (!discoveryId) {
        const [artist] = await this.searchArtists(input.artistName);
        discoveryId = artist?.foreignArtistId;
      }
      if (!discoveryId) {
        return { success: false, error: `Artist "${input.artistName}" was not found in Trackseerr.` };
      }

      const detail = await this.getDiscoveryArtist(discoveryId);
      if (!detail || detail.albums.length === 0) {
        return { success: false, error: `No albums found for artist "${input.artistName}".` };
      }

      // Discographies are batches of the artist's album entries (max 50/batch).
      const entries = detail.albums.slice(0, MAX_BATCH_ITEMS).map((item) => ({
        item_type: "album",
        title: item.title,
        artist: input.artistName,
        album: item.title,
        foreign_id: item.albumDiscoveryId ?? item.id,
        cover_url: item.coverUrl,
        release_date: item.releaseDate
      }));
      const response = await this.request<{
        created?: Array<{ id?: string; requestId?: string }>;
        count?: number;
      }>("/api/requests/batch", {
        method: "POST",
        body: JSON.stringify({ kind: "discography", artist: input.artistName, requests: entries })
      });
      const requestId = response.created?.[0]?.id;
      return requestId
        ? { success: true, requestId }
        : { success: false, error: "Trackseerr did not return a created request id." };
    } catch (error) {
      const err = error as Error;
      return { success: false, error: err.message };
    }
  }

  async getRequests(state?: string): Promise<Array<TrackseerrRequestRow>> {
    const params = state ? `?state=${state}` : "";
    const data = await this.request<
      | Array<TrackseerrRequestRow>
      | { requests: Array<TrackseerrRequestRow> }
    >(`/api/requests${params}`);

    if (Array.isArray(data)) return data;
    if (data && Array.isArray((data as { requests?: unknown }).requests)) {
      return (data as { requests: Array<TrackseerrRequestRow> }).requests;
    }
    return [];
  }

    async cancelRequest(id: number | string): Promise<{ success: boolean; error?: string }> {
      try {
        await this.request<{ status: string }>(`/api/requests/${encodeURIComponent(String(id))}`, {
          method: "DELETE"
        });
        return { success: true };
      } catch (error) {
        const err = error as Error;
        return { success: false, error: err.message };
      }
    }

  async importPlaylist(
    source: "spotify" | "deezer" | "youtubeMusic" | "lastfm" | "listenbrainz" | "csv" | "rss" | "text",
    identifier: string,
    userId: number
  ): Promise<{ success: boolean; imported?: number; skipped?: number; error?: string }> {
    try {
      const response = await this.request<{ success: boolean; imported: number; skipped: number }>(
        "/api/playlists/import",
        {
          method: "POST",
          body: JSON.stringify({ source, identifier, userId }),
        }
      );
      return { success: true, imported: response.imported, skipped: response.skipped };
    } catch (error) {
      const err = error as Error;
      return { success: false, error: err.message };
    }
  }

  async getMissingTracks(fmt: "json" | "csv" | "rss" | "text" = "json"): Promise<string | object> {
    const response = await fetch(`${this.baseUrl.replace(/\/$/, "")}/api/missing/${fmt}`, {
      headers: this.getHeaders(),
      signal: AbortSignal.timeout(5_000)
    });

    if (!response.ok) {
      throw new Error(`Trackseerr missing tracks error (${response.status})`);
    }

    if (fmt === "json") {
      return (await response.json()) as object;
    }
    return response.text();
  }

  async syncWebhook(payload: unknown): Promise<{ success: boolean }> {
    await this.request("/api/sync/webhook", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return { success: true };
  }

  async getQualityProfiles(): Promise<TrackseerrQualityProfile[]> {
    return this.request<TrackseerrQualityProfile[]>("/api/quality-profiles");
  }

  async getMetadataProfiles(): Promise<TrackseerrMetadataProfile[]> {
    return this.request<TrackseerrMetadataProfile[]>("/api/metadata-profiles");
  }

  async getRootFolders(): Promise<Array<{ id: number; path: string; accessible?: boolean }>> {
    return this.request<Array<{ id: number; path: string; accessible?: boolean }>>("/api/root-folders");
  }

  async getReleaseFilterRules(profileId?: number | null): Promise<TrackseerrReleaseFilterRules> {
    const effectiveProfileId = profileId && profileId > 0
      ? profileId
      : (await this.getEffectiveAddDefaults()).metadataProfileId;
    const profile = await this.getMetadataProfile(effectiveProfileId);
    if (!profile) {
      return { allowedPrimaryTypes: new Set(["album"]), allowedSecondaryTypes: new Set(["studio"]), allowedReleaseStatuses: new Set(["official"]) };
    }

    const allowedPrimaryTypes = new Set<string>(
      (profile.primaryAlbumTypes ?? [])
        .filter((entry) => entry.allowed)
        .map((entry) => normalizeText(entry.albumType?.name))
        .filter((entry): entry is string => Boolean(entry))
    );
    const allowedSecondaryTypes = new Set<string>(
      (profile.secondaryAlbumTypes ?? [])
        .filter((entry) => entry.allowed)
        .map((entry) => normalizeText(entry.albumType?.name))
        .filter((entry): entry is string => Boolean(entry))
    );
    const allowedReleaseStatuses = new Set<string>(
      (profile.releaseStatuses ?? [])
        .filter((entry) => entry.allowed)
        .map((entry) => normalizeText(entry.releaseStatus?.name))
        .filter((entry): entry is string => Boolean(entry))
    );

    return {
      allowedPrimaryTypes: allowedPrimaryTypes.size > 0 ? allowedPrimaryTypes : new Set<string>(["album"]),
      allowedSecondaryTypes: allowedSecondaryTypes.size > 0 ? allowedSecondaryTypes : new Set<string>(["studio"]),
      allowedReleaseStatuses: allowedReleaseStatuses.size > 0 ? allowedReleaseStatuses : new Set<string>(["official"])
    };
  }
}
