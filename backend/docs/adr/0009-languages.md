# ADR 0009 — Emails and notifications in the recipient's language

- Status: accepted
- Date: 2026-09-25

## Context

The first market is Egypt: many users read Arabic first, and both parties of a booking may prefer different
languages. Messages are produced by the worker, long after the request that caused them.

## Decision

- **The language belongs to the user** (`User.locale`: `en` or `ar`). It is taken from the registration form,
  else from the browser's `Accept-Language`, and can be changed with `PATCH /me`.
- **One catalog per language** (`src/email/templates.ts`) for every email and in-app notice. A message is
  written once as lines with emphasis markers and rendered three ways: HTML email (escaped, right-to-left
  layout for Arabic), its plain-text part, and the in-app notice. Channels cannot drift apart.
- **Rendered per recipient, at send time.** A booking message to a customer in English and a provider in
  Arabic produces one message each; dates are formatted in the provider's time zone in the reader's language
  (Arabic day and month names, Western digits like the rest of the app). In-app notifications are stored in the
  recipient's language when created.
- **API error messages stay English.** Clients localize by the stable `code` (`SLOT_TAKEN`, …) — the API does
  not negotiate languages per request. Catalog content (service names, reasons) is shown as its author wrote it;
  category names carry both languages.

## Consequences

- Adding a language means one more enum value and one more entry per message. The booking catalogs and shared
  strings are typed per language, so the compiler points at every missing booking message; the account and
  onboarding messages branch on the language and need the new branch added by hand.
- A notification keeps the language it was created in if the user switches later.
