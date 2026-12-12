# Security Audit — melodarr

**Repo:** `./security-fixes/melodarr` (Next.js 16 App Router, Prisma/PostgreSQL, Redis, Docker)
**Branch:** `security/fixes`
**Audited:** server-side API routes, auth/session/crypto/settings libs, HTTP middleware/guards, image proxy, Docker Compose, Dockerfile, Prisma schema, tests

---

## Executive summary

melodarr is a self-hosted music discovery / Lidarr request app. The codebase shows genuine security effort: CSRF origin validation, scoped rate limiting, scrypt password hashing, signed image URLs, AES-256-GCM encryption of third-party API keys, SSH-style `no-new-privileges`/`cap_drop ALL` container hardening, and `.env` kept out of version control.

The most important defect is architectural: **the nonce-based Content-Security-Policy in `proxy.ts` is never delivered** because there is no `middleware.ts` and `proxy.ts` is never imported. Pages are served without CSP. Several secondary issues relate to encryption key management, rate-limit scope when not behind a trusted proxy, and missing audit logging.

---

## Strengths (defenses in place)

| Area | What's done well |
|------|------------------|
| CSRF | `validateMutationRequest` validates `Origin` + `sec-fetch-site`; forwarded headers only honored when `TRUSTED_PROXY=true`. |
| Headers | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, HSTS, COOP, CORP, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` locking camera/mic/geolocation; `poweredByHeader: false`. |
| Sessions | Cookie `httpOnly`, `sameSite: lax`, 14-day TTL; token stored as SHA-256 hash; `deleteSessionToken` on logout/password change. |
| Passwords | `scrypt` (64-byte key, 16-byte salt), `timingSafeEqual` comparison, min length 8, change requires current password + bootstrap-admin ownership. |
| Rate limiting | Login: pre-parse per IP, per-username, global, per-IP. Setup: per-IP. Search: per-user. Redis-backed with in-memory fallback. |
| Setup race safety | `LOCK TABLE "User" IN EXCLUSIVE MODE` inside a transaction prevents two concurrent setups from both creating the admin. Setup token required in production. |
| Secrets at rest | Jellyfin/Lidarr API keys encrypted with AES-256-GCM; `SESSION_SECRET` from env is never persisted; dev-only runtime-secret generation refuses to overwrite when encrypted keys exist. |
| Image proxy | Signed HMAC-SHA256 URLs with expiry; per-hop redirect validation; private-IP (RFC1918 / loopback / link-local / IPv6 unique-local) blocklist unless origin matches configured Lidarr/Jellyfin; SVG rejected; `X-Emby-Token`/`X-Api-Key` injected only for matching configured origins. |
| Container | `no-new-privileges:true`, `cap_drop: ALL`, `USER node`, app bound to `127.0.0.1` by default, `apk upgrade` of openssl/musl/zlib, non-root runtime image. |
| Dependency hygiene | `.env` gitignored; `.env.example` template; `SESSION_SECRET`/`SETUP_TOKEN` required at runtime (`:?` fail-fast in compose). |

---

## Findings

### CRITICAL

#### C1. Content-Security-Policy is never delivered (no middleware wired)

`proxy.ts` builds a nonce-based `Content-Security-Policy` (`default-src 'self'`, `script-src 'self' 'nonce-…' 'strict-dynamic'`, `frame-ancestors 'none'`, etc.) and sets an `x-nonce` request header. However:

- There is **no `middleware.ts`** at the repo root.
- `proxy.ts` is **not imported anywhere** (confirmed by grep).
- `next.config.ts` `headers()` does **not** include `Content-Security-Policy`.

Result: the CSP, nonce, and base-path rewriting in `proxy.ts` are dead code. Every page is served **without CSP**, removing a key XSS/clickjacking/data-exfiltration mitigation.

**Recommendation:** Create `middleware.ts` that calls `proxy(request)` with the existing matcher, or move the CSP into `next.config.ts` `headers()`. If keeping the nonce approach, the middleware must inject the nonce into scripts and the `x-nonce` header must be consumed by the App Router. Verify with `curl -I` that `Content-Security-Policy` appears on responses.

---

### HIGH

#### H1. Encryption key stored alongside the ciphertext it protects

`lib/crypto/secrets.ts` derives the AES-256-GCM key from `getRuntimeSecret()` (`lib/runtime/secret.ts`). That secret is:

1. `SESSION_SECRET` from the environment (production path — **not** persisted), or
2. A value stored in `appConfig.runtimeSecret` in the **same database row** as `jellyfinApiKeyEncrypted` and `lidarrApiKeyEncrypted`.

When `SESSION_SECRET` is unset (default dev flow, or any deployment that forgets it), a random secret is generated and written to `appConfig.runtimeSecret`. An attacker who obtains the database (backup, dump, volume) now has **both the encryption key and the encrypted API keys**, so "encryption at rest" provides no protection against DB compromise.

**Recommendation:** Require `SESSION_SECRET` in all environments (or fail closed rather than auto-generating a persistable key). Treat `SESSION_SECRET` as a true key-management input: never store it next to the ciphertext. Document that losing `SESSION_SECRET` makes the encrypted Jellyfin/Lidarr API keys unrecoverable (by design).

#### H2. No effective per-IP rate limiting by default (login & setup)

When `TRUSTED_PROXY` is false (the default):

- `clientIp()` returns `"direct"` for every request (`lib/auth/request.ts`).
- Login skips the `login:ip:{ip}` limit entirely (`login-rate-limit.ts`: `ip === "direct" ? Promise.resolve(null)`).
- The pre-parse limit collapses to a single shared key `login:pre:direct` across **all** IPs (120/60s), so one attacker can exhaust it and deny login to everyone.
- Setup uses `setup:ip:unknown`, also shared globally (10/900s).

So the default deployment has no per-IP brute-force protection on login; only per-username (20/5min) and global (300/60s) limits apply.

**Recommendation:** Base login/setup rate limits on a stable client identifier even without a trusted proxy (e.g., the socket remote address from the incoming request, available via `req.ip`/`headers().get("x-forwarded-for")` only when trusted). At minimum, document that `TRUSTED_PROXY=true` is required for per-IP rate limiting to function, and consider always applying an IP-derived limit when a single client IP is discernible.

#### H3. `isHttpsRequest` honors `X-Forwarded-Proto` / `Forwarded` regardless of `TRUSTED_PROXY`

`lib/http/protocol.ts` `isHttpsRequest()` checks `Forwarded` and `X-Forwarded-Proto` headers unconditionally. It is used by:
- the login route to enforce "Jellyfin sign-in requires HTTPS" (400 otherwise), and
- the login page to decide whether to render the Jellyfin option.

A client can send `X-Forwarded-Proto: https` over plain HTTP and spoof the HTTPS check. This is inconsistent with `validateMutationRequest`, which correctly ignores forwarded headers unless `env.trustedProxy` is set.

**Recommendation:** Make `isHttpsRequest` respect `env.trustedProxy` (ignore forwarded headers when not behind a trusted proxy, fall back to `APP_URL`/direct connection). Alternatively gate Jellyfin login behind the same trusted-proxy origin validation.

---

### MEDIUM

#### M1. Session fixation: no new session / invalidation on login

`createSession()` adds a new session row without removing any pre-existing sessions for the user. An attacker who can force a known session ID onto a victim (fixation) before the victim logs in may retain access after authentication. There is also no "revoke all other sessions" capability.

**Recommendation:** Invalidate existing sessions for the user (or at least rotate the session token) on successful login, and add a session-management UI (list/revoke active sessions).

#### M2. No rate limiting on password change / reset

`app/api/auth/password` (`PUT` change-password, `POST` admin reset) applies CSRF validation and session auth but **no rate limit**. An authenticated attacker (or an admin whose session is hijacked) can brute-force password changes without throttling.

**Recommendation:** Add per-user rate limiting to both password endpoints (e.g., `password:change:{userId}` and `password:reset:{actorId}`).

#### M3. No account lockout / progressive delay on failed login

Login uses fixed-window rate limits only. After a window expires, unlimited attempts resume; there is no escalating delay or temporary account lockout for repeated failures against a single account.

**Recommendation:** Add a per-username failure counter with progressive delays or temporary lockout (e.g., lock after N failures within a window), in addition to the existing fixed-window limits.

#### M4. Password change/reset error messages and password policy

Password change returns distinct messages ("Current password is incorrect" vs "This account does not use local password authentication"), enabling user enumeration. Password policy is only `minLength 8` — no complexity or breach-check requirements.

**Recommendation:** Genericize failure messages where enumeration is a concern; document the password policy.

#### M5. Unused `cookie` dependency

`package.json` declares `cookie: ^1.0.2` but it is imported nowhere (grep found zero usages). Unused dependencies expand the supply-chain attack surface for no benefit.

**Recommendation:** Remove `cookie` from `package.json`/`package-lock.json`.

#### M6. No audit logging for security-relevant actions

There is a migration `20261209000000_drop_audit_log`, indicating audit logging was removed/never present. Settings changes (API keys, URLs), request approvals/rejections/deletions, password changes, and setup are not recorded anywhere. No `audit_log` table exists in the schema.

**Recommendation:** Reintroduce an append-only audit log (actor, action, target, timestamp, IP) for security-relevant mutations; write to it in the same transaction as the action.

#### M7. `debugMode` flag with unclear exposure

`AppConfig.debugMode` exists and is returned by `GET /api/settings` to admins. It is not obviously consumed to alter error output, but an undocumented debug flag can leak stack traces or internal details if wired later.

**Recommendation:** Document or remove `debugMode`; ensure it never influences HTTP error responses sent to clients.

---

### LOW

#### L1. Default `APP_URL` is `http://localhost:3000`

