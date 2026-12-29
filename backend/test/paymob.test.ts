import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import {
    AmbiguousProviderError,
    PaymobGateway,
    paymobHmac,
    paymobHmacMessage,
    setPaymentGateway,
} from '../src/modules/payments/gateway';
import { truncateAll } from './helpers/db';
import { clearEmails } from './helpers/email';
import { bearer, makeAdmin } from './helpers/factories';
import { drainJobs } from './helpers/jobs';
import { bookingScenario, freezeClock, mondayCairo, restoreClock } from './helpers/scenario';

const HMAC_SECRET = 'paymob-hmac-secret-for-tests';
const api = () => request(app);

interface Call {
    url: string;
    init: RequestInit;
    body: Record<string, unknown>;
}

/** A scripted Paymob: answers by path, records every call. */
function fakePaymob(answers: Record<string, () => Response | Promise<Response>>) {
    const calls: Call[] = [];
    const fetchImpl = (async (url: string | URL, init: RequestInit = {}) => {
        const u = String(url);
        calls.push({ url: u, init, body: JSON.parse(init.body as string) as Record<string, unknown> });
        const path = new URL(u).pathname;
        const answer = answers[path];
        if (!answer) return new Response('not found', { status: 404 });
        return answer();
    }) as typeof fetch;
    const gateway = new PaymobGateway({
        secretKey: 'egy_sk_test_secret',
        publicKey: 'egy_pk_test_public',
        hmacSecret: HMAC_SECRET,
        integrationIds: [4567890, 4567891],
        apiUrl: 'https://accept.paymob.com',
        notificationUrl: 'https://api.example.com/api/v1/payments/webhooks/paymob',
        fetch: fetchImpl,
    });
    return { gateway, calls };
}

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let nextOrder = 987654;
/** Each intention gets its own order (the first one of a test is 987654). */
const intention = () => {
    const order = nextOrder++;
    return json(
        {
            id: `pi_test_${order}`,
            client_secret: order === 987654 ? 'egy_csk_test_abc' : `egy_csk_test_${order}`,
            intention_order_id: order,
            status: 'intended',
        },
        201,
    );
};

/** A transaction as Paymob posts it, with the fields the HMAC covers. */
function transaction(overrides: Record<string, unknown> = {}) {
    return {
        id: 192036465,
        pending: false,
        amount_cents: 40000,
        success: true,
        is_auth: false,
        is_capture: false,
        is_standalone_payment: true,
        is_voided: false,
        is_refunded: false,
        is_3d_secure: true,
        integration_id: 4567890,
        has_parent_transaction: false,
        order: { id: 987654, merchant_order_id: 'PAYMENT.a1b2c3d4' },
        created_at: '2030-01-06T14:00:12.123456',
        currency: 'EGP',
        source_data: { pan: '2346', type: 'card', sub_type: 'MasterCard' },
        error_occured: false,
        owner: 302852,
        data: { message: 'Approved' },
        ...overrides,
    };
}

function callback(obj: Record<string, unknown>, hmac = paymobHmac(obj, HMAC_SECRET), type = 'TRANSACTION') {
    return api()
        .post(`/api/v1/payments/webhooks/paymob?hmac=${hmac}`)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type, obj }));
}

beforeEach(async () => {
    nextOrder = 987654;
    await truncateAll();
    clearEmails();
    freezeClock();
});
afterEach(() => setPaymentGateway(undefined));
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

