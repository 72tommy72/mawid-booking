import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import Stripe from 'stripe';
import { config } from '../../config/env';
import { BadRequestError } from '../../core/errors';

/** What the rest of the system needs from a payment provider — nothing provider-specific leaks out. */
export type GatewayName = 'fake' | 'stripe' | 'paymob';

export interface CreatePaymentInput {
    idempotencyKey: string;
    amount: number;
    currency: string;
    description: string;
    metadata: Record<string, string>;
    /** Hosted checkouts (Paymob) need the payer and where to send them back. */
    customer: { name: string; email: string; phone: string | null };
    /** The web client's page to return to after paying. */
    returnUrl: string;
}

export interface PaymentGateway {
    readonly name: GatewayName;
    /**
     * Starts a payment. Retries must not charge twice: Stripe is idempotent on `idempotencyKey`;
     * for Paymob the caller makes sure one intention is created per payment (checkout claim).
     */
    createPayment(
        input: CreatePaymentInput,
    ): Promise<{ providerRef: string; clientSecret: string | null; checkoutUrl?: string | null }>;
    /** Refunds (part of) a payment. `chargeRef`: the provider's id of the successful charge, if it has one. */
    refund(input: {
        idempotencyKey: string;
        providerRef: string;
        chargeRef?: string | null;
        amount: number;
        currency: string;
    }): Promise<{ refundRef: string; status: 'succeeded' | 'pending' | 'failed' }>;
    /** Verifies the signature and normalizes the event. Throws on a bad signature. */
    parseWebhook(
        rawBody: Buffer,
        headers: Record<string, string | undefined>,
        query?: Record<string, string | undefined>,
    ): WebhookEventInfo;
}

/**
 * The provider may or may not have carried out the call (a timeout after the request was sent).
 * Retrying could refund twice with a provider that has no idempotency keys, so the refund is
 * set aside for a person to check in the provider's dashboard.
 */
export class AmbiguousProviderError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'AmbiguousProviderError';
    }
}

export type WebhookEventInfo =
    | {
          id: string;
          type: 'payment.succeeded';
          providerRef: string;
          amount: number;
          currency: string;
          /** the provider's id of the successful charge (Paymob: transaction id, needed to refund) */
          chargeRef?: string;
      }
    | { id: string; type: 'payment.failed'; providerRef: string; error: string }
    | { id: string; type: 'refund.succeeded' | 'refund.failed'; refundRef: string; error?: string }
    | { id: string; type: 'ignored'; providerType: string };

const invalidSignature = () => new BadRequestError('Invalid webhook signature', 'INVALID_SIGNATURE');

// ---- amounts ----------------------------------------------------------------------------------

/** Currencies without minor units (ISO 4217 exponent 0), as providers count them. */
const ZERO_DECIMAL = new Set([
    'BIF',
    'CLP',
    'DJF',
    'GNF',
    'JPY',
    'KMF',
    'KRW',
    'MGA',
    'PYG',
    'RWF',
    'UGX',
    'VND',
    'VUV',
    'XAF',
    'XOF',
    'XPF',
]);

export function toMinorUnits(amount: number, currency: string): number {
    return ZERO_DECIMAL.has(currency) ? Math.round(amount) : Math.round(amount * 100);
}
export function fromMinorUnits(minor: number, currency: string): number {
    return ZERO_DECIMAL.has(currency) ? minor : minor / 100;
}

// ---- fake -------------------------------------------------------------------------------------

/**
 * A provider simulated in-process, for development and tests. Payments are "created" instantly;
 * completion arrives as a webhook signed like Stripe's (`t=<unix>,v1=<hmac-sha256(t.body)>`).
 */
export class FakeGateway implements PaymentGateway {
    readonly name = 'fake';
    constructor(private readonly secret: string) {}

    createPayment(input: { idempotencyKey: string }) {
        return Promise.resolve({
            providerRef: `fake_pi_${input.idempotencyKey}`,
            clientSecret: `fake_pi_${input.idempotencyKey}_secret`,
            checkoutUrl: null,
        });
    }

    refund(input: { idempotencyKey: string }) {
        return Promise.resolve({ refundRef: `fake_re_${input.idempotencyKey}`, status: 'succeeded' as const });
    }

    /** Builds the signature header for a body (used by tests and the development "pay" endpoint). */
    sign(body: string, timestamp = Math.floor(Date.now() / 1000)): string {
        const mac = createHmac('sha256', this.secret).update(`${timestamp}.${body}`).digest('hex');
        return `t=${timestamp},v1=${mac}`;
    }

