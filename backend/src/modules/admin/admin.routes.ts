import { createRouter } from '../../core/http';
import { idParams } from '../../core/schemas';
import { Role } from '../../generated/prisma/enums';
import {
    AdminProviderApplicationSchema,
    ApproveBody,
    ListApplicationsQuery,
    RejectBody,
} from '../onboarding/onboarding.schemas';
import * as onboarding from '../onboarding/onboarding.service';
import {
    AdminUserDetailSchema,
    AdminUserSchema,
    AuditEntrySchema,
    ListAuditQuery,
    ListUsersQuery,
    UpdateUserBody,
} from './admin.schemas';
import * as users from './admin.users.service';
import { BookingSchema, ListBookingsQuery } from '../bookings/bookings.schemas';
import * as bookings from '../bookings/bookings.service';
import { AdminStatsSchema, StatsQuery } from '../stats/stats.service';
import * as stats from '../stats/stats.service';
import { zId } from '../../core/schemas';
import { z } from 'zod';
import { CategorySchema, CreateCategoryBody, UpdateCategoryBody } from '../categories/categories.service';
import * as categories from '../categories/categories.service';
import * as twoFactor from '../auth/two-factor.service';
import * as reports from '../reports/reports.service';
import * as payments from '../payments/payments.service';
import { AdminReportSchema, ListReportsQuery, ResolveReportBody } from '../reports/reports.service';

const ResetTwoFactorBody = z.object({
    reason: z.string().trim().min(3).max(500).meta({ description: 'How the identity was verified (audit log)' }),
});

const AdminBookingsQuery = ListBookingsQuery.omit({ as: true }).extend({
    providerId: zId.optional(),
    customerId: zId.optional(),
    serviceId: zId.optional(),
});

/** Everything here requires the ADMIN role. */
const r = createRouter('/api/v1/admin', ['Admin']);
const admin = { auth: 'required' as const, roles: [Role.ADMIN] };

// ---- users ----------------------------------------------------------------------------------

r.get('/users', {
    ...admin,
    summary: 'Search users',
    request: { query: ListUsersQuery },
    response: AdminUserSchema,
    paginated: true,
    handler: ({ query }) => users.listUsers(query),
});

r.get('/users/:id', {
    ...admin,
    summary: 'A user with activity counts',
    request: { params: idParams },
    response: AdminUserDetailSchema,
    handler: ({ params }) => users.getUser(params.id),
});

r.patch('/users/:id', {
    ...admin,
    summary: 'Change a user’s role or deactivate / reactivate the account',
    description:
        'Audited. You cannot change your own account (403 SELF_MODIFICATION). A provider with upcoming bookings ' +
        'cannot be demoted (409 PROVIDER_HAS_UPCOMING_BOOKINGS); a demoted provider’s services are archived. ' +
        'Deactivation signs the user out on every device.',
    request: { params: idParams, body: UpdateUserBody },
    response: AdminUserSchema,
    errors: [409],
    handler: ({ user, params, body }) => users.updateUser(user, params.id, body),
});

r.post('/users/:id/reset-2fa', {
    ...admin,
    summary: 'Turn off a user’s two-factor authentication (lost phone and recovery codes)',
    description:
        'Only after verifying the person’s identity outside the app. Every session of the user ends and they are ' +
        'emailed. Audited with the reason. Not for your own account (403 SELF_MODIFICATION).',
    request: { params: idParams, body: ResetTwoFactorBody },
    response: AdminUserSchema,
    errors: [409],
    handler: async ({ user, params, body }) =>
        users.toAdminUserDto(await twoFactor.adminReset(user, params.id, body.reason)),
});

// ---- reports (moderation) ----------------------------------------------------------------------

r.get('/reports', {
    ...admin,
    summary: 'The moderation queue (default: open reports, oldest first)',
    description: 'Each report carries a snapshot of the reported content and how many open reports it has.',
    request: { query: ListReportsQuery },
    response: AdminReportSchema,
    paginated: true,
    handler: ({ query }) => reports.listReports(query),
});

r.post('/reports/:id/resolve', {
    ...admin,
    summary: 'Act on a report: hide the review, suspend the service, or dismiss',
    description:
        'Settles every open report on the same content. A hidden review leaves the public list and the rating; a ' +
        'suspended service is unpublished and only an administrator can publish it again. The author of removed ' +
        'content and every reporter are notified. Audited.',
    request: { params: idParams, body: ResolveReportBody },
    response: AdminReportSchema,
    errors: [409, 422],
    handler: ({ user, params, body }) => reports.resolveReport(user, params.id, body),
});

