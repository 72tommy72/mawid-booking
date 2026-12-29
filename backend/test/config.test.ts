/**
 * The process refuses to start with an incomplete integration: each case loads the configuration
 * module afresh with a modified environment.
 */
import type { AppConfig as Config } from '../src/config/env';

function load(overrides: Record<string, string | undefined>): Config {
    const saved = { ...process.env };
    Object.assign(process.env, overrides);
    for (const [k, v] of Object.entries(overrides)) if (v === undefined) delete process.env[k];
    try {
        let loaded: Config | undefined;
        jest.isolateModules(() => {
            loaded = (require('../src/config/env') as { config: Config }).config;
        });
        return loaded!;
    } finally {
        process.env = saved;
    }
}

describe('configuration of integrations', () => {
    it('Paymob needs its keys, integration ids and the HMAC secret', () => {
        expect(() => load({ PAYMENTS_PROVIDER: 'paymob', PAYMOB_SECRET_KEY: 'egy_sk_test_x' })).toThrow(
            /PAYMOB_SECRET_KEY, PAYMOB_PUBLIC_KEY, PAYMOB_INTEGRATION_IDS/,
        );
        expect(() => load({ PAYMOB_INTEGRATION_IDS: '12,abc' })).toThrow(/comma-separated numbers/);
        const c = load({
            PAYMENTS_PROVIDER: 'paymob',
            PAYMOB_SECRET_KEY: 'egy_sk_test_secret',
            PAYMOB_PUBLIC_KEY: 'egy_pk_test_public',
            PAYMOB_INTEGRATION_IDS: '4567890, 4567891',
            PAYMOB_API_URL: 'https://accept.paymob.com/',
        });
        expect(c.payments.paymob).toEqual({
            secretKey: 'egy_sk_test_secret',
            publicKey: 'egy_pk_test_public',
            integrationIds: [4567890, 4567891],
            apiUrl: 'https://accept.paymob.com',
        });
    });

    it('Twilio and FCM need their credentials; memory drivers are refused in production', () => {
        expect(() => load({ SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: 'AC1' })).toThrow(/TWILIO_AUTH_TOKEN/);
        expect(() => load({ PUSH_PROVIDER: 'fcm', FCM_PROJECT_ID: 'booking-app' })).toThrow(/FCM_CLIENT_EMAIL/);
        expect(() =>
            load({
                NODE_ENV: 'production',
                SMS_PROVIDER: 'memory',
                PAYMENTS_PROVIDER: 'none',
                PUBLIC_API_URL: 'https://api.example.com',
                DATA_ENCRYPTION_KEY: 'k'.repeat(48),
            }),
        ).toThrow(/for tests only/);
        const c = load({
            PUSH_PROVIDER: 'fcm',
            FCM_PROJECT_ID: 'booking-app',
            FCM_CLIENT_EMAIL: 'push@booking-app.iam.gserviceaccount.com',
            FCM_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n',
        });
        expect(c.push.fcm.privateKey).toBe('-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n');
    });

    it('two-factor is required for administrators in production unless turned off', () => {
        const production = {
            NODE_ENV: 'production',
            SMS_PROVIDER: 'none',
            PUSH_PROVIDER: 'none',
            PAYMENTS_PROVIDER: 'none',
            PUBLIC_API_URL: 'https://api.example.com',
            DATA_ENCRYPTION_KEY: 'k'.repeat(48),
        };
        expect(load(production).security.twoFactorRequiredForAdmins).toBe(true);
        expect(
            load({ ...production, TWO_FACTOR_REQUIRED_FOR_ADMINS: 'false' }).security.twoFactorRequiredForAdmins,
        ).toBe(false);
        expect(load({}).security.twoFactorRequiredForAdmins).toBe(false);
        expect(() => load({ DATA_ENCRYPTION_KEY: 'short' })).toThrow(/DATA_ENCRYPTION_KEY/);
        // production needs its own encryption key and an https public URL (callbacks, links)
        expect(() => load({ ...production, DATA_ENCRYPTION_KEY: undefined })).toThrow(
            /DATA_ENCRYPTION_KEY is required/,
        );
        expect(() => load({ ...production, PUBLIC_API_URL: undefined })).toThrow(/PUBLIC_API_URL \(https\)/);
        expect(() => load({ ...production, PUBLIC_API_URL: 'http://api.example.com' })).toThrow(/PUBLIC_API_URL/);
    });
});
