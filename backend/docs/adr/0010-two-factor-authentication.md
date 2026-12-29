# ADR 0010 — Two-factor authentication with TOTP, required for administrators

- Status: accepted
- Date: 2026-10-03

## Context

An administrator account can change roles, cancel any booking and refund money; a stolen admin password must
not be enough. Customers and providers should be able to protect their accounts the same way. SMS codes are
weaker (SIM swap) and cost money per sign-in; authenticator apps are free and work offline.

## Decision

- **TOTP (RFC 6238)**: HMAC-SHA1, 30-second steps, 6 digits, one step of clock drift either way — what Google
  Authenticator, Microsoft Authenticator and 1Password implement. Implemented in `src/core/totp.ts` (tested
  against the RFC vectors) instead of adding a dependency.
- **Two-step setup.** `POST /me/2fa/setup` (password required) stores a pending secret and returns it with its
  `otpauth://` URI for a QR code; `POST /me/2fa/enable` confirms it with a code from the app. A mistyped secret
  never locks anyone out.
- **Secrets encrypted at rest** with AES-256-GCM, the key derived by HKDF from `DATA_ENCRYPTION_KEY` (required
  in production; derived from the JWT secret in development). A database dump alone does not give the codes
  away. Changing the key makes existing secrets unreadable, so it is set once; if it happens anyway, sign-in for
  those accounts answers `503 TWO_FACTOR_UNAVAILABLE` (logged) until an administrator resets their two-factor.
  The same key seals SMS confirmation codes while they wait in the outbox.
- **Each code works once**: the last accepted step is stored, and a code from that step or an earlier one is
  refused (replay inside the 90-second window).
- **10 recovery codes**, shown once, stored as SHA-256 hashes, each usable once; using one emails the owner with
  the number left. They can be regenerated (password + code).
- **Sign-in becomes a challenge.** `POST /auth/login` with a correct password answers
  `{ twoFactorRequired, challengeToken }` (a hashed one-time token valid 5 minutes, at most 5 codes tried — each
  attempt is counted atomically before the code is checked, so parallel guesses cannot go past it) and
  sets no cookie; `POST /auth/login/2fa` finishes it. Google sign-in goes through the same challenge.
- **Administrators must use it** when `TWO_FACTOR_REQUIRED_FOR_ADMINS` is on (default in production): until
  they enable it, every admin request except reading `/me`, setting up 2FA and signing in/out answers
  `403 TWO_FACTOR_SETUP_REQUIRED`, and they cannot turn it off. Another administrator can reset it for someone
  who lost both phone and codes (audited, all sessions end, the owner is emailed).
- **Sessions are visible.** Access tokens carry the refresh-token family as `sid`, so `GET /me/sessions` lists
  each signed-in device with `current`, and `DELETE /me/sessions/:id` signs one out. Enabling 2FA signs out
  every other session.

## Consequences

- One more step at sign-in for users who opt in; recovery depends on the codes or on an administrator.
- The challenge is stateful (a token row), but short-lived and cleaned by the nightly cleanup with the other
  one-time tokens.
- Access tokens issued before a revocation keep working until they expire (15 minutes), as before.
