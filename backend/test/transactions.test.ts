/** P4-4 — commands compose inside a caller's transaction and roll back together. */
import { prisma } from '../src/core/prisma';
import { withTransaction } from '../src/core/tx';
import { BookingStatus } from '../src/generated/prisma/client';
import { runCommand } from '../src/modules/bookings/bookings.service';
import { truncateAll } from './helpers/db';
import { makeBooking, makeCustomer, makeProvider, makeService } from './helpers/factories';
import { freezeClock, restoreClock } from './helpers/scenario';

beforeEach(async () => {
    await truncateAll();
    freezeClock(new Date('2029-12-30T12:00:00Z'));
});
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

it('a failure after a command rolls back the status change and its history event', async () => {
    const provider = await makeProvider();
    const customer = await makeCustomer();
    const service = await makeService(provider.id);
    const booking = await makeBooking({ customerId: customer.id, providerId: provider.id, serviceId: service.id });

    await expect(
        withTransaction(async (tx) => {
            await runCommand(provider, booking.id, 'confirm', undefined, tx);
            throw new Error('payment record failed'); // e.g. a later step in the same unit of work
        }),
    ).rejects.toThrow('payment record failed');

    const after = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(after.status).toBe(BookingStatus.PENDING);
    expect(after.confirmedAt).toBeNull();
    expect(await prisma.bookingEvent.count({ where: { bookingId: booking.id } })).toBe(0);
});

it('two commands in one transaction commit together', async () => {
    const provider = await makeProvider();
    const customer = await makeCustomer();
    const service = await makeService(provider.id);
    const booking = await makeBooking({ customerId: customer.id, providerId: provider.id, serviceId: service.id });

    await withTransaction(async (tx) => {
        await runCommand(provider, booking.id, 'confirm', undefined, tx);
        await runCommand(customer, booking.id, 'cancel', 'Changed plans', tx);
    });
    const events = await prisma.bookingEvent.findMany({
        where: { bookingId: booking.id },
        orderBy: { createdAt: 'asc' },
    });
    expect(events.map((e) => e.type)).toEqual(['CONFIRMED', 'CANCELLED']);
});
