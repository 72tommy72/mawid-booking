import { z } from 'zod';
import { audit } from '../../core/audit';
import { clock } from '../../core/clock';
import { ConflictError, NotFoundError, UnprocessableError } from '../../core/errors';
import { offsetArgs, offsetPage, offsetQuery } from '../../core/pagination';
import { prisma } from '../../core/prisma';
import { zId } from '../../core/schemas';
import { withTransaction } from '../../core/tx';
import type { Actor, Tx } from '../../core/types';
import { engagementEmail, engagementNotice } from '../../email/templates';
import { Prisma, type Report, ReportReason, ReportStatus, ReportTarget } from '../../generated/prisma/client';
import { dispatch, type Delivery } from '../notifications/delivery';
import { hideReview } from '../reviews/reviews.service';

/**
 * Users report reviews and services that break the rules; administrators work the queue of open
 * reports. Resolving a report settles every open report on the same content at once: the content
 * is hidden (review) or suspended (service), or the reports are dismissed. Reporters, and the
 * author of removed content, are told the outcome.
 */

// ---- schemas -------------------------------------------------------------------------------------

export const CreateReportBody = z.object({
    targetType: z.enum(ReportTarget),
    targetId: zId,
    reason: z.enum(ReportReason),
    details: z.string().trim().max(1000).optional(),
});

export const ReportSchema = z
    .object({
        id: z.uuid(),
        targetType: z.enum(ReportTarget),
        targetId: z.uuid(),
        reason: z.enum(ReportReason),
        details: z.string().nullable(),
        status: z.enum(ReportStatus),
        createdAt: z.iso.datetime(),
        resolvedAt: z.iso.datetime().nullable(),
    })
    .meta({ id: 'Report' });

export const AdminReportSchema = ReportSchema.extend({
    reporter: z.object({ id: z.uuid(), name: z.string() }),
    resolution: z.string().nullable(),
    resolvedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    openReportsOnTarget: z.number().int().meta({ description: 'Open reports about the same content' }),
    target: z
        .object({
            exists: z.boolean(),
            /** review: rating and comment; service: name and description */
            title: z.string().nullable(),
            text: z.string().nullable(),
            rating: z.number().int().nullable(),
            authorId: z.uuid().nullable().meta({ description: 'Reviewer or provider' }),
            authorName: z.string().nullable(),
            hidden: z.boolean().meta({ description: 'Review hidden or service suspended already' }),
        })
        .meta({ description: 'A snapshot of the reported content' }),
}).meta({ id: 'AdminReport' });

export const ListReportsQuery = z.object({
    status: z.enum(ReportStatus).default(ReportStatus.OPEN),
    targetType: z.enum(ReportTarget).optional(),
    ...offsetQuery,
});

export const ResolveReportBody = z.object({
    action: z.enum(['hide', 'suspend', 'dismiss']).meta({
        description:
            'hide: a review leaves the public list and the rating; suspend: a service is unpublished; dismiss: no action',
    }),
    resolution: z
        .string()
        .trim()
        .max(500)
        .optional()
        .meta({ description: 'Internal note (audit log); also shown to the author of removed content' }),
});

// ---- reporting -------------------------------------------------------------------------------------

function toReportDto(r: Report) {
    return {
        id: r.id,
        targetType: r.targetType,
        targetId: r.targetId,
        reason: r.reason,
        details: r.details,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        resolvedAt: r.resolvedAt?.toISOString() ?? null,
    };
}

/** Who owns the content: the reviewer of a review, the provider of a service. */
async function contentOwner(targetType: ReportTarget, targetId: string): Promise<string | null> {
    if (targetType === ReportTarget.REVIEW) {
        const review = await prisma.review.findUnique({ where: { id: targetId }, select: { userId: true } });
        return review?.userId ?? null;
    }
    const service = await prisma.service.findFirst({
        where: { id: targetId, isActive: true },
        select: { providerId: true },
    });
    return service?.providerId ?? null;
}

export async function createReport(
    actor: Actor,
    input: { targetType: ReportTarget; targetId: string; reason: ReportReason; details?: string },
) {
    const owner = await contentOwner(input.targetType, input.targetId);
    if (!owner) throw new NotFoundError(input.targetType === ReportTarget.REVIEW ? 'Review' : 'Service');
    if (owner === actor.id) throw new UnprocessableError('You cannot report your own content', 'REPORT_OWN_CONTENT');
    try {
        const report = await prisma.report.create({
            data: { ...input, reporterId: actor.id, createdAt: clock.now() },
        });
        return toReportDto(report);
    } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
            throw new ConflictError('You already reported this', 'ALREADY_REPORTED');
        }
        throw e;
    }
}

