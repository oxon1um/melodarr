import { timingSafeEqual } from "crypto";
import { Role } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isAppInitialized } from "@/lib/app-state";
import { hashPassword } from "@/lib/auth/password";
import { attachSessionCookie, createSession } from "@/lib/auth/session";
import { env, isProduction } from "@/lib/env";
import { enforceRateLimit } from "@/lib/rate-limit/simple";
import { prisma } from "@/lib/db/prisma";
import { jsonError } from "@/lib/http";
import { validateMutationRequest } from "@/lib/http/mutation-guard";
import { getRuntimeSecret } from "@/lib/runtime/secret";

const setupSchema = z.object({
  username: z.string().min(3),
  password: z.string().min(8),
  setupToken: z.string().min(16).optional()
});

const tokensMatch = (left: string, right: string): boolean => {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
};

const getClientIp = (req: NextRequest): string => {
  // Only trust forwarding headers from a proxy we explicitly configured.
  // Otherwise a client could rotate X-Real-IP/X-Forwarded-For to evade rate limits.
  if (!env.trustedProxy) return "unknown";

  const forwarded = req.headers.get("x-forwarded-for");
  const ip = forwarded?.split(",")[0]?.trim();
  if (ip) return ip;

  return req.headers.get("x-real-ip")?.trim() || "unknown";
};

export async function POST(req: NextRequest) {
  try {
    const blocked = await validateMutationRequest(req);
    if (blocked) return blocked;

    const clientIp = getClientIp(req);
    const limit = await enforceRateLimit(`setup:ip:${clientIp}`, {
      max: 10,
      windowSec: 900
    });
    if (!limit.allowed) {
      const response = jsonError("Too many setup attempts. Try again later.", 429);
      response.headers.set("Retry-After", String(limit.retryAfterSec));
      return response;
    }

    const payload = setupSchema.parse(await req.json());

    const expectedToken = env.setupToken?.trim();
    if (expectedToken && expectedToken.length < 16) {
      return jsonError("Setup token must be at least 16 characters", 503);
    }

    if (expectedToken) {
      if (!payload.setupToken || !tokensMatch(payload.setupToken.trim(), expectedToken)) {
        return jsonError("Invalid setup token", 403);
      }
    } else if (isProduction) {
      return jsonError("Setup token is not configured", 503);
    }

    const initialized = await isAppInitialized();
    if (initialized) {
      return jsonError("Setup has already been completed", 409);
    }

    const passwordHash = await hashPassword(payload.password);
    await getRuntimeSecret();

    const user = await prisma.$transaction(async (tx) => {
      // Serialize concurrent setup attempts so two requests cannot both see
      // zero users and create the first administrator.
      await tx.$executeRawUnsafe('LOCK TABLE "User" IN EXCLUSIVE MODE');
      const existingUsers = await tx.user.count();
      if (existingUsers > 0) {
        throw new Error("Setup has already been completed");
      }

      return tx.user.create({
        data: {
          username: payload.username,
          passwordHash,
          role: Role.ADMIN
        }
      });
    });

    const session = await createSession(user.id);
    const response = NextResponse.json({ ok: true });
    return await attachSessionCookie(response, session.token, session.expiresAt, req.headers);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return jsonError(error.issues[0]?.message ?? "Invalid setup payload", 400);
    }

    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: string }).code === "P2002"
    ) {
      return jsonError("Username is already in use", 409);
    }

    if (error instanceof Error && error.message === "Setup has already been completed") {
      return jsonError(error.message, 409);
    }

    console.error("Setup failed:", error);
    return jsonError("Setup failed", 500);
  }
}
