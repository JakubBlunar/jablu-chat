# ─── Dependencies ────────────────────────────────────────────────────
FROM node:24.14.1-alpine AS deps
RUN apk add --no-cache python3 make g++
RUN corepack enable && corepack prepare pnpm@10.32.1 --activate
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json .npmrc ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/sdk/package.json ./packages/sdk/
COPY apps/server/package.json ./apps/server/

RUN pnpm install --frozen-lockfile

# ─── Build shared package ───────────────────────────────────────────
FROM deps AS build-shared
COPY packages/shared/src/ ./packages/shared/src/
COPY packages/shared/tsconfig.json packages/shared/tsconfig.cjs.json ./packages/shared/
COPY packages/shared/scripts/ ./packages/shared/scripts/
RUN pnpm --filter @chat/shared build

# ─── Generate Prisma client ─────────────────────────────────────────
FROM build-shared AS prisma-generate
COPY apps/server/prisma/ ./apps/server/prisma/
COPY apps/server/prisma.config.ts ./apps/server/prisma.config.ts
# prisma.config.ts requires DATABASE_URL; generate does not connect to the DB
ENV DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build
RUN pnpm --filter @chat/server db:generate

# ─── Build server ───────────────────────────────────────────────────
FROM prisma-generate AS build
COPY apps/server/src/ ./apps/server/src/
COPY apps/server/nest-cli.json apps/server/tsconfig.json apps/server/tsconfig.build.json ./apps/server/
# COPY can overlay partial/stale `src/generated` from the host; always regenerate before `nest build`.
RUN pnpm --filter @chat/server db:generate
RUN pnpm --filter @chat/server build

# ─── Production bundle (only server prod deps) ──────────────────────
FROM build AS prod-bundle
# Do not use deploy --no-optional: sharp needs @img/sharp-linuxmusl-x64 (+ libvips) on Alpine.
RUN pnpm --filter @chat/server deploy --prod /prod && \
    # Remove bulky dev/unused artifacts
    rm -rf /prod/node_modules/.pnpm/prisma@* \
           /prod/node_modules/.pnpm/typescript@* \
           /prod/node_modules/.pnpm/@prisma+engines@* \
           /prod/node_modules/.pnpm/effect@* \
           /prod/node_modules/.pnpm/@effect* \
           /prod/node_modules/prisma \
           /prod/node_modules/typescript \
           /prod/node_modules/@types && \
    # Prisma 7: optional peer pulls full `prisma` CLI (Studio, PGlite, sqlite) — not used at runtime with driver adapter
    rm -rf /prod/node_modules/.pnpm/@prisma+studio-core@* \
           /prod/node_modules/.pnpm/@prisma+dev@* \
           /prod/node_modules/.pnpm/@electric-sql+pglite@* \
           /prod/node_modules/.pnpm/@electric-sql+pglite-tools@* \
           /prod/node_modules/.pnpm/@electric-sql+pglite-socket@* \
           /prod/node_modules/.pnpm/better-sqlite3@* && \
    # Prisma Studio / `prisma dev` are not loaded by the API. Their packages stay
    # behind after the CLI directory is removed, so drop them explicitly.
    rm -rf /prod/node_modules/.pnpm/elkjs@* \
           /prod/node_modules/.pnpm/remeda@* \
           /prod/node_modules/.pnpm/fast-check@* \
           /prod/node_modules/.pnpm/lodash@* \
           /prod/node_modules/.pnpm/@types+lodash@* \
           /prod/node_modules/.pnpm/@visx* \
           /prod/node_modules/.pnpm/react@* \
           /prod/node_modules/.pnpm/react-dom@* \
           /prod/node_modules/.pnpm/scheduler@* \
           /prod/node_modules/.pnpm/@radix-ui* \
           /prod/node_modules/.pnpm/@types+react@* \
           /prod/node_modules/.pnpm/@types+react-dom@* \
           /prod/node_modules/.pnpm/chart.js@* \
           /prod/node_modules/.pnpm/hono@* && \
    # Postgres only: drop non-PostgreSQL query compiler WASM from @prisma/client runtime (v7 file names)
    find /prod/node_modules -path '*/node_modules/@prisma/client/runtime/*' \( \
         -name 'query_compiler_*mysql*' -o \
         -name 'query_compiler_*sqlite*' -o \
         -name 'query_compiler_*sqlserver*' -o \
         -name 'query_compiler_*cockroachdb*' \
       \) -delete && \
    find /prod/node_modules -path '*/node_modules/@prisma/client/runtime/*.map' -delete && \
    # Remove ffprobe-static binaries for platforms we don't run on (keep only linux-x64)
    find /prod/node_modules -path '*/ffprobe-static/bin/darwin' -type d -exec rm -rf {} + && \
    find /prod/node_modules -path '*/ffprobe-static/bin/win32' -type d -exec rm -rf {} + && \
    find /prod/node_modules -path '*/ffprobe-static/bin/linux/ia32' -type d -exec rm -rf {} +

# ─── Migration runner (target: migrate) ─────────────────────────────
# Local `prisma` is required so `prisma.config.ts` can resolve `prisma/config` (global CLI alone does not).
# The CLI loads Studio's data adapter, `@prisma/dev`, and `remeda` on startup, so those stay.
# The Studio UI, local PGlite, and the npm cache do not.
FROM node:24.14.1-alpine AS migrate
WORKDIR /app
RUN printf '%s\n' '{"name":"jablu-migrate","private":true,"dependencies":{"prisma":"7.10.1","dotenv":"18.0.9"}}' > package.json \
  && npm install --omit=dev \
  && npm cache clean --force \
  && rm -rf /root/.npm /root/.cache /tmp/* \
            /app/node_modules/@electric-sql \
            /app/node_modules/react \
            /app/node_modules/react-dom \
            /app/node_modules/scheduler \
            /app/node_modules/elkjs \
            /app/node_modules/es-toolkit \
            /app/node_modules/lodash \
            /app/node_modules/@visx \
            /app/node_modules/@radix-ui \
            /app/node_modules/@types \
            /app/node_modules/chart.js \
            /app/node_modules/hono \
            /app/node_modules/mysql2
COPY --from=prisma-generate /app/apps/server/prisma ./prisma
COPY --from=prisma-generate /app/apps/server/prisma.config.ts ./prisma.config.ts
CMD ["npx", "prisma", "migrate", "deploy"]

# ─── Production image ───────────────────────────────────────────────
FROM node:24.14.1-alpine AS production
RUN apk add --no-cache su-exec && \
    addgroup -S app && adduser -S app -G app && \
    mkdir -p /data/uploads /data/updates /data/downloads

WORKDIR /app

COPY --from=prod-bundle --chown=app:app /prod/node_modules ./node_modules
COPY --from=prod-bundle --chown=app:app /prod/package.json ./
COPY --from=build --chown=app:app /app/apps/server/dist ./dist

EXPOSE 3001
CMD chown -R app:app /data && exec su-exec app node dist/main.js