describe('Paymob gateway', () => {
    it('creates an intention for the Unified Checkout', async () => {
        const { gateway, calls } = fakePaymob({ '/v1/intention/': intention });
        const created = await gateway.createPayment({
            idempotencyKey: 'pay-1',
            amount: 400,
            currency: 'EGP',
            description: 'Consultation — booking b-1',
            metadata: { bookingId: 'b-1', paymentId: 'pay-1' },
            customer: { name: 'Mona Adel Hassan', email: 'mona@example.com', phone: '+201001234567' },
            returnUrl: 'http://localhost:5173/bookings/b-1?payment=done',
        });
        expect(created).toEqual({
            providerRef: 'paymob_order_987654',
            clientSecret: 'egy_csk_test_abc',
            checkoutUrl:
                'https://accept.paymob.com/unifiedcheckout/?publicKey=egy_pk_test_public&clientSecret=egy_csk_test_abc',
        });
        const [call] = calls;
        expect(call.url).toBe('https://accept.paymob.com/v1/intention/');
        expect((call.init.headers as Record<string, string>).Authorization).toBe('Token egy_sk_test_secret');
        expect(call.body).toMatchObject({
            amount: 40000,
            currency: 'EGP',
            payment_methods: [4567890, 4567891],
            items: [{ amount: 40000, quantity: 1 }],
            billing_data: {
                first_name: 'Mona',
                last_name: 'Adel Hassan',
                email: 'mona@example.com',
                phone_number: '+201001234567',
            },
            notification_url: 'https://api.example.com/api/v1/payments/webhooks/paymob',
            redirection_url: 'http://localhost:5173/bookings/b-1?payment=done',
            extras: { bookingId: 'b-1', paymentId: 'pay-1' },
        });
        expect(call.body.special_reference).toMatch(/^pay-1\.[0-9a-f]{8}$/);

        const broken = fakePaymob({ '/v1/intention/': () => json({ detail: 'bad' }, 400) });
        await expect(
            broken.gateway.createPayment({
                idempotencyKey: 'x',
                amount: 1,
                currency: 'EGP',
                description: 'x',
                metadata: {},
                customer: { name: 'A', email: 'a@example.com', phone: null },
                returnUrl: 'http://x',
            }),
        ).rejects.toThrow('failed with 400');
        const empty = fakePaymob({ '/v1/intention/': () => json({ id: 'pi' }, 201) });
        await expect(
            empty.gateway.createPayment({
                idempotencyKey: 'x',
                amount: 1,
                currency: 'EGP',
                description: 'x',
                metadata: {},
                customer: { name: 'A', email: 'a@example.com', phone: null },
                returnUrl: 'http://x',
            }),
        ).rejects.toThrow('without client_secret');
    });

    it('verifies the callback HMAC over Paymob’s fields and normalizes the events', () => {
        const { gateway } = fakePaymob({});
        const obj = transaction();
        expect(paymobHmacMessage(obj)).toBe(
            '400002030-01-06T14:00:12.123456EGPfalsefalse1920364654567890truefalsefalsefalsetruefalse987654302852false2346MasterCardcardtrue',
        );
        const parse = (o: Record<string, unknown>, hmac = paymobHmac(o, HMAC_SECRET), type = 'TRANSACTION') =>
            gateway.parseWebhook(Buffer.from(JSON.stringify({ type, obj: o })), {}, { hmac });

        expect(parse(obj)).toEqual({
            id: 'paymob_txn_192036465',
            type: 'payment.succeeded',
            providerRef: 'paymob_order_987654',
            amount: 400,
            currency: 'EGP',
            chargeRef: '192036465',
        });
        expect(parse(transaction({ success: false, data: { message: 'Insufficient funds' } }))).toEqual({
            id: 'paymob_txn_192036465',
            type: 'payment.failed',
            providerRef: 'paymob_order_987654',
            error: 'Insufficient funds',
        });
        expect(parse(transaction({ id: 555, is_refund: true, has_parent_transaction: true }))).toEqual({
            id: 'paymob_txn_555',
            type: 'refund.succeeded',
            refundRef: 'paymob_txn_555',
        });
        expect(
            parse(transaction({ id: 556, is_refund: true, has_parent_transaction: true, success: false })),
        ).toMatchObject({ type: 'refund.failed' });
        expect(parse(transaction({ pending: true }))).toMatchObject({ type: 'ignored' });
        expect(parse(transaction({ is_void: true, has_parent_transaction: true }))).toMatchObject({ type: 'ignored' });
        // unsigned flags can't turn a payment into something else: only has_parent_transaction (signed) can
        expect(parse(transaction({ is_refund: true }))).toMatchObject({ type: 'payment.succeeded' });
        // another integration of the same account (test mode, another app) never pays a booking
        expect(parse(transaction({ integration_id: 9999999 }))).toMatchObject({
            type: 'ignored',
            providerType: 'TRANSACTION.foreign_integration',
        });
        expect(parse(obj, undefined, 'TOKEN')).toMatchObject({ type: 'ignored', providerType: 'TOKEN' });

        expect(() => parse(obj, 'ab'.repeat(64))).toThrow('Invalid webhook signature');
        expect(() => parse(transaction({ amount_cents: 1 }), paymobHmac(obj, HMAC_SECRET))).toThrow(
            'Invalid webhook signature',
        );
        expect(() => gateway.parseWebhook(Buffer.from('{"obj":{}}'), {}, {})).toThrow('Invalid webhook signature');
        expect(() => gateway.parseWebhook(Buffer.from('not json'), {}, { hmac: 'aa' })).toThrow('not JSON');
    });

    it('refunds by transaction id; an unclear outcome is never retried blindly', async () => {
        const ok = fakePaymob({
            '/api/acceptance/void_refund/refund': () =>
                json({ id: 7001, success: true, pending: false, is_refund: true }),
        });
        await expect(
            ok.gateway.refund({
                idempotencyKey: 'r1',
                providerRef: 'paymob_order_1',
                chargeRef: '192036465',
                amount: 150.5,
                currency: 'EGP',
            }),
        ).resolves.toEqual({ refundRef: 'paymob_txn_7001', status: 'succeeded' });
        expect(ok.calls[0].body).toEqual({ transaction_id: 192036465, amount_cents: 15050 });

        const wrapped = fakePaymob({
            '/api/acceptance/void_refund/refund': () => json({ obj: { id: 7002, success: false, pending: true } }),
        });
        await expect(
            wrapped.gateway.refund({
                idempotencyKey: 'r',
                providerRef: 'p',
                chargeRef: '1',
                amount: 1,
                currency: 'EGP',
            }),
        ).resolves.toEqual({ refundRef: 'paymob_txn_7002', status: 'pending' });

        const down = fakePaymob({ '/api/acceptance/void_refund/refund': () => new Response('oops', { status: 502 }) });
        await expect(
            down.gateway.refund({ idempotencyKey: 'r', providerRef: 'p', chargeRef: '1', amount: 1, currency: 'EGP' }),
        ).rejects.toBeInstanceOf(AmbiguousProviderError);
        const refused = fakePaymob({
            '/api/acceptance/void_refund/refund': () => new Response('{"detail":"bad"}', { status: 400 }),
        });
        await expect(
            refused.gateway.refund({
                idempotencyKey: 'r',
                providerRef: 'p',
                chargeRef: '1',
                amount: 1,
                currency: 'EGP',
            }),
        ).rejects.toThrow('failed with 400');
        await expect(
            refused.gateway.refund({ idempotencyKey: 'r', providerRef: 'p', amount: 1, currency: 'EGP' }),
        ).rejects.toThrow('needs the transaction id');

        const timeout = new PaymobGateway({
            secretKey: 's',
            publicKey: 'p',
            hmacSecret: 'h',
            integrationIds: [1],
            apiUrl: 'https://accept.paymob.com',
            notificationUrl: 'https://x',
            fetch: () => Promise.reject(new Error('The operation was aborted due to timeout')),
        });
        await expect(
            timeout.refund({ idempotencyKey: 'r', providerRef: 'p', chargeRef: '1', amount: 1, currency: 'EGP' }),
        ).rejects.toBeInstanceOf(AmbiguousProviderError);
        const unreachable = new PaymobGateway({
            secretKey: 's',
            publicKey: 'p',
            hmacSecret: 'h',
            integrationIds: [1],
            apiUrl: 'https://accept.paymob.com',
            notificationUrl: 'https://x',
            fetch: () => Promise.reject(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } })),
        });
        await expect(
            unreachable.refund({ idempotencyKey: 'r', providerRef: 'p', chargeRef: '1', amount: 1, currency: 'EGP' }),
        ).rejects.not.toBeInstanceOf(AmbiguousProviderError);
    });
});

