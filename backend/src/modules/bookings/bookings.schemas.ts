import { z } from 'zod';
import { cursorQuery } from '../../core/pagination';
import { zInstant } from '../../core/schemas';
import { BookingStatus } from '../../generated/prisma/enums';

export const BookingSchema = z
    .object({
        id: z.uuid(),
        status: z.enum(BookingStatus),
        startAt: z.iso.datetime(),
        endAt: z.iso.datetime(),
        notes: z.string().nullable(),
        price: z.number().meta({ description: 'What the customer pays (after any coupon)' }),
        discount: z.number().meta({ description: 'Taken off the service price by a promo code' }),
        couponCode: z.string().nullable(),
        currency: z.string(),
        service: z.object({ id: z.uuid(), name: z.string(), durationMin: z.number() }),
        provider: z.object({ id: z.uuid(), name: z.string(), timezone: z.string() }),
        staff: z
            .object({ id: z.uuid(), name: z.string() })
            .nullable()
            .meta({ description: 'Who serves it (services with staff); null = the provider' }),
        customer: z.object({
            id: z.uuid(),
            name: z.string(),
            phone: z.string().nullable().optional().meta({ description: 'Visible to the provider and admins' }),
        }),
        confirmedAt: z.iso.datetime().nullable(),
        cancelledAt: z.iso.datetime().nullable(),
        cancelledById: z.uuid().nullable(),
        cancelReason: z.string().nullable(),
        completedAt: z.iso.datetime().nullable(),
        createdAt: z.iso.datetime(),
        customerCancellationDeadline: z.iso.datetime().meta({
            description: 'Last moment the customer can cancel (start for pending; start − cutoff for confirmed)',
        }),
        reviewId: z.uuid().nullable().meta({ description: 'The review of this booking, once written' }),
        holdExpiresAt: z.iso
            .datetime()
            .nullable()
            .meta({ description: 'AWAITING_PAYMENT: the slot is released (EXPIRED) if not paid by then' }),
        payment: z
            .object({
                id: z.uuid(),
                status: z.enum(['REQUIRES_PAYMENT', 'SUCCEEDED', 'CANCELED', 'REFUNDED']),
                provider: z.string(),
                amount: z.number(),
                currency: z.string(),
                amountRefunded: z.number(),
                succeededAt: z.iso.datetime().nullable(),
                refunds: z.array(
                    z.object({
                        id: z.uuid(),
                        amount: z.number(),
                        status: z.enum(['PENDING', 'SUCCEEDED', 'FAILED', 'UNKNOWN']),
                        reason: z.string(),
                        createdAt: z.iso.datetime(),
                        completedAt: z.iso.datetime().nullable(),
                    }),
                ),
            })
            .nullable()
            .meta({ description: 'Prepaid services only' }),
        allowedActions: z
            .array(z.enum(['confirm', 'reject', 'cancel', 'complete', 'no-show', 'reschedule', 'review', 'pay']))
            .meta({ description: 'What the current viewer may do right now (drives UI buttons)' }),
    })
    .meta({ id: 'Booking' });

export const CreateBookingBody = z.object({
    serviceId: z.uuid(),
    startAt: zInstant.meta({ description: 'A slot `startAt` from GET /services/:id/slots' }),
    notes: z.string().trim().max(500).optional(),
    staffId: z.uuid().optional().meta({
        description: 'Services with staff: who you want (see `staffIds` of the slots); omit for whoever is free',
    }),
    couponCode: z
        .string()
        .trim()
        .min(1)
        .max(30)
        .optional()
        .meta({ description: "A provider's promo code (check it first with POST /services/:id/coupon-check)" }),
});

export const ReasonBody = z.object({ reason: z.string().trim().min(3).max(500).optional() });
export const RequiredReasonBody = z.object({ reason: z.string().trim().min(3).max(500) });
export const RescheduleBody = z.object({
    startAt: zInstant.meta({ description: 'A free slot `startAt` from GET /services/:id/slots' }),
    staffId: z.uuid().optional().meta({
        description: 'Services with staff: move to this staff member (the same time with another one reassigns)',
    }),
    reason: z.string().trim().min(3).max(500).optional(),
});

export const ListBookingsQuery = z.object({
    as: z.enum(['customer', 'provider']).default('customer'),
    status: z
        .string()
        .transform((s) => s.split(',').map((x) => x.trim().toUpperCase()))
        .pipe(z.array(z.enum(BookingStatus)).min(1))
        .optional()
        .meta({ description: 'Comma-separated, e.g. PENDING,CONFIRMED' }),
    from: zInstant.optional().meta({ description: 'startAt >= from' }),
    to: zInstant.optional().meta({ description: 'startAt < to' }),
    staffId: z.uuid().optional().meta({ description: 'Providers: the bookings of one staff member' }),
    order: z.enum(['asc', 'desc']).default('asc'),
    ...cursorQuery,
});

export const BookingEventSchema = z
    .object({
        id: z.uuid(),
        type: z.string(),
        fromStatus: z.string().nullable(),
        toStatus: z.string().nullable(),
        actor: z.object({ id: z.uuid(), name: z.string() }).nullable().meta({ description: 'null = system' }),
        reason: z.string().nullable(),
        metadata: z.record(z.string(), z.unknown()).nullable().meta({
            description:
                'RESCHEDULED: { from: { startAt, endAt }, to: { startAt, endAt } } · PAID / REFUNDED: { amount, currency } · CREATED: { startAt, autoConfirmed }',
        }),
        createdAt: z.iso.datetime(),
    })
    .meta({ id: 'BookingEvent' });
