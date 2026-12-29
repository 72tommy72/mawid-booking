# Observability

What the running system tells you, and where to look when something goes wrong.

## Correlation: one id per request

Every request gets an id: the client's `X-Request-Id` if it is well formed (`[A-Za-z0-9._-]{1,100}`), otherwise a new UUID. The same id is:

- echoed in the `X-Request-Id` response header,
- included in every error body as `error.requestId`,
- written on the access-log line (`req.id`),
- attached to reported errors (log line `requestId`, Sentry tag `requestId`).

A user who reports "it failed" can give you the request id from the error response, and you can find the exact log lines and the Sentry event for that request.

## Logs (pino)

One JSON object per line on stdout. In local development in a terminal, output is pretty-printed through `pino-pretty`.

```json
{
  "level": "info",
  "time": "2030-01-06T12:00:00.123Z",
  "service": "booking-api",
  "req": { "id": "4c1e…", "method": "POST", "url": "/api/v1/bookings", "ip": "203.0.113.9" },
  "userId": "9b2f…",
  "res": { "statusCode": 201 },
  "responseTime": 38,
  "msg": "POST /api/v1/bookings 201"
}
```

| Level   | Written for                                                                                                         |
| ------- | ------------------------------------------------------------------------------------------------------------------- |
| `info`  | every request (2xx/3xx), worker start/stop, scheduled tasks that did work                                           |
| `warn`  | 4xx responses, `503 SERVICE_BUSY`, jobs that failed and will retry, skipped scheduled transitions, deadlock retries |
| `error` | 5xx responses, unexpected errors (with stack), dead-lettered jobs, failed scheduled tasks                           |
| `fatal` | the process could not start or crashed                                                                              |

Set the level with `LOG_LEVEL` (`fatal` … `trace`, or `silent`; tests default to `silent`).

**What is never logged.** Request and response headers are not serialized at all, so the `Authorization` header, cookies and `Set-Cookie` never reach a log. As a second line of defence, any field named `password`, `passwordHash`, `currentPassword`, `newPassword`, `token`, `refreshToken` or `accessToken` (top level or one level deep) is replaced with `[REDACTED]`. Request bodies are not logged. `test/logging.test.ts` asserts all of this by logging in and checking the captured output.

`/health`, `/ready` and `/metrics` are not written to the access log (they are polled every few seconds). Image requests under `/media` are logged only when they fail (every page view fetches several), and
are counted in the metrics under the single route label `/media`.

## Errors (Sentry, optional)

Unexpected errors — anything that is not an `AppError` with a 4xx status — are logged at `error` with the stack, request id, user id, method and path, and the client gets a generic `500 INTERNAL_ERROR` body that reveals nothing. Expected conditions (validation, 404, conflicts, `503 SERVICE_BUSY`) are not reported.

Set `SENTRY_DSN` to also send them to Sentry (`SENTRY_RELEASE` tags the release, e.g. the git SHA). The SDK is configured to be minimal: an explicit list of integrations, no tracing, no HTTP instrumentation, and data collection switched off, so no headers, cookies, bodies, query strings or IP addresses leave the process. An event carries the exception with its stack (and source lines), the `component` (`api`/`worker`), the request id, the user id, and method and path.

Also reported:

- a job that failed on its last attempt (dead-lettered, status `FAILED`),
- a scheduled task that threw,
- an error in the worker's poll loop,
- `uncaughtException` / `unhandledRejection` in either process: log, report, flush, exit with code 1 so the supervisor restarts a clean process.

## Health probes

| Endpoint      | Meaning                        | Checks                                                    | Use for                                                    |
| ------------- | ------------------------------ | --------------------------------------------------------- | ---------------------------------------------------------- |
| `GET /health` | the process is up              | nothing external                                          | liveness (restart when failing)                            |
| `GET /ready`  | the instance can serve traffic | database answers `SELECT 1` within 2 s; not shutting down | readiness / load-balancer routing, container `HEALTHCHECK` |

`/ready` answers `503 {"status":"unavailable","checks":{"database":"down"}}` when the database is unreachable or slow, and `503 … "reason":"shutting down"` as soon as the process receives `SIGTERM`, so traffic drains before the server closes. Neither endpoint is rate limited.

## Metrics (Prometheus)

`GET /metrics` in the Prometheus text format. With `METRICS_TOKEN` set, the scraper must send `Authorization: Bearer <token>`; without a token the endpoint is available only outside production (it would otherwise publish business volumes).

| Metric                            | Type      | Labels                           | Notes                                                                                                        |
| --------------------------------- | --------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `http_request_duration_seconds`   | histogram | `method`, `route`, `status_code` | `route` is the declared template (`/api/v1/bookings/:id`), `unmatched` for unknown paths — never the raw URL |
| `booking_create_total`            | counter   | `outcome`                        | `created`, or the error code: `SLOT_TAKEN`, `CUSTOMER_OVERLAP`, `OUTSIDE_WORKING_HOURS`, …                   |
| `booking_transitions_total`       | counter   | `command`, `actor`               | committed state changes (`confirm`/`provider`, `expire`/`system`, …)                                         |
| `jobs_outstanding`                | gauge     | `status`                         | `PENDING`, `RUNNING`, `FAILED` rows in the outbox, read from the database at scrape time                     |
| `jobs_oldest_pending_age_seconds` | gauge     | —                                | age of the oldest due job; growing means the worker is down or behind                                        |
| `process_*`, `nodejs_*`           | various   | —                                | prom-client defaults: CPU, memory, event-loop lag, GC, handles                                               |

Every series also carries `service="booking-api"`.

Useful queries:

```promql
# p95 latency per route
histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket[5m])))

# share of booking attempts that lost a race for the slot
sum(rate(booking_create_total{outcome="SLOT_TAKEN"}[1h])) / sum(rate(booking_create_total[1h]))

# alert: the worker is not draining the outbox
jobs_oldest_pending_age_seconds > 300
```

Suggested alerts: 5xx rate above 1 % for 5 minutes; `/ready` failing; `jobs_oldest_pending_age_seconds > 300`; `jobs_outstanding{status="FAILED"}` increasing.
