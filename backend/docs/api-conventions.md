# API conventions

All endpoints live under `/api/v1`. The OpenAPI document is generated from the same zod schemas that
validate requests: `GET /api-docs.json` (Swagger UI at `/api-docs`).

## Resources and commands

- Resources are plural nouns: `/services`, `/bookings`, `/providers/:id/working-hours`.
- Reads are `GET`; creation is `POST` to the collection (`201` + `Location` header).
- Partial updates are `PATCH`; replacing a whole sub-resource is `PUT` (weekly working hours).
- State changes of a booking are **commands**, not field updates: `POST /bookings/:id/confirm | reject |
cancel | complete | no-show | reschedule | payment | refunds | review`. Each command has its own authorization and timing rules, and
  writes a history event. `allowedActions` on every booking tells a client which commands it may send now.
- `me` addresses the caller: `/me`, `/me/notifications`, `/me/avatar`, `/me/sessions`, `/me/favorites`,
  `/providers/me/profile`, `/providers/me/working-hours`, `/providers/me/staff`, `/providers/me/stats`.
  Account actions that need the password again are commands too: `POST /me/email`, `POST /me/delete`,
  `POST /me/2fa/setup | enable | disable | recovery-codes`, `DELETE /me/google`.
- Idempotent toggles use `PUT` / `DELETE` on the same URL (`/me/favorites/providers/:id`): repeating them is harmless.
- Admin endpoints live under `/admin` and are audited (`/admin/audit-log`).

## Bodies

Success: `{ "data": … }` or, for lists, `{ "data": [ … ], "meta": { … } }`.

Error:

```json
{
  "error": {
    "code": "SLOT_TAKEN",
    "message": "This time slot is no longer available",
    "details": null,
    "requestId": "…"
  }
}
```

| Status | When                                                   | Example codes                                                                                                                                                                                                                                                                                                                                                                |
| ------ | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | Malformed input                                        | `VALIDATION_ERROR` (with `details[] = { location, path, message }`), `INVALID_JSON`, `INVALID_CURSOR`, `INVALID_PASSWORD`, `FILE_REQUIRED`, `INVALID_UPLOAD`                                                                                                                                                                                                                 |
| 401    | Missing/invalid/expired token                          | `UNAUTHORIZED`, `TOKEN_EXPIRED`, `INVALID_CREDENTIALS`, `REFRESH_TOKEN_REUSED`, `INVALID_TWO_FACTOR_CODE`, `INVALID_CHALLENGE`, `INVALID_GOOGLE_TOKEN`                                                                                                                                                                                                                       |
| 403    | Authenticated but not allowed                          | `FORBIDDEN`, `ACTION_NOT_ALLOWED`, `EMAIL_NOT_VERIFIED`, `OWN_SERVICE`, `TWO_FACTOR_SETUP_REQUIRED`, `NOT_SERVICE_PROVIDER`, `REFUND_NOT_ALLOWED`                                                                                                                                                                                                                            |
| 404    | Not found **or not yours** (existence is not revealed) | `NOT_FOUND`, `ROUTE_NOT_FOUND`                                                                                                                                                                                                                                                                                                                                               |
| 409    | Conflicts with current state                           | `SLOT_TAKEN`, `CUSTOMER_OVERLAP`, `INVALID_TRANSITION`, `CONCURRENT_UPDATE`, `EMAIL_TAKEN`, `ALREADY_REVIEWED`, `ALREADY_REPORTED`, `SLOTS_AVAILABLE`, `NOT_PAID`, `STAFF_HAS_UPCOMING_BOOKINGS`, `SERVICE_SUSPENDED`, `IDEMPOTENCY_IN_PROGRESS`, `CHECKOUT_IN_PROGRESS`, `REFUND_NOT_UNKNOWN`                                                                               |
| 413    | Upload larger than `MEDIA_MAX_UPLOAD_MB`               | `FILE_TOO_LARGE`                                                                                                                                                                                                                                                                                                                                                             |
| 415    | Not multipart, or not a JPEG / PNG / WebP image        | `UNSUPPORTED_MEDIA_TYPE`, `UNSUPPORTED_IMAGE_TYPE`                                                                                                                                                                                                                                                                                                                           |
| 422    | Well-formed but breaks a business rule                 | `OUTSIDE_WORKING_HOURS`, `PROVIDER_UNAVAILABLE`, `NO_STAFF_AVAILABLE`, `TOO_SOON`, `CANCELLATION_WINDOW_PASSED`, `RESCHEDULE_WINDOW_PASSED`, `REASON_REQUIRED`, `PAYMENT_HOLD_EXPIRED`, `IDEMPOTENCY_KEY_REUSED`, `TOO_MANY_IMAGES`, `IMAGE_TOO_SMALL`, `COUPON_INVALID` (`details.reason`), `REFUND_TOO_LARGE`, `STAFF_NOT_AVAILABLE`, `PHONE_NOT_VERIFIED`, `CODE_EXPIRED` |
| 429    | Rate limited                                           | `RATE_LIMITED`, `RESEND_TOO_SOON` (`details.retryAfter`), `TOO_MANY_CODES`                                                                                                                                                                                                                                                                                                   |
| 503    | Temporarily overloaded (retry after `Retry-After`)     | `SERVICE_BUSY`, `TWO_FACTOR_UNAVAILABLE`                                                                                                                                                                                                                                                                                                                                     |

