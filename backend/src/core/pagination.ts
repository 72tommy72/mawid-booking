import { z } from 'zod';
import { BadRequestError } from './errors';

export interface OffsetMeta {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
}
export interface CursorMeta {
    limit: number;
    nextCursor: string | null;
}

/** Returned by handlers for list endpoints; serialized as `{ data: items, meta }`. */
export class Page<T, M extends OffsetMeta | CursorMeta = OffsetMeta | CursorMeta> {
    constructor(
        public readonly items: T[],
        public readonly meta: M,
    ) {}
}

export const PageMetaSchema = z
    .object({
        page: z.number().optional(),
        limit: z.number(),
        total: z.number().optional(),
        totalPages: z.number().optional(),
        nextCursor: z.string().nullable().optional(),
        unreadCount: z.number().optional().meta({ description: 'Notifications only' }),
        distribution: z
            .record(z.string(), z.number())
            .optional()
            .meta({
                description: 'Reviews only: count per star rating',
                example: { '1': 0, '2': 1, '3': 2, '4': 4, '5': 5 },
            }),
    })
    .meta({ id: 'PageMeta' });

export const offsetQuery = {
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
};

export function offsetArgs(q: { page: number; limit: number }) {
    return { skip: (q.page - 1) * q.limit, take: q.limit };
}

export function offsetPage<T>(items: T[], q: { page: number; limit: number }, total: number) {
    return new Page(items, { page: q.page, limit: q.limit, total, totalPages: Math.ceil(total / q.limit) });
}

export const cursorQuery = {
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
};

/** Opaque keyset cursor over (timestamp, id). */
export function encodeCursor(at: Date, id: string): string {
    return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
}

export function decodeCursor(cursor: string): { at: Date; id: string } {
    const [iso, id] = Buffer.from(cursor, 'base64url').toString().split('|');
    const at = new Date(iso ?? '');
    if (!id || Number.isNaN(at.getTime())) throw new BadRequestError('Invalid cursor', 'INVALID_CURSOR');
    return { at, id };
}
