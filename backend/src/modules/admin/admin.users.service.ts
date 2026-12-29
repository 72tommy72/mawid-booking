import { audit } from '../../core/audit';
import { ACTIVE_BOOKING_STATUSES } from '../bookings/booking.state';
import { clock } from '../../core/clock';
import { ConflictError, ForbiddenError, NotFoundError } from '../../core/errors';
import { offsetArgs, offsetPage } from '../../core/pagination';
import { prisma } from '../../core/prisma';
import { userIdsMatching } from '../../core/search';
import { withTransaction } from '../../core/tx';
import type { Actor } from '../../core/types';
import { type Prisma, Role } from '../../generated/prisma/client';
import { lockAndCountUpcomingProviderBookings, settlePendingApplication } from '../onboarding/onboarding.service';
import { ensureProviderProfile } from '../providers/provider-profile';
import { toPublicUser } from '../users/users.dto';
import { withAvatar } from '../../media/dto';
import { deactivateAllStaff } from '../staff/staff.service';

export function toAdminUserDto(u: Prisma.UserGetPayload<{ include: typeof withAvatar }>) {
    return {
        ...toPublicUser(u),
        isActive: u.isActive,
        deletedAt: u.deletedAt?.toISOString() ?? null,
        updatedAt: u.updatedAt.toISOString(),
    };
}

export async function listUsers(q: { q?: string; role?: Role; isActive?: boolean; page: number; limit: number }) {
    const term = q.q;
    const matching = term ? await userIdsMatching(term) : undefined;
    const where: Prisma.UserWhereInput = {
        ...(q.role ? { role: q.role } : {}),
        ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
        // the name in either language, or the address
        ...(term ? { OR: [{ id: { in: matching } }, { email: { contains: term, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
        prisma.user.findMany({
            where,
            include: withAvatar,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            ...offsetArgs(q),
        }),
        prisma.user.count({ where }),
    ]);
    return offsetPage(items.map(toAdminUserDto), q, total);
}

const upcoming = (now: Date) => ({
    status: { in: ACTIVE_BOOKING_STATUSES },
    startAt: { gte: now },
});

export async function getUser(id: string) {
    const user = await prisma.user.findUnique({ where: { id }, include: withAvatar });
    if (!user) throw new NotFoundError('User');
    const now = clock.now();
    const [activeServices, asProvider, asCustomer, activeSessions] = await Promise.all([
        prisma.service.count({ where: { providerId: id, isActive: true } }),
        prisma.booking.count({ where: { providerId: id, ...upcoming(now) } }),
        prisma.booking.count({ where: { customerId: id, ...upcoming(now) } }),
        prisma.refreshToken.count({ where: { userId: id, revokedAt: null, expiresAt: { gt: now } } }),
    ]);
    return {
        ...toAdminUserDto(user),
        stats: {
            activeServices,
            upcomingBookingsAsProvider: asProvider,
            upcomingBookingsAsCustomer: asCustomer,
            activeSessions,
        },
    };
}

/**
 * Changes a user's role and/or active flag, audited in the same transaction.
 *
 * Rules:
 * - an admin cannot change their own role or status (no accidental self-lockout, and there is
 *   always another admin to review the change);
 * - a provider with upcoming PENDING/CONFIRMED bookings cannot be demoted — cancel or hand them
 *   over first (409 PROVIDER_HAS_UPCOMING_BOOKINGS); a demoted provider's services are archived;
 * - granting PROVIDER settles a pending application;
 * - deactivation signs the user out everywhere (refresh tokens revoked; access tokens stop
 *   working on the next request because authentication re-reads the user). A deactivated
 *   provider disappears from the catalog; their upcoming bookings are reported for follow-up.
 */
export async function updateUser(
    admin: Actor,
    id: string,
    input: { role?: Role; isActive?: boolean; reason?: string },
) {
    if (id === admin.id) {
        throw new ForbiddenError('Administrators cannot change their own role or status', 'SELF_MODIFICATION');
    }
    return withTransaction(async (tx) => {
        // serialize concurrent admin edits of the same account
        const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;
        if (!locked) throw new NotFoundError('User');
        const user = await tx.user.findUniqueOrThrow({ where: { id } });
        if (user.deletedAt) throw new ConflictError('This account was deleted by its owner', 'USER_DELETED');
        const now = clock.now();
        const reason = input.reason ? { reason: input.reason } : {};

        if (input.role && input.role !== user.role) {
            let archivedServices = 0;
            if (user.role === Role.PROVIDER) {
                const upcomingBookings = await lockAndCountUpcomingProviderBookings(tx, id);
                if (upcomingBookings > 0) {
                    throw new ConflictError(
                        'This provider has upcoming bookings; cancel them before changing the role',
                        'PROVIDER_HAS_UPCOMING_BOOKINGS',
                        { upcomingBookings },
                    );
                }
                ({ count: archivedServices } = await tx.service.updateMany({
                    where: { providerId: id, isActive: true },
                    data: { isActive: false },
                }));
                await deactivateAllStaff(tx, id);
            }
            if (input.role === Role.PROVIDER) {
                const businessName = await settlePendingApplication(tx, admin, id);
                await ensureProviderProfile(tx, id, businessName ?? user.name);
            }
            await tx.user.update({ where: { id }, data: { role: input.role } });
            await audit(tx, {
                actorId: admin.id,
                action: 'user.role_changed',
                targetType: 'User',
                targetId: id,
                details: { from: user.role, to: input.role, archivedServices, ...reason },
            });
        }

        if (input.isActive !== undefined && input.isActive !== user.isActive) {
            if (!input.isActive) {
                const upcomingAsProvider =
                    user.role === Role.PROVIDER ? await lockAndCountUpcomingProviderBookings(tx, id) : 0;
                const { count: revokedSessions } = await tx.refreshToken.updateMany({
                    where: { userId: id, revokedAt: null },
                    data: { revokedAt: now },
                });
                await tx.user.update({ where: { id }, data: { isActive: false } });
                await audit(tx, {
                    actorId: admin.id,
                    action: 'user.deactivated',
                    targetType: 'User',
                    targetId: id,
                    details: { revokedSessions, upcomingBookingsAsProvider: upcomingAsProvider, ...reason },
                });
            } else {
                await tx.user.update({ where: { id }, data: { isActive: true } });
                await audit(tx, {
                    actorId: admin.id,
                    action: 'user.reactivated',
                    targetType: 'User',
                    targetId: id,
                    details: { ...reason },
                });
            }
        }
        return toAdminUserDto(await tx.user.findUniqueOrThrow({ where: { id }, include: withAvatar }));
    });
}

export async function listAudit(q: {
    targetType?: string;
    targetId?: string;
    actorId?: string;
    page: number;
    limit: number;
}) {
    const where: Prisma.AuditLogWhereInput = {
        ...(q.targetType ? { targetType: q.targetType } : {}),
        ...(q.targetId ? { targetId: q.targetId } : {}),
        ...(q.actorId ? { actorId: q.actorId } : {}),
    };
    const [items, total] = await Promise.all([
        prisma.auditLog.findMany({
            where,
            include: { actor: { select: { id: true, name: true } } },
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            ...offsetArgs(q),
        }),
        prisma.auditLog.count({ where }),
    ]);
    return offsetPage(
        items.map((e) => ({
            id: e.id,
            action: e.action,
            targetType: e.targetType,
            targetId: e.targetId,
            details: (e.details as Record<string, unknown> | null) ?? null,
            actor: e.actor,
            createdAt: e.createdAt.toISOString(),
        })),
        q,
        total,
    );
}
