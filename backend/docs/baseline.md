# Baseline (P0-6)

Recorded at the start of the upgrade so later improvements have a before/after.

## As imported (tag `baseline-audit`)

| Check                       | Result                                                                                                            |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run dev` / `npm start` | ❌ crash: `Cannot find module 'utils/swagger'` (F-01); `@prisma/client did not initialize yet` (no generate step) |
| `npm run build`             | ❌ 10 TypeScript errors (9× TS6133, 1× TS7030), exit 2 (F-02)                                                     |
| `docker compose up`         | ❌ `db.environment` parses as a string (F-21)                                                                     |
| Tests                       | none                                                                                                              |
| `npm audit --omit=dev`      | 23 advisories — 1 critical, 14 high, 4 moderate, 4 low                                                            |
| Working endpoints           | `POST /auth/register` (leaks hash + activation code), `POST /auth/login` (token unusable). See audit §B.5         |

## After Phase 0

| Check                  | Result                                                                                  |
| ---------------------- | --------------------------------------------------------------------------------------- |
| Boot (dev + compiled)  | ✅ starts, `/api-docs` → 200                                                            |
| Build                  | ✅ exit 0                                                                               |
| Compose file           | ✅ valid; no hardcoded secret                                                           |
| Tests                  | ✅ 3 smoke tests (F-06 tracked as `test.failing`)                                       |
| Seed                   | ✅ idempotent: 1 admin, 2 providers, 2 customers, 4 services                            |
| `npm audit --omit=dev` | 26 advisories (Prisma 7 CLI brings a few transitive ones). Dependency clean-up is P1-11 |

Latency is not recorded yet: no business endpoint works end to end until Phase 2.
Performance numbers are captured in `docs/performance.md` (P6-3).
