import request from 'supertest';
import app from '../src/app';
import { fromDatabaseError } from '../src/core/errors';
import { prisma } from '../src/core/prisma';
import { BookingStatus, type User, Weekday } from '../src/generated/prisma/client';
import { truncateAll } from './helpers/db';
import { bearer, makeBooking, makeCustomer, makeProvider, makeService } from './helpers/factories';
import { freezeClock, mondayCairo, restoreClock } from './helpers/scenario';

beforeEach(async () => {
    await truncateAll();
    freezeClock();
});
afterAll(async () => {
    restoreClock();
    await prisma.$disconnect();
});

const api = () => request(app);
const MONDAY = '2030-01-07';

/** Glow Salon (Cairo): Haircut 30 min by Ali (Mon 09–12) and Sara (Mon 10–13). */
async function salon() {
    const provider = await makeProvider({ name: 'Glow', timezone: 'Africa/Cairo' }, { businessName: 'Glow Salon' });
    const haircut = await makeService(provider.id, { name: 'Haircut', durationMin: 30 });
    const coloring = await makeService(provider.id, { name: 'Coloring', durationMin: 60 });
    const asProvider = bearer(provider);
    const add = async (name: string, serviceIds: string[], start: string, end: string) => {
        const created = await api()
            .post('/api/v1/providers/me/staff')
            .set(...asProvider)
            .send({ name, serviceIds });
        expect(created.status).toBe(201);
        const hours = await api()
            .put(`/api/v1/providers/me/staff/${created.body.data.id}/working-hours`)
            .set(...asProvider)
            .send({ hours: [{ weekday: 'MONDAY', start, end }] });
        expect(hours.status).toBe(200);
        return created.body.data as { id: string; name: string };
    };
    const ali = await add('Ali', [haircut.id], '09:00', '12:00');
    const sara = await add('Sara', [haircut.id, coloring.id], '10:00', '13:00');
    return { provider, haircut, coloring, ali, sara, asProvider };
}

const slots = (serviceId: string, query = '') =>
    api().get(`/api/v1/services/${serviceId}/slots?date=${MONDAY}${query}`);
const book = (user: User, serviceId: string, time: string, staffId?: string) =>
    api()
        .post('/api/v1/bookings')
        .set(...bearer(user))
        .send({ serviceId, startAt: mondayCairo(time), ...(staffId ? { staffId } : {}) });

