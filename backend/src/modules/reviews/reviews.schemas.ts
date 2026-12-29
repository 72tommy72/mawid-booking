import { z } from 'zod';
import { offsetQuery } from '../../core/pagination';

export const ReviewSchema = z
    .object({
        id: z.uuid(),
        bookingId: z.uuid(),
        serviceId: z.uuid(),
        rating: z.number().int().min(1).max(5),
        comment: z.string().nullable(),
        author: z.object({ id: z.uuid(), name: z.string() }),
        reply: z
            .object({ text: z.string(), repliedAt: z.iso.datetime() })
            .nullable()
            .meta({ description: "The provider's public answer" }),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
    })
    .meta({ id: 'Review' });

export const CreateReviewBody = z.object({
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().max(1000).optional(),
});
export const UpdateReviewBody = CreateReviewBody.partial().refine(
    (b) => Object.keys(b).length > 0,
    'Provide at least one field',
);
export const ListReviewsQuery = z.object({ ...offsetQuery });

export const ReplyBody = z.object({ text: z.string().trim().min(1).max(1000) });
