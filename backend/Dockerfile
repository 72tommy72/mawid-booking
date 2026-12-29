# syntax=docker/dockerfile:1.7
#
# Targets
#   runtime (default)  the API; `node dist/worker.js` runs the background worker from the same image
#   tools              Prisma CLI + migrations + seeds: `prisma migrate deploy` as a release step
#
#   docker build -t booking-api .
#   docker build --target tools -t booking-api-tools .

ARG NODE_VERSION=24

# ---- base ------------------------------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine AS base
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false

# ---- deps: every dependency, needed to generate the client and compile ------------------------
FROM base AS deps
COPY package.json package-lock.json ./
# Install scripts are skipped (the project's own postinstall `prisma generate` needs the schema,
# which is copied later; third-party telemetry scripts never run). Only the two packages whose
# scripts matter are rebuilt: the Prisma migration engine and esbuild (used by tsx for seeds).
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts && npm rebuild @prisma/engines esbuild

# ---- build: Prisma client → TypeScript → dist ---------------------------------------------------
FROM deps AS build
COPY prisma.config.ts tsconfig.json ./
COPY prisma ./prisma
COPY src ./src
RUN npx prisma generate && npm run build

# ---- prod-deps: runtime dependencies only ------------------------------------------------------
# prune-deps.cjs then removes optional packages: the Prisma CLI, Studio and TypeScript (which
# @prisma/client pulls in as optional peers; the generated client needs none of them at runtime)
# and sharp builds for other systems, keeping sharp's native build for this image (≈550 MB → ≈270 MB).
FROM base AS prod-deps
COPY package.json package-lock.json deploy/prune-deps.cjs ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --omit=peer --ignore-scripts \
    && node prune-deps.cjs && rm prune-deps.cjs

# ---- tools: migrations and seeds (not shipped in the runtime image) -----------------------------
FROM deps AS tools
COPY prisma.config.ts tsconfig.json ./
COPY prisma ./prisma
COPY --from=build /app/src/generated ./src/generated
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

# ---- runtime -----------------------------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
# the only thing the app writes to disk: uploaded images with MEDIA_STORAGE=local (mount a volume here)
RUN mkdir -p /app/storage/media && chown -R node:node /app/storage

# never run as root
USER node
EXPOSE 3000

# ready = the database answers and the process is not shutting down (see docs/observability.md)
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

# node runs as PID 1 and handles SIGTERM itself (graceful shutdown in src/server.ts and src/worker.ts)
CMD ["node", "dist/server.js"]
