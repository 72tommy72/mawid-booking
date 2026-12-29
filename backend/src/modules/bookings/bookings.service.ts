import { DateTime } from 'luxon';
import { config } from '../../config/env';
import { audit } from '../../core/audit';
import { clock } from '../../core/clock';
import { bookingTransitionsTotal } from '../../core/metrics';
import { AppError, ConflictError, ForbiddenError, NotFoundError, UnprocessableError } from '../../core/errors';
import { decodeCursor, encodeCursor, Page } from '../../core/pagination';
import { prisma } from '../../core/prisma';
import { withTransaction } from '../../core/tx';
import { enqueue } from '../../jobs/queue';
import { cancelUnpaid, createPaymentRecord, refundIfPaid } from '../payments/payments.service';
import { weekdayFromLuxon } from '../../core/time';
import type { Actor, Tx } from '../../core/types';
import { BookingEventType, BookingStatus, type Prisma, Role } from '../../generated/prisma/client';
import { holdingTime } from './booking.holds';
import {
    ACTIVE_BOOKING_STATUSES,
    actorKindFor,
    assertReschedule,
    assertTransition,
    type ActorKind,
    type Command,
} from './booking.state';
import { slotFreed } from '../waitlist/waitlist.service';
import { redeem, releaseRedemption, resolveCoupon } from '../coupons/coupons.service';
import { toAmount } from '../../core/money';
import { loadBookableService } from '../availability/availability.service';
import { type Calendar, calendarBookings, calendarHours, hasTimeOff, serviceStaffing } from '../availability/calendar';
import { bookingFacts, bookingInclude, toBookingDto } from './bookings.dto';

const MINUTE = 60_000;

type BookableService = Awaited<ReturnType<typeof loadBookableService>>;

/** Rules on the start time itself (precise 422 errors). */
function assertStartAllowed(startAt: Date) {
    const now = clock.now();
    if (startAt.getSeconds() !== 0 || startAt.getMilliseconds() !== 0) {
        throw new UnprocessableError('Start time must be on a whole minute', 'INVALID_START_TIME');
    }
    if (startAt.getTime() < now.getTime() + config.booking.minLeadMinutes * MINUTE) {
        throw new UnprocessableError(
            `Bookings must start at least ${config.booking.minLeadMinutes} minutes from now`,
            'TOO_SOON',
        );
    }
    if (startAt.getTime() > now.getTime() + config.booking.horizonDays * 86_400_000) {
        throw new UnprocessableError(
            `Bookings can be made at most ${config.booking.horizonDays} days ahead`,
            'TOO_FAR_AHEAD',
        );
    }
}

/** The calendar's hours cover [start, end) and no time off touches the blocked time. */
async function assertCalendarOpen(
    service: BookableService,
    cal: Calendar,
    startAt: Date,
    durationMin: number,
    blockedUntil: Date,
    db: Tx | typeof prisma = prisma,
) {
    const local = DateTime.fromJSDate(startAt, { zone: service.provider.timezone });
    const startMinute = local.hour * 60 + local.minute;
    const endMinute = startMinute + durationMin;
    // independent lookups run in parallel
    const [windows, off] = await Promise.all([
        calendarHours(cal, weekdayFromLuxon(local.weekday), db),
        hasTimeOff(cal, startAt, blockedUntil, db),
    ]);
    const who = cal.staffId ? 'This staff member does' : 'The provider does';
    if (!windows.some((w) => w.startMinute <= startMinute && endMinute <= w.endMinute)) {
        throw new UnprocessableError(`${who} not work at this time`, 'OUTSIDE_WORKING_HOURS');
    }
    if (off)
        throw new UnprocessableError(`${who.replace(' does', ' is')} unavailable at this time`, 'PROVIDER_UNAVAILABLE');
}

/** No booking on the calendar holds any of the blocked time. */
async function assertCalendarFree(
    cal: Calendar,
    startAt: Date,
    blockedUntil: Date,
    excludeBookingId?: string,
    db: Tx | typeof prisma = prisma,
) {
    const busy = await db.booking.findFirst({
        where: {
            ...calendarBookings(cal),
            ...holdingTime(clock.now()),
            startAt: { lt: blockedUntil },
            blockedUntil: { gt: startAt },
            ...(excludeBookingId ? { id: { not: excludeBookingId } } : {}),
        },
        select: { id: true },
    });
    if (busy) throw new ConflictError('This time slot is no longer available', 'SLOT_TAKEN');
}

