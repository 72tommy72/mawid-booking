# Deployment

A single Linux host running Docker is enough for this system: Caddy terminates HTTPS and proxies to the API, a worker process drains the job outbox, PostgreSQL stores everything, uploaded images live on a volume (or in an S3 bucket), and a backup container dumps the database and archives the images every night. All of it is described in `docker-compose.prod.yml`.

```
Internet ──443──▶ Caddy ──▶ api (Node, :3000) ──┐
                   (HTTPS,     worker (Node) ───┤──▶ PostgreSQL 16 ◀── backup (pg_dump + media, nightly)
                    HSTS)                        │
                                   SMTP ◀────────┤
                          media volume / S3 ◀────┘
```

## 1. Prepare the host

- A VM with 1–2 vCPU and 2 GB RAM is plenty to start. Docker Engine 24+ with the Compose plugin (`docker compose version`).
- A DNS `A`/`AAAA` record for the API domain (e.g. `api.example.com`) pointing at the host.
- Firewall: allow 22 (SSH), 80 and 443 (TCP) plus 443/UDP (HTTP/3); nothing else. PostgreSQL is not published by the production stack.
- An SMTP account for transactional email (any provider: SES, Postmark, Mailgun, your mail host).

## 2. Configure

Clone the repository on the host and create `.env` next to `docker-compose.prod.yml`:

```bash
git clone <repo-url> booking && cd booking
cp .env.example .env
chmod 600 .env
```

Set at least these values:

| Variable                                                                        | Value                                                                                                                                                     |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DOMAIN`                                                                        | public hostname of the API, e.g. `api.example.com` (Caddy obtains the certificate)                                                                        |
| `ACME_EMAIL`                                                                    | email for Let's Encrypt notices                                                                                                                           |
| `POSTGRES_PASSWORD`                                                             | long random value: `openssl rand -hex 24`. Use URL-safe characters; it is embedded in `DATABASE_URL`                                                      |
| `POSTGRES_DB`                                                                   | e.g. `booking`                                                                                                                                            |
| `JWT_ACCESS_SECRET`                                                             | `openssl rand -hex 48`. Rotating it signs everyone out of their access tokens (refresh tokens keep working)                                               |
| `APP_URL`                                                                       | the web client's URL, used in email links, e.g. `https://app.example.com`                                                                                 |
| `CORS_ORIGINS`                                                                  | the web client's origin(s), comma-separated                                                                                                               |
| `EMAIL_TRANSPORT`                                                               | `smtp`                                                                                                                                                    |
| `EMAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | your SMTP provider's settings                                                                                                                             |
| `DATA_ENCRYPTION_KEY`                                                           | `openssl rand -hex 48`, set once (required): it encrypts two-factor secrets and the SMS codes waiting to be sent; changing it later makes them unreadable |

Optional: `SENTRY_DSN` and `SENTRY_RELEASE` (error reporting), `METRICS_TOKEN` (Prometheus), `LOG_LEVEL`, `BACKUP_RETENTION_DAYS` (default 14), rate-limit and booking-policy settings (see `.env.example`), and the integrations in [section 4](#4-integrations).

**Images.** By default uploaded images go to the `media` volume and the API serves them at `https://DOMAIN/media/…` (the compose file sets `PUBLIC_API_URL` from `DOMAIN`). To use a bucket instead — required if the API runs on more than one host — set `MEDIA_STORAGE=s3`, `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT` for non-AWS stores (R2, MinIO, Spaces), the access keys (or an instance role), and `MEDIA_PUBLIC_URL` to the bucket's public or CDN URL. The bucket must allow public reads of its objects; the API only writes and deletes. `MEDIA_MAX_UPLOAD_MB` limits upload size (default 5).

`NODE_ENV=production`, `TRUST_PROXY=1`, `DATABASE_URL`, `PUBLIC_API_URL` and `MEDIA_DIR` are set by the compose file; values for them in `.env` are ignored.

