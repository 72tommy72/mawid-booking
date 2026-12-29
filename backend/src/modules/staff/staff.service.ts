import { z } from 'zod';
import { clock } from '../../core/clock';
import { ConflictError, NotFoundError } from '../../core/errors';
import { prisma } from '../../core/prisma';
import { zId } from '../../core/schemas';
import { withTransaction } from '../../core/tx';
import type { Actor, Tx } from '../../core/types';
import { Role, type StaffTimeOff } from '../../generated/prisma/client';
import { ACTIVE_BOOKING_STATUSES } from '../bookings/booking.state';
import { lockProviderSchedule } from '../bookings/bookings.service';
import { CreateTimeOffBody, PutWorkingHoursBody, WorkingWindowSchema } from '../providers/providers.schemas';
import { toHoursDto, toWindows } from '../providers/providers.service';
import { slotFreed } from '../waitlist/waitlist.service';

/**
 * Staff of a provider: the people who serve customers, each with the services they perform,
 * weekly hours and time off. A service with staff is booked with one of them; a service without
 * staff stays on the provider's own calendar. Staff members don't sign in.
 */

// ---- schemas -------------------------------------------------------------------------------------

export const CreateStaffBody = z.object({
    name: z.string().trim().min(2).max(100).meta({ example: 'Dr. Ali Hassan' }),
    nameAr: z.string().trim().max(100).optional().meta({ description: 'The same name in Arabic' }),
    title: z.string().trim().max(100).optional().meta({ example: 'Dentist' }),
    titleAr: z.string().trim().max(100).optional(),
    bio: z.string().trim().max(1000).optional(),
    bioAr: z.string().trim().max(1000).optional(),
    serviceIds: z.array(zId).max(100).default([]).meta({ description: 'Services this person performs' }),
});

export const UpdateStaffBody = z
    .object({
        name: z.string().trim().min(2).max(100),
        nameAr: z.string().trim().max(100).nullable(),
        title: z.string().trim().max(100).nullable(),
        titleAr: z.string().trim().max(100).nullable(),
        bio: z.string().trim().max(1000).nullable(),
        bioAr: z.string().trim().max(1000).nullable(),
        isActive: z.boolean(),
    })
    .partial()
    .refine((b) => Object.keys(b).length > 0, 'Provide at least one field');

export const StaffServicesBody = z.object({ serviceIds: z.array(zId).max(100) });
export const StaffHoursBody = PutWorkingHoursBody.omit({ timezone: true });
export const StaffTimeOffBody = CreateTimeOffBody;

const ServiceRef = z.object({ id: z.uuid(), name: z.string() });

export const StaffSchema = z
    .object({
        id: z.uuid(),
        name: z.string(),
        nameAr: z.string().nullable().meta({ description: 'The same name in Arabic; null when not written' }),
        title: z.string().nullable(),
        titleAr: z.string().nullable(),
        bio: z.string().nullable(),
        bioAr: z.string().nullable(),
        isActive: z.boolean(),
        services: z.array(ServiceRef),
        createdAt: z.iso.datetime(),
    })
    .meta({ id: 'StaffMember' });

export const PublicStaffSchema = StaffSchema.omit({ isActive: true, createdAt: true }).meta({
    id: 'PublicStaffMember',
});

export const StaffHoursSchema = z
    .object({ timezone: z.string(), hours: z.array(WorkingWindowSchema) })
    .meta({ id: 'StaffWorkingHours' });

export const StaffTimeOffSchema = z
    .object({
        id: z.uuid(),
        startAt: z.iso.datetime(),
        endAt: z.iso.datetime(),
        reason: z.string().nullable(),
        createdAt: z.iso.datetime(),
        overlappingBookings: z
            .array(z.object({ id: z.uuid(), startAt: z.iso.datetime(), status: z.string() }))
            .optional()
            .meta({
                description: 'On creation: this person’s active bookings inside it (not cancelled automatically)',
            }),
    })
    .meta({ id: 'StaffTimeOff' });

// ---- helpers ---------------------------------------------------------------------------------------

const staffInclude = {
    services: { include: { service: { select: { id: true, name: true } } }, orderBy: { service: { name: 'asc' } } },
} as const;

