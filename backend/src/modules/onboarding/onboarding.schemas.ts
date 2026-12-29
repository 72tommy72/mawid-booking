import { z } from 'zod';
import { offsetQuery } from '../../core/pagination';
import { zTimezone } from '../../core/time';

export const ApplicationStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED']);

export const ProviderApplicationSchema = z
    .object({
        id: z.uuid(),
        businessName: z.string(),
        message: z.string().nullable(),
        timezone: z.string().meta({ example: 'Africa/Cairo' }),
        status: ApplicationStatusSchema,
        decisionReason: z.string().nullable(),
        reviewedAt: z.iso.datetime().nullable(),
        createdAt: z.iso.datetime(),
    })
    .meta({ id: 'ProviderApplication' });

export const AdminProviderApplicationSchema = ProviderApplicationSchema.extend({
    applicant: z.object({
        id: z.uuid(),
        name: z.string(),
        email: z.email(),
        phone: z.string().nullable(),
        isActive: z.boolean(),
        memberSince: z.iso.datetime(),
    }),
    reviewedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
}).meta({ id: 'AdminProviderApplication' });

export const ApplyBody = z.object({
    businessName: z.string().trim().min(2).max(120),
    message: z.string().trim().max(1000).optional(),
    /** Defaults to the user's current time zone. */
    timezone: zTimezone.optional(),
});

export const ListApplicationsQuery = z.object({
    status: ApplicationStatusSchema.default('PENDING'),
    ...offsetQuery,
});

export const ApproveBody = z.object({ note: z.string().trim().max(500).optional() });
export const RejectBody = z.object({ reason: z.string().trim().min(3).max(500) });