describe('managing staff', () => {
    it('adds staff with services, hours and time off; the team is public', async () => {
        const { provider, haircut, coloring, ali, sara, asProvider } = await salon();
        const list = await api()
            .get('/api/v1/providers/me/staff')
            .set(...asProvider);
        expect(list.body.data.map((m: { name: string }) => m.name)).toEqual(['Ali', 'Sara']);
        expect(list.body.data[1].services.map((s: { name: string }) => s.name)).toEqual(['Coloring', 'Haircut']);

        const hours = await api()
            .get(`/api/v1/providers/me/staff/${ali.id}/working-hours`)
            .set(...asProvider);
        expect(hours.body.data).toEqual({
            timezone: 'Africa/Cairo',
            hours: [{ weekday: 'MONDAY', start: '09:00', end: '12:00' }],
        });
        const overlap = await api()
            .put(`/api/v1/providers/me/staff/${ali.id}/working-hours`)
            .set(...asProvider)
            .send({
                hours: [
                    { weekday: 'MONDAY', start: '09:00', end: '12:00' },
                    { weekday: 'MONDAY', start: '11:00', end: '14:00' },
                ],
            });
        expect(overlap.status).toBe(400);

        const services = await api()
            .put(`/api/v1/providers/me/staff/${ali.id}/services`)
            .set(...asProvider)
            .send({ serviceIds: [haircut.id, coloring.id, haircut.id] });
        expect(services.body.data.services).toHaveLength(2);
        const other = await makeProvider();
        const foreign = await makeService(other.id);
        expect(
            (
                await api()
                    .put(`/api/v1/providers/me/staff/${ali.id}/services`)
                    .set(...asProvider)
                    .send({ serviceIds: [foreign.id] })
            ).status,
        ).toBe(404);
        expect(
            (
                await api()
                    .get(`/api/v1/providers/me/staff/${ali.id}/working-hours`)
                    .set(...bearer(other))
            ).status,
        ).toBe(404);
        const customer = await makeCustomer();
        expect(
            (
                await api()
                    .post('/api/v1/providers/me/staff')
                    .set(...bearer(customer))
                    .send({ name: 'Nope' })
            ).status,
        ).toBe(403);

        const off = await api()
            .post(`/api/v1/providers/me/staff/${sara.id}/time-off`)
            .set(...asProvider)
            .send({ startAt: '2030-01-07T08:00:00Z', endAt: '2030-01-07T09:00:00Z', reason: 'Dentist' });
        expect(off.status).toBe(201);
        expect(off.body.data.overlappingBookings).toEqual([]);
        const offList = await api()
            .get(`/api/v1/providers/me/staff/${sara.id}/time-off`)
            .set(...asProvider);
        expect(offList.body.data).toHaveLength(1);

        const team = await api().get(`/api/v1/providers/${provider.id}/staff`);
        expect(team.status).toBe(200);
        expect(team.body.data).toEqual([
            {
                id: ali.id,
                name: 'Ali',
                title: null,
                bio: null,
                services: [
                    { id: coloring.id, name: 'Coloring' },
                    { id: haircut.id, name: 'Haircut' },
                ],
            },
            expect.objectContaining({ id: sara.id, name: 'Sara' }),
        ]);
        expect((await api().get(`/api/v1/providers/${customer.id}/staff`)).status).toBe(404);

        const renamed = await api()
            .patch(`/api/v1/providers/me/staff/${ali.id}`)
            .set(...asProvider)
            .send({ title: 'Senior stylist' });
        expect(renamed.body.data.title).toBe('Senior stylist');
        // nobody booked Ali: removing deletes
        expect(
            (
                await api()
                    .delete(`/api/v1/providers/me/staff/${ali.id}`)
                    .set(...asProvider)
            ).status,
        ).toBe(204);
        expect(await prisma.staffMember.count({ where: { id: ali.id } })).toBe(0);
    });

    it('someone with upcoming bookings stays until they are moved', async () => {
        const { haircut, ali, sara, asProvider } = await salon();
        const customer = await makeCustomer();
        const booked = await book(customer, haircut.id, '10:00', ali.id);
        expect(booked.body.data.staff).toEqual({ id: ali.id, name: 'Ali' });

        const deactivate = () =>
            api()
                .patch(`/api/v1/providers/me/staff/${ali.id}`)
                .set(...asProvider)
                .send({ isActive: false });
        const refused = await deactivate();
        expect(refused.status).toBe(409);
        expect(refused.body.error).toMatchObject({
            code: 'STAFF_HAS_UPCOMING_BOOKINGS',
            details: { upcomingBookings: 1 },
        });

        // the provider reassigns the booking to Sara at the same time
        const moved = await api()
            .post(`/api/v1/bookings/${booked.body.data.id}/reschedule`)
            .set(...asProvider)
            .send({ startAt: mondayCairo('10:00'), staffId: sara.id, reason: 'Ali is off sick' });
        expect(moved.status).toBe(200);
        expect(moved.body.data.staff).toEqual({ id: sara.id, name: 'Sara' });
        const event = await prisma.bookingEvent.findFirstOrThrow({ where: { type: 'RESCHEDULED' } });
        expect(event.metadata).toMatchObject({ from: { staffId: ali.id }, to: { staffId: sara.id } });

        expect((await deactivate()).status).toBe(200);
        // with history, removing deactivates
        await prisma.staffMember.update({ where: { id: ali.id }, data: { isActive: true } });
        await api()
            .delete(`/api/v1/providers/me/staff/${sara.id}`)
            .set(...asProvider)
            .then((r) => expect(r.status).toBe(409));
        await api()
            .post(`/api/v1/bookings/${booked.body.data.id}/cancel`)
            .set(...asProvider)
            .send({ reason: 'Closed' });
        expect(
            (
                await api()
                    .delete(`/api/v1/providers/me/staff/${sara.id}`)
                    .set(...asProvider)
            ).status,
        ).toBe(204);
        expect((await prisma.staffMember.findUniqueOrThrow({ where: { id: sara.id } })).isActive).toBe(false);
        // an inactive person is no longer offered
        const after = await slots(haircut.id);
        expect(after.body.data.staff.map((m: { name: string }) => m.name)).toEqual(['Ali']);
    });
});

