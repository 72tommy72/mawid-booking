import { z } from 'zod';
import type { Prisma, User } from '../../generated/prisma/client';
import { zLocale } from '../../i18n/locale';
import { AvatarSchema, type avatarSelect, toAvatarDto } from '../../media/dto';

export const PublicUserSchema = z
    .object({
        id: z.uuid(),
        name: z.string(),
        email: z.email(),
        role: z.enum(['CUSTOMER', 'PROVIDER', 'ADMIN']),
        phone: z.string().nullable(),
        phoneVerified: z.boolean().meta({ description: 'Confirmed by an SMS code (needed for SMS and WhatsApp)' }),
        timezone: z.string().meta({ example: 'Africa/Cairo' }),
        locale: zLocale,
        emailVerified: z.boolean(),
        twoFactorEnabled: z.boolean(),
        googleLinked: z.boolean().meta({ description: 'Can sign in with Google' }),
        avatar: AvatarSchema.nullable(),
        createdAt: z.iso.datetime(),
    })
    .meta({ id: 'User' });

export type PublicUser = z.infer<typeof PublicUserSchema>;

/** The only shape in which a user leaves the API: never the hash or internal flags. */
export function toPublicUser(
    u: Pick<
        User,
        | 'id'
        | 'name'
        | 'email'
        | 'role'
        | 'phone'
        | 'phoneVerifiedAt'
        | 'timezone'
        | 'locale'
        | 'emailVerifiedAt'
        | 'twoFactorEnabledAt'
        | 'googleSubject'
        | 'createdAt'
    > & {
        avatar: Prisma.MediaGetPayload<{ select: typeof avatarSelect }> | null;
    },
): PublicUser {
    return {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        phone: u.phone,
        phoneVerified: u.phoneVerifiedAt !== null,
        timezone: u.timezone,
        locale: u.locale,
        emailVerified: u.emailVerifiedAt !== null,
        twoFactorEnabled: u.twoFactorEnabledAt !== null,
        googleLinked: u.googleSubject !== null,
        avatar: toAvatarDto(u.avatar),
        createdAt: u.createdAt.toISOString(),
    };
}
