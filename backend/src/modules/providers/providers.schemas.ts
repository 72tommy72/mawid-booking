import { z } from 'zod';
import { offsetQuery } from '../../core/pagination';
import { zNear, zRadiusKm } from '../../core/geo';
import { zInstant, zLocalTime } from '../../core/schemas';
import { zTimezone } from '../../core/time';
import { Weekday } from '../../generated/prisma/enums';
import { ProviderProfileSchema } from './provider-profile';
import { AvatarSchema } from '../../media/dto';

export const zWeekday = z.enum(Weekday).meta({ example: 'SUNDAY' });

export const WorkingWindowSchema = z.object({ weekday: zWeekday, start: zLocalTime, end: zLocalTime });

export const WorkingHoursSchema = z
    .object({ timezone: z.string(), hours: z.array(WorkingWindowSchema) })
    .meta({ id: 'WorkingHours' });

export const PutWorkingHoursBody = z.object({
    timezone: zTimezone.optional(),
    hours: z
        .array(
            WorkingWindowSchema.refine(
                (w) => typeof w.start !== 'string' || typeof w.end !== 'string' || w.start < w.end,
                { message: 'start must be before end', path: ['end'] },
            ),
        )
        .max(50),
});

export const TimeOffSchema = z
    .object({
        id: z.uuid(),
        startAt: z.iso.datetime(),
        endAt: z.iso.datetime(),
        reason: z.string().nullable(),
        createdAt: z.iso.datetime(),
    })
    .meta({ id: 'TimeOff' });

export const CreateTimeOffBody = z
    .object({ startAt: zInstant, endAt: zInstant, reason: z.string().trim().max(200).optional() })
    // zod runs object refinements even when a field failed, so guard the types
    .refine((b) => !(b.startAt instanceof Date && b.endAt instanceof Date) || b.endAt > b.startAt, {
        message: 'endAt must be after startAt',
        path: ['endAt'],
    })
    .refine(
        (b) =>
            !(b.startAt instanceof Date && b.endAt instanceof Date) ||
            b.endAt.getTime() - b.startAt.getTime() <= 366 * 86_400_000,
        {
            message: 'Time off can span at most one year',
            path: ['endAt'],
        },
    );

export const TimeOffCreatedSchema = TimeOffSchema.extend({
    overlappingBookings: z
        .array(z.object({ id: z.uuid(), startAt: z.iso.datetime(), status: z.string() }))
        .meta({ description: 'Active bookings inside the new time off. They are not cancelled automatically.' }),
});

export const ListTimeOffQuery = z.object({ from: zInstant.optional(), to: zInstant.optional() });

export const ProviderSchema = z
    .object({
        id: z.uuid(),
        name: z.string().meta({ description: 'Account name' }),
        timezone: z.string(),
        memberSince: z.iso.datetime(),
        ...ProviderProfileSchema.shape,
        avatar: AvatarSchema.nullable(),
        servicesCount: z.number().int().meta({ description: 'Active services' }),
        rating: z
            .object({ average: z.number().nullable(), count: z.number().int() })
            .meta({ description: 'Over all reviews of the active services' }),
        distanceKm: z
            .number()
            .optional()
            .meta({ example: 2.4, description: 'Straight-line distance; present when the search has `near`' }),
    })
    .meta({ id: 'Provider' });

export const PROVIDER_SORTS = ['name', 'distance'] as const;
export type ProviderSort = (typeof PROVIDER_SORTS)[number];

/** Location filters shared by the provider and service catalogs. */
export const locationQuery = {
    city: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .optional()
        .meta({ description: 'City, case-insensitive (see /providers/cities)' }),
    area: z.string().trim().min(1).max(80).optional().meta({ description: 'Area or district, case-insensitive' }),
    near: zNear.optional(),
    radiusKm: zRadiusKm,
};

export const ListProvidersQuery = z
    .object({
        q: z
            .string()
            .trim()
            .min(1)
            .max(100)
            .optional()
            .meta({ description: 'Case-insensitive search in the business and account name' }),
        category: z
            .string()
            .trim()
            .max(60)
            .optional()
            .meta({ description: 'Providers offering a service in this category (slug)' }),
        ...locationQuery,
        sort: z.enum(PROVIDER_SORTS).default('name').meta({ description: '`distance` requires `near`' }),
        ...offsetQuery,
    })
    .refine((q) => q.sort !== 'distance' || q.near !== undefined, {
        message: 'sort=distance needs near=latitude,longitude',
        path: ['sort'],
    });