describe('booking a service with staff', () => {
    it('slots merge everyone’s times and say who is free', async () => {
        const { haircut, ali, sara } = await salon();
        const res = await slots(haircut.id);
        expect(res.status).toBe(200);
        expect(res.body.data.staff).toEqual([
            { id: ali.id, name: 'Ali' },
            { id: sara.id, name: 'Sara' },
        ]);
        const day = res.body.data.days[0];
        const at = (start: string) => day.slots.find((s: { start: string }) => s.start === start)?.staffIds;
        expect(at('09:00')).toEqual([ali.id]);
        expect(at('10:00')?.sort()).toEqual([ali.id, sara.id].sort());
        expect(at('12:00')).toEqual([sara.id]);
        expect(at('13:00')).toBeUndefined();

        const onlySara = await slots(haircut.id, `&staffId=${sara.id}`);
        expect(onlySara.body.data.days[0].slots[0].start).toBe('10:00');
        expect((await slots(haircut.id, '&staffId=00000000-0000-4000-8000-000000000000')).status).toBe(404);
    });

    it('anyone free: the least booked first, then whoever is left, then nobody', async () => {
        const { haircut, ali, sara } = await salon();
        const [c1, c2, c3, c4] = [
            await makeCustomer(),
            await makeCustomer(),
            await makeCustomer(),
            await makeCustomer(),
        ];
        const first = await book(c1, haircut.id, '10:00');
        expect(first.body.data.staff.id).toBe(ali.id); // both free, nobody booked: by name
        const second = await book(c2, haircut.id, '10:00');
        expect(second.body.data.staff.id).toBe(sara.id);
        const third = await book(c3, haircut.id, '10:00');
        expect(third.status).toBe(409);
        expect(third.body.error.code).toBe('SLOT_TAKEN');
        // Ali has one booking that day, Sara one: at 11:00 both are free again → Ali (name order)
        const fourth = await book(c4, haircut.id, '11:00');
        expect(fourth.body.data.staff.id).toBe(ali.id);
        const c5 = await makeCustomer();
        // now Ali has two that day: Sara goes first
        expect((await book(c5, haircut.id, '11:30')).body.data.staff.id).toBe(sara.id);
    });

    it('asking for someone checks their hours, services and time off', async () => {
        const { provider, haircut, coloring, ali, sara, asProvider } = await salon();
        const customer = await makeCustomer();
        const early = await book(customer, haircut.id, '09:00', sara.id);
        expect(early.body.error.code).toBe('OUTSIDE_WORKING_HOURS');
        expect(early.body.error.message).toBe('This staff member does not work at this time');
        const wrong = await book(customer, coloring.id, '10:00', ali.id);
        expect(wrong.body.error.code).toBe('STAFF_NOT_AVAILABLE');
        const solo = await makeService(provider.id, { name: 'Consultation' });
        const noStaff = await book(customer, solo.id, '10:00', ali.id);
        expect(noStaff.body.error.code).toBe('NO_STAFF_FOR_SERVICE');

        await api()
            .post(`/api/v1/providers/me/staff/${sara.id}/time-off`)
            .set(...asProvider)
            .send({ startAt: mondayCairo('10:00'), endAt: mondayCairo('11:00') });
        const off = await book(customer, haircut.id, '10:00', sara.id);
        expect(off.body.error.code).toBe('PROVIDER_UNAVAILABLE');
        // anyone: Ali takes it
        expect((await book(customer, haircut.id, '10:00')).body.data.staff.id).toBe(ali.id);

        // the provider's own time off closes everyone
        await prisma.timeOff.create({
            data: {
                providerId: provider.id,
                startAt: new Date(mondayCairo('12:00')),
                endAt: new Date(mondayCairo('13:00')),
            },
        });
        const closed = await book(await makeCustomer(), haircut.id, '12:00');
        expect(closed.status).toBe(422); // nobody works then (Ali's day ended, Sara is closed): not a taken slot
        expect(closed.body.error.code).toBe('OUTSIDE_WORKING_HOURS');
        const day = (await slots(haircut.id)).body.data.days[0];
        expect(day.slots.some((s: { start: string }) => s.start >= '12:00')).toBe(false);
    });

    it('a staff service with nobody active has no times; it never falls back to the provider', async () => {
        const { haircut, ali, sara, asProvider } = await salon();
        for (const m of [ali, sara]) {
            await api()
                .patch(`/api/v1/providers/me/staff/${m.id}`)
                .set(...asProvider)
                .send({ isActive: false });
        }
        const res = await slots(haircut.id);
        expect(res.body.data.staff).toEqual([]);
        expect(res.body.data.days).toEqual([{ date: MONDAY, slots: [] }]);
        const booked = await book(await makeCustomer(), haircut.id, '10:00');
        expect(booked.body.error.code).toBe('NO_STAFF_AVAILABLE');
    });

    it('an overdue payment hold on the chosen person does not block the booking', async () => {
        const { provider, haircut, ali } = await salon();
        await makeBooking({
            customerId: (await makeCustomer()).id,
            providerId: provider.id,
            serviceId: haircut.id,
            staffId: ali.id,
            startAt: new Date(mondayCairo('10:00')),
            status: BookingStatus.AWAITING_PAYMENT,
            holdExpiresAt: new Date('2030-01-06T11:00:00Z'), // already over
        });
        const booked = await book(await makeCustomer(), haircut.id, '10:00');
        expect(booked.status).toBe(201);
        expect(booked.body.data.staff.id).toBe(ali.id);
        expect(await prisma.booking.count({ where: { status: BookingStatus.EXPIRED } })).toBe(1);
    });

    it('an appointment in 30 minutes can still be handed to a colleague', async () => {
        const { haircut, ali, sara, asProvider } = await salon();
        const booked = await book(await makeCustomer(), haircut.id, '10:00', ali.id);
        freezeClock(new Date(new Date(mondayCairo('10:00')).getTime() - 30 * 60_000));
        const moved = await api()
            .post(`/api/v1/bookings/${booked.body.data.id}/reschedule`)
            .set(...asProvider)
            .send({ startAt: mondayCairo('10:00'), staffId: sara.id });
        expect(moved.status).toBe(200);
        expect(moved.body.data.staff.id).toBe(sara.id);
        // moving it to another time that soon is still too soon
        const tooSoon = await api()
            .post(`/api/v1/bookings/${booked.body.data.id}/reschedule`)
            .set(...asProvider)
            .send({ startAt: mondayCairo('10:15') });
        expect(tooSoon.body.error.code).toBe('TOO_SOON');
    });

    it('simultaneous requests for the same time go to different people', async () => {
        const { haircut } = await salon();
        const customers = [await makeCustomer(), await makeCustomer(), await makeCustomer()];
        const results = await Promise.all(customers.map((c) => book(c, haircut.id, '11:00')));
        expect(results.map((r) => r.status).sort()).toEqual([201, 201, 409]);
        const staff = results.filter((r) => r.status === 201).map((r) => r.body.data.staff.id);
        expect(new Set(staff).size).toBe(2);
    });

    it('the provider filters the schedule by staff member', async () => {
        const { haircut, ali, sara, asProvider } = await salon();
        await book(await makeCustomer(), haircut.id, '10:00', ali.id);
        await book(await makeCustomer(), haircut.id, '10:00', sara.id);
        const res = await api()
            .get(`/api/v1/bookings?as=provider&staffId=${sara.id}`)
            .set(...asProvider);
        expect(res.body.data).toHaveLength(1);
        expect(res.body.data[0].staff.name).toBe('Sara');
    });
});

