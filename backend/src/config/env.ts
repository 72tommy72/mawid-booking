import 'dotenv/config';
import { resolve } from 'node:path';
import { z } from 'zod';

/**
 * Single source of configuration. Parsed once at startup; the process refuses
 * to start with a clear message when something required is missing or invalid.
 */
const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');
/** `KEY=` in a .env file means "not set". */
const blankAsUnset = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === '' ? undefined : v), schema);

const EnvSchema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.url(),
    /** Max connections in the node-postgres pool used by Prisma. */
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),

    /** Public URL of the web client; used to build links in emails. */
    APP_URL: z.url().default('http://localhost:5173'),
    /** Public base URL of this API, e.g. https://api.example.com (locally stored images are served under it). */
    PUBLIC_API_URL: blankAsUnset(z.url().optional()),
    /** Comma-separated list of browser origins allowed by CORS. */
    CORS_ORIGINS: z.string().default('http://localhost:5173'),
    /** Express `trust proxy` setting: number of proxy hops in front of the app. */
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
    BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
    /** Key of the encryption of secrets at rest (TOTP). Unset: derived from JWT_ACCESS_SECRET. */
    DATA_ENCRYPTION_KEY: blankAsUnset(
        z.string().min(32, 'DATA_ENCRYPTION_KEY must be at least 32 characters').optional(),
    ),
    /** Administrators must turn on two-factor authentication before using the API. Default: on in production. */
    TWO_FACTOR_REQUIRED_FOR_ADMINS: blankAsUnset(bool.optional()),
    /** Sign in with Google: OAuth client ids (web, Android, iOS), comma-separated. Unset = off. */
    GOOGLE_CLIENT_IDS: blankAsUnset(z.string().optional()),
    /** Name shown next to the account in authenticator apps. */
    TOTP_ISSUER: z.string().trim().min(1).max(60).default('Booking System'),

    EMAIL_TRANSPORT: z.enum(['smtp', 'log', 'memory']).default('log'),
    EMAIL_FROM: z.string().default('Booking System <no-reply@booking.local>'),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_SECURE: bool.default(false),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),

    RATE_LIMIT_WINDOW_MS: z.coerce
        .number()
        .int()
        .positive()
        .default(15 * 60 * 1000),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
    /** Shared rate-limit counters for several API instances (redis://…); unset = in memory. */
    REDIS_URL: blankAsUnset(z.url().optional()),

    /** Slot grid in minutes (09:00, 09:15, …). */
    SLOT_STEP_MINUTES: z.coerce.number().int().min(5).max(120).default(15),
    /** Bookings must start at least this many minutes from now. */
    BOOKING_MIN_LEAD_MINUTES: z.coerce.number().int().min(0).default(60),
    /** How far ahead customers can book. */
    BOOKING_HORIZON_DAYS: z.coerce.number().int().min(1).max(365).default(60),

    JOBS_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
    JOBS_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(10),
    /** Reminders go out this many hours before a confirmed booking starts. */
    REMINDER_LEAD_HOURS: z.coerce.number().int().min(1).max(168).default(24),

    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

    /** Error tracking is off unless a Sentry DSN is set. */
    SENTRY_DSN: blankAsUnset(z.url().optional()),
    /** Release identifier attached to reported errors (e.g. the git SHA baked into the image). */
    SENTRY_RELEASE: blankAsUnset(z.string().optional()),

    /** Must exceed the reverse proxy's upstream keep-alive idle timeout (Caddy is set to 30 s). */
    HTTP_KEEP_ALIVE_TIMEOUT_MS: z.coerce.number().int().min(1000).default(65_000),
    /** After SIGTERM, /ready fails for this long before the listener closes (0 without a load balancer). */
    SHUTDOWN_DRAIN_DELAY_MS: z.coerce.number().int().min(0).default(0),
    /** In-flight work gets this long to finish; keep it below the orchestrator's kill timeout (Docker: 10 s). */
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(100).default(8_000),

    /**
     * Prepaid services: "none" disables them, "fake" simulates a provider (development, tests;
     * refused in production), "stripe" uses Stripe PaymentIntents.
     */
    PAYMENTS_PROVIDER: z.enum(['none', 'fake', 'stripe', 'paymob']).default('none'),
    /** Webhook signing secret (Stripe: whsec_…; Paymob: the HMAC secret; fake: any string of 32+ characters). */
    PAYMENTS_WEBHOOK_SECRET: blankAsUnset(z.string().min(16).optional()),
    STRIPE_SECRET_KEY: blankAsUnset(z.string().startsWith('sk_').optional()),
    /** Paymob (Egypt): keys from the dashboard (Settings → Account info) and the integration ids to offer. */
    PAYMOB_SECRET_KEY: blankAsUnset(z.string().min(10).optional()),
    PAYMOB_PUBLIC_KEY: blankAsUnset(z.string().min(10).optional()),
    /** Comma-separated integration ids (e.g. card,wallet): "4567890,4567891". */
    PAYMOB_INTEGRATION_IDS: blankAsUnset(
        z
            .string()
            .regex(/^\d+(,\s*\d+)*$/, 'PAYMOB_INTEGRATION_IDS must be comma-separated numbers')
            .optional(),
    ),
    PAYMOB_API_URL: z.url().default('https://accept.paymob.com'),
    /** How long a prepaid booking holds its slot while the customer pays. */
    PAYMENT_HOLD_MINUTES: z.coerce.number().int().min(5).max(120).default(15),

    /** Where uploaded images go: "local" (MEDIA_DIR, served at /media) or "s3" (any S3-compatible store). */
    MEDIA_STORAGE: z.enum(['local', 's3']).default('local'),
    /** Directory of the local media storage (a persistent volume in production). */
    MEDIA_DIR: z.string().min(1).default('storage/media'),
    /** Public base URL of stored images: required with s3 (bucket or CDN URL); local default PUBLIC_API_URL/media. */
    MEDIA_PUBLIC_URL: blankAsUnset(z.url().optional()),
    MEDIA_MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(25).default(5),
    S3_BUCKET: blankAsUnset(z.string().min(3).optional()),
    S3_REGION: z.string().min(1).default('us-east-1'),
    /** Custom endpoint for S3-compatible stores (Cloudflare R2, MinIO, DigitalOcean Spaces…). */
    S3_ENDPOINT: blankAsUnset(z.url().optional()),
    /** Without keys the AWS default credential chain applies (instance role, environment, profile). */
    S3_ACCESS_KEY_ID: blankAsUnset(z.string().optional()),
    S3_SECRET_ACCESS_KEY: blankAsUnset(z.string().optional()),
    S3_FORCE_PATH_STYLE: bool.default(false),

    /** Text messages (phone codes, reminders): none | log (development) | memory (tests) | twilio. */
    SMS_PROVIDER: z.enum(['none', 'log', 'memory', 'twilio']).default('none'),
    TWILIO_ACCOUNT_SID: blankAsUnset(z.string().startsWith('AC').optional()),
    TWILIO_AUTH_TOKEN: blankAsUnset(z.string().min(16).optional()),
    /** Sender of SMS: a phone number (+1…) or a Messaging Service SID (MG…). */
    TWILIO_SMS_FROM: blankAsUnset(z.string().min(4).optional()),
    /** WhatsApp sender number (+…); unset = no WhatsApp channel. */
    TWILIO_WHATSAPP_FROM: blankAsUnset(
        z
            .string()
            .regex(/^\+[1-9][0-9]{6,14}$/)
            .optional(),
    ),
    /** Country calling code for numbers typed without one (01001234567 → +201001234567). */
    PHONE_DEFAULT_COUNTRY_CODE: z
        .string()
        .regex(/^[1-9][0-9]{0,2}$/)
        .default('20'),

    /** Push notifications: none | log (development) | memory (tests) | fcm (Firebase Cloud Messaging). */
    PUSH_PROVIDER: z.enum(['none', 'log', 'memory', 'fcm']).default('none'),
    /** Firebase service account: project id, client email and private key (\n escapes allowed). */
    FCM_PROJECT_ID: blankAsUnset(z.string().min(2).optional()),
    FCM_CLIENT_EMAIL: blankAsUnset(z.email().optional()),
    FCM_PRIVATE_KEY: blankAsUnset(z.string().includes('PRIVATE KEY').optional()),

    /** Bearer token Prometheus must send to GET /metrics. Without it /metrics is off in production. */
    METRICS_TOKEN: blankAsUnset(z.string().min(16, 'METRICS_TOKEN must be at least 16 characters').optional()),
});