    parseWebhook(rawBody: Buffer, headers: Record<string, string | undefined>): WebhookEventInfo {
        const header = headers['x-fake-signature'] ?? '';
        const parts = Object.fromEntries(header.split(',').map((p) => p.split('=', 2) as [string, string]));
        const timestamp = Number(parts.t);
        if (!parts.v1 || !Number.isFinite(timestamp)) throw invalidSignature();
        // same tolerance as Stripe: a captured delivery can't be replayed much later
        if (Math.abs(Date.now() / 1000 - timestamp) > 300) throw invalidSignature();
        const expected = createHmac('sha256', this.secret)
            .update(`${timestamp}.${rawBody.toString('utf8')}`)
            .digest();
        const given = Buffer.from(parts.v1, 'hex');
        if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw invalidSignature();
        let event: unknown;
        try {
            event = JSON.parse(rawBody.toString('utf8'));
        } catch {
            throw new BadRequestError('Webhook body is not JSON', 'INVALID_JSON');
        }
        return event as WebhookEventInfo;
    }
}

// ---- Stripe -----------------------------------------------------------------------------------

/** Stripe PaymentIntents. Only the calls and events this system uses. */
export class StripeGateway implements PaymentGateway {
    readonly name = 'stripe';
    private readonly stripe: Stripe;

    constructor(
        secretKey: string,
        private readonly webhookSecret: string,
    ) {
        this.stripe = new Stripe(secretKey, { maxNetworkRetries: 2, timeout: 15_000 });
    }

    async createPayment(input: CreatePaymentInput) {
        const intent = await this.stripe.paymentIntents.create(
            {
                amount: toMinorUnits(input.amount, input.currency),
                currency: input.currency.toLowerCase(),
                description: input.description,
                metadata: input.metadata,
                automatic_payment_methods: { enabled: true },
            },
            { idempotencyKey: `payment-${input.idempotencyKey}` },
        );
        return { providerRef: intent.id, clientSecret: intent.client_secret, checkoutUrl: null };
    }

    async refund(input: { idempotencyKey: string; providerRef: string; amount: number; currency: string }) {
        const refund = await this.stripe.refunds.create(
            { payment_intent: input.providerRef, amount: toMinorUnits(input.amount, input.currency) },
            { idempotencyKey: `refund-${input.idempotencyKey}` },
        );
        const status: 'succeeded' | 'pending' | 'failed' =
            refund.status === 'succeeded' ? 'succeeded' : refund.status === 'failed' ? 'failed' : 'pending';
        return { refundRef: refund.id, status };
    }

    parseWebhook(rawBody: Buffer, headers: Record<string, string | undefined>): WebhookEventInfo {
        let event: Stripe.Event;
        try {
            event = this.stripe.webhooks.constructEvent(rawBody, headers['stripe-signature'] ?? '', this.webhookSecret);
        } catch {
            throw invalidSignature();
        }
        if (event.type === 'payment_intent.succeeded') {
            const pi = event.data.object;
            const currency = pi.currency.toUpperCase();
            return {
                id: event.id,
                type: 'payment.succeeded',
                providerRef: pi.id,
                amount: fromMinorUnits(pi.amount_received, currency),
                currency,
            };
        }
        if (event.type === 'payment_intent.payment_failed') {
            const pi = event.data.object;
            return {
                id: event.id,
                type: 'payment.failed',
                providerRef: pi.id,
                error: pi.last_payment_error?.message ?? 'Payment failed',
            };
        }
        if (event.type === 'refund.updated' || event.type === 'refund.created') {
            const refund = event.data.object;
            if (refund.status === 'succeeded') return { id: event.id, type: 'refund.succeeded', refundRef: refund.id };
            if (refund.status === 'failed') {
                return {
                    id: event.id,
                    type: 'refund.failed',
                    refundRef: refund.id,
                    error: refund.failure_reason ?? 'Refund failed',
                };
            }
        }
        return { id: event.id, type: 'ignored', providerType: event.type };
    }
}

// ---- Paymob ----------------------------------------------------------------------------------

/** Fields of a Paymob transaction signed by the callback HMAC, in Paymob's order. */
const PAYMOB_HMAC_FIELDS = [
    'amount_cents',
    'created_at',
    'currency',
    'error_occured',
    'has_parent_transaction',
    'id',
    'integration_id',
    'is_3d_secure',
    'is_auth',
    'is_capture',
    'is_refunded',
    'is_standalone_payment',
    'is_voided',
    'order.id',
    'owner',
    'pending',
    'source_data.pan',
    'source_data.sub_type',
    'source_data.type',
    'success',
] as const;