The application validates its configuration on start and refuses to run with a missing or invalid value, naming the variable.

## 3. First deploy

```bash
docker compose -f docker-compose.prod.yml build          # or pull prebuilt images, see below
docker compose -f docker-compose.prod.yml up -d db
docker compose -f docker-compose.prod.yml run --rm migrate
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml ps             # api: healthy, caddy/worker/backup: running
deploy/smoke.sh https://api.example.com
```

Caddy requests the TLS certificate on first start; that needs DNS already pointing at the host and ports 80/443 reachable.

Create the first administrator, since no endpoint can grant that role:

```bash
docker compose -f docker-compose.prod.yml exec db psql -U postgres -d booking \
  -c "UPDATE \"User\" SET role = 'ADMIN' WHERE email = 'you@example.com';"
```

(register that account through the API first). In production administrators must turn on two-factor authentication before anything else (`TWO_FACTOR_REQUIRED_FOR_ADMINS`, on by default): sign in, then `POST /api/v1/me/2fa/setup` and `/enable` with an authenticator app, and keep the recovery codes somewhere safe. Demo data is for development only; don't run the seed in production.

### Prebuilt images

CI pushes `ghcr.io/<owner>/<repo>:<tag>` and `…-tools:<tag>` for every `v*` tag. To deploy those instead of building on the host, set in `.env`:

```bash
API_IMAGE=ghcr.io/<owner>/<repo>:v1.2.0
TOOLS_IMAGE=ghcr.io/<owner>/<repo>-tools:v1.2.0
```

and use `docker compose -f docker-compose.prod.yml pull` in place of `build`.

## 4. Integrations

Each one is off until configured; the API refuses to start with half a configuration and names what is missing. All of them were built and tested against fakes of the providers' APIs, so **make one real round trip on each before relying on it**.

**Paymob (payments in Egypt)** — `PAYMENTS_PROVIDER=paymob`.

