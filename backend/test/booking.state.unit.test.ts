/**
 * P3-3 — the lifecycle, exhaustively: every status × command × actor against an explicit table.
 */
import { type AppError } from '../src/core/errors';
import { BookingStatus as S } from '../src/generated/prisma/client';
import {
    allowedActions,
    assertReschedule,
    assertTransition,
    RULES,
    type ActorKind,
    type BookingFacts,
    type Command,
} from '../src/modules/bookings/booking.state';

const NOW = new Date('2030-01-06T12:00:00Z');
const future: Pick<BookingFacts, 'startAt' | 'endAt'> = {
    startAt: new Date('2030-01-10T10:00:00Z'),
    endAt: new Date('2030-01-10T10:30:00Z'),
};
const past: Pick<BookingFacts, 'startAt' | 'endAt'> = {
    startAt: new Date('2030-01-01T10:00:00Z'),
    endAt: new Date('2030-01-01T10:30:00Z'),
};
const facts = (status: S, when = future): BookingFacts => ({
    status,
    ...when,
    customerId: 'c',
    providerId: 'p',
    cancellationCutoffHours: 0,
});

const STATUSES = Object.values(S);
const COMMANDS = Object.keys(RULES) as Command[];
const ACTORS: ActorKind[] = ['customer', 'provider', 'admin', 'system'];

/** The allowed (command, from, actor) triples — anything else must be rejected. */
const ALLOWED: Record<Command, { from: S[]; actors: ActorKind[] }> = {
    confirm: { from: [S.PENDING], actors: ['provider', 'system'] },
    reject: { from: [S.PENDING], actors: ['provider'] },
    cancel: { from: [S.AWAITING_PAYMENT, S.PENDING, S.CONFIRMED], actors: ['customer', 'provider', 'admin'] },
    complete: { from: [S.CONFIRMED], actors: ['provider', 'system'] },
    'no-show': { from: [S.CONFIRMED], actors: ['provider'] },
    expire: { from: [S.AWAITING_PAYMENT, S.PENDING], actors: ['system'] },
};
const TARGET: Record<Command, S> = {
    confirm: S.CONFIRMED,
    reject: S.REJECTED,
    cancel: S.CANCELLED,
    complete: S.COMPLETED,
    'no-show': S.NO_SHOW,
    expire: S.EXPIRED,
};
/** Commands that only make sense after the appointment started. */
const AFTER_START = new Set<Command>(['complete', 'no-show']);

function outcome(command: Command, status: S, actor: ActorKind) {
    const when = AFTER_START.has(command)
        ? actor === 'system'
            ? { startAt: past.startAt, endAt: past.endAt }
            : past
        : future;
    try {
        return assertTransition(command, facts(status, when), actor, NOW, 'a reason').to;
    } catch (e) {
        return (e as AppError).code;
    }
}

