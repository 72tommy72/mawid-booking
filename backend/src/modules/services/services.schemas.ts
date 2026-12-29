import { z } from 'zod';
import { offsetQuery } from '../../core/pagination';
import { zBoolQuery, zId, zMoney } from '../../core/schemas';
import { CategoryRefSchema } from '../categories/categories.service';
import { AvatarSchema, ImageSchema } from '../../media/dto';
import { locationQuery } from '../providers/providers.schemas';

export const ServiceSchema = z
    .object({
        id: z.uuid(),
        name: z.string(),
        nameAr: z.string().nullable().meta({ description: 'The same name in Arabic; null when not written' }),
        description: z.string().nullable(),
        descriptionAr: z.string().nullable(),
        durationMin: z.number().int(),
        bufferMin: z.number().int().meta({ description: 'Minutes blocked after each appointment' }),
        price: z.number(),
        currency: z.string().length(3),
        autoConfirm: z.boolean().meta({ description: 'Bookings are confirmed immediately (no provider approval)' }),
        cancellationCutoffHours: z
            .number()
            .int()
            .meta({ description: 'Customers may cancel until this many hours before the start' }),
        isActive: z.boolean(),
        suspended: z
            .boolean()
            .meta({ description: 'Unpublished after a report; only an administrator can publish it again' }),
        requiresPrepayment: z
            .boolean()
            .meta({ description: 'Customers pay when booking; the slot is held for a few minutes meanwhile' }),
        category: CategoryRefSchema.nullable(),
        images: z.array(ImageSchema).meta({ description: 'Photos in display order; the first is the cover' }),
        rating: z
            .object({
                average: z.number().nullable().meta({ example: 4.67, description: 'null without reviews' }),
                count: z.number().int(),
            })
            .meta({ description: 'From reviews of completed bookings' }),
        provider: z.object({
            id: z.uuid(),
            name: z.string(),
            nameAr: z.string().nullable().meta({ description: 'The provider account name in Arabic' }),
            timezone: z.string(),
            businessName: z.string(),
            businessNameAr: z.string().nullable(),
            city: z.string().nullable(),
            cityAr: z.string().nullable(),
            area: z.string().nullable(),
            areaAr: z.string().nullable(),
            avatar: AvatarSchema.nullable(),
            distanceKm: z
                .number()
                .optional()
                .meta({ example: 2.4, description: 'Straight-line distance; present when the search has `near`' }),
        }),
        createdAt: z.iso.datetime(),
    })
    .meta({ id: 'Service' });

export const CreateServiceBody = z.object({
    name: z.string().trim().min(2).max(120),
    nameAr: z.string().trim().max(120).optional().meta({ description: 'The same name in Arabic' }),
    description: z.string().trim().max(2000).optional(),
    descriptionAr: z.string().trim().max(2000).optional(),
    durationMin: z.number().int().min(5).max(480),
    bufferMin: z.number().int().min(0).max(240).default(0),
    price: zMoney,
    currency: z
        .string()
        .regex(/^[A-Z]{3}$/)
        .default('EGP'),
    autoConfirm: z.boolean().default(false),
    cancellationCutoffHours: z.number().int().min(0).max(720).default(24),
    requiresPrepayment: z.boolean().default(false),
    categoryId: zId.optional(),
});
export const UpdateServiceBody = z
    .object({
        name: z.string().trim().min(2).max(120),
        nameAr: z.string().trim().max(120).nullable(),
        description: z.string().trim().max(2000).nullable(),
        descriptionAr: z.string().trim().max(2000).nullable(),
        durationMin: z.number().int().min(5).max(480),
        bufferMin: z.number().int().min(0).max(240),
        price: zMoney,
        currency: z.string().regex(/^[A-Z]{3}$/),
        autoConfirm: z.boolean(),
        cancellationCutoffHours: z.number().int().min(0).max(720),
        requiresPrepayment: z.boolean(),
        categoryId: zId.nullable().meta({ description: 'null removes the category' }),
        isActive: z.boolean().meta({ description: 'true restores an archived service' }),
    })
    .partial()
    .refine((b) => Object.keys(b).length > 0, 'Provide at least one field');

export const SERVICE_SORTS = ['newest', 'price', '-price', 'name', 'rating', 'distance'] as const;
export type ServiceSort = (typeof SERVICE_SORTS)[number];

export const ListServicesQuery = z
    .object({
        q: z.string().trim().min(1).max(100).optional().meta({
            description:
                'Search in the service name, its description and the provider (business) name, in Arabic or English; ' +
                'Arabic matches regardless of hamza, taa marbuta, yaa, diacritics or digit style',
        }),
        providerId: zId.optional(),
        minPrice: z.coerce.number().nonnegative().optional(),
        maxPrice: z.coerce.number().nonnegative().optional(),
        minRating: z.coerce.number().min(1).max(5).optional().meta({ description: 'Average rating at least this' }),
        maxDuration: z.coerce.number().int().min(5).max(480).optional().meta({ description: 'Minutes' }),
        category: z.string().trim().max(60).optional().meta({ description: 'Category slug, e.g. `barber`' }),
        instantConfirmation: zBoolQuery.optional().meta({ description: 'true: only services confirmed immediately' }),
        prepaid: zBoolQuery
            .optional()
            .meta({ description: 'true: only pay-when-booking services; false: none of them' }),
        ...locationQuery,
        sort: z.enum(SERVICE_SORTS).default('newest').meta({
            description: '`rating`: best rated first, unrated last. `distance`: closest providers first (needs `near`)',
        }),
        ...offsetQuery,
    })
    .refine((q) => q.sort !== 'distance' || q.near !== undefined, {
        message: 'sort=distance needs near=latitude,longitude',
        path: ['sort'],
    })
    .refine((q) => q.minPrice === undefined || q.maxPrice === undefined || q.minPrice <= q.maxPrice, {
        message: 'minPrice must not exceed maxPrice',
        path: ['minPrice'],
    });

export const OwnServicesQuery = z.object({
    includeArchived: z
        .enum(['true', 'false'])
        .default('true')
        .transform((v) => v === 'true'),
    ...offsetQuery,
});
