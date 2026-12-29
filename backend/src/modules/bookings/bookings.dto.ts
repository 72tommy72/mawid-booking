import { clock } from '../../core/clock';
import { toAmount } from '../../core/money';
import { BookingStatus, type Prisma, Role } from '../../generated/prisma/client';
import { toPaymentDto } from '../payments/payments.service';
import { customerCancellationDeadline } from './booking.policy';
import { actorKindFor, allowedActions, type BookingFacts } from './booking.state';

export const bookingInclude = {
    service: { select: { id: true, name: true, nameAr: true, durationMin: true, cancellationCutoffHours: true } },
    provider: { select: { id: true, name: true, nameAr: true, timezone: true } },
    staff: { select: { id: true, name: true, nameAr: true } },
    customer: { select: { id: true, name: true, nameAr: true, phone: true } },
    reviews: { select: { id: true } },
    payment: { include: { refunds: { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] } } },
    coupon: { select: { code: true } },
} satisfies Prisma.BookingInclude;

export type BookingRow = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function bookingFacts(b: BookingRow): BookingFacts {
    return { ...b, cancellationCutoffHours: b.service.cancellationCutoffHours };
}

export function toBookingDto(b: BookingRow, viewer: Express.AuthUser) {
    const facts = bookingFacts(b);
    const seesContact = viewer.id === b.providerId || viewer.role === Role.ADMIN;
    return {
        id: b.id,
        status: b.status,
        startAt: b.startAt.toISOString(),
        endAt: b.endAt.toISOString(),
        notes: b.notes,
        price: toAmount(b.priceAmount),
        discount: toAmount(b.discountAmount),
        couponCode: b.coupon?.code ?? null,
        currency: b.currency,
        service: { id: b.service.id, name: b.service.name, nameAr: b.service.nameAr, durationMin: b.service.durationMin },
        provider: b.provider,
        staff: b.staff,
        customer: {
            id: b.customer.id,
            name: b.customer.name,
            nameAr: b.customer.nameAr,
            ...(seesContact ? { phone: b.customer.phone } : {}),
        },
        confirmedAt: iso(b.confirmedAt),
        cancelledAt: iso(b.cancelledAt),
        cancelledById: b.cancelledById,
        cancelReason: b.cancelReason,
        completedAt: iso(b.completedAt),
        createdAt: b.createdAt.toISOString(),
        customerCancellationDeadline: customerCancellationDeadline(facts).toISOString(),
        reviewId: b.reviews[0]?.id ?? null,
        holdExpiresAt: iso(b.holdExpiresAt),
        payment: b.payment ? toPaymentDto(b.payment) : null,
        allowedActions: [
            ...allowedActions(facts, actorKindFor(viewer, b), clock.now()),
            // the customer of a completed visit can review it once
            ...(viewer.id === b.customerId && b.status === BookingStatus.COMPLETED && b.reviews.length === 0
                ? (['review'] as const)
                : []),
        ],
    };
}
