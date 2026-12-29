import { clock } from '../../core/clock';
import { NotFoundError } from '../../core/errors';
import { decodeCursor, encodeCursor, Page } from '../../core/pagination';
import { prisma } from '../../core/prisma';
import type { Actor, Tx } from '../../core/types';
import type { Notification, Prisma } from '../../generated/prisma/client';

export interface NewNotification {
    userId: string;
    type: string;
    title: string;
    body: string;
    data?: Prisma.InputJsonObject;
    /** Same key for the same user = the same notification (at-least-once jobs, retries). */
    sourceKey: string;
    /** Defaults to now. */
    createdAt?: Date;
}

/**
 * Writes notifications in the caller's transaction. Duplicates by (user, sourceKey) are skipped,
 * so a job that runs twice notifies once.
 */
export async function notify(tx: Tx, items: NewNotification[]): Promise<number> {
    if (items.length === 0) return 0;
    const { count } = await tx.notification.createMany({ data: items, skipDuplicates: true });
    return count;
}

function toDto(n: Notification) {
    return {
        id: n.id,
        type: n.type,
        title: n.title,
        body: n.body,
        data: (n.data as Record<string, unknown> | null) ?? null,
        read: n.readAt !== null,
        readAt: n.readAt?.toISOString() ?? null,
        createdAt: n.createdAt.toISOString(),
    };
}

/** The user's feed, newest first, keyset-paginated; `meta.unreadCount` feeds the badge. */
export async function listNotifications(actor: Actor, q: { unreadOnly: boolean; cursor?: string; limit: number }) {
    const after = q.cursor ? decodeCursor(q.cursor) : undefined;
    const where: Prisma.NotificationWhereInput = {
        userId: actor.id,
        ...(q.unreadOnly ? { readAt: null } : {}),
        ...(after ? { OR: [{ createdAt: { lt: after.at } }, { createdAt: after.at, id: { lt: after.id } }] } : {}),
    };
    const [rows, unreadCount] = await Promise.all([
        prisma.notification.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: q.limit + 1,
        }),
        unread(actor.id),
    ]);
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return new Page(page.map(toDto), {
        limit: q.limit,
        nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
        unreadCount,
    });
}

const unread = (userId: string) => prisma.notification.count({ where: { userId, readAt: null } });

export async function unreadCount(actor: Actor) {
    return { count: await unread(actor.id) };
}

/** Idempotent: marking a read notification again keeps its first read time. */
export async function markRead(actor: Actor, id: string) {
    const n = await prisma.notification.findFirst({ where: { id, userId: actor.id } });
    if (!n) throw new NotFoundError('Notification');
    if (n.readAt) return toDto(n);
    return toDto(await prisma.notification.update({ where: { id }, data: { readAt: clock.now() } }));
}

export async function markAllRead(actor: Actor) {
    const { count } = await prisma.notification.updateMany({
        where: { userId: actor.id, readAt: null },
        data: { readAt: clock.now() },
    });
    return { updated: count };
}