export async function listMyReports(actor: Actor, q: { page: number; limit: number }) {
    const where = { reporterId: actor.id };
    const [rows, total] = await Promise.all([
        prisma.report.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], ...offsetArgs(q) }),
        prisma.report.count({ where }),
    ]);
    return offsetPage(rows.map(toReportDto), q, total);
}

// ---- moderation ------------------------------------------------------------------------------------

const adminInclude = {
    reporter: { select: { id: true, name: true } },
    resolvedBy: { select: { id: true, name: true } },
} satisfies Prisma.ReportInclude;
type AdminRow = Prisma.ReportGetPayload<{ include: typeof adminInclude }>;

async function targetSnapshots(rows: { targetType: ReportTarget; targetId: string }[]) {
    const reviewIds = rows.filter((r) => r.targetType === ReportTarget.REVIEW).map((r) => r.targetId);
    const serviceIds = rows.filter((r) => r.targetType === ReportTarget.SERVICE).map((r) => r.targetId);
    const [reviews, services, openCounts] = await Promise.all([
        reviewIds.length
            ? prisma.review.findMany({
                  where: { id: { in: reviewIds } },
                  select: {
                      id: true,
                      rating: true,
                      comment: true,
                      hiddenAt: true,
                      service: { select: { name: true } },
                      user: { select: { id: true, name: true } },
                  },
              })
            : [],
        serviceIds.length
            ? prisma.service.findMany({
                  where: { id: { in: serviceIds } },
                  select: {
                      id: true,
                      name: true,
                      description: true,
                      isActive: true,
                      suspendedAt: true,
                      provider: { select: { id: true, name: true } },
                  },
              })
            : [],
        prisma.report.groupBy({
            by: ['targetType', 'targetId'],
            where: { status: ReportStatus.OPEN, targetId: { in: [...reviewIds, ...serviceIds] } },
            _count: { _all: true },
        }),
    ]);
    const missing = { exists: false, title: null, text: null, rating: null, authorId: null, authorName: null };
    const snapshots = new Map<string, z.infer<typeof AdminReportSchema>['target']>();
    for (const r of reviews) {
        snapshots.set(`REVIEW:${r.id}`, {
            exists: true,
            title: r.service.name,
            text: r.comment,
            rating: r.rating,
            authorId: r.user.id,
            authorName: r.user.name,
            hidden: r.hiddenAt !== null,
        });
    }
    for (const s of services) {
        snapshots.set(`SERVICE:${s.id}`, {
            exists: true,
            title: s.name,
            text: s.description,
            rating: null,
            authorId: s.provider.id,
            authorName: s.provider.name,
            hidden: s.suspendedAt !== null,
        });
    }
    const counts = new Map(openCounts.map((c) => [`${c.targetType}:${c.targetId}`, c._count._all]));
    return (r: { targetType: ReportTarget; targetId: string }) => {
        const key = `${r.targetType}:${r.targetId}`;
        return {
            target: snapshots.get(key) ?? { ...missing, hidden: false },
            openReportsOnTarget: counts.get(key) ?? 0,
        };
    };
}

function toAdminDto(r: AdminRow, extra: Awaited<ReturnType<typeof targetSnapshots>>) {
    return {
        ...toReportDto(r),
        reporter: r.reporter,
        resolution: r.resolution,
        resolvedBy: r.resolvedBy,
        ...extra(r),
    };
}

/** The queue: open reports oldest first by default; resolved ones newest first. */
export async function listReports(q: { status: ReportStatus; targetType?: ReportTarget; page: number; limit: number }) {
    const where: Prisma.ReportWhereInput = { status: q.status, ...(q.targetType ? { targetType: q.targetType } : {}) };
    const order = q.status === ReportStatus.OPEN ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
        prisma.report.findMany({
            where,
            include: adminInclude,
            orderBy: [{ createdAt: order }, { id: 'asc' }],
            ...offsetArgs(q),
        }),
        prisma.report.count({ where }),
    ]);
    const extra = await targetSnapshots(rows);
    return offsetPage(
        rows.map((r) => toAdminDto(r, extra)),
        q,
        total,
    );
}

async function suspendService(tx: Tx, serviceId: string) {
    const [row] = await tx.$queryRaw<{ suspendedAt: Date | null }[]>`
        SELECT "suspendedAt" FROM "Service" WHERE id = ${serviceId} FOR UPDATE`;
    if (!row) throw new NotFoundError('Service');
    if (row.suspendedAt) return null;
    return tx.service.update({
        where: { id: serviceId },
        data: { isActive: false, suspendedAt: clock.now() },
        select: {
            id: true,
            name: true,
            provider: { select: { id: true, name: true, email: true, locale: true, deletedAt: true } },
        },
    });
}

