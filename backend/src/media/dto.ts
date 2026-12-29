import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client';
import { mediaUrl } from './storage';

export const ImageSchema = z
    .object({
        id: z.uuid(),
        url: z.url().meta({ description: 'Full size WebP (at most 1600 px on the long side)' }),
        thumbUrl: z.url().meta({ description: 'WebP thumbnail, 480 × 360 crop' }),
        width: z.number().int(),
        height: z.number().int(),
    })
    .meta({ id: 'Image' });

export const AvatarSchema = z
    .object({
        url: z.url().meta({ description: '512 × 512 WebP' }),
        thumbUrl: z.url().meta({ description: '128 × 128 WebP' }),
    })
    .meta({ id: 'Avatar' });

export const imageSelect = {
    id: true,
    key: true,
    thumbKey: true,
    width: true,
    height: true,
} satisfies Prisma.MediaSelect;

/** Display order of a service's images: the first one is the cover. */
export const imageOrder = [
    { position: 'asc' },
    { createdAt: 'asc' },
    { id: 'asc' },
] satisfies Prisma.MediaOrderByWithRelationInput[];

export function toImageDto(m: Prisma.MediaGetPayload<{ select: typeof imageSelect }>): z.infer<typeof ImageSchema> {
    return { id: m.id, url: mediaUrl(m.key), thumbUrl: mediaUrl(m.thumbKey), width: m.width, height: m.height };
}

export const avatarSelect = { key: true, thumbKey: true } satisfies Prisma.MediaSelect;

/** Include for any user row that becomes a DTO with an avatar. */
export const withAvatar = { avatar: { select: avatarSelect } } satisfies Prisma.UserInclude;

export function toAvatarDto(
    m: Prisma.MediaGetPayload<{ select: typeof avatarSelect }> | null,
): z.infer<typeof AvatarSchema> | null {
    return m ? { url: mediaUrl(m.key), thumbUrl: mediaUrl(m.thumbKey) } : null;
}
