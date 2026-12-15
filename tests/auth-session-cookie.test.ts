import { afterEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

let appUrl = "http://192.168.2.76:30000/";

vi.mock("@/lib/runtime/app-config", () => ({
  getEffectiveAppUrl: async () => appUrl
}));

vi.mock("@/lib/db/prisma", () => ({
  prisma: {}
}));

const loadSession = async () => {
  vi.resetModules();
  return import("../lib/auth/session");
};

const setCookieFor = async (
  headers: Record<string, string>,
  opts: { nodeEnv?: string; appUrlValue?: string; clear?: boolean } = {}
): Promise<string> => {
  vi.stubEnv("NODE_ENV", opts.nodeEnv ?? "production");
  appUrl = opts.appUrlValue ?? "http://192.168.2.76:30000/";
  const { attachSessionCookie, clearSessionCookie } = await loadSession();
  const response = NextResponse.json({ ok: true });
  const reader = new Headers(headers);
  if (opts.clear) {
    const cleared = await clearSessionCookie(response, reader);
    return cleared.headers.get("set-cookie") ?? "";
  }
  const attached = await attachSessionCookie(
    response,
    "test-token",
    new Date(Date.now() + 86_400_000),
    reader
  );
  return attached.headers.get("set-cookie") ?? "";
};

describe("session cookie Secure flag", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    appUrl = "http://192.168.2.76:30000/";
  });

  it("omits Secure on production plain-HTTP requests so the cookie survives", async () => {
    const cookie = await setCookieFor({});

    expect(cookie).toContain("melodarr_session=");
    expect(cookie).not.toContain("Secure");
  });

  it("marks the cookie Secure when x-forwarded-proto reports https", async () => {
    const cookie = await setCookieFor({ "x-forwarded-proto": "https" });

    expect(cookie).toContain("Secure");
  });

  it("marks the cookie Secure when the Forwarded header reports https", async () => {
    const cookie = await setCookieFor({ forwarded: "proto=https; host=melodarr.example.com" });

    expect(cookie).toContain("Secure");
  });

  it("falls back to the configured app URL scheme when no proxy headers exist", async () => {
    const secure = await setCookieFor({}, { appUrlValue: "https://melodarr.example.com/" });
    const insecure = await setCookieFor({}, { appUrlValue: "http://192.168.2.76:30000/" });

    expect(secure).toContain("Secure");
    expect(insecure).not.toContain("Secure");
  });

  it("never marks the cookie Secure in development", async () => {
    const cookie = await setCookieFor({ "x-forwarded-proto": "https" }, { nodeEnv: "development" });

    expect(cookie).not.toContain("Secure");
  });

  it("mirrors the request protocol when clearing the cookie on logout", async () => {
    const http = await setCookieFor({}, { clear: true });
    const https = await setCookieFor({ "x-forwarded-proto": "https" }, { clear: true });

    expect(http).not.toContain("Secure");
    expect(https).toContain("Secure");
  });
});