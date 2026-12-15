import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

let trustedProxy = false;

vi.mock("@/lib/env", () => ({
  env: {
    get trustedProxy() {
      return trustedProxy;
    }
  },
  isProduction: false
}));

import { proxy } from "../proxy";

describe("runtime base path proxy", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("passes requests through when no base path is configured", () => {
    vi.stubEnv("BASE_PATH", "");

    const response = proxy(new NextRequest("https://example.com/discover"));

    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("rewrites prefixed requests to their internal path", () => {
    vi.stubEnv("BASE_PATH", "/melodarr");

    const response = proxy(new NextRequest("https://example.com/melodarr/discover?q=x"));

    expect(response.headers.get("x-middleware-rewrite")).toContain("/discover?q=x");
  });

  it("rewrites the bare prefix to the landing page", () => {
    vi.stubEnv("BASE_PATH", "/melodarr");

    const response = proxy(new NextRequest("https://example.com/melodarr"));

    expect(response.headers.get("x-middleware-rewrite")).toBe("https://example.com/discover");
    expect(response.status).toBe(200);
  });
});

describe("content security policy", () => {
  const cspOf = (request: NextRequest): string =>
    proxy(request).headers.get("content-security-policy") ?? "";

  beforeEach(() => {
    trustedProxy = false;
    vi.stubEnv("BASE_PATH", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps the hardened directives minus UIR on plain HTTP", () => {
    const csp = cspOf(new NextRequest("http://192.168.2.76:30000/discover"));

    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'nonce-");
    expect(csp).toContain("'strict-dynamic'");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it("ignores x-forwarded-proto when the proxy is not trusted", () => {
    const csp = cspOf(
      new NextRequest("http://192.168.2.76:30000/discover", {
        headers: { "x-forwarded-proto": "https" }
      })
    );

    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it("emits upgrade-insecure-requests when a trusted proxy reports HTTPS", () => {
    trustedProxy = true;

    const csp = cspOf(
      new NextRequest("https://melodarr.example.com/discover", {
        headers: { "x-forwarded-proto": "https" }
      })
    );

    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("omits upgrade-insecure-requests when a trusted proxy reports HTTP", () => {
    trustedProxy = true;

    const csp = cspOf(
      new NextRequest("http://melodarr.example.com/discover", {
        headers: { "x-forwarded-proto": "http" }
      })
    );

    expect(csp).not.toContain("upgrade-insecure-requests");
  });
});