`lib/runtime/app-config.ts` falls back to `http://localhost:3000`, and `.env.example` shows `APP_URL=http://localhost:3000`. If an admin deploys without setting `APP_URL`, CSRF origin checks and redirect targets use `http://localhost`, which is wrong for any real hostname and weakens origin validation.

**Recommendation:** Require `APP_URL` explicitly in production (fail fast if unset), with no localhost fallback.

#### L2. Unauthenticated `/api/health/ready` discloses integration status

`GET /api/health/ready` returns 503 with "Missing Jellyfin or Lidarr configuration" when those are unset, with no authentication. It reveals whether the instance is integrated with external services.

**Recommendation:** Keep readiness unauthenticated for orchestration but return a generic status (no detail about which service is missing), or restrict it.

#### L3. Internal error details may leak

Several catch blocks return `error.message` directly to the client (e.g., login, settings, setup, image proxy). Upstream fetch errors can include URLs or internal hostnames.

**Recommendation:** Return generic messages to clients and log details server-side; use `toSafeApiError` consistently (already done for search routes).

#### L4. No `Cache-Control` / `X-Robots-Tag` on sensitive HTML pages

Setup, login, and admin pages have no explicit cache-control or robots directives, so they could be cached by shared intermediaries or indexed.

**Recommendation:** Add `Cache-Control: no-store, no-cache` and `X-Robots-Tag: noindex` to `/setup`, `/login`, and admin routes.

