import { z } from 'zod';
import { clock } from '../../core/clock';
import { ConflictError, NotFoundError, UnprocessableError } from '../../core/errors';
import { toAmount } from '../../core/money';
import { prisma } from '../../core/prisma';
import { zId, zInstant } from '../../core/schemas';
import type { Actor, Tx } from '../../core/types';
import { type Coupon, Prisma } from '../../generated/prisma/client';

/**
 * Provider promo codes. A coupon takes a percentage or a fixed amount (in the service's currency)
 * off the price of one service or of all the provider's services, within optional dates and use
 * limits. The customer types the code when booking; the booking keeps the discount, and a
 * cancelled, declined or expired booking gives the use back.
 */

// ---- schemas -------------------------------------------------------------------------------------

const zCode = z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{3,30}$/, '3–30 letters, digits, - or _')
    .meta({ example: 'WELCOME10' });

export const CreateCouponBody = z
    .object({
        code: zCode,
        percentOff: z.number().int().min(1).max(100).optional(),
        amountOff: z.number().positive().max(1_000_000).multipleOf(0.01).optional(),
        serviceId: zId.optional().meta({ description: 'Only this service; omit for all your services' }),
        validFrom: zInstant.optional(),
        validUntil: zInstant.optional(),
        maxRedemptions: z.number().int().min(1).max(1_000_000).optional().meta({ description: 'Total uses' }),
        maxPerCustomer: z.number().int().min(1).max(100).default(1),
    })
    .refine((b) => (b.percentOff === undefined) !== (b.amountOff === undefined), {
        message: 'Give either percentOff or amountOff',
        path: ['percentOff'],
    })
    .refine((b) => !(b.validFrom instanceof Date && b.validUntil instanceof Date) || b.validFrom < b.validUntil, {
        message: 'validUntil must be after validFrom',
        path: ['validUntil'],
    });

export const UpdateCouponBody = z
    .object({
        isActive: z.boolean(),
        validUntil: zInstant.nullable(),
        maxRedemptions: z.number().int().min(1).max(1_000_000).nullable(),
        maxPerCustomer: z.number().int().min(1).max(100),
    })
    .partial()
    .refine((b) => Object.keys(b).length > 0, 'Provide at least one field');

export const CouponSchema = z
    .object({
        id: z.uuid(),
        code: z.string(),
        percentOff: z.number().int().nullable(),
        amountOff: z.number().nullable(),
        serviceId: z.uuid().nullable(),
        validFrom: z.iso.datetime().nullable(),
        validUntil: z.iso.datetime().nullable(),
        maxRedemptions: z.number().int().nullable(),
        maxPerCustomer: z.number().int(),
        isActive: z.boolean(),
        redemptions: z.number().int().meta({ description: 'Uses by bookings that are not cancelled' }),
        createdAt: z.iso.datetime(),
    })
    .meta({ id: 'Coupon' });

export const CouponCheckBody = z.object({ code: z.string().trim().min(1).max(30) });
export const CouponQuoteSchema = z
    .object({
        code: z.string(),
        price: z.number().meta({ description: 'The service price' }),
        discount: z.number(),
        finalPrice: z.number().meta({ description: 'What the booking will cost' }),
        currency: z.string(),
    })
    .meta({ id: 'CouponQuote' });

// ---- pricing ---------------------------------------------------------------------------------------

/** Discount in minor units, never more than the price. */
export function discountCents(coupon: Pick<Coupon, 'percentOff' | 'amountOff'>, priceCents: number): number {
    const off =
        coupon.percentOff !== null
            ? Math.round((priceCents * coupon.percentOff) / 100)
            : Math.round(toAmount(coupon.amountOff!) * 100);
    return Math.min(off, priceCents);
}

type InvalidReason =
    'NOT_FOUND' | 'INACTIVE' | 'NOT_STARTED' | 'EXPIRED' | 'NOT_APPLICABLE' | 'USED_UP' | 'ALREADY_USED';
const MESSAGES: Record<InvalidReason, string> = {
    NOT_FOUND: 'This code does not exist',
    INACTIVE: 'This code is no longer active',
    NOT_STARTED: 'This code is not valid yet',
    EXPIRED: 'This code has expired',
    NOT_APPLICABLE: 'This code does not apply to this service',
    USED_UP: 'This code has been fully used',
    ALREADY_USED: 'You have already used this code',
};
const invalid = (reason: InvalidReason) => new UnprocessableError(MESSAGES[reason], 'COUPON_INVALID', { reason });

/**
 * Finds and checks a code for a service and a customer. Inside a booking transaction pass
 * `lock: true`: the coupon row is locked, so concurrent bookings can't exceed its limits.
 */
