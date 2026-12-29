# ADR 0013 — Multi-staff providers: one calendar per staff member

- Status: accepted
- Date: 2026-10-07

## Context

A salon with three barbers or a clinic with two dentists can serve several customers at the same time. With one
calendar per provider (ADR 0002) they could only sell one appointment at a time. Solo providers must keep
working exactly as before.

## Decision

- **Staff members belong to a provider** and do not sign in: the provider sets the services each performs,
  their weekly hours and time off. The provider's own time off (a holiday) closes everyone.
- **A calendar is a staff member's, or the provider's own.** A service assigned to staff is booked with one of
  its active staff (`Booking.staffId`); a service assigned to nobody stays on the provider's calendar
  (`staffId` null), so solo providers and existing bookings are untouched. A staff service whose people are all
  inactive has no times and answers `422 NO_STAFF_AVAILABLE` — it never falls back to the provider's own
  calendar, which would double-book the owner.
- **The guarantee moves to the calendar.** The exclusion constraint keys on `COALESCE("staffId", "providerId")`
  instead of `providerId`: two staff members may overlap, one person never. Staff and user ids are distinct
  UUIDs, so the key cannot collide. Triggers keep a booking's staff member and a staff member's services within
  the same provider (Prisma cannot express a composite foreign key with a nullable column).
- **"Anyone free" is decided under the lock.** Without a requested `staffId`, the first staff member free at
  that time is chosen, the least booked that day first. The choice is made once before the transaction (fast,
  precise errors) and again inside it after the per-provider advisory lock, where it is authoritative — all
  writers of the provider's calendars wait on that lock — so simultaneous requests land on different people
  instead of failing on the constraint. If nobody fits, the error says why: `409 SLOT_TAKEN` if someone would
  have worked then but is booked, otherwise the closed-time reason (`PROVIDER_UNAVAILABLE`,
  `OUTSIDE_WORKING_HOURS`).
- **Slots merge calendars.** For a service with staff, each person's free times are computed as before and
  merged; every slot lists who is free (`staffIds`), and `staffId` narrows to one person.
- **Moving bookings between people.** Rescheduling keeps the staff member unless another is given; the same time
  with another person is a reassignment. Deactivating someone with upcoming bookings is refused until they are
  moved or cancelled.

## Consequences

- Staff cannot see their own schedule in the app; the provider (and the calendar feed) does. Staff accounts
  would be a later addition on top of this model.
- Rooms and equipment, and group sessions (capacity above 1), are still not modeled.
- The provider lock serializes all bookings of one provider, including different staff members; at salon scale
  this costs nothing measurable.
