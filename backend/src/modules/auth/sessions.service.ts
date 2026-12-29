import { z } from 'zod';
import { clock } from '../../core/clock';
import { NotFoundError } from '../../core/errors';
import { prisma } from '../../core/prisma';
import type { Actor } from '../../core/types';

/**
 * A session is a refresh-token family: one sign-in on one device, whose token rotates on every
 * refresh. Its id is the family id (the `sid` claim of the access tokens it issues).
 */

export const SessionInfoSchema = z
    .object({
        id: z.uuid(),
        userAgent: z.string().nullable().meta({ description: 'Browser or app of the latest refresh' }),
        signedInAt: z.iso.datetime(),
        lastActiveAt: z.iso.datetime().meta({ description: 'Last sign-in or token refresh' }),
        expiresAt: z.iso.datetime(),
        current: z.boolean().meta({ description: 'The session making this request' }),
    })
    .meta({ id: 'SessionInfo' });

export async function listSessions(actor: Actor) {
    const now = clock.now();
    const live = await prisma.refreshToken.findMany({
        where: { userId: actor.id, revokedAt: null, expiresAt: { gt: now } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    const families = [...new Set(live.map((t) => t.familyId))];
    const started = families.length
        ? await prisma.refreshToken.groupBy({
              by: ['familyId'],
              where: { userId: actor.id, familyId: { in: families } },
              _min: { createdAt: true },
          })
        : [];
    const signedIn = new Map(started.map((s) => [s.familyId, s._min.createdAt]));
    const seen = new Set<string>();
    const sessions = [];
    for (const t of live) {
        if (seen.has(t.familyId)) continue; // newest token of each family only
        seen.add(t.familyId);
        sessions.push({
            id: t.familyId,
            userAgent: t.userAgent,
            signedInAt: (signedIn.get(t.familyId) ?? t.createdAt).toISOString(),
            lastActiveAt: t.createdAt.toISOString(),
            expiresAt: t.expiresAt.toISOString(),
            current: t.familyId === actor.sessionId,
        });
    }
    return sessions;
}

/** Signs one session out (its next refresh fails; its access token lapses within minutes). */
export async function revokeSession(actor: Actor, sessionId: string) {
    const { count } = await prisma.refreshToken.updateMany({
        where: { userId: actor.id, familyId: sessionId, revokedAt: null },
        data: { revokedAt: clock.now() },
    });
    if (count === 0) throw new NotFoundError('Session');
}
