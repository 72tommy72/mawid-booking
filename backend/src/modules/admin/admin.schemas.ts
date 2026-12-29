import { z } from 'zod';
import { offsetQuery } from '../../core/pagination';
import { zBoolQuery } from '../../core/schemas';
import { PublicUserSchema } from '../users/users.dto';

export const RoleSchema = z.enum(['CUSTOMER', 'PROVIDER', 'ADMIN']);

export const AdminUserSchema = PublicUserSchema.extend({
    isActive: z.boolean(),
    deletedAt: z.iso.datetime().nullable().meta({ description: 'Set when the user deleted their account' }),
    updatedAt: z.iso.datetime(),
}).meta({ id: 'AdminUser' });

export const AdminUserDetailSchema = AdminUserSchema.extend({
    stats: z.object({
        activeServices: z.number().int(),
        upcomingBookingsAsProvider: z.number().int(),
        upcomingBookingsAsCustomer: z.number().int(),
        activeSessions: z.number().int(),
    }),
}).meta({ id: 'AdminUserDetail' });

export const ListUsersQuery = z.object({
    /** Matches name or email, case-insensitive. */
    q: z.string().trim().min(1).max(100).optional(),
    role: RoleSchema.optional(),
    isActive: zBoolQuery.optional(),
    ...offsetQuery,
});

export const UpdateUserBody = z
    .object({
        role: RoleSchema.optional(),
        isActive: z.boolean().optional(),
        /** Recorded in the audit log. */
        reason: z.string().trim().max(500).optional(),
    })
    .refine((b) => b.role !== undefined || b.isActive !== undefined, {
        message: 'Provide role and/or isActive',
        path: ['role'],
    });

export const AuditEntrySchema = z
    .object({
        id: z.uuid(),
        action: z.string().meta({ example: 'user.role_changed' }),
        targetType: z.string(),
        targetId: z.string(),
        details: z.record(z.string(), z.unknown()).nullable(),
        actor: z.object({ id: z.uuid(), name: z.string() }).nullable(),
        createdAt: z.iso.datetime(),
    })
    .meta({ id: 'AuditEntry' });

export const ListAuditQuery = z.object({
    targetType: z.enum(['User', 'ProviderApplication', 'Booking', 'Report', 'Review', 'Service']).optional(),
    targetId: z.string().max(100).optional(),
    actorId: z.uuid().optional(),
    ...offsetQuery,
});
