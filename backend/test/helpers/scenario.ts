import { clock } from '../../src/core/clock';
import { prisma } from '../../src/core/prisma';
import { Weekday } from '../../src/generated/prisma/client';
import { makeCustomer, makeProvider, makeService } from './factories';

/** Sunday 2030-01-06 12:00 UTC (14:00 in Cairo). The next Monday is 2030-01-07. */
export const NOW = new Date('2030-01-06T12:00:00Z');
export const realNow = clock.now;
export const freezeClock = (at: Date = NOW) => {
    clock.now = () => new Date(at);
};
export const restoreClock = () => {
    clock.now = realNow;
};

/** Cairo-based provider working Mon 09:00–17:00 local (07:00–15:00Z), one 30-min service. */
export async function bookingScenario(serviceOverrides: Parameters<typeof makeService>[1] = {}) {
    const provider = await makeProvider({ name: 'Dr. Salma', timezone: 'Africa/Cairo', phone: '+201000000001' });
    await prisma.workingHours.create({
        data: { providerId: provider.id, weekday: Weekday.MONDAY, startMinute: 9 * 60, endMinute: 17 * 60 },
    });
    const service = await makeService(provider.id, {
        name: 'Consultation',
        durationMin: 30,
        price: 400,
        ...serviceOverrides,
    });
    const customer = await makeCustomer({ name: 'Mona', phone: '+201000000002' });
    return { provider, service, customer };
}

/** Monday 2030-01-07 at the given local Cairo time, as a UTC ISO string. */
export function mondayCairo(hhmm: string): string {
    const [h, m] = hhmm.split(':').map(Number);
    return new Date(Date.UTC(2030, 0, 7, h - 2, m)).toISOString();
}
