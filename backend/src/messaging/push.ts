import jwt from 'jsonwebtoken';
import { config } from '../config/env';
import { logger } from '../core/logger';

/**
 * Push notifications to phones and browsers. Drivers: `log` (development), `memory` (tests) and
 * `fcm` — Firebase Cloud Messaging HTTP v1, authorized with a service account (a signed JWT
 * exchanged for an OAuth access token, cached until shortly before it expires).
 */

export interface PushMessage {
    title: string;
    body: string;
    /** String values only (FCM data payload), e.g. { bookingId }. */
    data?: Record<string, string>;
}

export interface PushResult {
    /** Tokens the provider says are no longer valid: the caller forgets them. */
    invalidTokens: string[];
}

export interface PushSender {
    readonly name: string;
    send(tokens: string[], message: PushMessage): Promise<PushResult>;
}

/** Pushes captured by the `memory` driver (tests). */
export const sentPushes: { tokens: string[]; message: PushMessage }[] = [];

class MemoryPush implements PushSender {
    readonly name = 'memory';
    send(tokens: string[], message: PushMessage) {
        sentPushes.push({ tokens, message });
        // tokens starting with "invalid" behave like uninstalled apps
        return Promise.resolve({ invalidTokens: tokens.filter((t) => t.startsWith('invalid')) });
    }
}

class LogPush implements PushSender {
    readonly name = 'log';
    send(tokens: string[], message: PushMessage) {
        logger.info({ devices: tokens.length, title: message.title }, 'push (log driver)');
        return Promise.resolve({ invalidTokens: [] });
    }
}

class DisabledPush implements PushSender {
    readonly name = 'none';
    send() {
        return Promise.resolve({ invalidTokens: [] });
    }
}

export class FcmPush implements PushSender {
    readonly name = 'fcm';
    private accessToken: { value: string; expiresAt: number } | null = null;
    private readonly fetchImpl: typeof fetch;

    constructor(
        private readonly o: {
            projectId: string;
            clientEmail: string;
            privateKey: string;
            fetch?: typeof fetch;
            now?: () => number;
        },
    ) {
        this.fetchImpl = o.fetch ?? fetch;
    }

    private now() {
        return this.o.now?.() ?? Date.now();
    }

    /** OAuth 2.0 for service accounts: a JWT assertion signed with the account's private key. */
    private async token(): Promise<string> {
        if (this.accessToken && this.accessToken.expiresAt - 60_000 > this.now()) return this.accessToken.value;
        const iat = Math.floor(this.now() / 1000);
        const assertion = jwt.sign(
            {
                iss: this.o.clientEmail,
                scope: 'https://www.googleapis.com/auth/firebase.messaging',
                aud: 'https://oauth2.googleapis.com/token',
                iat,
                exp: iat + 3600,
            },
            this.o.privateKey,
            { algorithm: 'RS256' },
        );
        const res = await this.fetchImpl('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                assertion,
            }).toString(),
            signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) throw new Error(`Google OAuth answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const body = (await res.json()) as { access_token: string; expires_in: number };
        this.accessToken = { value: body.access_token, expiresAt: this.now() + body.expires_in * 1000 };
        return body.access_token;
    }

    async send(tokens: string[], message: PushMessage): Promise<PushResult> {
        const access = await this.token();
        const invalidTokens: string[] = [];
        const errors: string[] = [];
        // HTTP v1 sends one message per token
        await Promise.all(
            tokens.map(async (token) => {
                const res = await this.fetchImpl(
                    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this.o.projectId)}/messages:send`,
                    {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            message: {
                                token,
                                notification: { title: message.title, body: message.body },
                                data: message.data ?? {},
                            },
                        }),
                        signal: AbortSignal.timeout(15_000),
                    },
                );
                if (res.ok) return;
                const text = await res.text();
                // the app was uninstalled or the token rotated
                if (res.status === 404 || text.includes('UNREGISTERED') || text.includes('registration token')) {
                    invalidTokens.push(token);
                    return;
                }
                errors.push(`${res.status}: ${text.slice(0, 200)}`);
            }),
        );
        // one bad device must not resend to the others: report, don't throw, unless all failed
        if (errors.length && errors.length === tokens.length) throw new Error(`FCM failed: ${errors[0]}`);
        if (errors.length) logger.warn({ failed: errors.length, error: errors[0] }, 'some pushes failed');
        return { invalidTokens };
    }
}

let sender: PushSender | undefined;

export function pushSender(): PushSender {
    if (sender) return sender;
    const c = config.push;
    sender =
        c.provider === 'fcm'
            ? new FcmPush({
                  projectId: c.fcm.projectId!,
                  clientEmail: c.fcm.clientEmail!,
                  privateKey: c.fcm.privateKey!,
              })
            : c.provider === 'memory'
              ? new MemoryPush()
              : c.provider === 'log'
                ? new LogPush()
                : new DisabledPush();
    return sender;
}

export function setPushSender(s: PushSender | undefined): void {
    sender = s;
}
