# ADR 0001 — Upgrade to Prisma 7 (Rust-free client with the pg driver adapter)

- Status: accepted
- Date: 2026-09-24

## Context

The project used Prisma 6.10 with the native (Rust) query engine, which Prisma downloads
from `binaries.prisma.sh` on install. In restricted build environments (corporate proxies,
sandboxed CI, air-gapped runners) that download fails and the app cannot even start
(`@prisma/client did not initialize yet`). Prisma 7 is the current major version: its client
runs a WebAssembly query compiler shipped inside the npm package and talks to PostgreSQL
through `@prisma/adapter-pg` (node-postgres).

## Decision

Upgrade to Prisma 7.10 with the `prisma-client` generator (CommonJS output into
`src/generated/prisma`, git-ignored, generated on `postinstall`) and `@prisma/adapter-pg`.
The connection URL moves to `prisma.config.ts`.

## Consequences

- No native engine at runtime: smaller image, no platform-specific binary, no download.
- The client uses node-postgres' connection pool.
- Prisma 7 no longer loads `.env` by itself; `src/config/env.ts` does.
- Database errors surface as `PrismaClientKnownRequestError` with the PostgreSQL SQLSTATE in
  `meta.driverAdapterError.cause.originalCode`; `core/errors.ts` maps them (e.g. `23P01` → 409).
- The CLI's `migrate` commands still use the schema engine binary on developer machines and CI,
  where it downloads normally.
