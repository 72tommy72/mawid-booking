import type { Prisma } from '../generated/prisma/client';

/** Decimal(10,2) -> JSON number. Safe: amounts are bounded well below 2^53 cents. */
export function toAmount(value: Prisma.Decimal | number | string): number {
    return Number(typeof value === 'object' ? value.toFixed(2) : Number(value).toFixed(2));
}
