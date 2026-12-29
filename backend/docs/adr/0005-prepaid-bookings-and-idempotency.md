# ADR 0005 — Prepaid bookings: hold, pay, confirm by webhook; idempotent writes

- Status: accepted
- Date: 2026-09-25

## Context

Some services (event packages, long sessions) must be paid when booked. Payment happens at an external
provider, completes asynchronously (3-D Secure, bank redirects), and is reported by webhooks that can
arrive late, twice, out of order, or never. Meanwhile the slot must not be sold twice, and a customer who
pays for a slot that was released must get the money back. Clients on mobile networks retry requests
whose response they did not receive.

## Decision

**Hold, then pay.** A booking of a prepaid service is created `AWAITING_PAYMENT` with `holdExpiresAt =
now + PAYMENT_HOLD_MINUTES`. The hold is a real booking row, so the exclusion constraints (ADR 0002)
protect it like any other; the provider is not notified yet. A `Payment` row (amount and currency copied
from the booking) is created in the same transaction.

**Checkout outside transactions.** `POST /bookings/:id/payment` calls the provider (Stripe PaymentIntent)
with the payment id as the provider idempotency key and returns the client secret. It never runs inside a
database transaction, and calling it again returns the same intent — a retry can't create a second charge.

**The webhook is the source of truth.** The client's "payment succeeded" screen changes nothing on the
server. `POST /payments/webhooks/:provider` verifies the signature over the **raw** body (mounted before the
JSON parser; timestamp tolerance against replays), then in **one transaction**: inserts a `WebhookEvent`
keyed by `(provider, eventId)` (`ON CONFLICT DO NOTHING` — a replay or a concurrent duplicate, which waits on
the unique index, becomes a no-op), locks the payment row, applies the event, marks the event processed.
Any failure rolls all of it back and answers 5xx, so the provider retries.

- Success on a held booking → `PENDING` (manual confirmation) or `CONFIRMED`, a `PAID` event, and the usual
  "new booking" notifications. A wrong amount or currency is never confirmed; it is flagged and reported.
- Success after the hold expired or the booking was cancelled → automatic full refund.

**Refunds through the outbox.** Cancelling or rejecting a paid booking creates a `Refund` row and a
`payment.refund` job in the same transaction (ADR 0003). The worker calls the provider with the refund id as
idempotency key, so a retried job never refunds twice; the result (or a later refund webhook) completes it
exactly once (`PENDING → SUCCEEDED` is a conditional update).

**Holds expire.** A task running every minute expires overdue holds (payment `CANCELED`, customer told).
Overdue holds are also treated as free by availability and conflict checks, and are expired under the
provider lock by whoever books that time, so a slot is never blocked by an abandoned checkout.

**Idempotency-Key.** `POST /bookings` and checkout accept an `Idempotency-Key` header (per user, 24 h).
The first request's outcome — success or a 4xx business error such as `SLOT_TAKEN` — is stored and replayed
(`Idempotent-Replayed: true`); the same key with a different body is refused (422); a request still in flight
answers 409; 5xx outcomes are not stored so the retry runs again; a reservation abandoned by a crash is taken
over after a minute.

**Provider-agnostic.** A small `PaymentGateway` interface (create, refund, parse webhook) with a Stripe
adapter and a fake one. The fake signs webhooks like Stripe and powers the tests and a development-only
"complete payment" endpoint; it refuses to start in production. `PAYMENTS_PROVIDER=none` disables prepaid
services entirely.

## Alternatives considered

| Option                                               | Why not                                                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Confirm on the client's success callback             | Forgeable and lost when the tab closes; webhooks are signed and retried                                       |
| Pay first, create the booking in the webhook         | The slot isn't held while paying: two people can pay for the same time, and one needs a refund every time     |
| Stripe Checkout Sessions (hosted page)               | Also fine; PaymentIntents keep the flow in the app and map one-to-one onto the hold. Swappable in the adapter |
| Keep bookings `PENDING` with a separate payment flag | Mixes "waiting for the provider" with "waiting for money"; the state machine and emails get murky             |
| Calling the provider inside the booking transaction  | Holds row locks during a network call and can charge for a transaction that then rolls back                   |

## Consequences

- One more status in every "active booking" query; `ACTIVE_BOOKING_STATUSES` and `holdingTime()` are the
  single definitions.
- Two migrations: PostgreSQL cannot use an enum value in the transaction that added it.
- Money state lives in `Payment`/`Refund`; the booking history (`BookingEvent`) records `PAID` and `REFUNDED`.
- The Stripe adapter is tested offline with Stripe's own signed test headers; a live test needs test keys.
