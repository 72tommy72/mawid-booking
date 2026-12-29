-- P5-2: integrity rules the application already follows, now guaranteed by the database.

-- Emails are normalized (trimmed, lowercased) by the API, so the unique index on "email" is
-- effectively case-insensitive. The CHECK makes a non-normalized write (e.g. a manual SQL insert)
-- impossible, so "A@x.com" and "a@x.com" can never become two accounts.
ALTER TABLE "User" ADD CONSTRAINT user_email_normalized CHECK ("email" = lower(btrim("email")));

-- ISO-4217 style currency codes
ALTER TABLE "Service" ADD CONSTRAINT service_currency_iso CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "Booking" ADD CONSTRAINT booking_currency_iso CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "Booking" ADD CONSTRAINT booking_price_non_negative CHECK ("priceAmount" >= 0);
