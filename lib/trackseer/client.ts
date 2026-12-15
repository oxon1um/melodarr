import { clearJsonCache, fromJsonCache, fromJsonCacheWithStale, invalidateJsonCacheNamespace } from "@/lib/cache/json-cache";
import { validateOutboundUrl } from "@/lib/http/outbound-url";
import { getCoverFallbackImages } from "@/lib/metadata/covers";

export type TrackseerImage = {
  coverType?: string;
  remoteUrl?: string;
  url?: string;
};

export type TrackseerArtistSearchResult = {
  artistName: string;
  foreignArtistId?: string;
  mbid?: string;
  overview?: string;
  status?: string;
  images?: TrackseerImage[];
};

export type TrackseerAlbumSearchResult = {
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
  images?: TrackseerImage[];
};

export type TrackseerSongSearchResult = {
  title: string;
  artistName: string;
  albumTitle?: string;
  foreignAlbumId?: string;
  foreignSongId?: string;
  foreignArtistId?: string;
  duration?: number;
  trackNumber?: number;
  images?: TrackseerImage[];
};

export type TrackseerDiscoverSearchResult = {
  artists: TrackseerArtistSearchResult[];
  albums: TrackseerAlbumSearchResult[];
  singles: TrackseerAlbumSearchResult[];
};

type TrackseerArtist = {
  id: number;
  artistName: string;
  foreignArtistId?: string;
  mbid?: string;
  overview?: string;
  status?: string;
  images?: TrackseerImage[];
  albumCount?: number;
};

type TrackseerArtistAlbum = {
  id: number;
  title: string;
  foreignAlbumId?: string;
  artistName?: string;
  foreignArtistId?: string;
  type?: string;
  releaseGroup?: "album" | "single";
  secondaryTypes?: string[];
  releaseStatuses?: string[];
  artistId?: number;
  monitored?: boolean;
  releaseDate?: string;
  images?: TrackseerImage[];
  statistics?: {
    trackFileCount?: number;
    trackCount?: number;
    totalTrackCount?: number;
    percentOfTracks?: number;
  };
  artist?: {
    artistName?: string;
    foreignArtistId?: string;
  };
};