type PaymobTransaction = Record<string, unknown> & {
    id?: number | string;
    success?: boolean;
    pending?: boolean;
    amount_cents?: number;
    currency?: string;
    is_refund?: boolean;
    is_void?: boolean;
    order?: { id?: number | string; merchant_order_id?: string | null };
    data?: { message?: string };
};

function pick(obj: Record<string, unknown>, path: string): unknown {
    return path
        .split('.')
        .reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), obj);
}

/** The string Paymob signs: the values of PAYMOB_HMAC_FIELDS concatenated (booleans as true/false). */
export function paymobHmacMessage(obj: Record<string, unknown>): string {
    return PAYMOB_HMAC_FIELDS.map((f) => {
        const v = pick(obj, f);
        return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
    }).join('');
}

export function paymobHmac(obj: Record<string, unknown>, secret: string): string {
    return createHmac('sha512', secret).update(paymobHmacMessage(obj)).digest('hex');
}

export interface PaymobOptions {
    secretKey: string;
    publicKey: string;
    hmacSecret: string;
    /** Integration ids (cards, wallets…) offered at checkout. */
    integrationIds: number[];
    apiUrl: string;
    /** Where Paymob posts transaction callbacks (this API's webhook URL). */
    notificationUrl: string;
    fetch?: typeof fetch;
}

/**
 * Paymob (Egypt) through its Intention API and Unified Checkout: the customer pays on Paymob's
 * hosted page (`checkoutUrl`) with a card or a mobile wallet; the result arrives as an
 * HMAC-SHA512-signed transaction callback. The intention carries our payment id as its
 * special reference, which Paymob returns as `merchant_order_id`.
 */
export class PaymobGateway implements PaymentGateway {
    readonly name = 'paymob';
    private readonly fetchImpl: typeof fetch;

    constructor(private readonly o: PaymobOptions) {
        this.fetchImpl = o.fetch ?? fetch;
    }