1. In the Paymob dashboard, copy the secret key, the public key and the HMAC secret (Settings → Account info), and the integration ids of the methods to offer (Developers → Payment integrations: card, mobile wallet…).
2. Set `PAYMOB_SECRET_KEY`, `PAYMOB_PUBLIC_KEY`, `PAYMOB_INTEGRATION_IDS` (comma-separated) and `PAYMENTS_WEBHOOK_SECRET` = the HMAC secret. `PAYMOB_API_URL` defaults to `https://accept.paymob.com` (other regions: `https://uae.paymob.com`, `https://ksa.paymob.com`, `https://oman.paymob.com`).
3. Set the **transaction processed callback** of each integration to `https://DOMAIN/api/v1/payments/webhooks/paymob` (`PUBLIC_API_URL` must be the public URL: it is sent with every intention).
4. In test mode, book a prepaid service, open the `checkoutUrl` from `POST /bookings/:id/payment`, pay with a test card, and check that the booking became `PENDING`/`CONFIRMED`; then cancel it and check the refund in the dashboard. A refund the provider does not answer (a timeout after the request was sent) is marked `UNKNOWN`, is never retried automatically, and keeps counting against what can still be refunded: see [Refunds with an unknown outcome](#7-operating-it).

**Stripe** (outside Egypt) — `PAYMENTS_PROVIDER=stripe`, `STRIPE_SECRET_KEY`, and `PAYMENTS_WEBHOOK_SECRET` = the signing secret of a webhook endpoint at `https://DOMAIN/api/v1/payments/webhooks/stripe` (events `payment_intent.succeeded`, `payment_intent.payment_failed`, `refund.updated`).

**SMS and WhatsApp (Twilio)** — `SMS_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_SMS_FROM` (a number, or a Messaging Service SID `MG…`, which also handles sender rules per country) and/or `TWILIO_WHATSAPP_FROM`. SMS confirms phone numbers and carries the notifications people turn on. WhatsApp only delivers free text inside a 24-hour conversation; for reminders register a message template with Meta through Twilio, or leave `TWILIO_WHATSAPP_FROM` unset. `PHONE_DEFAULT_COUNTRY_CODE` (default 20) completes local numbers. Confirmation codes are limited to one a minute and five an hour per account and per number, and travel to the worker encrypted.

**Push (Firebase Cloud Messaging)** — create a service account with the "Firebase Cloud Messaging API Admin" role in the Firebase project, download its JSON key, and set `PUSH_PROVIDER=fcm`, `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL` and `FCM_PRIVATE_KEY` (the `private_key` value on one line with its `\n` escapes). The apps register their FCM token with `POST /api/v1/me/devices` after sign-in and remove it on sign-out.

**Sign in with Google** — create OAuth client ids (Google Cloud console → APIs & Services → Credentials) for the web client and each mobile app, and list them in `GOOGLE_CLIENT_IDS`. The clients send the ID token to `POST /api/v1/auth/google`.

**Redis (several API instances)** — with more than one API container, set `REDIS_URL=redis://redis:6379` and add a Redis service, so rate limits are shared:

```yaml
redis:
  image: redis:7-alpine
  restart: unless-stopped
  command: ['redis-server', '--save', '', '--appendonly', 'no']
```

It holds only counters (no persistence, no backups needed); if it is down, requests pass and the error is logged.

## 5. Releasing a new version

```bash
git pull                                                  # or bump API_IMAGE/TOOLS_IMAGE
docker compose -f docker-compose.prod.yml build           # or: pull
docker compose -f docker-compose.prod.yml run --rm migrate
docker compose -f docker-compose.prod.yml up -d api worker
deploy/smoke.sh https://api.example.com
```

What happens to traffic: the new `api` container starts; the old one receives `SIGTERM`, fails `/ready` immediately, keeps serving for `SHUTDOWN_DRAIN_DELAY_MS` (5 s) while Caddy's health check notices, then stops accepting connections and lets in-flight requests finish (up to 8 s). The worker finishes its current batch; jobs that were leased but not finished are retried by the next worker. With a single API container there is still a short window where Caddy has no upstream; clients see `502` for a few seconds. Zero-downtime needs two API replicas (`docker compose up -d --scale api=2`) or a blue/green pair behind Caddy.

**Migrations run before the new code**, so every migration must be compatible with the previous release (expand → deploy → contract):

- add columns as nullable or with a default; backfill in a job; add `NOT NULL` in a later release;
- rename in three steps (add new, write both, drop old) rather than `RENAME COLUMN`;
- never drop a column or table in the same release that stops using it.

**Rollback** means redeploying the previous image. Migrations are forward-only; a migration that has to be undone gets a new migration that reverses it.

## 6. Backups and restore

The `backup` service writes `booking-<UTC timestamp>.dump` (`pg_dump` custom format) and `media-<UTC timestamp>.tar.gz` (the uploaded images) to the `backups` volume every `BACKUP_INTERVAL_SECONDS` (default 24 h) and deletes files older than `BACKUP_RETENTION_DAYS`. Each file is written to a temporary name and renamed when complete. With `MEDIA_STORAGE=s3`, turn on versioning on the bucket instead; the media archive is then empty.

A backup on the same disk is not a backup. Copy the volume off the host, for example with a nightly cron entry on the host using `rclone` to object storage:

```bash
# /etc/cron.d/booking-offsite  (runs at 03:30, after the dump)
30 3 * * * root docker run --rm -v booking_backups:/backups:ro -v /root/.config/rclone:/config/rclone \
  rclone/rclone copy /backups remote:booking-backups --max-age 48h
```

(the volume name is `<project>_backups`; check with `docker volume ls`).

Restore into a fresh database (practise this once before you need it):

```bash
# 1. stop writers
docker compose -f docker-compose.prod.yml stop api worker
# 2. recreate the database and restore the chosen dump
docker compose -f docker-compose.prod.yml exec db dropdb -U postgres booking
docker compose -f docker-compose.prod.yml exec db createdb -U postgres booking
docker compose -f docker-compose.prod.yml exec -T db pg_restore -U postgres -d booking --no-owner \
  < booking-20300107T000000Z.dump
# 3. bring the application back and verify
docker compose -f docker-compose.prod.yml up -d api worker
deploy/smoke.sh https://api.example.com
```

The dump contains the `_prisma_migrations` table, so `migrate deploy` afterwards applies only migrations newer than the backup.

Restore the images from the archive of the same night (step 2½, while `api` and `worker` are stopped):

```bash
docker run --rm -v booking_media:/media -v "$PWD":/restore alpine \
  sh -c 'rm -rf /media/* && tar -xzf /restore/media-20300107T000000Z.tar.gz -C /media && chown -R 1000:1000 /media'
```

The archive is taken right after the dump, so the two match except for images added or removed in those few seconds: an extra file is harmless, and a photo removed in between comes back as a broken image that its owner can delete again.

## 7. Operating it

- **Logs**: `docker compose -f docker-compose.prod.yml logs -f api worker` — one JSON object per line, rotated by Docker (5 × 20 MB per container). Search by request id to follow one request (see [observability.md](observability.md)).
- **Health**: `/health` (process up) and `/ready` (database reachable, not shutting down). The container `HEALTHCHECK` uses `/ready`.
- **Errors**: set `SENTRY_DSN` to receive unexpected errors, dead-lettered jobs and crashes.
- **Metrics**: `/metrics` is blocked at Caddy. Run Prometheus on the compose network (or over a private network) and scrape `http://api:3000/metrics` with `Authorization: Bearer $METRICS_TOKEN`.
- **Refunds with an unknown outcome**: `GET /api/v1/admin/refunds` lists them (each one is also reported to Sentry). Look the payment up in the provider's dashboard by `chargeRef`, then settle it with `POST /api/v1/admin/refunds/:id/resolve` — `{ "outcome": "succeeded", "providerRef": "<refund id>", "note": "…" }` if the money went back (the booking and the customer are updated as for any refund), or `"failed"` if it did not (the amount can be refunded again). Audited.
- **Stored webhooks**: `WebhookEvent` keeps each delivery for 90 days for support, without the customer's name, email, phone or address (they are removed before saving).
- **Failed jobs**: `SELECT id, name, attempts, "lastError" FROM "Job" WHERE status = 'FAILED';` Re-queue one with `UPDATE "Job" SET status = 'PENDING', attempts = 0, "runAt" = now() WHERE id = '…';`
- **Scaling**: the API is stateless apart from the local image volume and can be scaled horizontally on one host as is, or across hosts with `MEDIA_STORAGE=s3`; so can the worker (jobs are claimed with `FOR UPDATE SKIP LOCKED`, scheduled tasks are idempotent). Size `DATABASE_POOL_MAX` so that `replicas × pool` stays well below PostgreSQL's `max_connections` (100 by default).
- **Disk**: watch the `media` volume (`docker system df -v`). Deleted images are removed by the worker; an image is at most a few hundred KB after processing.

## 8. Security checklist

- [ ] `.env` is `chmod 600`, not in git, and holds unique random secrets
- [ ] only ports 22/80/443 are open; SSH uses keys, password login disabled
- [ ] `CORS_ORIGINS` lists only your web client's origins
- [ ] `EMAIL_TRANSPORT=smtp` (the `log` transport prints nothing sensitive in production, but sends nothing either)
- [ ] backups are copied off the host and a restore has been tested
- [ ] `METRICS_TOKEN` set if Prometheus is used; `/metrics` stays unreachable from the internet
- [ ] `DATA_ENCRYPTION_KEY` set to its own random value (not the JWT secret) and kept with the other secrets
- [ ] every administrator has two-factor authentication on and has stored the recovery codes
- [ ] payment, SMS and push credentials are live keys only on the production host; webhook/callback secrets set
- [ ] OS security updates enabled (`unattended-upgrades` on Debian/Ubuntu); images rebuilt regularly for base-image patches