describe('booking state machine — exhaustive (P3-3)', () => {
    const table = COMMANDS.flatMap((c) => STATUSES.flatMap((s) => ACTORS.map((a) => [c, s, a] as const)));

    it(`covers ${COMMANDS.length} commands × ${STATUSES.length} statuses × ${ACTORS.length} actors`, () => {
        expect(table).toHaveLength(COMMANDS.length * STATUSES.length * ACTORS.length);
    });

    it.each(table)('%s from %s by %s', (command, status, actor) => {
        const rule = ALLOWED[command];
        const result = outcome(command, status, actor);
        if (!rule.actors.includes(actor)) expect(result).toBe('ACTION_NOT_ALLOWED');
        else if (!rule.from.includes(status)) expect(result).toBe('INVALID_TRANSITION');
        else expect(result).toBe(TARGET[command]);
    });

    it('terminal states accept no command from anyone', () => {
        for (const status of [S.CANCELLED, S.REJECTED, S.EXPIRED, S.COMPLETED, S.NO_SHOW])
            for (const command of COMMANDS)
                for (const actor of ACTORS) expect(outcome(command, status, actor)).not.toBe(TARGET[command]);
    });

    it('timing rules', () => {
        const run = (c: Command, when: typeof future, actor: ActorKind) => {
            try {
                assertTransition(
                    c,
                    facts(c === 'confirm' || c === 'reject' ? S.PENDING : S.CONFIRMED, when),
                    actor,
                    NOW,
                    'a reason',
                );
                return 'ok';
            } catch (e) {
                return (e as AppError).code;
            }
        };
        expect(run('confirm', past, 'provider')).toBe('BOOKING_STARTED');
        expect(run('cancel', past, 'customer')).toBe('BOOKING_STARTED');
        expect(run('cancel', past, 'admin')).toBe('ok'); // admins may cancel at any time
        expect(run('complete', future, 'provider')).toBe('BOOKING_NOT_STARTED');
        // the system completes only after the end, a provider already after the start
        const started = { startAt: new Date('2030-01-06T11:50:00Z'), endAt: new Date('2030-01-06T12:20:00Z') };
        expect(run('complete', started, 'provider')).toBe('ok');
        expect(run('complete', started, 'system')).toBe('BOOKING_NOT_STARTED');
    });

    it('reasons are required from providers (reject/cancel) and admins (cancel)', () => {
        expect(() => assertTransition('reject', facts(S.PENDING), 'provider', NOW)).toThrow('A reason is required');
        expect(() => assertTransition('cancel', facts(S.PENDING), 'admin', NOW)).toThrow('A reason is required');
        expect(assertTransition('cancel', facts(S.PENDING), 'customer', NOW).to).toBe(S.CANCELLED);
    });
});

describe('reschedule (P10-2)', () => {
    const code = (fn: () => unknown) => {
        try {
            fn();
            return 'ok';
        } catch (e) {
            return (e as AppError).code;
        }
    };

    it.each(STATUSES)('from %s: only PENDING and CONFIRMED can be moved', (status) => {
        const expected = status === S.PENDING || status === S.CONFIRMED ? 'ok' : 'INVALID_TRANSITION';
        expect(code(() => assertReschedule(facts(status), 'provider', NOW, false))).toBe(expected);
    });

    it('never by the system, never after the start', () => {
        expect(code(() => assertReschedule(facts(S.PENDING), 'system', NOW, false))).toBe('ACTION_NOT_ALLOWED');
        for (const actor of ['customer', 'provider', 'admin'] as const) {
            expect(code(() => assertReschedule(facts(S.CONFIRMED, past), actor, NOW, false))).toBe('BOOKING_STARTED');
        }
    });

    it('customers: confirmed bookings only until the cutoff; others are not bound by it', () => {
        const tight = { ...facts(S.CONFIRMED), cancellationCutoffHours: 24 * 7 };
        expect(code(() => assertReschedule(tight, 'customer', NOW, false))).toBe('RESCHEDULE_WINDOW_PASSED');
        expect(code(() => assertReschedule(tight, 'provider', NOW, false))).toBe('ok');
        expect(code(() => assertReschedule({ ...tight, status: S.PENDING }, 'customer', NOW, false))).toBe('ok');
    });

    it('a customer-moved confirmed booking returns to PENDING unless the service auto-confirms', () => {
        expect(assertReschedule(facts(S.CONFIRMED), 'customer', NOW, false).to).toBe(S.PENDING);
        expect(assertReschedule(facts(S.CONFIRMED), 'customer', NOW, true).to).toBe(S.CONFIRMED);
        expect(assertReschedule(facts(S.CONFIRMED), 'provider', NOW, false).to).toBe(S.CONFIRMED);
        expect(assertReschedule(facts(S.PENDING), 'customer', NOW, false).to).toBe(S.PENDING);
    });

    it('allowedActions lists reschedule next to the state changes, never expire', () => {
        expect(allowedActions(facts(S.PENDING), 'customer', NOW)).toEqual(['cancel', 'reschedule']);
        expect(allowedActions(facts(S.PENDING), 'provider', NOW)).toEqual([
            'confirm',
            'reject',
            'cancel',
            'reschedule',
        ]);
        expect(allowedActions(facts(S.PENDING), 'system', NOW)).toEqual(['confirm']);
        expect(allowedActions(facts(S.CANCELLED), 'customer', NOW)).toEqual([]);
    });
});