    private async call(path: string, body: unknown, opts: { ambiguousOnFailure: boolean }) {
        let res: Response;
        try {
            res = await this.fetchImpl(`${this.o.apiUrl}${path}`, {
                method: 'POST',
                headers: { Authorization: `Token ${this.o.secretKey}`, 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(15_000),
            });
        } catch (err) {
            // a connection that never opened did nothing; a timeout may have
            const cause = err instanceof Error ? (err.cause as { code?: string } | undefined) : undefined;
            const neverSent =
                err instanceof Error && /ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(`${cause?.code ?? ''} ${err.message}`);
            if (opts.ambiguousOnFailure && !neverSent) {
                throw new AmbiguousProviderError(
                    `Paymob did not answer: ${err instanceof Error ? err.message : String(err)}`,
                );
            }
            throw err;
        }
        const text = await res.text();
        let json: unknown = null;
        try {
            json = text ? JSON.parse(text) : null;
        } catch {
            json = null;
        }
        if (!res.ok) {
            const detail = text.slice(0, 300);
            if (opts.ambiguousOnFailure && res.status >= 500) {
                throw new AmbiguousProviderError(`Paymob answered ${res.status}: ${detail}`);
            }
            throw new Error(`Paymob ${path} failed with ${res.status}: ${detail}`);
        }
        return json as Record<string, unknown>;
    }

    async createPayment(input: CreatePaymentInput) {
        const amountCents = toMinorUnits(input.amount, input.currency);
        const [first = '-', ...rest] = input.customer.name.trim().split(/\s+/);
        const intention = await this.call(
            '/v1/intention/',
            {
                amount: amountCents,
                currency: input.currency,
                payment_methods: this.o.integrationIds,
                items: [
                    {
                        name: input.description.slice(0, 50),
                        amount: amountCents,
                        description: input.description,
                        quantity: 1,
                    },
                ],
                billing_data: {
                    first_name: first,
                    last_name: rest.join(' ') || first,
                    email: input.customer.email,
                    phone_number: input.customer.phone ?? 'NA',
                },
                // unique per attempt (Paymob refuses a reused reference); shown in its dashboard
                special_reference: `${input.metadata.paymentId ?? input.idempotencyKey}.${randomBytes(4).toString('hex')}`,
                notification_url: this.o.notificationUrl,
                redirection_url: input.returnUrl,
                extras: input.metadata,
            },
            { ambiguousOnFailure: false },
        );
        const clientSecret = typeof intention.client_secret === 'string' ? intention.client_secret : '';
        const orderId = intention.intention_order_id;
        if (!clientSecret || (typeof orderId !== 'number' && typeof orderId !== 'string')) {
            throw new Error('Paymob intention without client_secret or intention_order_id');
        }
        const checkoutUrl = `${this.o.apiUrl}/unifiedcheckout/?publicKey=${encodeURIComponent(this.o.publicKey)}&clientSecret=${encodeURIComponent(clientSecret)}`;
        return { providerRef: `paymob_order_${String(orderId)}`, clientSecret, checkoutUrl };
    }

    async refund(input: {
        idempotencyKey: string;
        providerRef: string;
        chargeRef?: string | null;
        amount: number;
        currency: string;
    }) {
        if (!input.chargeRef) throw new Error('A Paymob refund needs the transaction id of the payment');
        const body = await this.call(
            '/api/acceptance/void_refund/refund',
            { transaction_id: Number(input.chargeRef), amount_cents: toMinorUnits(input.amount, input.currency) },
            { ambiguousOnFailure: true },
        );
        const tx = ((body.obj as PaymobTransaction | undefined) ?? body) as PaymobTransaction;
        const status: 'succeeded' | 'pending' | 'failed' = tx.pending ? 'pending' : tx.success ? 'succeeded' : 'failed';
        return { refundRef: `paymob_txn_${String(tx.id)}`, status };
    }

    parseWebhook(
        rawBody: Buffer,
        _headers: Record<string, string | undefined>,
        query: Record<string, string | undefined> = {},
    ): WebhookEventInfo {
        let event: { type?: string; obj?: PaymobTransaction };
        try {
            event = JSON.parse(rawBody.toString('utf8')) as typeof event;
        } catch {
            throw new BadRequestError('Webhook body is not JSON', 'INVALID_JSON');
        }
        const obj = event.obj;
        const given = Buffer.from(query.hmac ?? '', 'hex');
        if (!obj || typeof obj !== 'object' || given.length === 0) throw invalidSignature();
        const expected = Buffer.from(paymobHmac(obj, this.o.hmacSecret), 'hex');
        if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw invalidSignature();

        // Only signed fields decide anything (the HMAC does not cover merchant_order_id, is_refund…):
        // the integration, the order (= our intention) and whether it refers to an earlier transaction.
        const txnId = String(obj.id);
        const id = `paymob_txn_${txnId}`;
        if (event.type !== 'TRANSACTION')
            return { id: `${id}:${event.type ?? 'unknown'}`, type: 'ignored', providerType: event.type ?? 'unknown' };
        if (!this.o.integrationIds.includes(Number(obj.integration_id))) {
            // another integration of the account (e.g. test mode) never pays our bookings
            return { id: `${id}:foreign`, type: 'ignored', providerType: 'TRANSACTION.foreign_integration' };
        }
        if (obj.pending) return { id: `${id}:pending`, type: 'ignored', providerType: 'TRANSACTION.pending' };
        if (obj.has_parent_transaction === true) {
            // refunds and voids point at the paid transaction; only our own refunds match a row
            if (!obj.is_refund) return { id, type: 'ignored', providerType: 'TRANSACTION.child' };
            return obj.success
                ? { id, type: 'refund.succeeded', refundRef: id }
                : { id, type: 'refund.failed', refundRef: id, error: obj.data?.message ?? 'Refund failed' };
        }
        const providerRef = `paymob_order_${String(obj.order?.id)}`;
        if (obj.success) {
            const currency = String(obj.currency ?? '').toUpperCase();
            return {
                id,
                type: 'payment.succeeded',
                providerRef,
                amount: fromMinorUnits(Number(obj.amount_cents), currency),
                currency,
                chargeRef: txnId,
            };
        }
        return { id, type: 'payment.failed', providerRef, error: obj.data?.message ?? 'Payment failed' };
    }
}

let gateway: PaymentGateway | null | undefined;

/** The configured gateway, or null when payments are disabled. */
export function paymentGateway(): PaymentGateway | null {
    if (gateway !== undefined) return gateway;
    const p = config.payments;
    gateway =
        p.provider === 'stripe'
            ? new StripeGateway(p.stripeSecretKey!, p.webhookSecret!)
            : p.provider === 'paymob'
              ? new PaymobGateway({
                    secretKey: p.paymob.secretKey!,
                    publicKey: p.paymob.publicKey!,
                    hmacSecret: p.webhookSecret!,
                    integrationIds: p.paymob.integrationIds,
                    apiUrl: p.paymob.apiUrl,
                    notificationUrl: `${config.publicApiUrl}/api/v1/payments/webhooks/paymob`,
                })
              : p.provider === 'fake'
                ? new FakeGateway(p.webhookSecret!)
                : null;
    return gateway;
}

/** Tests replace the gateway (e.g. with one that fails). */
export function setPaymentGateway(g: PaymentGateway | null | undefined): void {
    gateway = g;
}