// ---- refunds with an unknown outcome -------------------------------------------------------------

const RefundToSettleSchema = z
    .object({
        id: z.uuid(),
        bookingId: z.uuid(),
        provider: z.string(),
        chargeRef: z.string().nullable().meta({ description: 'The paid transaction at the provider' }),
        amount: z.number(),
        currency: z.string(),
        reason: z.string(),
        lastError: z.string().nullable(),
        createdAt: z.iso.datetime(),
    })
    .meta({ id: 'RefundToSettle' });

r.get('/refunds', {
    ...admin,
    summary: 'Refunds whose outcome is unknown (the provider did not answer)',
    description: 'Check each one in the payment provider’s dashboard, then settle it. Oldest first.',
    response: z.array(RefundToSettleSchema),
    handler: () => payments.listRefundsToSettle(),
});

r.post('/refunds/:id/resolve', {
    ...admin,
    summary: 'Settle a refund with an unknown outcome',
    description:
        '`succeeded`: the provider did refund (the payment and the customer are updated as for any refund). ' +
        '`failed`: it did not, and the amount can be refunded again. Audited.',
    request: {
        params: idParams,
        body: z.object({
            outcome: z.enum(['succeeded', 'failed']),
            providerRef: z.string().trim().max(255).optional().meta({ description: 'The refund id at the provider' }),
            note: z.string().trim().min(3).max(500),
        }),
    },
    response: z.object({ id: z.uuid(), status: z.enum(['SUCCEEDED', 'FAILED']) }),
    errors: [409],
    handler: ({ user, params, body }) => payments.settleRefund(user, params.id, body),
});

// ---- provider applications ----------------------------------------------------------------------

r.get('/provider-applications', {
    ...admin,
    summary: 'Provider applications (default: the pending queue, oldest first)',
    request: { query: ListApplicationsQuery },
    response: AdminProviderApplicationSchema,
    paginated: true,
    handler: ({ query }) => onboarding.listApplications(query),
});

r.post('/provider-applications/:id/approve', {
    ...admin,
    summary: 'Approve: the applicant becomes a provider and is notified by email',
    request: { params: idParams, body: ApproveBody },
    response: AdminProviderApplicationSchema,
    errors: [409, 422],
    handler: ({ user, params, body }) => onboarding.approve(user, params.id, body.note),
});

r.post('/provider-applications/:id/reject', {
    ...admin,
    summary: 'Reject with a reason the applicant will see',
    request: { params: idParams, body: RejectBody },
    response: AdminProviderApplicationSchema,
    errors: [409],
    handler: ({ user, params, body }) => onboarding.reject(user, params.id, body.reason),
});

// ---- bookings and statistics --------------------------------------------------------------------

r.get('/bookings', {
    ...admin,
    summary: 'All bookings, filterable (keyset pagination)',
    description:
        'Pass `meta.nextCursor` as `cursor` for the next page. Cancel one with POST /bookings/:id/cancel (reason required; audited).',
    request: { query: AdminBookingsQuery },
    response: BookingSchema,
    paginated: true,
    handler: ({ user, query }) => bookings.listAllBookings(user, query),
});

r.get('/stats', {
    ...admin,
    summary: 'Platform statistics for a period',
    description: 'Bookings by status, cancellation and no-show rates, revenue per currency, users, top providers.',
    request: { query: StatsQuery },
    response: AdminStatsSchema,
    handler: ({ query }) => stats.adminStats(query),
});

// ---- categories ---------------------------------------------------------------------------------

r.get('/categories', {
    ...admin,
    summary: 'All categories, inactive ones included',
    response: z.array(CategorySchema),
    handler: () => categories.listAllCategories(),
});

r.post('/categories', {
    ...admin,
    summary: 'Create a category',
    request: { body: CreateCategoryBody },
    status: 201,
    response: CategorySchema,
    errors: [409],
    handler: ({ body }) => categories.createCategory(body),
});

r.patch('/categories/:id', {
    ...admin,
    summary: 'Rename, reorder, re-icon or (de)activate a category',
    description: 'Deactivated categories disappear from the catalog; their services stay, uncategorized for filters.',
    request: { params: idParams, body: UpdateCategoryBody },
    response: CategorySchema,
    errors: [409],
    handler: ({ params, body }) => categories.updateCategory(params.id, body),
});

// ---- audit log ----------------------------------------------------------------------------------

r.get('/audit-log', {
    ...admin,
    summary: 'Administrative actions, newest first',
    request: { query: ListAuditQuery },
    response: AuditEntrySchema,
    paginated: true,
    handler: ({ query }) => users.listAudit(query),
});

export default r.router;
