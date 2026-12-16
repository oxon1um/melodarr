import { AppConfig } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { decryptText, encryptText } from "@/lib/crypto/secrets";
import { env } from "@/lib/env";
import { ensureAppConfig } from "@/lib/runtime/app-config";

export type RuntimeConfig = {
  appUrl: string;
  jellyfinUrl: string | null;
  jellyfinApiKey: string | null;
  lidarrUrl: string | null;
  lidarrApiKey: string | null;
  lidarrRootFolder: string | null;
  lidarrQualityProfileId: number | null;
  lidarrMetadataProfileId: number | null;
  lidarrMonitorMode: string;
  requestAutoApprove: boolean;
  debugMode: boolean;
  trackseerrUrl: string | null;
    feedToken: string | null;
    libraryManager: string;
  };

const defaultRuntimeConfig: RuntimeConfig = {
  appUrl: env.appUrl?.trim() || "http://localhost:3000",
  jellyfinUrl: env.jellyfinUrl ?? null,
  jellyfinApiKey: env.jellyfinApiKey ?? null,
  lidarrUrl: env.lidarrUrl ?? null,
  lidarrApiKey: env.lidarrApiKey ?? null,
  lidarrRootFolder: env.lidarrRootFolder ?? null,
  lidarrQualityProfileId: env.lidarrQualityProfileId ?? null,
  lidarrMetadataProfileId: env.lidarrMetadataProfileId ?? null,
  lidarrMonitorMode: env.lidarrMonitorMode ?? "all",
  requestAutoApprove: env.requestAutoApprove ?? true,
  debugMode: false,
  trackseerrUrl: env.trackseerrUrl ?? null,
    feedToken: env.feedToken ?? null,
    libraryManager: env.libraryManager ?? "lidarr"
  };

const fromAppConfig = async (config: AppConfig): Promise<RuntimeConfig> => {
  const [jellyfinApiKey, lidarrApiKey, feedToken] = await Promise.all([
    config.jellyfinApiKeyEncrypted
      ? decryptText(config.jellyfinApiKeyEncrypted)
      : Promise.resolve(null),
    config.lidarrApiKeyEncrypted
      ? decryptText(config.lidarrApiKeyEncrypted)
      : Promise.resolve(null),
    config.feedTokenEncrypted
      ? decryptText(config.feedTokenEncrypted)
      : Promise.resolve(null)
  ]);

  return {
    appUrl: config.appUrl?.trim() || env.appUrl?.trim() || "http://localhost:3000",
    jellyfinUrl: config.jellyfinUrl,
    jellyfinApiKey,
    lidarrUrl: config.lidarrUrl,
    lidarrApiKey,
    lidarrRootFolder: config.lidarrRootFolder,
    lidarrQualityProfileId: config.lidarrQualityProfileId,
    lidarrMetadataProfileId: config.lidarrMetadataProfileId,
    lidarrMonitorMode: config.lidarrMonitorMode ?? "all",
    requestAutoApprove: config.requestAutoApprove,
    debugMode: config.debugMode ?? false,
    trackseerrUrl: config.trackseerrUrl,
        feedToken,
        libraryManager: config.libraryManager ?? "lidarr"
      };
};

const RUNTIME_CONFIG_CACHE_TTL_MS = 10_000;

type CachedRuntimeConfig = {
  value: RuntimeConfig;
  expiresAt: number;
};

let cachedRuntimeConfig: CachedRuntimeConfig | null = null;
let pendingRuntimeConfig: Promise<RuntimeConfig> | null = null;

export const invalidateRuntimeConfigCache = (): void => {
  cachedRuntimeConfig = null;
  pendingRuntimeConfig = null;
};

const loadRuntimeConfig = async (): Promise<RuntimeConfig> => {
  const persisted = await prisma.appConfig.findUnique({ where: { id: 1 } });
  const base = persisted ? await fromAppConfig(persisted) : defaultRuntimeConfig;

  return {
    appUrl: base.appUrl,
    jellyfinUrl: env.jellyfinUrl ?? base.jellyfinUrl,
    jellyfinApiKey: env.jellyfinApiKey ?? base.jellyfinApiKey,
    lidarrUrl: env.lidarrUrl ?? base.lidarrUrl,
    lidarrApiKey: env.lidarrApiKey ?? base.lidarrApiKey,
    lidarrRootFolder: env.lidarrRootFolder ?? base.lidarrRootFolder,
    lidarrQualityProfileId: env.lidarrQualityProfileId ?? base.lidarrQualityProfileId,
    lidarrMetadataProfileId: env.lidarrMetadataProfileId ?? base.lidarrMetadataProfileId,
    lidarrMonitorMode: env.lidarrMonitorMode ?? base.lidarrMonitorMode,
    requestAutoApprove: env.requestAutoApprove ?? base.requestAutoApprove,
    debugMode: base.debugMode,
    // Trackseerr settings are managed from the settings UI, so the persisted
    // value wins and env vars are initial fallbacks only.
    trackseerrUrl: base.trackseerrUrl ?? env.trackseerrUrl ?? null,
        feedToken: base.feedToken ?? env.feedToken ?? null,
        libraryManager: persisted?.libraryManager ?? env.libraryManager ?? base.libraryManager
      };
};

