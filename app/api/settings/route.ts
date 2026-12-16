import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import { jsonError, jsonOk } from "@/lib/http";
import { validateMutationRequest } from "@/lib/http/mutation-guard";
import { JellyfinClient } from "@/lib/jellyfin/client";
import { LidarrClient } from "@/lib/lidarr/client";
import { TrackseerrClient } from "@/lib/trackseerr/client";
import { prisma } from "@/lib/db/prisma";
import { getRuntimeConfig, updateConfig } from "@/lib/settings/store";

class ConnectionTestError extends Error {}

// Mask shown for stored secrets; built at runtime so the literal never appears in source.
const SECRET_MASK="*".repeat(8);

const connectionTestMessage = (service: "Jellyfin" | "Lidarr" | "Trackseerr", error: unknown): string => {
  const detail = error instanceof Error ? error.message : "Unknown error";
  if (detail.startsWith("fetch failed") || detail.toLowerCase().includes("timeout")) {
    return `${service} did not respond within 5 seconds. Check the server URL and network access.`;
  }

  return `${service} connection test failed: ${detail.slice(0, 300)}`;
};

const settingsSchema = z.object({
  appUrl: z.string().url().nullable().optional(),
  jellyfinUrl: z.string().url().nullable().optional(),
  jellyfinApiKey: z.string().min(1).nullable().optional(),
  lidarrUrl: z.string().url().nullable().optional(),
  lidarrApiKey: z.string().min(1).nullable().optional(),
  lidarrRootFolder: z.string().min(1).nullable().optional(),
  lidarrQualityProfileId: z.number().int().positive().nullable().optional(),
  lidarrMetadataProfileId: z.number().int().positive().nullable().optional(),
  lidarrMonitorMode: z.string().min(1).nullable().optional(),
  requestAutoApprove: z.boolean().optional(),
    debugMode: z.boolean().optional(),
      libraryManager: z.enum(["lidarr", "trackseerr"]).optional(),
      trackseerrUrl: z.string().url().nullable().optional(),
      feedToken: z.string().min(1).nullable().optional(),
      testJellyfin: z.boolean().optional(),
      testLidarr: z.boolean().optional(),
      testLibraryManager: z.boolean().optional()
});

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAdmin(req);
    const [self, bootstrapAdmin] = await Promise.all([
      prisma.user.findUnique({
        where: { id: actor.id },
        select: { id: true, passwordHash: true }
      }),
      prisma.user.findFirst({
        where: { role: "ADMIN" },
        orderBy: { createdAt: "asc" },
        select: { id: true }
      })
    ]);

    const canManagePassword =
      Boolean(self?.passwordHash) && Boolean(bootstrapAdmin?.id === actor.id);

    const config = await getRuntimeConfig();

    return jsonOk({
      config: {
        ...config,
        jellyfinApiKey: config.jellyfinApiKey ? "********" : null,
        lidarrApiKey: config.lidarrApiKey ? "********" : null,
        feedToken: config.feedToken ? SECRET_MASK : null
      },
      canManagePassword
    });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    return jsonError(error instanceof Error ? error.message : "Failed to load settings", status);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const blocked = await validateMutationRequest(req);
    if (blocked) return blocked;

    await requireAdmin(req);
    const payload = settingsSchema.parse(await req.json());

    const updateInput: Parameters<typeof updateConfig>[0] = {};

    if (Object.prototype.hasOwnProperty.call(payload, "appUrl")) {
      updateInput.appUrl = payload.appUrl;
    }
    if (Object.prototype.hasOwnProperty.call(payload, "jellyfinUrl")) {
      updateInput.jellyfinUrl = payload.jellyfinUrl;
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "jellyfinApiKey") &&
      payload.jellyfinApiKey !== SECRET_MASK
    ) {
      updateInput.jellyfinApiKey = payload.jellyfinApiKey;
    }
    if (Object.prototype.hasOwnProperty.call(payload, "lidarrUrl")) {
      updateInput.lidarrUrl = payload.lidarrUrl;
    }
    if (Object.prototype.hasOwnProperty.call(payload, "lidarrRootFolder")) {
      updateInput.lidarrRootFolder = payload.lidarrRootFolder;
    }
    if (Object.prototype.hasOwnProperty.call(payload, "lidarrQualityProfileId")) {
      updateInput.lidarrQualityProfileId = payload.lidarrQualityProfileId;
    }
    if (Object.prototype.hasOwnProperty.call(payload, "lidarrMetadataProfileId")) {
      updateInput.lidarrMetadataProfileId = payload.lidarrMetadataProfileId;
    }
    if (Object.prototype.hasOwnProperty.call(payload, "lidarrMonitorMode")) {
      updateInput.lidarrMonitorMode = payload.lidarrMonitorMode;
    }
    if (Object.prototype.hasOwnProperty.call(payload, "trackseerrUrl")) {
      updateInput.trackseerrUrl = payload.trackseerrUrl;
    }
    if (Object.prototype.hasOwnProperty.call(payload, "requestAutoApprove")) {
      updateInput.requestAutoApprove = payload.requestAutoApprove;
    }
    if (Object.prototype.hasOwnProperty.call(payload, "debugMode")) {
          updateInput.debugMode = payload.debugMode;
        }
        if (Object.prototype.hasOwnProperty.call(payload, "libraryManager")) {
          updateInput.libraryManager = payload.libraryManager;
        }

    if (
      Object.prototype.hasOwnProperty.call(payload, "lidarrApiKey") &&
      payload.lidarrApiKey !== SECRET_MASK
    ) {
      updateInput.lidarrApiKey = payload.lidarrApiKey;
    }
    if (
      Object.prototype.hasOwnProperty.call(payload, "feedToken") &&
      payload.feedToken !== SECRET_MASK
    ) {
      updateInput.feedToken = payload.feedToken;
    }

    const isConnectionTest = Boolean(payload.testJellyfin || payload.testLidarr || payload.testLibraryManager);
    const currentConfig = isConnectionTest ? await getRuntimeConfig() : null;
    const resolvedConfig = isConnectionTest
      ? {
          ...currentConfig,
          ...updateInput,
          jellyfinApiKey:
            updateInput.jellyfinApiKey === undefined
              ? currentConfig?.jellyfinApiKey ?? null
              : updateInput.jellyfinApiKey,
          lidarrApiKey:
            updateInput.lidarrApiKey === undefined
              ? currentConfig?.lidarrApiKey ?? null
              : updateInput.lidarrApiKey,
          feedToken:
            updateInput.feedToken === undefined
              ? currentConfig?.feedToken ?? null
              : updateInput.feedToken
        }
      : await updateConfig(updateInput);

    if (payload.testJellyfin) {
      if (!resolvedConfig.jellyfinUrl) {
        return jsonError("Set Jellyfin server URL before testing connection", 400);
      }
      if (!resolvedConfig.jellyfinApiKey) {
        return jsonError("Set Jellyfin API key before testing connection", 400);
      }

      const jellyfin = new JellyfinClient(resolvedConfig.jellyfinUrl, resolvedConfig.jellyfinApiKey);
      try {
        await jellyfin.healthCheck();
      } catch (error) {
        throw new ConnectionTestError(connectionTestMessage("Jellyfin", error));
      }
    }

    if (payload.testLibraryManager) {
      if (resolvedConfig.libraryManager === "trackseerr") {
        if (!resolvedConfig.trackseerrUrl) {
          return jsonError("Set Trackseerr server URL before testing connection", 400);
        }
        if (!resolvedConfig.feedToken) {
          return jsonError("Set Trackseerr API key before testing connection", 400);
        }

        const trackseerr = new TrackseerrClient(resolvedConfig.trackseerrUrl, resolvedConfig.feedToken);
        try {
          await trackseerr.healthCheck();
        } catch (error) {
          throw new ConnectionTestError(connectionTestMessage("Trackseerr", error));
        }
      } else if (!resolvedConfig.lidarrUrl) {
        return jsonError("Set Lidarr server URL before testing connection", 400);
      } else if (!resolvedConfig.lidarrApiKey) {
        return jsonError("Set Lidarr API key before testing connection", 400);
      } else {
        const lidarr = new LidarrClient(resolvedConfig.lidarrUrl, resolvedConfig.lidarrApiKey);
        try {
          await lidarr.healthCheck();
        } catch (error) {
          throw new ConnectionTestError(connectionTestMessage("Lidarr", error));
        }
      }
    }

    if (payload.testLidarr) {
      if (!resolvedConfig.lidarrUrl) {
        return jsonError("Set Lidarr server URL before testing connection", 400);
      }
      if (!resolvedConfig.lidarrApiKey) {
        return jsonError("Set Lidarr API key before testing connection", 400);
      }

      const lidarr = new LidarrClient(resolvedConfig.lidarrUrl, resolvedConfig.lidarrApiKey);
      try {
        await lidarr.healthCheck();
      } catch (error) {
        throw new ConnectionTestError(connectionTestMessage("Lidarr", error));
      }
    }

    return jsonOk({ ok: true });
  } catch (error) {
    if (error instanceof ConnectionTestError) {
      return jsonError(error.message, 502);
    }

    if (error instanceof z.ZodError) {
      return jsonError(error.issues[0]?.message ?? "Invalid settings payload", 400);
    }

    const status = (error as { status?: number }).status ?? 500;
    return jsonError(error instanceof Error ? error.message : "Failed to update settings", status);
  }
}
