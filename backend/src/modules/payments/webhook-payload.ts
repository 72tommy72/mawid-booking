import type { Prisma } from '../../generated/prisma/client';

/**
 * What of a webhook delivery is kept (WebhookEvent.payload, for support and audits). Payment
 * providers echo the customer's details back — name, email, phone and address in Paymob's
 * billing data, Stripe's billing details and receipt email — and the booking already holds what
 * is needed. Those parts are dropped wherever they appear; amounts, ids, statuses and the masked
 * card (last four digits, brand) stay.
 */
const PERSONAL = new Set([
    // Paymob
    'billing_data',
    'shipping_data',
    'payment_key_claims',
    'customer',
    // Stripe
    'billing_details',
    'customer_details',
    'shipping',
    'shipping_details',
    'receipt_email',
    'customer_email',
    'customer_name',
    'customer_phone',
    'customer_address',
    // either
    'email',
    'phone',
    'phone_number',
    'first_name',
    'last_name',
    'name',
    'address',
]);

function scrub(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(scrub);
    if (value === null || typeof value !== 'object') return value;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
        if (PERSONAL.has(k)) continue;
        out[k] = scrub(v);
    }
    return out;
}

/** The delivery as stored: the parsed body without the customer's personal details. */
export function storablePayload(rawBody: Buffer): Prisma.InputJsonValue {
    return scrub(JSON.parse(rawBody.toString('utf8'))) as Prisma.InputJsonValue;
}
