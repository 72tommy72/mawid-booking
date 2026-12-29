// Runs in every test worker before any module is imported.
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
    process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/booking_test';
process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-that-is-at-least-32-chars';
process.env.BCRYPT_ROUNDS ??= '4';
process.env.EMAIL_TRANSPORT = 'memory';
process.env.RATE_LIMIT_MAX ??= '100000';
process.env.AUTH_RATE_LIMIT_MAX ??= '100000';
process.env.LOG_LEVEL ??= 'silent';
process.env.PAYMENTS_PROVIDER ??= 'fake';
process.env.PAYMENTS_WEBHOOK_SECRET ??= 'test-webhook-secret-0123456789abcdef';
// text messages and pushes are captured in memory (src/messaging)
process.env.SMS_PROVIDER = 'memory';
process.env.PUSH_PROVIDER = 'memory';
// uploaded images go to a throwaway directory (keys are unique, so workers can share it)
process.env.MEDIA_STORAGE = 'local';
process.env.MEDIA_DIR ??= join(tmpdir(), 'booking-media-test');
process.env.MEDIA_PUBLIC_URL ??= 'http://media.test/media';
