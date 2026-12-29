import { config } from '../config/env';
import { logger } from '../core/logger';

/**
 * Text messages by SMS or WhatsApp. Drivers: `log` prints them (development; the text only outside
 * production), `memory` keeps them for tests, `twilio` sends them through Twilio's Messages API.
 *
 * WhatsApp: outside a 24-hour conversation window WhatsApp only delivers pre-approved templates.
 * The Twilio sandbox delivers free text; in production register the reminder text as a template
 * (see docs/deployment.md) or keep WhatsApp off.
 */

export type TextChannel = 'sms' | 'whatsapp';

export interface TextMessage {
    channel: TextChannel;
    /** E.164, e.g. +201001234567 */
    to: string;
    body: string;
}

export interface TextSender {
    readonly name: string;
    /** Which channels this deployment can use. */
    readonly channels: ReadonlySet<TextChannel>;
    send(message: TextMessage): Promise<void>;
}

/** Messages captured by the `memory` driver (tests). */
export const sentTexts: TextMessage[] = [];

class MemorySender implements TextSender {
    readonly name = 'memory';
    readonly channels = new Set<TextChannel>(['sms', 'whatsapp']);
    send(message: TextMessage) {
        sentTexts.push(message);
        return Promise.resolve();
    }
}

class LogSender implements TextSender {
    readonly name = 'log';
    readonly channels = new Set<TextChannel>(['sms', 'whatsapp']);
    send(message: TextMessage) {
        logger.info(
            {
                channel: message.channel,
                to: message.to,
                ...(config.isProduction ? {} : { body: message.body }),
            },
            'text message (log driver)',
        );
        return Promise.resolve();
    }
}

export class TwilioSender implements TextSender {
    readonly name = 'twilio';
    readonly channels: ReadonlySet<TextChannel>;
    private readonly fetchImpl: typeof fetch;

    constructor(
        private readonly o: {
            accountSid: string;
            authToken: string;
            smsFrom?: string;
            whatsappFrom?: string;
            fetch?: typeof fetch;
        },
    ) {
        this.fetchImpl = o.fetch ?? fetch;
        const channels = new Set<TextChannel>();
        if (o.smsFrom) channels.add('sms');
        if (o.whatsappFrom) channels.add('whatsapp');
        this.channels = channels;
    }

    async send(message: TextMessage): Promise<void> {
        const params = new URLSearchParams({ Body: message.body });
        if (message.channel === 'whatsapp') {
            if (!this.o.whatsappFrom) throw new Error('WhatsApp is not configured');
            params.set('To', `whatsapp:${message.to}`);
            params.set('From', `whatsapp:${this.o.whatsappFrom}`);
        } else {
            if (!this.o.smsFrom) throw new Error('SMS is not configured');
            params.set('To', message.to);
            // a Messaging Service picks the sender itself
            params.set(this.o.smsFrom.startsWith('MG') ? 'MessagingServiceSid' : 'From', this.o.smsFrom);
        }
        const auth = Buffer.from(`${this.o.accountSid}:${this.o.authToken}`).toString('base64');
        const res = await this.fetchImpl(
            `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(this.o.accountSid)}/Messages.json`,
            {
                method: 'POST',
                headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
                body: params.toString(),
                signal: AbortSignal.timeout(15_000),
            },
        );
        if (!res.ok) {
            const detail = (await res.text()).slice(0, 300);
            const error = new Error(`Twilio answered ${res.status}: ${detail}`);
            // a bad number or a blocked recipient will not work on a retry
            if (res.status >= 400 && res.status < 500 && res.status !== 429) error.name = 'PermanentDeliveryError';
            throw error;
        }
    }
}

class DisabledSender implements TextSender {
    readonly name = 'none';
    readonly channels = new Set<TextChannel>();
    send(): Promise<void> {
        return Promise.reject(new Error('Text messages are not enabled (SMS_PROVIDER=none)'));
    }
}

let sender: TextSender | undefined;

export function textSender(): TextSender {
    if (sender) return sender;
    const c = config.sms;
    sender =
        c.provider === 'twilio'
            ? new TwilioSender({
                  accountSid: c.twilio.accountSid!,
                  authToken: c.twilio.authToken!,
                  smsFrom: c.twilio.smsFrom,
                  whatsappFrom: c.twilio.whatsappFrom,
              })
            : c.provider === 'memory'
              ? new MemorySender()
              : c.provider === 'log'
                ? new LogSender()
                : new DisabledSender();
    return sender;
}

/** Tests swap the driver. */
export function setTextSender(s: TextSender | undefined): void {
    sender = s;
}

/**
 * A phone number as E.164: spaces, dashes and brackets removed; a leading 00 becomes +; a local
 * number (leading 0) gets the default country code. Returns null when it can't be one.
 */
export function toE164(phone: string, defaultCountryCode = config.sms.defaultCountryCode): string | null {
    let p = phone.replace(/[\s()-]/g, '');
    if (p.startsWith('00')) p = `+${p.slice(2)}`;
    else if (p.startsWith('0')) p = `+${defaultCountryCode}${p.slice(1)}`;
    else if (!p.startsWith('+')) p = `+${p}`;
    return /^\+[1-9][0-9]{6,14}$/.test(p) ? p : null;
}