/** Errors that mean "not this calendar", so another staff member may still be free. */
const CALENDAR_ERRORS = new Set(['OUTSIDE_WORKING_HOURS', 'PROVIDER_UNAVAILABLE', 'SLOT_TAKEN']);

/**
 * Whose calendar the booking goes on. A service without staff: the provider's. With staff: the
 * staff member asked for, or else the first one free at that time, the least booked that day
 * first. Run as a fast check before the transaction and again inside it under the provider lock,
 * where it is authoritative (every writer of this provider's calendars waits on that lock).
 */
async function chooseCalendar(
    service: BookableService,
    w: { startAt: Date; durationMin: number; blockedUntil: Date; staffId?: string | null; excludeBookingId?: string },
    db: Tx | typeof prisma = prisma,
): Promise<Calendar> {
    const { usesStaff, staff } = await serviceStaffing(service.id, db);
    const providerId = service.providerId;
    const check = async (cal: Calendar) => {
        await assertCalendarOpen(service, cal, w.startAt, w.durationMin, w.blockedUntil, db);
        await assertCalendarFree(cal, w.startAt, w.blockedUntil, w.excludeBookingId, db);
        return cal;
    };
    if (!usesStaff) {
        if (w.staffId) {
            throw new UnprocessableError('This service is not booked with a staff member', 'NO_STAFF_FOR_SERVICE');
        }
        return check({ providerId, staffId: null });
    }
    if (w.staffId) {
        if (!staff.some((m) => m.id === w.staffId)) {
            throw new UnprocessableError('This staff member does not perform this service', 'STAFF_NOT_AVAILABLE');
        }
        return check({ providerId, staffId: w.staffId });
    }
    if (staff.length === 0) {
        throw new UnprocessableError('Nobody performs this service right now', 'NO_STAFF_AVAILABLE');
    }
    const local = DateTime.fromJSDate(w.startAt, { zone: service.provider.timezone });
    const dayLoad = await db.booking.groupBy({
        by: ['staffId'],
        where: {
            staffId: { in: staff.map((m) => m.id) },
            ...holdingTime(clock.now()),
            startAt: { gte: local.startOf('day').toJSDate(), lt: local.endOf('day').toJSDate() },
        },
        _count: { _all: true },
    });
    const load = new Map(dayLoad.map((d) => [d.staffId, d._count._all]));
    const ordered = [...staff].sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0));
    const reasons = new Set<string>();
    for (const m of ordered) {
        try {
            return await check({ providerId, staffId: m.id });
        } catch (err) {
            if (!(err instanceof AppError && CALENDAR_ERRORS.has(err.code))) throw err;
            reasons.add(err.code);
        }
    }
    // taken by bookings: 409; nobody works then (hours or time off): 422, like a single calendar
    if (reasons.has('SLOT_TAKEN')) throw new ConflictError('No staff member is free at this time', 'SLOT_TAKEN');
    if (reasons.size === 1 && reasons.has('PROVIDER_UNAVAILABLE')) {
        throw new UnprocessableError(
            'Nobody who performs this service is available at this time',
            'PROVIDER_UNAVAILABLE',
        );
    }
    throw new UnprocessableError('Nobody who performs this service works at this time', 'OUTSIDE_WORKING_HOURS');
}

/**
 * Serializes concurrent writers of one provider's schedule for the rest of the transaction.
 * Without it, simultaneous inserts into the same time range wait on each other's uncommitted rows
 * inside the exclusion constraint and deadlock; PostgreSQL only detects that after deadlock_timeout
 * (1 s), so under contention latency piles up and the pool runs dry (found by the load test, P6-3).
 * Correctness still comes from the constraint; this lock only makes contention cheap.
 */
