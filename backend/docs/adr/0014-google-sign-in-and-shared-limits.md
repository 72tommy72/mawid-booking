# ADR 0014 — Sign in with Google; rate limits shared through Redis

- Status: accepted
- Date: 2026-10-06

## Context

Most customers have a Google account and would rather not create a password. Separately, the rate limiters kept
their counters in memory, so N API instances allowed N times the limit (noted as a known gap in ADR 0003).

## Decision

**Google**

- Clients obtain an **ID token** with Google Identity Services (web) or the Google Sign-In SDKs (Android, iOS) and
  send it to `POST /auth/google`. The API verifies it itself: RS256 signature against Google's published keys
  (cached as long as Google's `Cache-Control` allows, refetched for an unknown key at most once a minute),
  issuer `accounts.google.com`, audience one of `GOOGLE_CLIENT_IDS`, expiry, and a verified email. No OAuth
  redirect flow and no Google SDK on the server.
- **Matching**: by the Google account id when it is linked; else by the verified email, linking that account;
  else a new account is created (verified email, no usable password — "forgot password" sets one).
- **Pre-registration takeover is defeated.** If the email belongs to an account that was never verified (anyone
  can register someone else's address), the Google owner takes it over: its password is replaced, its sessions
  and pending links end.
- Two-factor still applies. Linking from settings works for any email but needs the account password (a stolen
  access token alone cannot attach the thief's Google account as a back door), and the owner is emailed;
  unlinking needs the password too, which proves the account can still be signed in to. A password reset
  unlinks Google: whoever resets the password owns the account from then on.

**Rate limits**

- With `REDIS_URL`, every limiter keeps its counters in Redis (a fixed window per key: `INCR`, the expiry set on
  the first hit, and the remaining time, in one Lua script). Without it, counters stay in memory, which is right
  for a single instance.
- **Fail open**: if Redis is unreachable, requests are allowed (and the error logged) rather than refused —
  Redis protects against abuse, it must not become a way to take the API down. Commands are not queued while
  disconnected and each one gives up after 500 ms, so a slow or absent Redis never holds requests.

## Consequences

- Redis is optional and holds nothing that matters if lost; it does not need backups. The outbox, locks and
  data stay in PostgreSQL.
- A Google account whose email changes keeps signing in (matched by id).
- CI runs the Redis store tests against a real Redis; locally they are skipped without `TEST_REDIS_URL`.
