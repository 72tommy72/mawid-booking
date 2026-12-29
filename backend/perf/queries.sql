-- Usage: psql "$DATABASE_URL" -v provider_id=<uuid> -v customer_id=<uuid> -v service_id=<uuid> -f perf/queries.sql
\echo '== Q1 provider schedule (next 7 days)'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON) SELECT * FROM "Booking" WHERE "providerId"=:'provider_id' AND "startAt" >= now() AND "startAt" < now() + interval '7 days' ORDER BY "startAt", id LIMIT 21;
\echo '== Q2 customer history (keyset page)'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON) SELECT * FROM "Booking" WHERE "customerId"=:'customer_id' ORDER BY "startAt" DESC, id DESC LIMIT 21;
\echo '== Q3 busy intervals for slot generation (1 day)'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON) SELECT "startAt","blockedUntil" FROM "Booking" WHERE "providerId"=:'provider_id' AND status IN ('PENDING','CONFIRMED') AND "startAt" < now() + interval '2 days' AND "blockedUntil" > now() + interval '1 day';
\echo '== Q4 reviews of a service (page 1)'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON) SELECT * FROM "Review" WHERE "serviceId"=:'service_id' ORDER BY "createdAt" DESC, id LIMIT 20;
\echo '== Q5 review eligibility'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON) SELECT id FROM "Booking" WHERE "serviceId"=:'service_id' AND "customerId"=:'customer_id' AND status='COMPLETED' LIMIT 1;
\echo '== Q6 already reviewed?'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON) SELECT id FROM "Review" WHERE "serviceId"=:'service_id' AND "userId"=:'customer_id' LIMIT 1;
\echo '== Q7 booking history events'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON) SELECT * FROM "BookingEvent" WHERE "bookingId"=(SELECT id FROM "Booking" LIMIT 1) ORDER BY "createdAt", id;