export async function lockProviderSchedule(tx: Tx, providerId: string) {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${providerId}))`;
}

/**
 * Checked again under the provider's schedule lock: demoting or deactivating a provider takes the
 * same lock, so no booking slips in (or moves) after an admin's check for upcoming bookings.
 */
/**
 * Under the provider lock: overdue payment holds that overlap the wanted time are expired now
 * (with their event, payment cancellation and notification) instead of waiting for the expiry
 * task, so the exclusion constraints see the slot as free.
 */
async function releaseOverdueHolds(
    tx: Tx,
    r: { cal: Calendar; customerId: string; startAt: Date; endAt: Date; blockedUntil: Date },
) {
    const now = clock.now();
    const overdue = await tx.booking.findMany({
        where: {
            status: BookingStatus.AWAITING_PAYMENT,
            holdExpiresAt: { lte: now },
            OR: [
                { ...calendarBookings(r.cal), startAt: { lt: r.blockedUntil }, blockedUntil: { gt: r.startAt } },
                { customerId: r.customerId, startAt: { lt: r.endAt }, endAt: { gt: r.startAt } },
            ],
        },
        select: { id: true },
    });
    for (const { id } of overdue) await runCommand(null, id, 'expire', 'payment not received in time', tx);
}

async function assertStillBookable(tx: Tx, serviceId: string) {
    const n = await tx.service.count({
        where: { id: serviceId, isActive: true, provider: { isActive: true, role: Role.PROVIDER } },
    });
    if (n === 0) throw new NotFoundError('Service');
}

/**
 * Fast path: the customer's own overlapping booking, one indexed read before the transaction.
 * Not the guarantee: the customer exclusion constraint decides races (ADR 0002).
 */
async function assertCustomerFree(
    customerId: string,
    startAt: Date,
    endAt: Date,
    /** When moving a booking, it must not conflict with itself. */
    excludeBookingId?: string,
) {
    const busy = await prisma.booking.findFirst({
        where: {
            customerId,
            ...holdingTime(clock.now()),
            startAt: { lt: endAt },
            endAt: { gt: startAt },
            ...(excludeBookingId ? { id: { not: excludeBookingId } } : {}),
        },
        select: { id: true },
    });
    if (busy) throw new ConflictError('You already have a booking at this time', 'CUSTOMER_OVERLAP');
}

export async function createBooking(
    actor: Actor,
    input: { serviceId: string; startAt: Date; notes?: string; couponCode?: string; staffId?: string },
) {
    const service = await loadBookableService(input.serviceId);
    if (service.providerId === actor.id) throw new ForbiddenError('You cannot book your own service', 'OWN_SERVICE');
    // checked here for a precise error, and again under the coupon lock in the transaction
    const priced = input.couponCode
        ? await resolveCoupon(prisma, { code: input.couponCode, service, customerId: actor.id })
        : null;
    const finalPrice = priced ? priced.finalPrice : toAmount(service.price);

    const startAt = input.startAt;
    const endAt = new Date(startAt.getTime() + service.durationMin * MINUTE);
    const blockedUntil = new Date(endAt.getTime() + service.bufferMin * MINUTE);
    assertStartAllowed(startAt);
    const wanted = { startAt, durationMin: service.durationMin, blockedUntil, staffId: input.staffId };
    // fast path: precise errors and early losers without a transaction
    await Promise.all([chooseCalendar(service, wanted), assertCustomerFree(actor.id, startAt, endAt)]);

    const now = clock.now();
    // a coupon that makes the visit free leaves nothing to pay up front
    const prepaid = service.requiresPrepayment && finalPrice > 0;
    const status = prepaid
        ? BookingStatus.AWAITING_PAYMENT
        : service.autoConfirm
          ? BookingStatus.CONFIRMED
          : BookingStatus.PENDING;
    const holdExpiresAt = prepaid ? new Date(now.getTime() + config.payments.holdMinutes * MINUTE) : null;

    const booking = await withTransaction(async (tx) => {
        await lockProviderSchedule(tx, service.providerId);
        await assertStillBookable(tx, service.id);
        // authoritative under the lock: "anyone free" may land on someone else than the precheck
        const cal = await chooseCalendar(service, wanted, tx);
        // overdue payment holds count as free above; expire them on the chosen calendar so the
        // exclusion constraint agrees
        await releaseOverdueHolds(tx, { cal, customerId: actor.id, startAt, endAt, blockedUntil });
        const coupon = input.couponCode
            ? await resolveCoupon(tx, { code: input.couponCode, service, customerId: actor.id, lock: true })
            : null;
        // the exclusion constraints turn a lost race into 409 SLOT_TAKEN / CUSTOMER_OVERLAP
        const created = await tx.booking.create({
            data: {
                customerId: actor.id,
                providerId: service.providerId,
                staffId: cal.staffId,
                serviceId: service.id,
                startAt,
                endAt,
                blockedUntil,
                status,
                notes: input.notes,
                priceAmount: coupon ? coupon.finalPrice : service.price,
                discountAmount: coupon?.discount ?? 0,
                couponId: coupon?.coupon.id ?? null,
                currency: service.currency,
                confirmedAt: status === BookingStatus.CONFIRMED ? now : null,
                holdExpiresAt,
            },
            include: bookingInclude,
        });
        if (coupon) {
            await redeem(tx, {
                couponId: coupon.coupon.id,
                bookingId: created.id,
                customerId: actor.id,
                discount: coupon.discount,
            });
        }
        if (status === BookingStatus.AWAITING_PAYMENT) await createPaymentRecord(tx, created);
        const createdEvent = await tx.bookingEvent.create({
            data: {
                bookingId: created.id,
                type: BookingEventType.CREATED,
                toStatus: status === BookingStatus.AWAITING_PAYMENT ? status : BookingStatus.PENDING,
                actorId: actor.id,
                metadata: { startAt: startAt.toISOString(), autoConfirmed: status === BookingStatus.CONFIRMED },
            },
        });
        if (status === BookingStatus.CONFIRMED) {
            await tx.bookingEvent.create({
                data: {
                    bookingId: created.id,
                    type: BookingEventType.CONFIRMED,
                    fromStatus: BookingStatus.PENDING,
                    toStatus: BookingStatus.CONFIRMED,
                    reason: 'auto-confirmed by service settings',
                },
            });
        }
        // a held (unpaid) booking is announced once it is paid
        if (status !== BookingStatus.AWAITING_PAYMENT) {
            await enqueue(tx, 'booking.notify', {
                bookingId: created.id,
                event: BookingEventType.CREATED,
                eventId: createdEvent.id,
            });
        }
        return tx.booking.findUniqueOrThrow({ where: { id: created.id }, include: bookingInclude });
    });
    return toBookingDto(booking, actor);
}

/** A booking is visible to its customer, its provider and admins; anyone else gets 404. */
export async function findVisibleBooking(actor: Actor, id: string) {
    const where = actor.role === Role.ADMIN ? { id } : { id, OR: [{ customerId: actor.id }, { providerId: actor.id }] };
    const booking = await prisma.booking.findFirst({ where, include: bookingInclude });
    if (!booking) throw new NotFoundError('Booking');
    return booking;
}

export async function getBooking(actor: Actor, id: string) {
    return toBookingDto(await findVisibleBooking(actor, id), actor);
}

/**
 * Moves a PENDING or CONFIRMED booking to another time (P10-2). The same checks as a new booking
 * apply to the new time (working hours, time off, lead time, horizon, conflicts), and the same
 * exclusion constraints decide races. The booked duration and buffer are kept even if the service
 * changed since. One UPDATE + a RESCHEDULED event, optimistic on the old status and start.
 */
export async function rescheduleBooking(
    actor: Actor,
    id: string,
    input: { startAt: Date; reason?: string; staffId?: string },
) {
    const current = await findVisibleBooking(actor, id);
    const kind = actorKindFor(actor, current);
    const service = await loadBookableService(current.serviceId);
    const { to } = assertReschedule(bookingFacts(current), kind, clock.now(), service.autoConfirm);

    const startAt = input.startAt;
    // the same time with another staff member is a reassignment
    const staffId = input.staffId ?? current.staffId;
    if (startAt.getTime() === current.startAt.getTime() && staffId === current.staffId) {
        throw new UnprocessableError('The booking is already at this time', 'SAME_TIME');
    }
    const durationMs = current.endAt.getTime() - current.startAt.getTime();
    const bufferMs = current.blockedUntil.getTime() - current.endAt.getTime();
    const endAt = new Date(startAt.getTime() + durationMs);
    const blockedUntil = new Date(endAt.getTime() + bufferMs);
    // reassigning at the same time is not a new booking: the lead time doesn't apply (an
    // appointment in 30 minutes can still go to a colleague); assertReschedule already requires
    // it to be in the future
    if (startAt.getTime() !== current.startAt.getTime()) assertStartAllowed(startAt);
    const wanted = {
        startAt,
        durationMin: durationMs / MINUTE,
        blockedUntil,
        staffId,
        excludeBookingId: current.id,
    };
    await Promise.all([
        chooseCalendar(service, wanted),
        assertCustomerFree(current.customerId, startAt, endAt, current.id),
    ]);

    const updated = await withTransaction(async (tx) => {
        await lockProviderSchedule(tx, current.providerId);
        await assertStillBookable(tx, service.id);
        const cal = await chooseCalendar(service, wanted, tx);
        await releaseOverdueHolds(tx, { cal, customerId: current.customerId, startAt, endAt, blockedUntil });
        const { count } = await tx.booking.updateMany({
            where: { id: current.id, status: current.status, startAt: current.startAt },
            data: {
                startAt,
                endAt,
                blockedUntil,
                staffId: cal.staffId,
                status: to,
                // the provider must confirm the new time; the reminder is due again for the new time
                ...(to === BookingStatus.PENDING ? { confirmedAt: null } : {}),
                reminderSentAt: null,
            },
        });
        if (count !== 1) {
            throw new ConflictError(
                'The booking was changed by someone else; reload and try again',
                'CONCURRENT_UPDATE',
            );
        }
        const movedEvent = await tx.bookingEvent.create({
            data: {
                bookingId: current.id,
                type: BookingEventType.RESCHEDULED,
                fromStatus: current.status,
                toStatus: to,
                actorId: actor.id,
                reason: input.reason,
                metadata: {
                    from: {
                        startAt: current.startAt.toISOString(),
                        endAt: current.endAt.toISOString(),
                        staffId: current.staffId,
                    },
                    to: { startAt: startAt.toISOString(), endAt: endAt.toISOString(), staffId: cal.staffId },
                },
            },
        });
        await slotFreed(tx, current.providerId, current.startAt, current.blockedUntil);
        await enqueue(tx, 'booking.notify', {
            bookingId: current.id,
            event: BookingEventType.RESCHEDULED,
            eventId: movedEvent.id,
        });
        return tx.booking.findUniqueOrThrow({ where: { id: current.id }, include: bookingInclude });
    });
    bookingTransitionsTotal.inc({ command: 'reschedule', actor: kind });
    return toBookingDto(updated, actor);
}

// ---------------------------------------------------------------------------
// Lifecycle commands (P2-6)
// ---------------------------------------------------------------------------

function transitionData(to: BookingStatus, actorId: string | null, reason: string | undefined, now: Date) {
    switch (to) {
        case BookingStatus.CONFIRMED:
            return { confirmedAt: now };
        case BookingStatus.CANCELLED:
        case BookingStatus.REJECTED:
            return { cancelledAt: now, cancelledById: actorId, cancelReason: reason ?? null };
        case BookingStatus.COMPLETED:
            return { completedAt: now };
        case BookingStatus.AWAITING_PAYMENT:
        case BookingStatus.PENDING:
        case BookingStatus.EXPIRED:
        case BookingStatus.NO_SHOW:
            return {};
    }
}

/**
 * Runs a lifecycle command atomically: validate against the state machine, update with an
 * optimistic check on the status we read, and append the BookingEvent in the same transaction.
 * `actor = null` means the system (scheduled jobs, payment webhooks).
 */
export async function runCommand(actor: Actor | null, bookingId: string, command: Command, reason?: string, tx?: Tx) {
    const work = async (db: Tx) => {
        const where =
            !actor || actor.role === Role.ADMIN
                ? { id: bookingId }
                : { id: bookingId, OR: [{ customerId: actor.id }, { providerId: actor.id }] };
        const booking = await db.booking.findFirst({ where, include: bookingInclude });
        if (!booking) throw new NotFoundError('Booking');

        const now = clock.now();
        const kind: ActorKind = actor ? actorKindFor(actor, booking) : 'system';
        const { to, event } = assertTransition(command, bookingFacts(booking), kind, now, reason);

        const { count } = await db.booking.updateMany({
            where: { id: booking.id, status: booking.status },
            data: { status: to, ...transitionData(to, actor?.id ?? null, reason, now) },
        });
        if (count !== 1)
            throw new ConflictError(
                'The booking was changed by someone else; reload and try again',
                'CONCURRENT_UPDATE',
            );
        const stateEvent = await db.bookingEvent.create({
            data: {
                bookingId: booking.id,
                type: event,
                fromStatus: booking.status,
                toStatus: to,
                actorId: actor?.id ?? null,
                reason,
            },
        });
        // money follows the booking: a paid booking that is cancelled or rejected is refunded,
        // an unpaid one stops being payable
        if (to === BookingStatus.CANCELLED || to === BookingStatus.REJECTED) {
            await refundIfPaid(db, booking.id, reason ?? `Booking ${to.toLowerCase()}`);
        }
        if (booking.status === BookingStatus.AWAITING_PAYMENT) await cancelUnpaid(db, booking.id);
        // the time is free again: the waiting list of that day hears about it
        if (ACTIVE_BOOKING_STATUSES.includes(booking.status) && !ACTIVE_BOOKING_STATUSES.includes(to)) {
            await slotFreed(db, booking.providerId, booking.startAt, booking.blockedUntil);
        }
        // a visit that won't happen gives its coupon use back (a completed or missed one keeps it)
        if (to === BookingStatus.CANCELLED || to === BookingStatus.REJECTED || to === BookingStatus.EXPIRED) {
            await releaseRedemption(db, booking.id);
        }
        if (kind === 'admin') {
            await audit(db, {
                actorId: actor?.id ?? null,
                action: 'booking.cancelled_by_admin',
                targetType: 'Booking',
                targetId: booking.id,
                details: { from: booking.status, to, ...(reason ? { reason } : {}) },
            });
        }
        // notifications are sent after commit by the worker (transactional outbox)
        await enqueue(db, 'booking.notify', { bookingId: booking.id, event, eventId: stateEvent.id });
        const updated = await db.booking.findUniqueOrThrow({ where: { id: booking.id }, include: bookingInclude });
        return { updated, kind };
    };
    // counted once, after the work succeeded (not per deadlock retry inside withTransaction)
    const { updated, kind } = tx ? await work(tx) : await withTransaction(work);
    bookingTransitionsTotal.inc({ command, actor: kind });
    return updated;
}

export async function applyCommand(actor: Actor, bookingId: string, command: Command, reason?: string) {
    return toBookingDto(await runCommand(actor, bookingId, command, reason), actor);
}

export async function listEvents(actor: Actor, bookingId: string) {
    await findVisibleBooking(actor, bookingId);
    const events = await prisma.bookingEvent.findMany({
        where: { bookingId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: { actor: { select: { id: true, name: true } } },
    });
    return events.map((e) => ({
        id: e.id,
        type: e.type,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        actor: e.actor,
        reason: e.reason,
        // what changed besides the status: old/new times of a reschedule, amounts of a payment or refund
        metadata: (e.metadata as Record<string, unknown> | null) ?? null,
        createdAt: e.createdAt.toISOString(),
    }));
}

// ---------------------------------------------------------------------------
// Queries (P2-8)
// ---------------------------------------------------------------------------

/**
 * Customer history / provider schedule with keyset pagination over (startAt, id):
 * stable under inserts and O(limit) at any depth, unlike OFFSET.
 */
interface KeysetQuery {
    status?: BookingStatus[];
    from?: Date;
    to?: Date;
    staffId?: string;
    order: 'asc' | 'desc';
    cursor?: string;
    limit: number;
}

/** Keyset pagination over (startAt, id) within a scope; stable under inserts, O(log n) per page. */
async function pageOfBookings(viewer: Actor, scope: Prisma.BookingWhereInput, q: KeysetQuery) {
    const cmp = q.order === 'asc' ? 'gt' : 'lt';
    const after = q.cursor ? decodeCursor(q.cursor) : undefined;
    const where: Prisma.BookingWhereInput = {
        ...scope,
        ...(q.status ? { status: { in: q.status } } : {}),
        ...(q.from || q.to ? { startAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } } : {}),
        ...(q.staffId ? { staffId: q.staffId } : {}),
        ...(after ? { OR: [{ startAt: { [cmp]: after.at } }, { startAt: after.at, id: { [cmp]: after.id } }] } : {}),
    };
    const rows = await prisma.booking.findMany({
        where,
        include: bookingInclude,
        orderBy: [{ startAt: q.order }, { id: q.order }],
        take: q.limit + 1,
    });
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return new Page(
        page.map((b) => toBookingDto(b, viewer)),
        {
            limit: q.limit,
            nextCursor: hasMore && last ? encodeCursor(last.startAt, last.id) : null,
        },
    );
}

export async function listBookings(actor: Actor, q: KeysetQuery & { as: 'customer' | 'provider' }) {
    if (q.as === 'provider' && actor.role !== Role.PROVIDER) {
        throw new ForbiddenError('Only providers have a booking schedule', 'NOT_A_PROVIDER');
    }
    return pageOfBookings(actor, q.as === 'provider' ? { providerId: actor.id } : { customerId: actor.id }, q);
}

/** Admin view over every booking, optionally narrowed to one provider, customer or service. */
export async function listAllBookings(
    admin: Actor,
    q: KeysetQuery & { providerId?: string; customerId?: string; serviceId?: string },
) {
    return pageOfBookings(
        admin,
        {
            ...(q.providerId ? { providerId: q.providerId } : {}),
            ...(q.customerId ? { customerId: q.customerId } : {}),
            ...(q.serviceId ? { serviceId: q.serviceId } : {}),
        },
        q,
    );
}