export const getRuntimeConfig = async (): Promise<RuntimeConfig> => {
  const cached = cachedRuntimeConfig;
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  if (pendingRuntimeConfig) {
    return pendingRuntimeConfig;
  }

  pendingRuntimeConfig = loadRuntimeConfig()
    .then((value) => {
      cachedRuntimeConfig = {
        value,
        expiresAt: Date.now() + RUNTIME_CONFIG_CACHE_TTL_MS
      };
      return value;
    })
    .finally(() => {
      pendingRuntimeConfig = null;
    });

  return pendingRuntimeConfig;
};

export type UpdateConfigInput = {
  appUrl?: string | null;
  jellyfinUrl?: string | null;
  jellyfinApiKey?: string | null;
  lidarrUrl?: string | null;
  lidarrApiKey?: string | null;
  lidarrRootFolder?: string | null;
  lidarrQualityProfileId?: number | null;
  lidarrMetadataProfileId?: number | null;
  lidarrMonitorMode?: string | null;
  requestAutoApprove?: boolean;
  debugMode?: boolean;
  trackseerrUrl?: string | null;
    feedToken?: string | null;
    libraryManager?: string | null;
  };

export const updateConfig = async (input: UpdateConfigInput): Promise<RuntimeConfig> => {
  await ensureAppConfig();

  const updateData: Record<string, unknown> = {};

  if (Object.prototype.hasOwnProperty.call(input, "appUrl")) {
    updateData.appUrl = input.appUrl;
  }
  if (Object.prototype.hasOwnProperty.call(input, "jellyfinUrl")) {
    updateData.jellyfinUrl = input.jellyfinUrl;
  }
  if (Object.prototype.hasOwnProperty.call(input, "jellyfinApiKey")) {
    updateData.jellyfinApiKeyEncrypted = input.jellyfinApiKey
      ? await encryptText(input.jellyfinApiKey)
      : null;
  }
  if (Object.prototype.hasOwnProperty.call(input, "lidarrUrl")) {
    updateData.lidarrUrl = input.lidarrUrl;
  }
  if (Object.prototype.hasOwnProperty.call(input, "lidarrApiKey")) {
    updateData.lidarrApiKeyEncrypted = input.lidarrApiKey
      ? await encryptText(input.lidarrApiKey)
      : null;
  }
  if (Object.prototype.hasOwnProperty.call(input, "lidarrRootFolder")) {
    updateData.lidarrRootFolder = input.lidarrRootFolder;
  }
  if (Object.prototype.hasOwnProperty.call(input, "lidarrQualityProfileId")) {
    updateData.lidarrQualityProfileId = input.lidarrQualityProfileId;
  }
  if (Object.prototype.hasOwnProperty.call(input, "lidarrMetadataProfileId")) {
    updateData.lidarrMetadataProfileId = input.lidarrMetadataProfileId;
  }
  if (Object.prototype.hasOwnProperty.call(input, "lidarrMonitorMode")) {
    updateData.lidarrMonitorMode = input.lidarrMonitorMode;
  }
  if (Object.prototype.hasOwnProperty.call(input, "requestAutoApprove")) {
    updateData.requestAutoApprove = input.requestAutoApprove;
  }
  if (Object.prototype.hasOwnProperty.call(input, "debugMode")) {
    updateData.debugMode = input.debugMode;
  }
  if (Object.prototype.hasOwnProperty.call(input, "trackseerrUrl")) {
    updateData.trackseerrUrl = input.trackseerrUrl;
  }
  if (Object.prototype.hasOwnProperty.call(input, "feedToken")) {
      updateData.feedTokenEncrypted = input.feedToken
        ? await encryptText(input.feedToken)
        : null;
    }
    if (Object.prototype.hasOwnProperty.call(input, "libraryManager")) {
      updateData.libraryManager = input.libraryManager;
    }

  await prisma.appConfig.update({
    where: { id: 1 },
    data: updateData
  });

  invalidateRuntimeConfigCache();
  return getRuntimeConfig();
};
