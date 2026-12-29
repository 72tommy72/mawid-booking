import { fromDatabaseError } from '../src/core/errors';
import { prisma } from '../src/core/prisma';
import { BookingStatus, Weekday } from '../src/generated/prisma/client';
import { truncateAll } from './helpers/db';
import { makeBooking, makeCustomer, makeProvider, makeService } from './helpers/factories';

beforeEach(() => truncateAll());
afterAll(() => prisma.$disconnect());

const at = (hhmm: string) => new Date(`2030-01-01T${hhmm}:00Z`);

async function mapped(promise: Promise<unknown>) {
    try {
        await promise;
    } catch (e) {
        return fromDatabaseError(e);
    }
    throw new Error('expected a database error');
}

async function setup() {
    const customer = await makeCustomer();
    const provider = await makeProvider();
    const service = await makeService(provider.id);
    const book = (start: string, end: string, extra: Record<string, unknown> = {}) =>
        makeBooking({
            customerId: customer.id,
            providerId: provider.id,
            serviceId: service.id,
            startAt: at(start),
            endAt: at(end),
            ...extra,
        });
    return { customer, provider, service, book };
}

describe('booking_no_overlap exclusion constraint (P2-2)', () => {
    it('rejects an overlapping active booking for the same provider as 409 SLOT_TAKEN', async () => {
        const { book } = await setup();
        await book('10:00', '10:30');
        const err = await mapped(book('10:15', '10:45'));
        expect(err?.status).toBe(409);
        expect(err?.code).toBe('SLOT_TAKEN');
    });

    it('allows back-to-back appointments (half-open ranges)', async () => {
        const { book } = await setup();
        await book('10:00', '10:30');
        await expect(book('10:30', '11:00')).resolves.toBeDefined();
    });

    it('cancelled, rejected and expired bookings do not block time', async () => {
        const { book } = await setup();
        for (const status of [BookingStatus.CANCELLED, BookingStatus.REJECTED, BookingStatus.EXPIRED]) {
            await book('10:00', '10:30', { status });
        }
        await expect(book('10:00', '10:30')).resolves.toBeDefined();
    });

    it('re-activating a cancelled booking into a taken slot is also rejected', async () => {
        const { book } = await setup();
        const cancelled = await book('10:00', '10:30', { status: BookingStatus.CANCELLED });
        await book('10:00', '10:30');
        const err = await mapped(
            prisma.booking.update({ where: { id: cancelled.id }, data: { status: BookingStatus.PENDING } }),
        );
        expect(err?.code).toBe('SLOT_TAKEN');
    });

    it('blocks the service buffer after an appointment', async () => {
        const { book } = await setup();
        await book('10:00', '10:30', { blockedUntil: at('10:40') });
        expect((await mapped(book('10:35', '11:00')))?.code).toBe('SLOT_TAKEN');
        await expect(book('10:40', '11:00')).resolves.toBeDefined();
    });

    it('different providers may overlap', async () => {
        const a = await setup();
        const b = await setup();
        await a.book('10:00', '10:30');
        await expect(b.book('10:00', '10:30')).resolves.toBeDefined();
    });

    it('rejects inverted ranges', async () => {
        const { book } = await setup();
        expect((await mapped(book('11:00', '10:00')))?.code).toBe('CONSTRAINT_VIOLATION');
    });
});

describe('working hours and other checks (P2-2)', () => {
    it('working windows cannot overlap on the same weekday', async () => {
        const provider = await makeProvider();
        const wh = (startMinute: number, endMinute: number, weekday: Weekday = Weekday.MONDAY) =>
            prisma.workingHours.create({ data: { providerId: provider.id, weekday, startMinute, endMinute } });
        await wh(540, 780);
        expect((await mapped(wh(720, 900)))?.code).toBe('WORKING_HOURS_OVERLAP');
        await expect(wh(780, 900)).resolves.toBeDefined(); // adjacent is fine
        await expect(wh(540, 780, Weekday.TUESDAY)).resolves.toBeDefined();
        expect((await mapped(wh(900, 1500)))?.code).toBe('CONSTRAINT_VIOLATION');
    });

    it('rating must be 1..5 and prices non-negative at the database level', async () => {
        const customer = await makeCustomer();
        const provider = await makeProvider();
        const service = await makeService(provider.id);
        const booking = await makeBooking({
            customerId: customer.id,
            providerId: provider.id,
            serviceId: service.id,
            status: BookingStatus.COMPLETED,
        });
        const review = (rating: number) =>
            prisma.review.create({
                data: { bookingId: booking.id, userId: customer.id, serviceId: service.id, rating },
            });
        expect((await mapped(review(9)))?.code).toBe('CONSTRAINT_VIOLATION');
        expect((await mapped(makeService(provider.id, { price: -5 })))?.code).toBe('CONSTRAINT_VIOLATION');
    });
});

describe('reviews and rating aggregates (P10-3)', () => {
    it("a review must be written by the booking's customer about the booked service", async () => {
        const customer = await makeCustomer();
        const other = await makeCustomer();
        const provider = await makeProvider();
        const service = await makeService(provider.id);
        const otherService = await makeService(provider.id, { name: 'Other' });
        const booking = await makeBooking({
            customerId: customer.id,
            providerId: provider.id,
            serviceId: service.id,
            status: BookingStatus.COMPLETED,
        });
        const review = (userId: string, serviceId: string) =>
            prisma.review.create({ data: { bookingId: booking.id, userId, serviceId, rating: 5 } });
        // composite foreign key (bookingId, userId, serviceId) -> Booking(id, customerId, serviceId)
        expect((await mapped(review(other.id, service.id)))?.status).toBe(409);
        expect((await mapped(review(customer.id, otherService.id)))?.status).toBe(409);
        await expect(review(customer.id, service.id)).resolves.toBeDefined();
        expect((await mapped(review(customer.id, service.id)))?.code).toBe('UNIQUE_VIOLATION');
    });

    it('service aggregates must stay consistent', async () => {
        const provider = await makeProvider();
        const service = await makeService(provider.id);
        const bad = [
            { ratingCount: 1, ratingSum: 6, ratingAvg: 5 },
            { ratingCount: 0, ratingSum: 0, ratingAvg: 4 },
            { ratingCount: 2, ratingSum: 8, ratingAvg: null },
        ];
        for (const data of bad) {
            expect((await mapped(prisma.service.update({ where: { id: service.id }, data })))?.code).toBe(
                'CONSTRAINT_VIOLATION',
            );
        }
    });
});

describe('integrity checks (P5-2)', () => {
    it('emails must be stored normalized; currencies must be 3 uppercase letters', async () => {
        const upper = await mapped(makeCustomer({ email: 'Mixed@Example.com' }));
        expect(upper?.code).toBe('CONSTRAINT_VIOLATION');
        const provider = await makeProvider();
        expect((await mapped(makeService(provider.id, { currency: 'egp' })))?.code).toBe('CONSTRAINT_VIOLATION');
    });
});
