# ADR 0004 — Short-lived access tokens, rotating refresh tokens

- Status: accepted
- Date: 2026-09-24

## Context

The original API issued one long-lived JWT (and stored secrets in the user row). A stolen token worked
until it expired, logout did nothing on the server, and there was no way to disable an account
immediately. The web client is a browser SPA; a mobile client may follow.

## Decision

- **Access token**: a JWT (HS256, `iss`/`aud` checked, algorithm pinned) valid for 15 minutes, sent as
  `Authorization: Bearer`. It carries only the user id and role; the authentication middleware re-reads
  `{ id, role, isActive }` by primary key on every request, so deactivation and role changes apply at once.
- **Refresh token**: 32 random bytes, stored **only as a SHA-256 hash**, valid 30 days, delivered in an
  `httpOnly`, `Secure` (production), `SameSite=Strict` cookie scoped to `/api/v1/auth` (clients without
  cookies may send it in the body). Every refresh **rotates** it: the old row is revoked and points to its
  replacement; all tokens of one sign-in share a `familyId`.
- **Reuse detection**: presenting a token that was already rotated means someone kept a copy. The whole
  family is revoked and the user must sign in again (`REFRESH_TOKEN_REUSED`). Two refreshes racing with
  the same token resolve the same way (the conditional update lets exactly one win).
- **One-time tokens** (email verification, password reset) are hashed, single-use (conditional update),
  short-lived, and a new one invalidates the previous ones. Password reset and change revoke every session.
- **Emails carrying tokens are sent inline**, not through the job outbox (ADR 0003): the outbox would store
  the plain token in `Job.payload` until cleanup. Losing such an email is recoverable (resend endpoint);
  a readable token in a table is not.
- Credential endpoints are rate limited per IP and per target email, and unknown emails cost the same
  bcrypt time as known ones (no account enumeration by timing).

## Alternatives considered

| Option                                 | Why not                                                                                             |
| -------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Server sessions (cookie + session row) | Simple and revocable, but every request needs a session lookup; mobile clients prefer bearer tokens |
| Long-lived JWT + denylist              | The denylist is a session table in disguise, and must be checked on every request anyway            |
| Refresh token in `localStorage`        | Readable by any injected script; the httpOnly cookie is not                                         |
| Stateless refresh JWT                  | Cannot be rotated with reuse detection or revoked without storing state                             |

## Consequences

- Access tokens can't be revoked individually, but they live 15 minutes and the per-request user lookup
  closes the important gaps (disabled accounts, demoted roles).
- One indexed primary-key read per authenticated request.
- `SameSite=Strict` plus the path scope means the refresh cookie never travels on cross-site requests;
  the API also allows only configured CORS origins with credentials.
- Expired and revoked tokens are deleted by the cleanup task after a week.