function loadConfig() {
    const parsed = EnvSchema.safeParse(process.env);
    if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
        throw new Error(`Invalid environment configuration:\n${issues}`);
    }
    const env = parsed.data;
    const problems: string[] = [];
    if (env.EMAIL_TRANSPORT === 'smtp' && !env.SMTP_HOST)
        problems.push('SMTP_HOST is required when EMAIL_TRANSPORT=smtp');
    if (env.PAYMENTS_PROVIDER === 'stripe' && (!env.STRIPE_SECRET_KEY || !env.PAYMENTS_WEBHOOK_SECRET)) {
        problems.push('STRIPE_SECRET_KEY and PAYMENTS_WEBHOOK_SECRET are required when PAYMENTS_PROVIDER=stripe');
    }
    if (
        env.PAYMENTS_PROVIDER === 'paymob' &&
        (!env.PAYMOB_SECRET_KEY ||
            !env.PAYMOB_PUBLIC_KEY ||
            !env.PAYMOB_INTEGRATION_IDS ||
            !env.PAYMENTS_WEBHOOK_SECRET)
    ) {
        problems.push(
            'PAYMOB_SECRET_KEY, PAYMOB_PUBLIC_KEY, PAYMOB_INTEGRATION_IDS and PAYMENTS_WEBHOOK_SECRET (the HMAC secret) are required when PAYMENTS_PROVIDER=paymob',
        );
    }
    if (env.PAYMENTS_PROVIDER === 'fake' && env.NODE_ENV === 'production') {
        problems.push('PAYMENTS_PROVIDER=fake is for development and tests only');
    }
    if (env.PAYMENTS_PROVIDER === 'fake' && !env.PAYMENTS_WEBHOOK_SECRET) {
        problems.push('PAYMENTS_WEBHOOK_SECRET is required when PAYMENTS_PROVIDER=fake');
    }
    if (env.MEDIA_STORAGE === 's3' && (!env.S3_BUCKET || !env.MEDIA_PUBLIC_URL)) {
        problems.push('S3_BUCKET and MEDIA_PUBLIC_URL are required when MEDIA_STORAGE=s3');
    }
    if (env.NODE_ENV === 'production') {
        if (!env.PUBLIC_API_URL?.startsWith('https://')) {
            problems.push(
                'PUBLIC_API_URL (https) is required in production: payment callbacks, calendar links and image URLs are absolute',
            );
        }
        if (!env.DATA_ENCRYPTION_KEY) {
            problems.push(
                'DATA_ENCRYPTION_KEY is required in production: it encrypts two-factor secrets (set it once, never rotate it with the JWT secret)',
            );
        }
    }
    if (
        env.SMS_PROVIDER === 'twilio' &&
        (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || (!env.TWILIO_SMS_FROM && !env.TWILIO_WHATSAPP_FROM))
    ) {
        problems.push(
            'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_SMS_FROM (or TWILIO_WHATSAPP_FROM) are required when SMS_PROVIDER=twilio',
        );
    }
    if (env.PUSH_PROVIDER === 'fcm' && (!env.FCM_PROJECT_ID || !env.FCM_CLIENT_EMAIL || !env.FCM_PRIVATE_KEY)) {
        problems.push('FCM_PROJECT_ID, FCM_CLIENT_EMAIL and FCM_PRIVATE_KEY are required when PUSH_PROVIDER=fcm');
    }
    if (env.NODE_ENV === 'production' && (env.SMS_PROVIDER === 'memory' || env.PUSH_PROVIDER === 'memory')) {
        problems.push('SMS_PROVIDER=memory and PUSH_PROVIDER=memory are for tests only');
    }
    if (Boolean(env.S3_ACCESS_KEY_ID) !== Boolean(env.S3_SECRET_ACCESS_KEY)) {
        problems.push('S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY go together');
    }
    if (problems.length) {
        throw new Error(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    }
    return {
        env: env.NODE_ENV,
        isProduction: env.NODE_ENV === 'production',
        isTest: env.NODE_ENV === 'test',
        port: env.PORT,
        databaseUrl: env.DATABASE_URL,
        databasePoolMax: env.DATABASE_POOL_MAX,
        appUrl: env.APP_URL.replace(/\/$/, ''),
        /** Public base URL of this API (links that point at the API itself, e.g. calendar feeds). */
        publicApiUrl: (env.PUBLIC_API_URL ?? `http://localhost:${env.PORT}`).replace(/\/$/, ''),
        corsOrigins: env.CORS_ORIGINS.split(',')
            .map((o) => o.trim())
            .filter(Boolean),
        trustProxy: env.TRUST_PROXY,
        auth: {
            accessSecret: env.JWT_ACCESS_SECRET,
            accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
            refreshTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
            bcryptRounds: env.BCRYPT_ROUNDS,
        },
        security: {
            dataEncryptionKey: env.DATA_ENCRYPTION_KEY ?? env.JWT_ACCESS_SECRET,
            twoFactorRequiredForAdmins: env.TWO_FACTOR_REQUIRED_FOR_ADMINS ?? env.NODE_ENV === 'production',
            totpIssuer: env.TOTP_ISSUER,
        },
        google: {
            clientIds: (env.GOOGLE_CLIENT_IDS ?? '')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
        },
        email: {
            transport: env.EMAIL_TRANSPORT,
            from: env.EMAIL_FROM,
            smtp: {
                host: env.SMTP_HOST,
                port: env.SMTP_PORT,
                secure: env.SMTP_SECURE,
                user: env.SMTP_USER,
                pass: env.SMTP_PASS,
            },
        },
        rateLimit: {
            windowMs: env.RATE_LIMIT_WINDOW_MS,
            max: env.RATE_LIMIT_MAX,
            authMax: env.AUTH_RATE_LIMIT_MAX,
            redisUrl: env.REDIS_URL,
        },
        booking: {
            slotStepMinutes: env.SLOT_STEP_MINUTES,
            minLeadMinutes: env.BOOKING_MIN_LEAD_MINUTES,
            horizonDays: env.BOOKING_HORIZON_DAYS,
        },
        jobs: {
            pollIntervalMs: env.JOBS_POLL_INTERVAL_MS,
            batchSize: env.JOBS_BATCH_SIZE,
            reminderLeadHours: env.REMINDER_LEAD_HOURS,
        },
        logLevel: env.LOG_LEVEL,
        sentry: { dsn: env.SENTRY_DSN, release: env.SENTRY_RELEASE },
        metricsToken: env.METRICS_TOKEN,
        payments: {
            provider: env.PAYMENTS_PROVIDER,
            webhookSecret: env.PAYMENTS_WEBHOOK_SECRET,
            stripeSecretKey: env.STRIPE_SECRET_KEY,
            paymob: {
                secretKey: env.PAYMOB_SECRET_KEY,
                publicKey: env.PAYMOB_PUBLIC_KEY,
                integrationIds: (env.PAYMOB_INTEGRATION_IDS ?? '')
                    .split(',')
                    .map((s) => Number(s.trim()))
                    .filter((n) => Number.isInteger(n) && n > 0),
                apiUrl: env.PAYMOB_API_URL.replace(/\/$/, ''),
            },
            holdMinutes: env.PAYMENT_HOLD_MINUTES,
        },
        http: { keepAliveTimeoutMs: env.HTTP_KEEP_ALIVE_TIMEOUT_MS },
        sms: {
            provider: env.SMS_PROVIDER,
            defaultCountryCode: env.PHONE_DEFAULT_COUNTRY_CODE,
            twilio: {
                accountSid: env.TWILIO_ACCOUNT_SID,
                authToken: env.TWILIO_AUTH_TOKEN,
                smsFrom: env.TWILIO_SMS_FROM,
                whatsappFrom: env.TWILIO_WHATSAPP_FROM,
            },
        },
        push: {
            provider: env.PUSH_PROVIDER,
            fcm: {
                projectId: env.FCM_PROJECT_ID,
                clientEmail: env.FCM_CLIENT_EMAIL,
                privateKey: env.FCM_PRIVATE_KEY?.replace(/\\n/g, '\n'),
            },
        },
        media: {
            storage: env.MEDIA_STORAGE,
            dir: resolve(env.MEDIA_DIR),
            publicUrl: (
                env.MEDIA_PUBLIC_URL ??
                `${(env.PUBLIC_API_URL ?? `http://localhost:${env.PORT}`).replace(/\/$/, '')}/media`
            ).replace(/\/$/, ''),
            maxUploadBytes: env.MEDIA_MAX_UPLOAD_MB * 1024 * 1024,
            s3: {
                bucket: env.S3_BUCKET,
                region: env.S3_REGION,
                endpoint: env.S3_ENDPOINT,
                forcePathStyle: env.S3_FORCE_PATH_STYLE,
                credentials:
                    env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
                        ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY }
                        : undefined,
            },
        },
        shutdown: { drainDelayMs: env.SHUTDOWN_DRAIN_DELAY_MS, timeoutMs: env.SHUTDOWN_TIMEOUT_MS },
    } as const;
}

export const config = loadConfig();
export type AppConfig = typeof config;
