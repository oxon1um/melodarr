#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$ROOT_DIR/docker-compose.verify.yml"
if command -v cygpath >/dev/null 2>&1 && { [[ "$(uname -s)" == MINGW* ]] || [[ "$(uname -s)" == MSYS* ]]; }; then
  COMPOSE_FILE="$(cygpath -w "$COMPOSE_FILE")"
fi
STARTED_VERIFY_SERVICES=0

cleanup() {
  if [[ "$STARTED_VERIFY_SERVICES" == "1" && "${KEEP_VERIFY_SERVICES:-}" != "true" ]]; then
    docker compose -f "$COMPOSE_FILE" down -v >/dev/null
  fi
}

trap cleanup EXIT

# Verification runs destructive deleteMany calls in the E2E suite, so an
# externally supplied database must be explicitly opted into and must look
# like a disposable test target.
assert_test_database_url() {
  local url="$1"
  local host

  host="$(node -e '
    try {
      const parsed = new URL(process.argv[1]);
      process.stdout.write(parsed.hostname.toLowerCase());
    } catch {
      process.exit(2);
    }
  ' "$url")" || {
    printf '%s\n' "DATABASE_URL is not a valid URL." >&2
    exit 1
  }

  case "$host" in
    localhost|127.0.0.1|::1|[::1]) return 0 ;;
  esac
  # Explicit allowlist: only these known loopback hosts are allowed by default
  case "$host" in
    127.0.0.1|localhost|::1|0.0.0.0) return 0 ;;
  esac
  # Require VERIFY_ALLOW_EXTERNAL_DB=1 for any external database host
  case "$host" in
    *) [ "${VERIFY_ALLOW_EXTERNAL_DB:-}" = "1" ] && return 0 ;;
  esac

  printf '%s\n' "Refusing to verify against non-test database host '$host'." >&2
  printf '%s\n' "DATABASE_URL must use a loopback host or a host labelled 'test'/'verify'." >&2
  exit 1
}

if [[ -z "${DATABASE_URL:-}" ]]; then
  if ! command -v docker >/dev/null 2>&1; then
    printf '%s\n' "DATABASE_URL is not set and Docker is not available to start verify services." >&2
    exit 1
  fi

  if ! docker info >/dev/null 2>&1; then
    printf '%s\n' "DATABASE_URL is not set and the Docker daemon is not running." >&2
    printf '%s\n' "Start Docker or provide DATABASE_URL/REDIS_URL for an existing test database." >&2
    exit 1
  fi

  if [[ -z "${POSTGRES_PASSWORD:-}" ]]; then
    export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
  fi

  docker compose -f "$COMPOSE_FILE" up -d --wait
  STARTED_VERIFY_SERVICES=1

  export DATABASE_URL="postgresql://melodarr:$(node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$POSTGRES_PASSWORD")@localhost:55432/melodarr?schema=public"
  export REDIS_URL="${REDIS_URL:-redis://localhost:56379}"
else
  if [[ "${VERIFY_ALLOW_EXTERNAL_DB:-}" != "1" ]]; then
    printf '%s\n' "DATABASE_URL is set: refusing destructive verification against an external database." >&2
    printf '%s\n' "Set VERIFY_ALLOW_EXTERNAL_DB=1 only for a disposable test database." >&2
    exit 1
  fi
  assert_test_database_url "$DATABASE_URL"
  export REDIS_URL="${REDIS_URL:-}"
fi

export SESSION_SECRET="verify-session-secret-with-enough-entropy-for-image-signing"

npm run lint
npm run prisma:generate
npm run test -- --coverage
npm run prisma:migrate
npm run build
npm run test:e2e