type StaffRow = {
    id: string;
    name: string;
    nameAr: string | null;
    title: string | null;
    titleAr: string | null;
    bio: string | null;
    bioAr: string | null;
    isActive: boolean;
    createdAt: Date;
    services: { service: { id: string; name: string } }[];
};

function toDto(m: StaffRow) {
    return {
        id: m.id,
        name: m.name,
        nameAr: m.nameAr,
        title: m.title,
        titleAr: m.titleAr,
        bio: m.bio,
        bioAr: m.bioAr,
        isActive: m.isActive,
        services: m.services.map((s) => s.service),
        createdAt: m.createdAt.toISOString(),
    };
}

async function ownStaff(actor: Actor, id: string, db: Tx | typeof prisma = prisma) {
    const m = await db.staffMember.findFirst({ where: { id, providerId: actor.id }, include: staffInclude });
    if (!m) throw new NotFoundError('Staff member');
    return m;
}

/** Only the caller's own services can be assigned (anything else is "not found"). */
async function assertOwnServices(actor: Actor, serviceIds: string[]) {
    const unique = [...new Set(serviceIds)];
    if (unique.length === 0) return unique;
    const n = await prisma.service.count({ where: { id: { in: unique }, providerId: actor.id } });
    if (n !== unique.length) throw new NotFoundError('Service');
    return unique;
}

const upcoming = (staffId: string) => ({
    staffId,
    status: { in: ACTIVE_BOOKING_STATUSES },
    startAt: { gte: clock.now() },
});

// ---- staff -----------------------------------------------------------------------------------------

