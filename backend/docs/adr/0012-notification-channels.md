# ADR 0012 — Notification channels: one dispatcher, chosen per category

- Status: accepted
- Date: 2026-10-04

## Context

Email and the in-app feed were the only channels. People in Egypt answer WhatsApp and SMS far more than email,
mobile apps need push, and not everyone wants every message everywhere. Messages are produced in several places
(booking events, reminders, review replies, moderation, waiting lists) by at-least-once jobs.

## Decision

- **One dispatcher** (`dispatch(tx, deliveries)` in `src/modules/notifications/delivery.ts`). A delivery is one
  message to one user in a category (`BOOKING_UPDATES`, `REMINDERS`, `ACTIVITY`): the in-app notification, an
  optional email, and an optional short text. Every producer goes through it.
- **The in-app row is the claim.** It is inserted first with the existing unique `(user, sourceKey)`; only a new
  row fans out to the other channels. A job that runs twice notifies once on every channel, not just in the app.
- **Each channel is an outbox job** (`email.send`, `push.send`, `text.send`) in the same transaction, retried on
  its own; a wrong number or blocked recipient (4xx from the provider) is dropped instead of retried.
- **Preferences per category and channel** (`/me/notification-preferences`). Without a row: email and push on,
  SMS and WhatsApp off. The in-app feed always gets everything; security emails (password, two-factor) ignore
  preferences.
- **Text messages only to a confirmed number.** A phone is confirmed with a 6-digit SMS code (hashed, 10
  minutes, 5 attempts counted atomically, one code a minute and 5 an hour — per account and per number, so
  many accounts cannot flood one phone). The code waits in the outbox encrypted, never in clear text; changing
  the number clears the confirmation. Numbers
  are normalized to E.164 with a default country code (Egypt, 20).
- **Drivers**: Twilio for SMS and WhatsApp, Firebase Cloud Messaging HTTP v1 for push (service-account JWT
  exchanged for an access token, cached; tokens FCM rejects are deleted), plus `log` (development) and
  `memory` (tests). Plain `fetch`, no SDKs.

## Consequences

- WhatsApp delivers free text only inside a 24-hour conversation window; business-initiated reminders need a
  template approved by Meta (configured in Twilio). The sandbox works for testing; production needs that
  approval or WhatsApp stays off.
- SMS costs money per message; reminders default to off for SMS.
- The drivers are verified against fakes of the provider APIs; send one real SMS, WhatsApp and push before
  relying on them.
