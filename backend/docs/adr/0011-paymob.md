# ADR 0011 — Paymob for payments in Egypt

- Status: accepted
- Date: 2026-10-04

## Context

Stripe does not onboard merchants in Egypt. Paymob does, and supports what customers there use: cards (Meeza,
Visa, Mastercard) and mobile wallets (Vodafone Cash and others). The booking flow (hold the slot, pay, confirm
on the provider's word, refund on cancellation — ADR 0005) must stay the same whatever the provider.

## Decision

- **A third gateway behind the same interface** (`PaymentGateway`: create, refund, parse webhook), selected by
  `PAYMENTS_PROVIDER=paymob`. Bookings, holds, webhooks, refunds and their jobs do not know which provider runs.
- **Intention API + Unified Checkout.** Starting a checkout creates an intention (amount in piasters, the
  configured integration ids, billing data from the customer) and answers a hosted `checkoutUrl` where the
  customer picks card or wallet; `clientSecret` is kept for SDK-based clients.
- **The callback routes by the signed order id.** Paymob has no idempotency keys, so the API makes sure a payment
  has one intention: starting a checkout first claims the payment row (a `pending:` marker in `providerRef`,
  taken over after 60 s if its holder died); a parallel request waits briefly for the result and otherwise gets
  `409 CHECKOUT_IN_PROGRESS`. The intention's order id is then stored (`providerRef = paymob_order_<id>`), and
  the callback finds the payment by `order.id`, which the HMAC covers. `merchant_order_id` (our
  `<paymentId>.<random>` special reference) is not signed and is never trusted for routing.
- **Callbacks are verified** with HMAC-SHA512 over Paymob's 20 fixed transaction fields (the `hmac` query
  parameter), compared in constant time, and deduplicated by transaction id like Stripe events. A transaction
  of an integration that is not configured here is ignored, and a refund or void is recognized only as a child
  transaction (`has_parent_transaction`), so a signed but unrelated transaction cannot mark a payment refunded.
- **Refunds use the paid transaction**, stored on the payment (`chargeRef`) when the success callback arrives.
  The payment row is locked while a refund is requested, so two refunds cannot both pass the "refundable" check.
- **An unclear refund is never resent.** Without idempotency keys a retried refund could pay back twice. If
  Paymob times out or answers 5xx after the request was sent, the refund is marked `UNKNOWN` and reported; it
  keeps counting against what can be refunded until an administrator checks the dashboard and settles it
  (`POST /admin/refunds/:id/resolve`, succeeded or failed, audited). A late refund callback settles it too. A
  connection that never opened (DNS, refused) is retried as usual.
- **Stored callbacks carry no personal data.** Paymob echoes the billing data (name, email, phone, address);
  it is removed before the delivery is saved in `WebhookEvent`.

## Consequences

- Verified against a scripted fake of the API (request shapes, HMAC, refunds, errors). Before going live, run one
  real payment and one refund in Paymob's test mode and compare the callback with the fake.
- A rare duplicate intention stays unused in Paymob's dashboard.
- Paymob's callback URL is configured in its dashboard: `PUBLIC_API_URL/api/v1/payments/webhooks/paymob`.
