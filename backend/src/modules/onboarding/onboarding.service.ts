import { audit } from '../../core/audit';
import { ACTIVE_BOOKING_STATUSES } from '../bookings/booking.state';
import { clock } from '../../core/clock';
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableError } from '../../core/errors';
import { offsetArgs, offsetPage } from '../../core/pagination';
import { prisma } from '../../core/prisma';
import { withTransaction } from '../../core/tx';
import type { Actor } from '../../core/types';
import { providerApplicationEmail, providerApplicationNotice } from '../../email/templates';
import { ApplicationStatus, type Prisma, type ProviderApplication, Role } from '../../generated/prisma/client';
import { enqueue } from '../../jobs/queue';
import { lockProviderSchedule } from '../bookings/bookings.service';
import { notify } from '../notifications/notifications.service';
import { ensureProviderProfile } from '../providers/provider-profile';

export function toApplicationDto(a: ProviderApplication) {
    return {
        id: a.id,
        businessName: a.businessName,
        message: a.message,
        timezone: a.timezone,
        status: a.status,
        decisionReason: a.decisionReason,
        reviewedAt: a.reviewedAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
    };
}

const adminInclude = {
    user: { select: { id: true, name: true, email: true, phone: true, isActive: true, createdAt: true } },
    reviewedBy: { select: { id: true, name: true } },
} satisfies Prisma.ProviderApplicationInclude;

type AdminApplicationRow = Prisma.ProviderApplicationGetPayload<{ include: typeof adminInclude }>;

function toAdminApplicationDto(a: AdminApplicationRow) {
    return {
        ...toApplicationDto(a),
        applicant: {
            id: a.user.id,
            name: a.user.name,
            email: a.user.email,
            phone: a.user.phone,
            isActive: a.user.isActive,
            memberSince: a.user.createdAt.toISOString(),
        },
        reviewedBy: a.reviewedBy,
    };
}

// ---- applicant ------------------------------------------------------------------------------

/**
 * A customer asks to become a provider. One pending application at a time (database constraint:
 * a concurrent second request gets 409 APPLICATION_PENDING, not a duplicate).
 */
export async function apply(actor: Actor, input: { businessName: string; message?: string; timezone?: string }) {
    if (actor.role !== Role.CUSTOMER) {
        throw new ForbiddenError('Only customer accounts can apply to become providers', 'NOT_A_CUSTOMER');
    }
    const user = await prisma.user.findUniqueOrThrow({ where: { id: actor.id }, select: { timezone: true } });
    const created = await prisma.providerApplication.create({
        data: {
            userId: actor.id,
            businessName: input.businessName,
            message: input.message,
            timezone: input.timezone ?? user.timezone,
        },
    });
    return toApplicationDto(created);
}

