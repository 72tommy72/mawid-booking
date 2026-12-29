# Booking System API

A production-shaped REST API for appointment booking — clinics, salons, studios, anything with a calendar.
Providers publish services, working hours and their team; customers book free time slots; the database
guarantees that no slot is ever sold twice.

**Node.js 24 · TypeScript · Express 5 · PostgreSQL 16 · Prisma 7 · Zod 4 · Jest (914 tests) · Docker · GitHub Actions**

- **No double booking, by construction.** PostgreSQL exclusion constraints on time ranges — not application
  checks — reject overlapping bookings for each calendar (a provider, or each staff member of a team) and for
  each customer, across any number of API instances. Measured under contention: 2,000 requests racing for 10
  slots → exactly 10 bookings, p99 0.4 s, zero 5xx.
- **A real booking lifecycle.** An explicit state machine (pending → confirmed → completed, reject, cancel,
  expire, no-show, reschedule, reassign) decides who may do what and when, with an append-only history per booking.
- **Teams.** Providers add staff with their own services, hours and time off; customers pick someone or take
  whoever is free, and simultaneous requests land on different people.
- **Reliable side effects.** Emails, in-app notifications, SMS, WhatsApp, push, reminders and refunds go through a
  transactional outbox drained by a worker: nothing is sent for a change that rolled back, nothing is lost on a
  crash, nothing is sent twice when a job runs again.
- **Payments done carefully.** Prepaid services hold the slot while the customer pays (Paymob for Egypt — cards
  and mobile wallets — or Stripe), signed webhooks are applied exactly once, late payments are refunded
  automatically, providers can refund part of a booking, promo codes keep their limits under concurrency, and
  `Idempotency-Key` makes retries safe.
- **Security that holds up.** Two-factor authentication (required for administrators), visible and revocable
  sessions, rotating refresh tokens with reuse detection, Sign in with Google, rate limits shared through Redis.
- **A catalog people can use.** Categories, city/area filters and "near me" search with distances, business
  profiles with a map pin, photos and avatars (stripped of EXIF/GPS, served as WebP from disk or S3), reviews with
  provider replies, favorites, waiting lists for full days, and a moderation queue for reported content.
- **Accounts that respect people.** Email change with confirmation, self-service account deletion that keeps
  others' history consistent, a full data export, every message in English or Arabic, and channel choices per
  kind of notification.
- **Operable.** Structured logs with request ids, Sentry, Prometheus metrics, health/readiness probes,
  graceful shutdown, a multi-stage Docker image, a single-host production stack with HTTPS and backups.

---

## Contents

