import { randomUUID } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { getBasePath } from "@/lib/navigation/base-path";

// `upgrade-insecure-requests` rewrites every subresource URL to HTTPS. On a
// plain-HTTP deployment (direct `next start`, e.g. the LAN URL) that turns
// every asset and fetch into an SSL error and leaves the page unstyled and
// un-hydrated. Emit it only when an upstream proxy reports the request
// arrived over HTTPS; forwarded headers are trusted only when TRUSTED_PROXY
// is enabled, matching the mutation-guard trust model.
const requestIsSecure = (request: NextRequest): boolean => {
  if (!env.trustedProxy) {
    return false;
  }
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  return forwardedProto === "https";
};

const buildContentSecurityPolicy = (nonce: string, upgradeInsecure: boolean): string =>
  [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    `style-src 'self' 'nonce-${nonce}' 'unsafe-inline'`,
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(upgradeInsecure ? ["upgrade-insecure-requests"] : [])
  ].join("; ");

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(randomUUID()).toString("base64");
  const contentSecurityPolicy = buildContentSecurityPolicy(nonce, requestIsSecure(request));

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", contentSecurityPolicy);

  const basePath = getBasePath();
  const { pathname } = request.nextUrl;

  if (basePath && (pathname === basePath || pathname.startsWith(`${basePath}/`))) {
    const url = request.nextUrl.clone();
    url.pathname = pathname === basePath ? "/discover" : pathname.slice(basePath.length) || "/discover";
    const response = NextResponse.rewrite(url, { request: { headers: requestHeaders } });
    response.headers.set("Content-Security-Policy", contentSecurityPolicy);
    return response;
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", contentSecurityPolicy);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png).*)"]
};