---

### Informational / configuration notes

- **Docker Compose** binds the app to `127.0.0.1:30000` by default and puts `db`/`redis` on named volumes with no published ports — good default. The comment correctly advises a TLS reverse proxy before LAN/internet exposure.
- **`TRUSTED_PROXY`** must be set to `true` only behind a trusted reverse proxy that strips/manages `X-Forwarded-*`; otherwise clients can spoof `X-Forwarded-For` to evade IP rate limits (mitigated by H2/H3 findings).
- **SESSION_SECRET** is required in production (`getRuntimeSecret` throws otherwise) — good.
- **Prisma** is used exclusively with parameterized queries; the only raw SQL is `LOCK TABLE "User" IN EXCLUSIVE MODE` with no user input — safe.
- **No open redirects:** all `redirect()` calls use `withBasePath("/...")` with internal routes only.
- **No XSS via `dangerouslySetInnerHTML`:** the single use in `app/layout.tsx` JSON-stringifies a server-side env value — safe.
- **`next.config.ts` `images.localPatterns`** includes `/api/image`, allowing Next Image optimization through the signed proxy — consistent with the proxy design.

---

## Recommended remediation order

1. **Wire up the CSP middleware** (`middleware.ts` calling `proxy`) — C1 (critical, no CSP today).
2. **Decouple the encryption key from the DB** — require `SESSION_SECRET` in all environments — H1.
3. **Restore per-IP rate limiting by default** (or document `TRUSTED_PROXY=true` as mandatory) — H2.
4. **Make `isHttpsRequest` respect `TRUSTED_PROXY`** — H3.
5. **Add password endpoint rate limiting + session rotation on login** — M1, M2.
6. **Add audit logging** — M6.
7. Remove unused `cookie` dep, genericize error messages, require `APP_URL`, add cache-control/robots on sensitive pages — L1–L4.

---

## Verification steps

- `curl -I http://127.0.0.1:30000/` — confirm `Content-Security-Policy` header is present (currently absent).
- `npm run lint`, `npm run test`, `npm run build`, `npm run test:e2e` — existing suite must pass (the repo's `scripts/verify.sh` runs exactly this).
- Confirm no `.env` or real credentials are committed: `git log --all -p | grep -i "SESSION_SECRET\|POSTGRES_PASSWORD\|SETUP_TOKEN\|API_KEY"` should return only template/placeholder values.