/** The caller's most recent application (its status tells the client what to show). */
export async function latestApplication(actor: Actor) {
    const a = await prisma.providerApplication.findFirst({
        where: { userId: actor.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    if (!a) throw new NotFoundError('Provider application');
    return toApplicationDto(a);
}

// ---- admin ----------------------------------------------------------------------------------

export async function listApplications(q: { status: ApplicationStatus; page: number; limit: number }) {
    const where = { status: q.status };
    const [items, total] = await Promise.all([
        prisma.providerApplication.findMany({
            where,
            include: adminInclude,
            // the review queue is first come, first served; decided ones newest first
            orderBy:
                q.status === ApplicationStatus.PENDING
                    ? [{ createdAt: 'asc' }, { id: 'asc' }]
                    : [{ reviewedAt: 'desc' }, { id: 'asc' }],
            ...offsetArgs(q),
        }),
        prisma.providerApplication.count({ where }),
    ]);
    return offsetPage(items.map(toAdminApplicationDto), q, total);
}

/** Moves a PENDING application to its decision exactly once, even if two admins click together. */
async function decide(
    tx: Prisma.TransactionClient,
    admin: Actor,
    id: string,
    status: 'APPROVED' | 'REJECTED',
    reason: string | null,
) {
    const application = await tx.providerApplication.findUnique({ where: { id }, include: { user: true } });
    if (!application) throw new NotFoundError('Provider application');
    const { count } = await tx.providerApplication.updateMany({
        where: { id, status: ApplicationStatus.PENDING },
        data: { status, reviewedById: admin.id, reviewedAt: clock.now(), decisionReason: reason },
    });
    if (count !== 1) {
        throw new ConflictError('This application was already decided', 'APPLICATION_ALREADY_DECIDED');
    }
    return application;
}

export async function approve(admin: Actor, id: string, note?: string) {
    return withTransaction(async (tx) => {
        const application = await decide(tx, admin, id, ApplicationStatus.APPROVED, note ?? null);
        const user = application.user;
        if (!user.isActive) throw new UnprocessableError('The applicant account is disabled', 'USER_INACTIVE');
        if (user.role !== Role.CUSTOMER) {
            throw new ConflictError('The applicant is no longer a customer account', 'USER_NOT_CUSTOMER');
        }
        await tx.user.update({ where: { id: user.id }, data: { role: Role.PROVIDER, timezone: application.timezone } });
        await ensureProviderProfile(tx, user.id, application.businessName);
        await audit(tx, {
            actorId: admin.id,
            action: 'provider_application.approved',
            targetType: 'ProviderApplication',
            targetId: id,
            details: { userId: user.id, from: user.role, to: Role.PROVIDER, ...(note ? { note } : {}) },
        });
        await enqueue(tx, 'email.send', providerApplicationEmail(user, 'approved'));
        await notify(tx, [
            {
                userId: user.id,
                type: 'provider_application.approved',
                ...providerApplicationNotice('approved', null, user.locale),
                data: { applicationId: id },
                sourceKey: `provider-application:${id}`,
            },
        ]);
        return toAdminApplicationDto(
            await tx.providerApplication.findUniqueOrThrow({ where: { id }, include: adminInclude }),
        );
    });
}

export async function reject(admin: Actor, id: string, reason: string) {
    return withTransaction(async (tx) => {
        const application = await decide(tx, admin, id, ApplicationStatus.REJECTED, reason);
        await audit(tx, {
            actorId: admin.id,
            action: 'provider_application.rejected',
            targetType: 'ProviderApplication',
            targetId: id,
            details: { userId: application.userId, reason },
        });
        await enqueue(tx, 'email.send', providerApplicationEmail(application.user, 'rejected', reason));
        await notify(tx, [
            {
                userId: application.userId,
                type: 'provider_application.rejected',
                ...providerApplicationNotice('rejected', reason, application.user.locale),
                data: { applicationId: id },
                sourceKey: `provider-application:${id}`,
            },
        ]);
        return toAdminApplicationDto(
            await tx.providerApplication.findUniqueOrThrow({ where: { id }, include: adminInclude }),
        );
    });
}

// ---- role changes by an admin -------------------------------------------------------------------

/**
 * Upcoming PENDING/CONFIRMED bookings with this provider. Counted under the provider's schedule
 * lock (the same one booking creation takes), so the answer can't go stale before commit.
 */
export async function lockAndCountUpcomingProviderBookings(tx: Prisma.TransactionClient, providerId: string) {
    await lockProviderSchedule(tx, providerId);
    return tx.booking.count({
        where: { providerId, status: { in: ACTIVE_BOOKING_STATUSES }, startAt: { gte: clock.now() } },
    });
}

/**
 * A pending application is settled when an admin grants the provider role directly.
 * Returns its business name, if there was one.
 */
export async function settlePendingApplication(tx: Prisma.TransactionClient, admin: Actor, userId: string) {
    const settled = await tx.providerApplication.updateManyAndReturn({
        where: { userId, status: ApplicationStatus.PENDING },
        data: {
            status: ApplicationStatus.APPROVED,
            reviewedById: admin.id,
            reviewedAt: clock.now(),
            decisionReason: 'Provider role granted directly by an administrator',
        },
        select: { businessName: true },
    });
    return settled[0]?.businessName;
}