describe('database guarantees per calendar', () => {
    it('two staff members may overlap; one staff member may not; staff belong to the provider', async () => {
        const { provider, haircut, ali, sara } = await salon();
        const [a, b, c] = [await makeCustomer(), await makeCustomer(), await makeCustomer()];
        const at = { startAt: new Date(mondayCairo('10:00')), status: BookingStatus.CONFIRMED };
        await makeBooking({ customerId: a.id, providerId: provider.id, serviceId: haircut.id, staffId: ali.id, ...at });
        await makeBooking({
            customerId: b.id,
            providerId: provider.id,
            serviceId: haircut.id,
            staffId: sara.id,
            ...at,
        });
        const clash = await makeBooking({
            customerId: c.id,
            providerId: provider.id,
            serviceId: haircut.id,
            staffId: ali.id,
            ...at,
        }).catch((e: unknown) => e);
        expect(fromDatabaseError(clash)?.code).toBe('SLOT_TAKEN');
        // the provider's own calendar is separate from the staff's
        await makeBooking({ customerId: c.id, providerId: provider.id, serviceId: haircut.id, ...at });

        const other = await makeProvider();
        const otherService = await makeService(other.id);
        const stolen = await makeBooking({
            customerId: (await makeCustomer()).id,
            providerId: other.id,
            serviceId: otherService.id,
            staffId: ali.id,
        }).catch((e: unknown) => e);
        expect(String((stolen as Error).message)).toContain('does not work for provider');
        const crossService = await prisma.staffService
            .create({ data: { staffId: ali.id, serviceId: otherService.id } })
            .catch((e: unknown) => e);
        expect(String((crossService as Error).message)).toContain('belong to different providers');
        // overlapping weekly windows are refused by the database too
        const overlap = await prisma.staffWorkingHours
            .create({ data: { staffId: ali.id, weekday: Weekday.MONDAY, startMinute: 600, endMinute: 660 } })
            .catch((e: unknown) => e);
        expect(fromDatabaseError(overlap)?.code).toBe('WORKING_HOURS_OVERLAP');
    });
});

describe('waiting lists with staff', () => {
    it('a day is full when everyone who performs the service is', async () => {
        const { haircut, ali, sara, asProvider } = await salon();
        // only Ali works Tuesdays, 09:00–09:30
        await api()
            .put(`/api/v1/providers/me/staff/${ali.id}/working-hours`)
            .set(...asProvider)
            .send({
                hours: [
                    { weekday: 'MONDAY', start: '09:00', end: '12:00' },
                    { weekday: 'TUESDAY', start: '09:00', end: '09:30' },
                ],
            });
        const mona = await makeCustomer();
        const join = (date: string) =>
            api()
                .post(`/api/v1/services/${haircut.id}/waitlist`)
                .set(...bearer(mona))
                .send({ date });
        expect((await join(MONDAY)).body.error.code).toBe('SLOTS_AVAILABLE');
        expect((await join('2030-01-09')).body.error.code).toBe('PROVIDER_NOT_WORKING');
        await api()
            .post('/api/v1/bookings')
            .set(...bearer(await makeCustomer()))
            .send({ serviceId: haircut.id, startAt: '2030-01-08T07:00:00.000Z' });
        expect((await join('2030-01-08')).status).toBe(201);
        expect(sara.id).toBeDefined();
    });
});