Error `message`s are English and meant for developers and logs; clients show their own text per `code`.
Emails and in-app notifications are localized per user (`locale`: `en` or `ar`).

## Lists

- Catalog-style lists use offset pagination: `?page=1&limit=20` → `meta { page, limit, total, totalPages }`.
- Time-ordered lists (bookings, notifications) use keyset pagination: `?limit=20&cursor=…` →
  `meta { limit, nextCursor }` (notifications add `unreadCount`). Pass `nextCursor` back as `cursor`; `null` means the end.

## Time

- Instants are ISO-8601 **with an offset** (`2026-10-04T09:00:00+03:00` or `…Z`); responses are UTC (`Z`).
- Working hours are local wall-clock `HH:mm` in the provider's IANA time zone (`/providers/:id/working-hours`).
- Slots return both the UTC `startAt` to book and the local `start` to display; for a service with staff each
  slot also lists `staffIds` (who is free), and `staffId` on the booking picks one of them.

## Headers

- `Authorization: Bearer <access token>` (15 min). The refresh token is an httpOnly cookie scoped to `/api/v1/auth`.
- `X-Request-Id` is accepted (if well-formed) or generated, echoed on every response and included in error bodies.
- `RateLimit` / `RateLimit-Policy` (draft-8) on rate-limited routes.
- `Idempotency-Key` (optional) on `POST /bookings`, `POST /bookings/:id/payment` and `POST /bookings/:id/refunds`:
  a retry with the same key returns the first outcome with `Idempotent-Replayed: true`; the same key with a
  different body is `422`.

## Signing in

- `POST /auth/login` (or `/auth/google`) answers a session, or — for an account with two-factor
  authentication — `{ twoFactorRequired: true, challengeToken, expiresIn }` without a cookie; send the challenge
  with the app code or a recovery code to `POST /auth/login/2fa`.
- Administrators without two-factor get `403 TWO_FACTOR_SETUP_REQUIRED` everywhere except `GET /me`, `/me/2fa*`
  and `/auth/*` when it is required (the default in production).

## Uploads

- Images are sent as `multipart/form-data` with the file in the `file` field: `PUT /me/avatar`,
  `POST /services/:id/images`. JPEG, PNG or WebP, at most `MEDIA_MAX_UPLOAD_MB` (5 MB by default), at least
  64 px on each side, at most 40 megapixels.
- They come back as `{ url, thumbUrl, width, height }` (WebP, metadata removed). URLs are absolute and never
  change content; a new upload gets a new URL.
- Photos of a service are ordered (`PUT /services/:id/images/order`); the first is the cover.

## Location search

- `near=latitude,longitude` (WGS 84) with `radiusKm` (default 10, max 50) on `GET /services` and
  `GET /providers`; results carry `distanceKm` (straight line). `sort=distance` lists the closest first and
  requires `near`. A search considers the 500 closest bookable providers that match `category`, `city` and
  `area`; the other filters apply within them.
- `city` and `area` filter case-insensitively; `GET /providers/cities` lists the values in use with counts.

## Caching

- Anonymous `GET`s of public data (catalog, providers, reviews) send `Cache-Control: public, max-age=60` or
  `no-cache` (revalidate); categories and cities `max-age=300`; anything personalized is `private, no-store`;
  writes are `no-store`.
- Images under `/media` are `public, max-age=31536000, immutable`.