[Features](#features) · [Architecture](#architecture) · [Quick start](#quick-start) · [Configuration](#configuration) ·
[API](#api) · [Testing](#testing) · [Design decisions](#design-decisions) · [Project layout](#project-layout) ·
[Operations](#operations) · [Known limitations](#known-limitations)

## Features

**Customers** — browse the catalog by category, search it (service, description, provider or business name),
filter by price, rating, duration, instant confirmation, prepayment, city/area or distance ("near me", closest
first), see photos, the team and bookable slots (with who is free) in the provider's time zone, read reviews and
the providers' replies, book with a promo code, choose a staff member or take whoever is free, reschedule, cancel
within the service's cutoff, pay for prepaid services (card or mobile wallet), review completed visits, save
favorite providers, wait for a time on a fully booked day, report content that breaks the rules, follow everything
in the app, by email, push, SMS or WhatsApp, apply to become a provider.

**Providers** — keep a business profile (name, bio, city, area, address, map pin, public phone), publish
services (category, duration, buffer, price, auto-confirm or manual confirmation, cancellation cutoff,
prepayment, up to 8 ordered photos), set weekly working hours and time off, manage a team (staff with their
services, hours and time off; move bookings between them), create promo codes (percentage or amount, dates,
limits), confirm/reject/complete bookings, mark no-shows, refund part of a paid booking, reply to reviews,
subscribe their calendar app to a private iCalendar feed, see their schedule (per staff member) and a dashboard
(volume, revenue, cancellation and no-show rates, upcoming load, rating).

**Admins** — review provider applications, manage catalog categories, change roles, deactivate accounts
(signed out everywhere), reset a locked-out user's two-factor authentication, work the moderation queue (hide a
review, suspend a service, dismiss), oversee all bookings, cancel or refund with a reason, settle refunds the
payment provider never answered, read platform statistics and an audit log of every administrative action.

**Accounts** — email verification, login with short-lived access tokens and rotating refresh tokens (reuse
detection), Sign in with Google, two-factor authentication with an authenticator app and recovery codes, the
list of signed-in devices (sign one out), logout everywhere, password reset and change, email change (confirmed on
the new address, the old one notified), phone number confirmed by SMS code, profile picture, language (English /
Arabic), notification channels per category, push devices, data export, account deletion; per-IP and per-email
rate limits.

## Architecture

```mermaid
flowchart LR
    Client[Web / mobile client] -->|HTTPS| Caddy
    Caddy -->|/ready health checks| API
    subgraph Host [docker compose]
        Caddy[Caddy<br/>TLS, HSTS]
        API[API<br/>Express 5]
        Worker[Worker<br/>outbox + schedules]
        DB[(PostgreSQL 16)]
        Media[(media volume<br/>or S3 bucket)]
        Backup[pg_dump + media<br/>nightly]
    end
    API -->|Prisma 7, pg pool| DB
    API -->|WebP images| Media
    API -.->|rate-limit counters, optional| Redis[(Redis)]
    Worker --> DB
    Worker -->|deletes files| Media
    Backup --> DB
    Worker -->|SMTP| Mail[Mail provider]
    Worker -->|SMS, WhatsApp| Twilio
    Worker -->|push| FCM[Firebase Cloud Messaging]
    API -->|intentions / PaymentIntents| Pay[Paymob or Stripe]
    Pay -->|signed webhooks| Caddy
    Worker -->|refunds| Pay
    API -->|ID token keys| Google
    API -.->|errors| Sentry
    Worker -.->|errors| Sentry
    Prometheus -.->|/metrics, bearer token| API
```

The API is stateless; every invariant lives in PostgreSQL, so it scales by adding instances (with `REDIS_URL` so
rate limits are shared). The worker is a second process from the same image; any number can run (jobs are
claimed with `FOR UPDATE SKIP LOCKED`).

### Booking a slot

```mermaid
sequenceDiagram
    autonumber
    participant C as Customer
    participant A as API
    participant P as PostgreSQL
    participant W as Worker
    C->>A: POST /bookings { serviceId, startAt, staffId?, couponCode? } + Idempotency-Key
    A->>P: lead time, horizon · whose calendar (staff member asked for, or first free) · hours, time off
    A->>P: fast path — calendar or customer already busy? (409, no transaction)
    A->>P: BEGIN · pg_advisory_xact_lock(provider) · choose the calendar again (authoritative) · coupon (locked)
    A->>P: INSERT booking (exclusion constraints: calendar and customer) · coupon redemption
    A->>P: INSERT BookingEvent CREATED · INSERT Job booking.notify · COMMIT
    A-->>C: 201 PENDING / CONFIRMED (or AWAITING_PAYMENT for prepaid services)
    W->>P: claim job (FOR UPDATE SKIP LOCKED)
    W->>P: in-app notification (the claim) → email / push / SMS / WhatsApp jobs per the user's choices
```

A request that loses a race gets `409 SLOT_TAKEN` from the constraint (SQLSTATE 23P01); deadlocks between
racing inserts are retried transparently and prevented in the first place by the per-provider advisory lock.

### Booking lifecycle

```mermaid
stateDiagram-v2
    [*] --> AWAITING_PAYMENT: prepaid service
    [*] --> PENDING: manual confirmation
    [*] --> CONFIRMED: auto-confirm
    AWAITING_PAYMENT --> PENDING: paid (webhook)
    AWAITING_PAYMENT --> CONFIRMED: paid, auto-confirm
    AWAITING_PAYMENT --> EXPIRED: hold ran out
    AWAITING_PAYMENT --> CANCELLED
    PENDING --> CONFIRMED: provider confirms
    PENDING --> REJECTED: provider rejects (reason)
    PENDING --> EXPIRED: not confirmed before start
    PENDING --> CANCELLED
    CONFIRMED --> COMPLETED: provider / after the end
    CONFIRMED --> NO_SHOW: provider, after start
    CONFIRMED --> CANCELLED: within the cutoff (customer)
    PENDING --> PENDING: reschedule / reassign
    CONFIRMED --> CONFIRMED: reschedule / reassign
    CONFIRMED --> PENDING: customer moves it (manual service)
```

The rules (who, from which status, until when, reason required) live in one table in
`src/modules/bookings/booking.state.ts` and drive both enforcement and the `allowedActions` each client
receives with a booking. Every change appends a `BookingEvent` in the same transaction. A booking that stops
holding time (cancelled, declined, expired, moved) tells the waiting list of that day and gives its promo-code
use back.

### Data model

```mermaid
erDiagram
    User ||--o{ Service : offers
    User ||--o{ WorkingHours : works
    User ||--o{ TimeOff : "is away"
    User ||--o{ StaffMember : employs
    StaffMember ||--o{ StaffWorkingHours : works
    StaffMember ||--o{ StaffTimeOff : "is away"
    StaffMember }o--o{ Service : performs
    User ||--o{ Booking : "books (customer)"
    User ||--o{ Booking : "serves (provider)"
    StaffMember ||--o{ Booking : "serves (staff)"
    Service ||--o{ Booking : "is booked as"
    Booking ||--o{ BookingEvent : "history"
    Booking ||--o| Review : "reviewed once"
    Booking ||--o| Payment : "prepaid"
    Payment ||--o{ Refund : ""
    User ||--o{ Coupon : "promo codes"
    Coupon ||--o{ CouponRedemption : "used by bookings"
    User ||--o{ Favorite : saves
    User ||--o{ WaitlistEntry : waits
    User ||--o{ Report : reports
    User ||--o{ Notification : receives
    User ||--o{ DeviceToken : "push devices"
    User ||--o{ NotificationPreference : chooses
    User ||--o{ ProviderApplication : "applies"
    User ||--o{ RefreshToken : "sessions"
    User ||--o{ TwoFactorRecoveryCode : "2FA"
    User ||--o{ AuditLog : "acts (admin)"
    User ||--o| ProviderProfile : "business profile"
    User ||--o| CalendarFeed : "iCal feed"
    User ||--o{ Media : "avatar, photos"
    Service ||--o{ Media : "photos"
    Category ||--o{ Service : groups
    Booking {
        uuid id
        uuid staffId "null = the provider"
        timestamptz startAt
        timestamptz endAt
        timestamptz blockedUntil "endAt + buffer"
        enum status
        decimal priceAmount "after the discount"
        decimal discountAmount "promo code"
        timestamptz holdExpiresAt "prepaid only"
    }
```

Plus `OneTimeToken` (hashed verification, reset, email-change and two-factor challenge tokens),
`PhoneVerification` (hashed SMS codes), `Job` (outbox), `WebhookEvent` (provider event dedupe) and
`IdempotencyKey`. Constraints Prisma cannot express — exclusion constraints, CHECKs, the review's composite
foreign key to its booking, triggers keeping staff within their provider — are in hand-written migrations and
documented in the schema.

## Quick start

### With Docker (everything in containers)

```bash
cp .env.example .env
# set POSTGRES_PASSWORD and JWT_ACCESS_SECRET in .env:
#   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
docker compose up --build                       # db → migrate → api + worker + mail catcher
docker compose --profile seed run --rm seed     # demo users, providers, staff, services
```

- API docs (Swagger UI): http://localhost:3000/api-docs
- Emails sent by the app: http://localhost:8025 (Mailpit)
- Health: http://localhost:3000/ready

### Locally (Node on your machine)

Requirements: Node.js 22+ (24 in the image), PostgreSQL 16, npm. Redis is optional.

```bash
npm ci                                  # also generates the Prisma client
cp .env.example .env                    # point DATABASE_URL at your database
npm run db:deploy                       # apply migrations
npm run db:seed                         # demo data
npm run dev                             # API on http://localhost:3000 (watch mode)
npm run dev:worker                      # in a second terminal: messages, reminders, expiry, refunds
```

With `EMAIL_TRANSPORT=log`, `SMS_PROVIDER=log` and `PUSH_PROVIDER=log` (the defaults in `.env.example`) messages
are printed to the console, including verification links and SMS codes. With `PAYMENTS_PROVIDER=fake`, complete a
payment with `POST /api/v1/payments/fake/{paymentId}/succeed`.

### Demo accounts (seed)

All use the password `Password123`.

| Email                       | Role     | Notes                                                                                         |
| --------------------------- | -------- | --------------------------------------------------------------------------------------------- |
| `admin@booking.local`       | Admin    | one provider application waiting in the queue                                                 |
| `dr.salma@booking.local`    | Provider | Africa/Cairo, Sun–Thu 09:00–13:00 and 14:00–18:00, manual confirmation, works alone           |
| `barber.omar@booking.local` | Provider | a team of two barbers (Omar 11–17, Youssef 15–21), auto-confirm, prepaid package, `WELCOME10` |
| `customer1@booking.local`   | Customer | Mona Adel, receives emails and notifications in Arabic                                        |
| `customer2@booking.local`   | Customer | Karim Nabil, has applied to become a provider                                                 |

## Configuration

Validated at startup by `src/config/env.ts`; the process refuses to start with a missing or invalid value and
names it (each integration checks its own variables). Full list with comments in [`.env.example`](.env.example).
In production `PUBLIC_API_URL` (https) and `DATA_ENCRYPTION_KEY` are required.

| Group      | Variables                                                                                                                                       |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Core       | `NODE_ENV`, `PORT`, `DATABASE_URL`, `DATABASE_POOL_MAX`, `APP_URL`, `PUBLIC_API_URL`, `CORS_ORIGINS`, `TRUST_PROXY`                             |
| Auth       | `JWT_ACCESS_SECRET` (≥ 32 chars), `JWT_ACCESS_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS`, `BCRYPT_ROUNDS`, `GOOGLE_CLIENT_IDS`                      |
| Security   | `DATA_ENCRYPTION_KEY` (two-factor secrets, queued SMS codes), `TWO_FACTOR_REQUIRED_FOR_ADMINS`, `TOTP_ISSUER`                                   |
| Email      | `EMAIL_TRANSPORT` (`smtp` / `log` / `memory`), `EMAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`                  |
| SMS, push  | `SMS_PROVIDER` (`none` / `log` / `twilio`), `TWILIO_*`, `PHONE_DEFAULT_COUNTRY_CODE`; `PUSH_PROVIDER` (`none` / `log` / `fcm`), `FCM_*`         |
| Scheduling | `SLOT_STEP_MINUTES`, `BOOKING_MIN_LEAD_MINUTES`, `BOOKING_HORIZON_DAYS`, `REMINDER_LEAD_HOURS`                                                  |
| Payments   | `PAYMENTS_PROVIDER` (`none` / `fake` / `stripe` / `paymob`), `PAYMENTS_WEBHOOK_SECRET`, `STRIPE_SECRET_KEY`, `PAYMOB_*`, `PAYMENT_HOLD_MINUTES` |
| Media      | `MEDIA_STORAGE` (`local` / `s3`), `MEDIA_DIR`, `MEDIA_PUBLIC_URL`, `MEDIA_MAX_UPLOAD_MB`, `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_*_KEY*`  |
| Limits     | `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_MAX`, `REDIS_URL` (shared counters, optional)                                        |
| Worker     | `JOBS_POLL_INTERVAL_MS`, `JOBS_BATCH_SIZE`                                                                                                      |
| Operations | `LOG_LEVEL`, `SENTRY_DSN`, `SENTRY_RELEASE`, `METRICS_TOKEN`, `HTTP_KEEP_ALIVE_TIMEOUT_MS`, `SHUTDOWN_DRAIN_DELAY_MS`, `SHUTDOWN_TIMEOUT_MS`    |
| Compose    | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`; production also `DOMAIN`, `ACME_EMAIL`, `BACKUP_*`                                         |

## API

131 operations under `/api/v1`, documented from the same Zod schemas that validate them — the spec cannot
drift from the code (tests check it is valid, complete, routed, and that the committed copy is current).

- Interactive docs: `/api-docs` · raw spec: `/api-docs.json` · committed: [`docs/api/openapi.json`](docs/api/openapi.json)
- Postman / Bruno / Insomnia collection: [`docs/api/booking-api.postman_collection.json`](docs/api/booking-api.postman_collection.json)
  (variables `baseUrl`, `bearerToken`; regenerate with `npm run docs:api`)
- Conventions: [`docs/api-conventions.md`](docs/api-conventions.md)

| Area      | Endpoints                                                                                                                                                                                                                                                                                                                                             |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth      | `register`, `verify-email`, `resend-verification`, `login`, `login/2fa`, `google`, `refresh`, `logout`, `logout-all`, `password/forgot`, `password/reset`, `password/change`, `email-change/confirm`                                                                                                                                                  |
| Me        | `GET/PATCH /me`, avatar, `POST /me/email`, `/me/2fa` (setup, enable, disable, recovery codes), `/me/sessions`, `/me/phone/verification` + `verify`, `/me/google`, `/me/notification-preferences`, `/me/devices`, `/me/notifications`, `/me/favorites`, `/me/waitlist`, `/me/reports`, `GET /me/export`, `POST /me/delete`, `/me/provider-application` |
| Catalog   | `GET /categories`, `GET /services` (search, filters, near, sort), `GET /services/:id`, `/slots` (per staff), `/reviews`, `POST /services/:id/coupon-check`, `/services/:id/waitlist`, `GET /providers`, `/providers/cities`, `/providers/:id`, `/providers/:id/staff`                                                                                 |
| Provider  | `/providers/me/profile`, services CRUD (archive), photos, working hours, time off, `/providers/me/staff` (services, hours, time off), `/providers/me/coupons`, `/providers/me/calendar-feed`, `/providers/me/stats`, `PUT/DELETE /reviews/:id/reply`                                                                                                  |
| Bookings  | create (staff, coupon), list (keyset, per staff), get, history, `confirm`, `reject`, `cancel`, `reschedule` (incl. reassign), `complete`, `no-show`, `payment`, `refunds`, `review`                                                                                                                                                                   |
| Community | `POST /reports`                                                                                                                                                                                                                                                                                                                                       |
| Admin     | users (search, detail, role / active, reset 2FA), provider applications, categories, reports (queue, resolve), bookings, refunds with an unknown outcome (settle), stats, audit log                                                                                                                                                                   |
| System    | `/health`, `/ready`, `/metrics`, payment webhooks (Stripe, Paymob), `GET /calendar/:token.ics`, `/media/*` (local image storage)                                                                                                                                                                                                                      |

Every response carries `X-Request-Id`; errors are `{ "error": { "code", "message", "details?", "requestId" } }`
with stable machine-readable codes (`SLOT_TAKEN`, `OUTSIDE_WORKING_HOURS`, `COUPON_INVALID`,
`TWO_FACTOR_SETUP_REQUIRED`, …).

## Testing

```bash
createdb booking_test            # once; TEST_DATABASE_URL overrides the default URL
npm test                         # 914 tests, real PostgreSQL, a few minutes (Redis tests need TEST_REDIS_URL)
npm run test:coverage            # fails under the coverage floor (95 % lines on bookings, auth, availability)
npm run check                    # types (build + test configs), lint, formatting
CONCURRENCY_ROUNDS=30 npm test -- booking.concurrency    # longer race soak
npm run perf                     # load test (autocannon) on the volume seed
```

The suite runs against a real database with the migrations exactly as they ship (no mocks of Prisma), in a
server time zone deliberately set to `Asia/Tokyo`. Highlights:

- **Concurrency** — parallel requests for the same slot: exactly one wins, every round; with a team, parallel
  requests for the same time go to different people; a promo code with one use left is used once.
- **Authorization matrix** — every sensitive route × anonymous, owner, other customer, owner provider, other
  provider, admin, with the exact expected status.
- **State machine** — every status × command × actor against an explicit table.
- **Contract** — one success envelope, one error shape, no secrets in any body; OpenAPI validity and coverage.
- **Money and messages** — webhook replays and concurrent duplicates (Stripe, Paymob HMAC), late payments,
  partial refunds, refunds whose outcome is unknown, notifications delivered once on every channel under
  at-least-once jobs, rating aggregates exact under parallel reviews and moderation.
- **Security** — TOTP against the RFC 6238 vectors, replayed codes, recovery codes, brute-forced challenges,
  Google ID tokens with wrong keys, audiences, issuers or expiry, key rotation, takeover of unverified accounts.
- **Integrations** — Paymob, Twilio, Firebase and Google are exercised against scripted fakes of their APIs;
  Redis against a real server in CI.
- **Uploads** — real images through the whole pipeline: type decided by the bytes, decompression-bomb header,
  EXIF/GPS removed and orientation applied, concurrent uploads against the per-service limit, files cleaned up
  when the database write loses, the S3 driver against a fake client.
- **People and languages** — account deletion with bookings in and out of the cancellation window, email change
  races, Arabic emails, notices and SMS per recipient.
- **Operations** — log redaction, error reporting to a fake Sentry transport, readiness with a real
  unreachable database, graceful shutdown with in-flight requests, configuration validation per integration.

CI (GitHub Actions) runs quality, tests with coverage (PostgreSQL and Redis services), migrations + drift check
against the schema, a dependency audit of the runtime set, and builds both images and smoke-tests the compose
stack; `v*` tags publish images to GHCR.

## Design decisions

Recorded as ADRs in [`docs/adr`](docs/adr):

| ADR                                                          | Decision                                                                                                    |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| [0001](docs/adr/0001-prisma-7-rust-free-client.md)           | Prisma 7 with the Rust-free client and the `pg` driver adapter                                              |
| [0002](docs/adr/0002-double-booking-exclusion-constraint.md) | Double booking prevented by exclusion constraints; advisory lock + fast path for contention; deadlock retry |
| [0003](docs/adr/0003-transactional-outbox.md)                | Background work through a transactional outbox in PostgreSQL — no broker                                    |
| [0004](docs/adr/0004-session-tokens.md)                      | 15-minute access JWT, rotating hashed refresh tokens with reuse detection, httpOnly cookie                  |
| [0005](docs/adr/0005-prepaid-bookings-and-idempotency.md)    | Hold-then-pay, webhooks as the source of truth, refunds via the outbox, `Idempotency-Key`                   |
| [0006](docs/adr/0006-time-and-time-zones.md)                 | UTC instants, provider-local working hours, DST-safe slots, UTC database sessions, injected clock           |
| [0007](docs/adr/0007-media-storage.md)                       | Images processed in the API (sharp), stored as immutable WebP keys on disk or S3, deleted via the outbox    |
| [0008](docs/adr/0008-account-deletion.md)                    | Account deletion erases personal data but keeps the row, so the other party's history stays consistent      |
| [0009](docs/adr/0009-languages.md)                           | One message catalog, English and Arabic, rendered per recipient; API error messages stay English (codes)    |
| [0010](docs/adr/0010-two-factor-authentication.md)           | TOTP two-factor with encrypted secrets and recovery codes, required for admins; sessions visible by id      |
| [0011](docs/adr/0011-paymob.md)                              | Paymob (Intention API, Unified Checkout) behind the gateway interface; callbacks routed by our payment id   |
| [0012](docs/adr/0012-notification-channels.md)               | One dispatcher for every message; the in-app row is the claim; channels chosen per category                 |
| [0013](docs/adr/0013-staff-calendars.md)                     | One calendar per staff member: the constraint keys on `COALESCE(staffId, providerId)`; "anyone" under lock  |
| [0014](docs/adr/0014-google-sign-in-and-shared-limits.md)    | Google ID tokens verified on the server, takeover of unverified accounts; optional Redis for rate limits    |

Why Redis is optional: PostgreSQL already provides what a broker or cache would add for correctness — mutual
exclusion (constraints, advisory locks) and a durable queue (`SKIP LOCKED`) — and one stateful system is easier to
operate, back up and reason about. Redis only shares rate-limit counters between API instances, and the limiters
fail open if it is down.

## Project layout

```
src/
  app.ts, server.ts, worker.ts      HTTP app, API process (graceful shutdown), worker process
  config/env.ts                     validated configuration
  core/                             route builder (validation + OpenAPI), auth (+ 2FA gate), errors, transactions
                                    with retry, idempotency, pagination, logging, metrics, error reporting,
                                    shutdown, clock, geo, TOTP, encryption at rest, rate limits (memory / Redis)
  modules/<area>/                   routes · schemas · service · dto per area (auth, users, bookings, availability,
                                    services, categories, providers, staff, media, reviews, reports, favorites,
                                    waitlist, coupons, calendar, payments, notifications, onboarding, admin, stats)
  messaging/                        SMS / WhatsApp (Twilio) and push (Firebase) drivers
  media/                            upload parsing, image processing, storage drivers (local, S3), /media serving
  i18n/                             languages, Accept-Language, localized dates
  jobs/                             outbox queue, runner, handlers, scheduled tasks
  email/                            transport and the message catalog (emails, notices, SMS texts)
prisma/                             schema, migrations (incl. hand-written constraints and triggers), seeds
test/                               integration and unit tests + helpers
docs/                               ADRs, API spec and collection, conventions, performance, observability, deployment, audit
deploy/                             Caddyfile, backup, smoke-test and image dependency-pruning scripts
perf/                               load test and EXPLAIN queries
```

## Operations

- [Observability](docs/observability.md) — request ids, log levels and redaction, Sentry, probes, metrics and alerts.
- [Deployment](docs/deployment.md) — single host with Docker Compose, HTTPS, releases with migrations, backups
  and a tested restore, Paymob / Twilio / Firebase / Google / Redis setup, security checklist.
- [Performance](docs/performance.md) — query plans with and without indexes, load and contention tests.

## Known limitations

- Staff members don't sign in (the provider manages their calendars). Rooms, equipment and group sessions
  (capacity > 1) are not modeled.
- One currency per service; no taxes or invoices. No commission or payouts to providers: the platform account
  receives the payments.
- Paymob, Twilio, Firebase and Google are verified against fakes of their APIs; run one real transaction on each
  before going live. WhatsApp reminders need a template approved by Meta outside a 24-hour conversation.
- "Near me" uses straight-line distance, not travel time; providers without a map pin only appear in city/area
  and text searches.
- Uploaded images are not moderated automatically; users report them and admins act on the queue.
- With `MEDIA_STORAGE=local` the images live on one host's volume; running API instances on several hosts
  needs `MEDIA_STORAGE=s3` (and `REDIS_URL` for shared rate limits).
- API error messages are English; clients show their own text per error `code` (emails, notifications and SMS
  are localized).
- Inside interactive transactions Prisma's pg adapter issues some queries concurrently on one connection, which
  `pg` 8.23 reports with a deprecation warning ("will be removed in pg@9"). Harmless today; pin `pg` 8 until the
  adapter serializes them.
