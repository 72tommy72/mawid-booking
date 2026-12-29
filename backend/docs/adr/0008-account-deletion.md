# ADR 0008 — Account deletion erases personal data and keeps the row

- Status: accepted
- Date: 2026-09-25

## Context

People must be able to leave and take their data with them. But a booking involves two parties: a provider's
schedule, revenue and reviews refer to customers, and a customer's history refers to providers. Deleting user
rows would either cascade into the other party's records or leave dangling references, and payments must stay
auditable.

## Decision

- **Deletion is anonymization.** The `User` row stays with `deletedAt` set, name "Deleted user", a unique
  unroutable email (`deleted-<id>@deleted.invalid`; the reserved `.invalid` domain is refused everywhere an
  address is entered, so nobody can occupy a future placeholder), a random password hash, no phone, inactive
  (a CHECK keeps deleted accounts inactive). What the user wrote in provider applications is erased too. Everything that is only personal goes: business profile, avatar and photos (files
  deleted through the outbox), sessions, one-time tokens, notifications, idempotency keys, schedule.
- **Commitments to others are honoured first.** Upcoming customer bookings are cancelled through the normal
  customer command (so paid ones are refunded and providers are notified). If one can no longer be cancelled
  (inside the provider's cancellation window) deletion is refused until it is over — deleting must not become a
  way around that window. A provider with upcoming appointments must cancel or complete them first, the same
  rule as an admin demotion.
- **What others own stays**: past bookings, payments and refunds, reviews (shown as "Deleted user"), audit log
  entries.
- **Re-authentication**: deletion and email change require the current password and are rate-limited like
  sign-in. An email change is announced to the current address at once, and a new password (reset or change)
  cancels a pending one — someone who had the old password cannot finish moving the account to their
  address. Administrators cannot delete themselves; deleted accounts cannot be reactivated by an admin.
- **Nothing sneaks in afterwards**: writes that were already in flight when the account was deleted (a photo
  upload, a profile edit) take the same user-row lock and are refused once the account is inactive.
- **After deletion nobody writes to the account**: booking messages skip deleted recipients (their address is
  gone); a goodbye email goes to the real address, enqueued before it is erased.
- **Export** (`GET /me/export`) returns everything stored about the caller as JSON, without token material.

## Consequences

- The email address is free again right away; registering with it creates a new, unrelated account.
- Reviews keep their text. A review is public content the user chose to publish; removing it would also change
  the provider's rating. Users can delete their reviews before deleting the account.