export async function resolveCoupon(
    db: Tx | typeof prisma,
    input: {
        code: string;
        service: { id: string; providerId: string; price: Prisma.Decimal | number };
        customerId: string;
        lock?: boolean;
    },
) {
    const code = input.code.trim().toUpperCase();
    const coupon = await db.coupon.findUnique({
        where: { providerId_code: { providerId: input.service.providerId, code } },
    });
    if (!coupon) throw invalid('NOT_FOUND');
    if (input.lock) await db.$queryRaw`SELECT id FROM "Coupon" WHERE id = ${coupon.id} FOR UPDATE`;
    const now = clock.now();
    if (!coupon.isActive) throw invalid('INACTIVE');
    if (coupon.validFrom && now < coupon.validFrom) throw invalid('NOT_STARTED');
    if (coupon.validUntil && now >= coupon.validUntil) throw invalid('EXPIRED');
    if (coupon.serviceId && coupon.serviceId !== input.service.id) throw invalid('NOT_APPLICABLE');
    const [total, mine] = await Promise.all([
        coupon.maxRedemptions !== null ? db.couponRedemption.count({ where: { couponId: coupon.id } }) : 0,
        db.couponRedemption.count({ where: { couponId: coupon.id, customerId: input.customerId } }),
    ]);
    if (coupon.maxRedemptions !== null && total >= coupon.maxRedemptions) throw invalid('USED_UP');
    if (mine >= coupon.maxPerCustomer) throw invalid('ALREADY_USED');
    const priceCents = Math.round(toAmount(input.service.price) * 100);
    const off = discountCents(coupon, priceCents);
    return { coupon, discount: off / 100, finalPrice: (priceCents - off) / 100 };
}

/** Records the use in the booking's transaction. */
export async function redeem(
    tx: Tx,
    r: { couponId: string; bookingId: string; customerId: string; discount: number },
): Promise<void> {
    if (r.discount <= 0) return;
    await tx.couponRedemption.create({ data: { ...r, createdAt: clock.now() } });
}

/** A booking that no longer happens gives its coupon use back. */
export async function releaseRedemption(tx: Tx, bookingId: string): Promise<void> {
    await tx.couponRedemption.deleteMany({ where: { bookingId } });
}

export async function quote(actor: Actor, serviceId: string, code: string) {
    const service = await prisma.service.findFirst({
        where: { id: serviceId, isActive: true },
        select: { id: true, providerId: true, price: true, currency: true },
    });
    if (!service) throw new NotFoundError('Service');
    const r = await resolveCoupon(prisma, { code, service, customerId: actor.id });
    return {
        code: r.coupon.code,
        price: toAmount(service.price),
        discount: r.discount,
        finalPrice: r.finalPrice,
        currency: service.currency,
    };
}

// ---- provider management ---------------------------------------------------------------------------

type CouponRow = Coupon & { _count: { redemptions: number } };

function toDto(c: CouponRow) {
    return {
        id: c.id,
        code: c.code,
        percentOff: c.percentOff,
        amountOff: c.amountOff === null ? null : toAmount(c.amountOff),
        serviceId: c.serviceId,
        validFrom: c.validFrom?.toISOString() ?? null,
        validUntil: c.validUntil?.toISOString() ?? null,
        maxRedemptions: c.maxRedemptions,
        maxPerCustomer: c.maxPerCustomer,
        isActive: c.isActive,
        redemptions: c._count.redemptions,
        createdAt: c.createdAt.toISOString(),
    };
}

const withCount = { _count: { select: { redemptions: true } } } as const;

export async function listCoupons(actor: Actor) {
    const rows = await prisma.coupon.findMany({
        where: { providerId: actor.id },
        include: withCount,
        orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
    });
    return rows.map(toDto);
}

export async function createCoupon(actor: Actor, input: z.output<typeof CreateCouponBody>) {
    if (input.serviceId) {
        const own = await prisma.service.findFirst({
            where: { id: input.serviceId, providerId: actor.id },
            select: { id: true },
        });
        if (!own) throw new NotFoundError('Service');
    }
    try {
        const coupon = await prisma.coupon.create({
            data: { ...input, providerId: actor.id, createdAt: clock.now() },
            include: withCount,
        });
        return toDto(coupon);
    } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
            throw new ConflictError('You already have a coupon with this code', 'COUPON_CODE_TAKEN');
        }
        throw e;
    }
}

async function ownCoupon(actor: Actor, id: string) {
    const coupon = await prisma.coupon.findFirst({ where: { id, providerId: actor.id }, include: withCount });
    if (!coupon) throw new NotFoundError('Coupon');
    return coupon;
}

/** The code and the discount stay as created (bookings refer to them); dates, limits and status change. */
export async function updateCoupon(actor: Actor, id: string, input: z.output<typeof UpdateCouponBody>) {
    const coupon = await ownCoupon(actor, id);
    const validUntil = input.validUntil === undefined ? coupon.validUntil : input.validUntil;
    if (validUntil && coupon.validFrom && validUntil <= coupon.validFrom) {
        throw new UnprocessableError('validUntil must be after validFrom', 'INVALID_DATES');
    }
    return toDto(await prisma.coupon.update({ where: { id }, data: input, include: withCount }));
}

/** A coupon that bookings used is deactivated (they keep their discount); an unused one is deleted. */
export async function deleteCoupon(actor: Actor, id: string) {
    await ownCoupon(actor, id);
    const used = await prisma.booking.count({ where: { couponId: id } });
    if (used > 0) await prisma.coupon.update({ where: { id }, data: { isActive: false } });
    else await prisma.coupon.delete({ where: { id } });
}
