-- P2-5: a customer cannot hold two active bookings at the same time (any providers).
-- Uses [startAt, endAt): the provider's buffer does not concern the customer.
ALTER TABLE "Booking" ADD CONSTRAINT booking_customer_no_overlap EXCLUDE USING gist (
    "customerId" WITH =,
    tstzrange("startAt", "endAt", '[)') WITH &&
) WHERE (status IN ('PENDING', 'CONFIRMED'));