export async function listStaff(actor: Actor) {
    const rows = await prisma.staffMember.findMany({
        where: { providerId: actor.id },
        include: staffInclude,
        orderBy: [{ isActive: 'desc' }, { name: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toDto);
}

export async function createStaff(actor: Actor, input: z.output<typeof CreateStaffBody>) {
    const serviceIds = await assertOwnServices(actor, input.serviceIds);
    const m = await prisma.staffMember.create({
        data: {
            providerId: actor.id,
            name: input.name,
            nameAr: input.nameAr ?? null,
            title: input.title,
            titleAr: input.titleAr ?? null,
            bio: input.bio,
            bioAr: input.bioAr ?? null,
            createdAt: clock.now(),
            services: { create: serviceIds.map((serviceId) => ({ serviceId })) },
        },
        include: staffInclude,
    });
    return toDto(m);
}

/**
 * Deactivating someone with upcoming bookings is refused (409 STAFF_HAS_UPCOMING_BOOKINGS):
 * move them to a colleague (reschedule with staffId) or cancel them first. Checked under the
 * provider's schedule lock, so no booking slips in meanwhile.
 */
export async function updateStaff(actor: Actor, id: string, input: z.output<typeof UpdateStaffBody>) {
    return withTransaction(async (tx) => {
        await ownStaff(actor, id, tx);
        if (input.isActive === false) {
            await lockProviderSchedule(tx, actor.id);
            const upcomingBookings = await tx.booking.count({ where: upcoming(id) });
            if (upcomingBookings > 0) {
                throw new ConflictError(
                    'This person has upcoming bookings; move them to a colleague or cancel them first',
                    'STAFF_HAS_UPCOMING_BOOKINGS',
                    { upcomingBookings },
                );
            }
        }
        return toDto(await tx.staffMember.update({ where: { id }, data: input, include: staffInclude }));
    });
}

/** Someone with booking history is deactivated (the history keeps their name); otherwise deleted. */
export async function deleteStaff(actor: Actor, id: string) {
    const hasHistory = await prisma.booking.count({ where: { staffId: id } });
    if (hasHistory) {
        await updateStaff(actor, id, { isActive: false });
        return;
    }
    await ownStaff(actor, id);
    await prisma.staffMember.delete({ where: { id } });
}

export async function setServices(actor: Actor, id: string, serviceIds: string[]) {
    await ownStaff(actor, id);
    const ids = await assertOwnServices(actor, serviceIds);
    await prisma.$transaction([
        prisma.staffService.deleteMany({ where: { staffId: id } }),
        prisma.staffService.createMany({ data: ids.map((serviceId) => ({ staffId: id, serviceId })) }),
    ]);
    return toDto(await ownStaff(actor, id));
}

// ---- hours and time off ----------------------------------------------------------------------------

export async function getHours(actor: Actor, id: string) {
    await ownStaff(actor, id);
    const [rows, provider] = await Promise.all([
        prisma.staffWorkingHours.findMany({ where: { staffId: id } }),
        prisma.user.findUniqueOrThrow({ where: { id: actor.id }, select: { timezone: true } }),
    ]);
    return { timezone: provider.timezone, hours: toHoursDto(rows) };
}

/** Replaces the person's whole weekly schedule (in the provider's time zone). */
export async function replaceHours(
    actor: Actor,
    id: string,
    input: { hours: { weekday: z.output<typeof WorkingWindowSchema>['weekday']; start: string; end: string }[] },
) {
    await ownStaff(actor, id);
    const windows = toWindows(input.hours);
    await prisma.$transaction([
        prisma.staffWorkingHours.deleteMany({ where: { staffId: id } }),
        prisma.staffWorkingHours.createMany({ data: windows.map((w) => ({ staffId: id, ...w })) }),
    ]);
    return getHours(actor, id);
}

const toTimeOffDto = (t: StaffTimeOff) => ({
    id: t.id,
    startAt: t.startAt.toISOString(),
    endAt: t.endAt.toISOString(),
    reason: t.reason,
    createdAt: t.createdAt.toISOString(),
});

export async function listTimeOff(actor: Actor, id: string) {
    await ownStaff(actor, id);
    const rows = await prisma.staffTimeOff.findMany({
        where: { staffId: id, endAt: { gt: clock.now() } },
        orderBy: { startAt: 'asc' },
        take: 200,
    });
    return rows.map(toTimeOffDto);
}

export async function createTimeOff(actor: Actor, id: string, input: { startAt: Date; endAt: Date; reason?: string }) {
    await ownStaff(actor, id);
    const row = await prisma.staffTimeOff.create({ data: { staffId: id, ...input, createdAt: clock.now() } });
    // existing appointments are not cancelled silently; the provider decides what to do with them
    const overlapping = await prisma.booking.findMany({
        where: {
            staffId: id,
            status: { in: ACTIVE_BOOKING_STATUSES },
            startAt: { lt: input.endAt },
            endAt: { gt: input.startAt },
        },
        select: { id: true, startAt: true, status: true },
        orderBy: { startAt: 'asc' },
    });
    return {
        ...toTimeOffDto(row),
        overlappingBookings: overlapping.map((b) => ({ id: b.id, startAt: b.startAt.toISOString(), status: b.status })),
    };
}

/** Removing time off frees that time: the waiting lists of those days hear about it. */
export async function deleteTimeOff(actor: Actor, id: string, timeOffId: string) {
    await ownStaff(actor, id);
    await withTransaction(async (tx) => {
        const row = await tx.staffTimeOff.findFirst({ where: { id: timeOffId, staffId: id } });
        if (!row) throw new NotFoundError('Time off');
        await tx.staffTimeOff.delete({ where: { id: timeOffId } });
        await slotFreed(tx, actor.id, row.startAt, row.endAt);
    });
}

// ---- public ----------------------------------------------------------------------------------------

/** Active staff of an active provider, with their active services. */
export async function publicStaff(providerId: string) {
    const provider = await prisma.user.findFirst({
        where: { id: providerId, role: Role.PROVIDER, isActive: true },
        select: { id: true },
    });
    if (!provider) throw new NotFoundError('Provider');
    const rows = await prisma.staffMember.findMany({
        where: { providerId, isActive: true },
        include: {
            services: {
                where: { service: { isActive: true } },
                include: { service: { select: { id: true, name: true } } },
                orderBy: { service: { name: 'asc' } },
            },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return rows.map((m) => ({
        id: m.id,
        name: m.name,
        title: m.title,
        bio: m.bio,
        services: m.services.map((s) => s.service),
    }));
}

/** Deactivates every staff member of a provider (the account was deleted or demoted). */
export async function deactivateAllStaff(tx: Tx, providerId: string): Promise<void> {
    await tx.staffMember.updateMany({ where: { providerId }, data: { isActive: false } });
}