describe('prepaid bookings with Paymob', () => {
    async function paymobBooking(
        refundAnswer: () => Response = () => json({ id: 8001, success: true, pending: false }),
    ) {
        const paymob = fakePaymob({ '/v1/intention/': intention, '/api/acceptance/void_refund/refund': refundAnswer });
        setPaymentGateway(paymob.gateway);
        const world = await bookingScenario({ requiresPrepayment: true, autoConfirm: true });
        const res = await api()
            .post('/api/v1/bookings')
            .set(...bearer(world.customer))
            .send({ serviceId: world.service.id, startAt: mondayCairo('10:00') });
        expect(res.status).toBe(201);
        expect(res.body.data.payment.provider).toBe('paymob');
        const checkout = await api()
            .post(`/api/v1/bookings/${res.body.data.id}/payment`)
            .set(...bearer(world.customer));
        expect(checkout.status).toBe(200);
        return { ...world, paymob, bookingId: res.body.data.id as string, checkout: checkout.body.data };
    }

    it('the customer pays on Paymob’s page; the signed callback confirms the booking', async () => {
        const { paymob, bookingId, checkout, customer } = await paymobBooking();
        expect(checkout).toMatchObject({
            provider: 'paymob',
            clientSecret: 'egy_csk_test_abc',
            checkoutUrl:
                'https://accept.paymob.com/unifiedcheckout/?publicKey=egy_pk_test_public&clientSecret=egy_csk_test_abc',
        });
        const payment = await prisma.payment.findUniqueOrThrow({ where: { bookingId } });
        expect(paymob.calls[0].body.special_reference).toMatch(new RegExp(`^${payment.id}\\.`));
        expect(paymob.calls[0].body.billing_data).toMatchObject({ first_name: 'Mona', phone_number: '+201000000002' });

        // calling checkout again reuses the stored intention
        await api()
            .post(`/api/v1/bookings/${bookingId}/payment`)
            .set(...bearer(customer));
        expect(paymob.calls).toHaveLength(1);

        const bad = await callback(transaction({ order: { id: 987654, merchant_order_id: `${payment.id}.x` } }), 'ff');
        expect(bad.status).toBe(400);
        const obj = transaction({
            order: {
                id: 987654,
                merchant_order_id: `${payment.id}.1a2b3c4d`,
                shipping_data: { first_name: 'Mona', email: 'mona@example.com', phone_number: '+201000000002' },
            },
            billing_data: { first_name: 'Mona', last_name: 'Adel', email: 'mona@example.com' },
            payment_key_claims: { billing_data: { phone_number: '+201000000002' } },
        });
        const ok = await callback(obj);
        expect(ok.status).toBe(200);
        expect(ok.body.data).toEqual({ received: true, duplicate: false });
        // what is kept of the delivery: amounts, ids and the masked card, not the customer's details
        const stored = JSON.stringify((await prisma.webhookEvent.findFirstOrThrow()).payload);
        expect(stored).toContain('"amount_cents":40000');
        expect(stored).toContain('"pan":"2346"');
        for (const personal of ['Mona', 'Adel', 'mona@example.com', '+201000000002', 'billing_data']) {
            expect(stored).not.toContain(personal);
        }
        expect((await callback(obj)).body.data.duplicate).toBe(true);

        const after = await prisma.payment.findUniqueOrThrow({ where: { bookingId } });
        expect(after).toMatchObject({ status: 'SUCCEEDED', chargeRef: '192036465' });
        expect((await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } })).status).toBe('CONFIRMED');
    });

    it('only the signed order decides which payment is paid; checkouts never create two intentions', async () => {
        const { paymob, bookingId, customer } = await paymobBooking();
        const payment = await prisma.payment.findUniqueOrThrow({ where: { bookingId } });
        // a genuine, signed transaction of another order, with our payment id written in the unsigned field
        const foreign = transaction({ id: 777, order: { id: 222222, merchant_order_id: `${payment.id}.forged` } });
        expect((await callback(foreign)).status).toBe(200);
        expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe('REQUIRES_PAYMENT');

        // a second booking: parallel checkouts share one intention
        const other = await bookingScenario({ requiresPrepayment: true, autoConfirm: true });
        const held = await api()
            .post('/api/v1/bookings')
            .set(...bearer(other.customer))
            .send({ serviceId: other.service.id, startAt: mondayCairo('11:00') });
        const before = paymob.calls.length;
        const results = await Promise.all(
            [1, 2, 3].map(() =>
                api()
                    .post(`/api/v1/bookings/${held.body.data.id}/payment`)
                    .set(...bearer(other.customer)),
            ),
        );
        expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
        expect(paymob.calls.length - before).toBe(1);
        expect(new Set(results.map((r) => r.body.data.checkoutUrl)).size).toBe(1);
        expect(customer).toBeDefined();
    });

    it('a failed intention can be retried, and a stuck claim is taken over', async () => {
        let fail = true;
        const paymob = fakePaymob({
            '/v1/intention/': () => (fail ? json({ detail: 'down' }, 500) : intention()),
        });
        setPaymentGateway(paymob.gateway);
        const world = await bookingScenario({ requiresPrepayment: true });
        const held = await api()
            .post('/api/v1/bookings')
            .set(...bearer(world.customer))
            .send({ serviceId: world.service.id, startAt: mondayCairo('10:00') });
        const checkout = () =>
            api()
                .post(`/api/v1/bookings/${held.body.data.id}/payment`)
                .set(...bearer(world.customer));
        expect((await checkout()).status).toBe(500);
        expect((await prisma.payment.findFirstOrThrow()).providerRef).toBeNull(); // claim released
        fail = false;
        // a crashed request left its claim behind; after a minute it is taken over
        await prisma.payment.updateMany({
            data: { providerRef: `pending:${String(Date.parse('2030-01-06T11:58:00Z')).padStart(15, '0')}:x` },
        });
        expect((await checkout()).status).toBe(200);
        expect((await prisma.payment.findFirstOrThrow()).providerRef).toBe('paymob_order_987654');
    });

    it('a cancelled paid booking is refunded on the paid transaction', async () => {
        const { paymob, bookingId, provider } = await paymobBooking();
        const payment = await prisma.payment.findUniqueOrThrow({ where: { bookingId } });
        await callback(transaction({ order: { id: 987654, merchant_order_id: `${payment.id}.1` } }));
        const cancel = await api()
            .post(`/api/v1/bookings/${bookingId}/cancel`)
            .set(...bearer(provider))
            .send({ reason: 'Clinic closed' });
        expect(cancel.status).toBe(200);
        await drainJobs();
        const refundCall = paymob.calls.find((c) => c.url.endsWith('/refund'));
        expect(refundCall?.body).toEqual({ transaction_id: 192036465, amount_cents: 40000 });
        const refund = await prisma.refund.findFirstOrThrow({ where: { paymentId: payment.id } });
        expect(refund).toMatchObject({ status: 'SUCCEEDED', providerRef: 'paymob_txn_8001' });
        expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe('REFUNDED');
    });

    it('a refund whose outcome is unknown is set aside for a person, not retried', async () => {
        const { paymob, bookingId, provider } = await paymobBooking(
            () => new Response('gateway timeout', { status: 504 }),
        );
        const payment = await prisma.payment.findUniqueOrThrow({ where: { bookingId } });
        await callback(transaction({ order: { id: 987654, merchant_order_id: `${payment.id}.1` } }));
        await api()
            .post(`/api/v1/bookings/${bookingId}/cancel`)
            .set(...bearer(provider))
            .send({ reason: 'Clinic closed' });
        await drainJobs();
        expect(paymob.calls.filter((c) => c.url.endsWith('/refund'))).toHaveLength(1);
        const refund = await prisma.refund.findFirstOrThrow({ where: { paymentId: payment.id } });
        expect(refund.status).toBe('UNKNOWN');
        expect(refund.lastError).toContain('Outcome unknown');

        // it still counts: nothing more can be refunded until someone settles it
        const more = await api()
            .post(`/api/v1/bookings/${bookingId}/refunds`)
            .set(...bearer(provider))
            .send({ amount: 10, reason: 'Goodwill' });
        expect(more.body.error).toMatchObject({ code: 'REFUND_TOO_LARGE', details: { remaining: 0 } });
        const admin = await makeAdmin();
        const list = await api()
            .get('/api/v1/admin/refunds')
            .set(...bearer(admin));
        expect(list.body.data).toEqual([
            expect.objectContaining({ id: refund.id, bookingId, amount: 400, chargeRef: '192036465' }),
        ]);
        const notAdmin = await api()
            .post(`/api/v1/admin/refunds/${refund.id}/resolve`)
            .set(...bearer(provider))
            .send({ outcome: 'failed', note: 'nope' });
        expect(notAdmin.status).toBe(403);

        // the dashboard shows it went through
        const settled = await api()
            .post(`/api/v1/admin/refunds/${refund.id}/resolve`)
            .set(...bearer(admin))
            .send({ outcome: 'succeeded', providerRef: 'paymob_txn_9001', note: 'Seen in the Paymob dashboard' });
        expect(settled.body.data).toEqual({ id: refund.id, status: 'SUCCEEDED' });
        const after = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
        expect(after.status).toBe('REFUNDED');
        const again = await api()
            .post(`/api/v1/admin/refunds/${refund.id}/resolve`)
            .set(...bearer(admin))
            .send({ outcome: 'failed', note: 'twice' });
        expect(again.body.error.code).toBe('REFUND_NOT_UNKNOWN');
        expect(await prisma.auditLog.count({ where: { action: 'refund.settled' } })).toBe(1);
    });

    it('a refund settled as not done can be sent again', async () => {
        const { bookingId, provider } = await paymobBooking(() => new Response('gateway timeout', { status: 504 }));
        const payment = await prisma.payment.findUniqueOrThrow({ where: { bookingId } });
        await callback(transaction({ order: { id: 987654, merchant_order_id: `${payment.id}.1` } }));
        await api()
            .post(`/api/v1/bookings/${bookingId}/refunds`)
            .set(...bearer(provider))
            .send({ amount: 400, reason: 'Goodwill' });
        await drainJobs();
        const refund = await prisma.refund.findFirstOrThrow();
        expect(refund.status).toBe('UNKNOWN');
        const blocked = await api()
            .post(`/api/v1/bookings/${bookingId}/refunds`)
            .set(...bearer(provider))
            .send({ amount: 1, reason: 'More' });
        expect(blocked.body.error).toMatchObject({ code: 'REFUND_TOO_LARGE', details: { remaining: 0 } });
        await api()
            .post(`/api/v1/admin/refunds/${refund.id}/resolve`)
            .set(...bearer(await makeAdmin()))
            .send({ outcome: 'failed', note: 'Not in the dashboard' });
        const retry = await api()
            .post(`/api/v1/bookings/${bookingId}/refunds`)
            .set(...bearer(provider))
            .send({ amount: 400, reason: 'Goodwill, again' });
        expect(retry.status).toBe(201);
    });
});
