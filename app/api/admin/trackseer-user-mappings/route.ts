import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { jsonError, jsonOk } from "@/lib/http";
import { validateMutationRequest } from "@/lib/http/mutation-guard";
import {
  linkTrackseerUser,
  unlinkTrackseerUser,
  TrackseerUserMappingError,
  type MappingClient
} from "@/lib/trackseer/user-mapping";

const linkSchema = z.object({
  userId: z.string().min(1),
  trackseerUserId: z.number().int().positive(),
  trackseerUsername: z.string().min(1).optional()
});

const unlinkSchema = z.object({
  userId: z.string().min(1)
});

const client = prisma as unknown as MappingClient;

const toErrorResponse = (error: unknown, fallback: string) => {
  if (error instanceof TrackseerUserMappingError) {
    return jsonError(error.message, error.status);
  }
  if (error instanceof z.ZodError) {
    return jsonError(error.issues[0]?.message ?? "Invalid payload", 400);
  }
  const status = (error as { status?: number }).status ?? 500;
  return jsonError(error instanceof Error ? error.message : fallback, status);
};

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);

    const users = await prisma.user.findMany({
      select: {
        id: true,
        username: true,
        role: true,
        trackseerMapping: {
          select: {
            id: true,
            trackseerUserId: true,
            trackseerUsername: true,
            linkedAt: true,
            linkedBy: true
          }
        }
      },
      orderBy: { username: "asc" }
    });

    return jsonOk({ users });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    return jsonError(
      error instanceof Error ? error.message : "Failed to load Trackseerr mappings",
      status
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const blocked = await validateMutationRequest(req);
    if (blocked) return blocked;

    const admin = await requireAdmin(req);
    const payload = linkSchema.parse(await req.json());

    const mapping = await linkTrackseerUser(client, {
      userId: payload.userId,
      trackseerUserId: payload.trackseerUserId,
      trackseerUsername: payload.trackseerUsername ?? null,
      linkedBy: admin.id
    });

    return jsonOk({ mapping });
  } catch (error) {
    return toErrorResponse(error, "Failed to link Trackseerr account");
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const blocked = await validateMutationRequest(req);
    if (blocked) return blocked;

    await requireAdmin(req);
    const payload = unlinkSchema.parse(await req.json());

    await unlinkTrackseerUser(client, payload.userId);
    return jsonOk({ ok: true });
  } catch (error) {
    return toErrorResponse(error, "Failed to unlink Trackseerr account");
  }
}