FROM node:22-alpine AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
# DATABASE_URL is supplied at runtime (see docker-compose.yml). Never bake
# credentials into the image.

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci --prefer-offline --no-audit --no-fund

FROM deps AS builder
# Build-time placeholder only; never copied into the runtime image.
ENV DATABASE_URL="postgresql://melodarr:CHANGE_ME@localhost:5432/melodarr?schema=public"
COPY . .
# Subpath support is resolved at runtime from BASE_PATH; no build arg is needed.
RUN npx prisma generate
RUN npm run build
RUN npm prune --omit=dev

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# BASE_PATH is read at runtime (empty = serve from "/"). Set it on `docker run`/compose
# to serve from a subpath without rebuilding the image.
ENV BASE_PATH=""
RUN apk upgrade --no-cache openssl musl zlib

COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder /app/lib ./lib
COPY --from=builder /app/app ./app
COPY --from=builder /app/components ./components
COPY --from=builder /app/styles ./styles
COPY --from=builder /app/next.config.ts ./next.config.ts
COPY --from=builder /app/next-env.d.ts ./next-env.d.ts
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/node_modules ./node_modules
COPY docker/entrypoint.sh /entrypoint.sh

RUN chmod +x /entrypoint.sh
RUN chown -R node:node /app
USER node
EXPOSE 3000
CMD ["/entrypoint.sh"]