export async function resolveReport(
    admin: Actor,
    id: string,
    input: { action: 'hide' | 'suspend' | 'dismiss'; resolution?: string },
) {
    return withTransaction(async (tx) => {
        const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Report" WHERE id = ${id} FOR UPDATE`;
        if (!locked) throw new NotFoundError('Report');
        const report = await tx.report.findUniqueOrThrow({ where: { id } });
        if (report.status !== ReportStatus.OPEN) {
            throw new ConflictError('This report was already resolved', 'REPORT_ALREADY_RESOLVED');
        }
        const fits =
            input.action === 'dismiss' ||
            (input.action === 'hide' && report.targetType === ReportTarget.REVIEW) ||
            (input.action === 'suspend' && report.targetType === ReportTarget.SERVICE);
        if (!fits) {
            throw new UnprocessableError(
                'Reviews are hidden and services suspended; pick the action that fits the content',
                'ACTION_NOT_APPLICABLE',
            );
        }
        const now = clock.now();
        const reason = input.resolution ?? null;
        const deliveries: Delivery[] = [];

        if (input.action === 'hide') {
            const hidden = await hideReview(tx, report.targetId);
            if (hidden && !hidden.user.deletedAt) {
                const ctx = { path: `/services/${hidden.serviceId}`, serviceName: hidden.service.name, reason };
                deliveries.push({
                    category: 'ACTIVITY',
                    notification: {
                        userId: hidden.user.id,
                        type: 'review.hidden',
                        ...engagementNotice('review.hidden', ctx, hidden.user.locale),
                        data: { reviewId: hidden.id, serviceId: hidden.serviceId },
                        sourceKey: `review-hidden:${hidden.id}`,
                    },
                    email: engagementEmail('review.hidden', hidden.user, ctx),
                });
            }
            await audit(tx, {
                actorId: admin.id,
                action: 'review.hidden',
                targetType: 'Review',
                targetId: report.targetId,
                details: { reportId: id, ...(reason ? { reason } : {}) },
            });
        }
        if (input.action === 'suspend') {
            const suspended = await suspendService(tx, report.targetId);
            if (suspended && !suspended.provider.deletedAt) {
                const ctx = { path: '/provider/services', serviceName: suspended.name, reason };
                deliveries.push({
                    category: 'ACTIVITY',
                    notification: {
                        userId: suspended.provider.id,
                        type: 'service.suspended',
                        ...engagementNotice('service.suspended', ctx, suspended.provider.locale),
                        data: { serviceId: suspended.id },
                        sourceKey: `service-suspended:${suspended.id}:${now.toISOString()}`,
                    },
                    email: engagementEmail('service.suspended', suspended.provider, ctx),
                });
            }
            await audit(tx, {
                actorId: admin.id,
                action: 'service.suspended',
                targetType: 'Service',
                targetId: report.targetId,
                details: { reportId: id, ...(reason ? { reason } : {}) },
            });
        }

        // every open report on the same content is settled by this decision
        const status = input.action === 'dismiss' ? ReportStatus.DISMISSED : ReportStatus.ACTIONED;
        const settled = await tx.report.findMany({
            where: { targetType: report.targetType, targetId: report.targetId, status: ReportStatus.OPEN },
            include: { reporter: { select: { id: true, locale: true, deletedAt: true } } },
        });
        await tx.report.updateMany({
            where: { id: { in: settled.map((r) => r.id) } },
            data: { status, resolvedAt: now, resolvedById: admin.id, resolution: reason },
        });
        for (const r of settled) {
            if (r.reporter.deletedAt) continue;
            const outcome = status === ReportStatus.ACTIONED ? 'actioned' : 'dismissed';
            // in the app (and push) only: not worth an email
            deliveries.push({
                category: 'ACTIVITY',
                notification: {
                    userId: r.reporter.id,
                    type: 'report.resolved',
                    ...engagementNotice('report.resolved', { path: '/', outcome }, r.reporter.locale),
                    data: { reportId: r.id, outcome },
                    sourceKey: `report-resolved:${r.id}`,
                },
            });
        }
        await dispatch(tx, deliveries);
        await audit(tx, {
            actorId: admin.id,
            action: 'report.resolved',
            targetType: 'Report',
            targetId: id,
            details: {
                action: input.action,
                target: `${report.targetType}:${report.targetId}`,
                settledReports: settled.length,
                ...(reason ? { resolution: reason } : {}),
            },
        });
        const row = await tx.report.findUniqueOrThrow({ where: { id }, include: adminInclude });
        return { row, targets: [{ targetType: row.targetType, targetId: row.targetId }] };
    }).then(async ({ row, targets }) => toAdminDto(row, await targetSnapshots(targets)));
}
