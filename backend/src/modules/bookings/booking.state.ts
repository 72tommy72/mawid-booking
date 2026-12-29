import { ConflictError, ForbiddenError, UnprocessableError } from '../../core/errors';
import { BookingEventType, BookingStatus as S, Role, type BookingStatus } from '../../generated/prisma/enums';
import { customerCancellationDeadline } from './booking.policy';

export type Command = 'confirm' | 'reject' | 'cancel' | 'complete' | 'no-show' | 'expire';

/** Statuses that hold time on the schedule (the same set the exclusion constraints cover). */
export const ACTIVE_BOOKING_STATUSES: BookingStatus[] = [S.AWAITING_PAYMENT, S.PENDING, S.CONFIRMED];
/** Everything a viewer can do to a booking: the state changes plus rescheduling (which moves time, not state). */
export type Action = Command | 'reschedule' | 'pay';
export type ActorKind = 'customer' | 'provider' | 'admin' | 'system';

export interface BookingFacts {
    status: BookingStatus;
    startAt: Date;
    endAt: Date;
    customerId: string;
    providerId: string;
    /** From the service; drives the customer cancellation window. */
    cancellationCutoffHours: number;
    /** AWAITING_PAYMENT only. */
    holdExpiresAt?: Date | null;
}

interface Rule {
    from: BookingStatus[];
    to: BookingStatus;
    event: BookingEventType;
    actors: ActorKind[];
    reasonRequiredFor?: ActorKind[];
    /** Throws UnprocessableError when the timing is wrong for this actor. */
    timing?: (b: BookingFacts, actor: ActorKind, now: Date) => void;
}

const beforeStart = (verb: string) => (b: BookingFacts, _a: ActorKind, now: Date) => {
    if (now >= b.startAt)
        throw new UnprocessableError(`A booking can only be ${verb} before it starts`, 'BOOKING_STARTED');
};
const afterStart = (verb: string) => (b: BookingFacts, actor: ActorKind, now: Date) => {
    // the system completes automatically once the appointment is over
    const threshold = actor === 'system' ? b.endAt : b.startAt;
    if (now < threshold)
        throw new UnprocessableError(`A booking can only be marked ${verb} after it starts`, 'BOOKING_NOT_STARTED');
};

/**
 * The booking lifecycle — the single place that decides who may do what, when.
 *
 *   AWAITING_PAYMENT ──paid (webhook)──► PENDING or CONFIRMED (prepaid services)
 *     ├──expire──► EXPIRED (hold ran out)
 *     └──cancel──► CANCELLED
 *   PENDING ──confirm──► CONFIRMED ──complete──► COMPLETED
 *     │  └──reject──► REJECTED       ├──no-show──► NO_SHOW
 *     ├──expire──► EXPIRED           └──cancel───► CANCELLED
 *     └──cancel──► CANCELLED
 */
export const RULES: Record<Command, Rule> = {
    confirm: {
        from: [S.PENDING],
        to: S.CONFIRMED,
        event: BookingEventType.CONFIRMED,
        actors: ['provider', 'system'],
        timing: beforeStart('confirmed'),
    },
    reject: {
        from: [S.PENDING],
        to: S.REJECTED,
        event: BookingEventType.REJECTED,
        actors: ['provider'],
        reasonRequiredFor: ['provider'],
        timing: beforeStart('rejected'),
    },
    cancel: {
        from: [S.AWAITING_PAYMENT, S.PENDING, S.CONFIRMED],
        to: S.CANCELLED,
        event: BookingEventType.CANCELLED,
        actors: ['customer', 'provider', 'admin'],
        reasonRequiredFor: ['provider', 'admin'],
        timing: (b, actor, now) => {
            if (actor === 'admin') return;
            beforeStart('cancelled')(b, actor, now);
            if (actor === 'customer' && now > customerCancellationDeadline(b)) {
                throw new UnprocessableError(
                    `Confirmed bookings can be cancelled up to ${b.cancellationCutoffHours} hours before the start. Please contact the provider.`,
                    'CANCELLATION_WINDOW_PASSED',
                );
            }
        },
    },
    complete: {
        from: [S.CONFIRMED],
        to: S.COMPLETED,
        event: BookingEventType.COMPLETED,
        actors: ['provider', 'system'],
        timing: afterStart('completed'),
    },
    'no-show': {
        from: [S.CONFIRMED],
        to: S.NO_SHOW,
        event: BookingEventType.NO_SHOW,
        actors: ['provider'],
        timing: afterStart('as no-show'),
    },
    expire: {
        from: [S.AWAITING_PAYMENT, S.PENDING],
        to: S.EXPIRED,
        event: BookingEventType.EXPIRED,
        actors: ['system'],
    },
};