type TrackseerAlbum = {
  id: number;
  title: string;
  foreignAlbumId?: string;
  artistId?: number;
  monitored?: boolean;
  albumType?: string;
  releaseDate?: string;
  added?: string;
  images?: TrackseerImage[];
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

type TrackseerSong = {
  id: number;
  title: string;
  foreignTrackId?: string;
  foreignAlbumId?: string;
  foreignArtistId?: string;
  duration?: number;
  trackNumber?: number;
  trackName?: string;
  durationMs?: number;
  discNumber?: number;
  artistName?: string;
  images?: TrackseerImage[];
  artist?: {
    artistName?: string;
    foreignArtistId?: string;
  };
  album?: {
    id: number;
    title: string;
    foreignAlbumId?: string;
    artistId?: number;
    artistName?: string;
    foreignArtistId?: string;
    releaseDate?: string;
    secondaryTypes?: string[];
    releaseStatuses?: string[];
    type?: string;
    images?: TrackseerImage[];
  };
};

type TrackseerQualityProfile = {
  id: number;
  name?: string;
};

type TrackseerMetadataProfile = {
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

type TrackseerReleaseFilterRules = {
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

const normalizeImages = (value: unknown): TrackseerImage[] | undefined => {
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

const hasUsableImage = (image: TrackseerImage | undefined): boolean =>
  Boolean(
    image &&
      ((typeof image.remoteUrl === "string" && image.remoteUrl.trim().length > 0) ||
        (typeof image.url === "string" && image.url.trim().length > 0))
  );

const hasUsableImageSet = (images?: TrackseerImage[]): boolean =>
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

const firstImageSet = (...values: Array<TrackseerImage[] | undefined>): TrackseerImage[] | undefined =>
  values.find((images) => Array.isArray(images) && images.some((img) => hasUsableImage(img)));

const firstNonEmptyArray = (...values: Array<string[] | undefined>): string[] | undefined =>
  values.find((items) => Array.isArray(items) && items.length > 0);

const firstPositiveNumber = (...values: Array<number | undefined>): number | undefined =>
  values.find((value) => typeof value === "number" && value > 0);

const DEFAULT_RELEASE_FILTER_RULES = (): TrackseerReleaseFilterRules => ({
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
  rules: TrackseerReleaseFilterRules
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

export class TrackseerClient {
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
      throw new Error(`Trackseer base URL points to an unsafe host: ${baseUrl}`);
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
    return TrackseerClient.fromCache(this.getCacheNamespace(), scope, ttlMs, loader);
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
    return `trackseer:${this.baseUrl.replace(/\/$/, "")}`;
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
      const error = new Error(`Trackseer API error (${response.status}): ${text}`);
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
      const error = new Error(`Trackseer API error (${response.status}): ${text}`);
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

  private withTransformedImages<T extends { images?: TrackseerImage[] }>(value: T): T {
    return {
      ...value,
      images: this.transformImages(value.images)
    };
  }

  private transformImages(images: TrackseerImage[] | undefined): TrackseerImage[] | undefined {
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

  async searchArtists(term: string): Promise<TrackseerArtistSearchResult[]> {
    const encoded = encodeURIComponent(term);
    const results = await this.request<TrackseerArtistSearchResult[]>(`/api/search/artist?q=${encoded}`);
    const normalizedTerm = normalizeText(term);
    const sorted = [...results].sort((left, right) => {
      const leftName = normalizeText(left.artistName);
      const rightName = normalizeText(right.artistName);
      const leftExact = leftName === normalizedTerm ? 1 : 0;
      const rightExact = rightName === normalizedTerm ? 1 : 0;
      if (leftExact !== rightExact) {
        return rightExact - leftExact;
      }

      const leftPrefix = leftName?.startsWith(normalizedTerm ?? "") ? 1 : 0;
      const rightPrefix = rightName?.startsWith(normalizedTerm ?? "") ? 1 : 0;
      if (leftPrefix !== rightPrefix) {
        return rightPrefix - leftPrefix;
      }

      return (left.artistName ?? "").localeCompare(right.artistName ?? "");
    });

    return results.map((artist) => this.withTransformedImages(artist));
  }

  async searchAlbums(term: string): Promise<TrackseerAlbumSearchResult[]> {
    const encoded = encodeURIComponent(term);
    const results = await this.request<TrackseerAlbumSearchResult[]>(`/api/search/album?q=${encoded}`);
    const normalizedTerm = normalizeText(term);
    const sorted = [...results].sort((left, right) => {
      const leftTitle = normalizeText(left.title);
      const rightTitle = normalizeText(right.title);
      const leftExact = leftTitle === normalizedTerm ? 1 : 0;
      const rightExact = rightTitle === normalizedTerm ? 1 : 0;
      if (leftExact !== rightExact) {
        return rightExact - leftExact;
      }

      const leftPrefix = leftTitle?.startsWith(normalizedTerm ?? "") ? 1 : 0;
      const rightPrefix = rightTitle?.startsWith(normalizedTerm ?? "") ? 1 : 0;
      if (leftPrefix !== rightPrefix) {
        return rightPrefix - leftPrefix;
      }

      return (left.title ?? "").localeCompare(right.title ?? "");
    });

    return results.map((album) => this.withTransformedImages(album));
  }

  async searchTracks(term: string): Promise<TrackseerSongSearchResult[]> {
    const encoded = encodeURIComponent(term);
    const results = await this.request<TrackseerSongSearchResult[]>(`/api/search/track?q=${encoded}`);
    const normalizedTerm = normalizeText(term);
    const sorted = [...results].sort((left, right) => {
      const leftTitle = normalizeText(left.title);
      const rightTitle = normalizeText(right.title);
      const leftExact = leftTitle === normalizeText(term) ? 1 : 0;
      const rightExact = rightTitle === normalizeText(term) ? 1 : 0;
      if (leftExact !== rightExact) {
        return rightExact - leftExact;
      }

      const leftPrefix = leftTitle?.startsWith(normalizedTerm ?? "") ? 1 : 0;
      const rightPrefix = rightTitle?.startsWith(normalizedTerm ?? "") ? 1 : 0;
      if (leftPrefix !== rightPrefix) {
        return rightPrefix - leftPrefix;
      }

      return (left.title ?? "").localeCompare(right.title ?? "");
    });

    return results.map((track) => this.withTransformedImages(track));
  }

  async getArtist(id: number): Promise<TrackseerArtist | null> {
    const artist = await this.request<TrackseerArtist>(`/api/library/artist/${id}`);
    return artist ? this.withTransformedImages(artist) : null;
  }

  async getAlbum(id: number): Promise<TrackseerAlbum | null> {
    const album = await this.request<TrackseerAlbum>(`/api/library/album/${id}`);
    return album ? this.withTransformedImages(album) : null;
  }

  async getTrack(id: number): Promise<TrackseerSong | null> {
    const track = await this.request<TrackseerSong>(`/api/library/track/${id}`);
    return track ? this.withTransformedImages(track) : null;
  }

  async getAlbumByForeignId(foreignAlbumId: string): Promise<TrackseerAlbum | null> {
    const album = await this.request<TrackseerAlbum>(`/api/library/album/foreign/${foreignAlbumId}`);
    return album ? this.withTransformedImages(album) : null;
  }

  async getArtistByForeignId(foreignArtistId: string): Promise<TrackseerArtist | null> {
    const artist = await this.request<TrackseerArtist>(`/api/library/artist/foreign/${foreignArtistId}`);
    return artist ? this.withTransformedImages(artist) : null;
  }

  async getAlbumTracks(albumId: number): Promise<TrackseerSong[]> {
    const tracks = await this.request<TrackseerSong[]>(`/api/library/album/${albumId}/tracks`);
    return tracks.map((track) => this.withTransformedImages(track));
  }

  async getAllAlbums(): Promise<TrackseerAlbum[]> {
    return this.fromCache(
      "all-albums",
      TrackseerClient.libraryCacheTtlMs,
      async () => {
        const albums = await this.request<TrackseerAlbum[]>("/api/library/albums");
        return albums.map((album) => this.withTransformedImages(album));
      }
    );
  }

  async getAllArtists(): Promise<TrackseerArtist[]> {
    return this.fromCache(
      "all-artists",
      TrackseerClient.libraryCacheTtlMs,
      async () => {
        const artists = await this.request<TrackseerArtist[]>("/api/library/artists");
        return artists.map((artist) => this.withTransformedImages(artist));
      }
    );
  }

  async getAlbumByForeignIdWithArtist(foreignAlbumId: string, artistName?: string): Promise<TrackseerAlbum | null> {
    const encoded = encodeURIComponent(foreignAlbumId);
    const album = await this.request<TrackseerAlbum | null>(`/api/library/album/foreign/${encoded}`);
    return album ? this.withTransformedImages(album) : null;
  }

  async createRequest(
    type: "track" | "album" | "discography",
    ids: number[],
    userId: number
  ): Promise<{ success: boolean; requestId?: number; error?: string }> {
    try {
      const response = await this.request<{ success: boolean; requestId?: number }>("/api/requests", {
        method: "POST",
        body: JSON.stringify({ type, ids, userId }),
      });
      return { success: true, requestId: response.requestId };
    } catch (error) {
      const err = error as Error;
      return { success: false, error: err.message };
    }
  }

  async getRequests(state?: string): Promise<Array<{
        id: number;
        type: string;
        status: string;
        albumId?: number;
        albumTitle?: string;
        artistName?: string;
        createdAt: string;
      }>> {
        const params = state ? `?state=${state}` : "";
        const data = await this.request<
          | Array<{
              id: number;
              type: string;
              status: string;
              albumId?: number;
              albumTitle?: string;
              artistName?: string;
              createdAt: string;
            }>
          | { requests: Array<{
              id: number;
              type: string;
              status: string;
              albumId?: number;
              albumTitle?: string;
              artistName?: string;
              createdAt: string;
            }> }
        >(`/api/requests${params}`);

        if (Array.isArray(data)) return data;
        if (data && Array.isArray((data as { requests?: unknown }).requests)) {
          return (data as { requests: Array<any> }).requests;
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
      throw new Error(`Trackseer missing tracks error (${response.status})`);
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

  async getQualityProfiles(): Promise<TrackseerQualityProfile[]> {
    return this.request<TrackseerQualityProfile[]>("/api/quality-profiles");
  }

  async getMetadataProfiles(): Promise<TrackseerMetadataProfile[]> {
    return this.request<TrackseerMetadataProfile[]>("/api/metadata-profiles");
  }

  async getRootFolders(): Promise<Array<{ id: number; path: string; accessible?: boolean }>> {
    return this.request<Array<{ id: number; path: string; accessible?: boolean }>>("/api/root-folders");
  }

  async getReleaseFilterRules(profileId?: number | null): Promise<TrackseerReleaseFilterRules> {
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

export const createTrackseerClient = (): TrackseerClient => {
  const baseUrl = process.env.TRACKSEER_URL || "http://trackseer:5250";
  const feedToken = process.env.FEED_TOKEN;
  return new TrackseerClient(baseUrl, feedToken);
};

export const createLidarrClient = (): any => {
  const { LidarrClient } = require("@/lib/lidarr/client");
  const baseUrl = process.env.LIDARR_URL || "http://lidarr:8686";
  const apiKey = process.env.LIDARR_API_KEY;
  return new LidarrClient(baseUrl, apiKey);
};

export const createRequestClient = (): any => {
  const useTrackseer = process.env.MELODARR_REQUEST_BACKEND === "trackseer";
  if (useTrackseer) {
    return createTrackseerClient();
  }
  return createLidarrClient();
};