export function actorKindFor(
    user: { id: string; role: string },
    b: Pick<BookingFacts, 'customerId' | 'providerId'>,
): ActorKind {
    if (user.id === b.providerId) return 'provider';
    if (user.id === b.customerId) return 'customer';
    if (user.role === Role.ADMIN) return 'admin';
    throw new ForbiddenError();
}

/** Validates a command and returns the target status and event type. */
export function assertTransition(command: Command, b: BookingFacts, actor: ActorKind, now: Date, reason?: string) {
    const rule = RULES[command];
    // who first: a party without the right to act learns nothing about the state
    if (!rule.actors.includes(actor)) {
        throw new ForbiddenError(`A ${actor} cannot ${command} this booking`, 'ACTION_NOT_ALLOWED');
    }
    if (!rule.from.includes(b.status)) {
        throw new ConflictError(`Cannot ${command} a ${b.status.toLowerCase()} booking`, 'INVALID_TRANSITION', {
            from: b.status,
            command,
        });
    }
    if (rule.reasonRequiredFor?.includes(actor) && !reason) {
        throw new UnprocessableError('A reason is required', 'REASON_REQUIRED');
    }
    rule.timing?.(b, actor, now);
    return { to: rule.to, event: rule.event };
}

/** Commands the actor could run right now (reason requirements ignored). Used to drive UI buttons. */
export function allowedCommands(b: BookingFacts, actor: ActorKind, now: Date): Command[] {
    return (Object.keys(RULES) as Command[]).filter((c) => {
        try {
            assertTransition(c, b, actor, now, 'x'.repeat(3));
            return true;
        } catch {
            return false;
        }
    });
}

/**
 * Rescheduling moves the booking to another time; it keeps its id, history and price.
 * - customer: before the start; a CONFIRMED booking only until the cancellation cutoff (the same
 *   window as cancelling — otherwise "reschedule to next month" would bypass the cutoff)
 * - provider, admin: before the start
 * A customer moving a CONFIRMED booking of a manually confirmed service sends it back to PENDING:
 * the provider agreed to the old time, not to the new one.
 */
export function assertReschedule(
    b: BookingFacts,
    actor: ActorKind,
    now: Date,
    autoConfirm: boolean,
): { to: BookingStatus } {
    if (actor === 'system') {
        throw new ForbiddenError('The system cannot reschedule bookings', 'ACTION_NOT_ALLOWED');
    }
    if (b.status !== S.PENDING && b.status !== S.CONFIRMED) {
        throw new ConflictError(`Cannot reschedule a ${b.status.toLowerCase()} booking`, 'INVALID_TRANSITION', {
            from: b.status,
            command: 'reschedule',
        });
    }
    beforeStart('rescheduled')(b, actor, now);
    if (actor === 'customer' && now > customerCancellationDeadline(b)) {
        throw new UnprocessableError(
            `Confirmed bookings can be moved up to ${b.cancellationCutoffHours} hours before the start. Please contact the provider.`,
            'RESCHEDULE_WINDOW_PASSED',
        );
    }
    const backToPending = actor === 'customer' && b.status === S.CONFIRMED && !autoConfirm;
    return { to: backToPending ? S.PENDING : b.status };
}

/** Actions the viewer could take right now; drives the UI buttons (`allowedActions` in the DTO). */
export function allowedActions(b: BookingFacts, actor: ActorKind, now: Date): Action[] {
    const actions: Action[] = allowedCommands(b, actor, now).filter((c) => c !== 'expire');
    if (actor === 'customer' && b.status === S.AWAITING_PAYMENT && b.holdExpiresAt && now < b.holdExpiresAt) {
        actions.push('pay');
    }
    try {
        assertReschedule(b, actor, now, true);
        actions.push('reschedule');
    } catch {
        // not allowed for this viewer now
    }
    return actions;
}
