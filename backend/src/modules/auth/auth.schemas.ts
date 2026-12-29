import { z } from 'zod';
import { zLocale } from '../../i18n/locale';
import { PublicUserSchema } from '../users/users.dto';

/**
 * The reserved `.invalid` top-level domain (RFC 2606) never has mailboxes; deleted accounts get
 * placeholder addresses there, so nobody may register or switch to one.
 */
export const zEmail = z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email().max(254))
    .refine((e) => !e.endsWith('.invalid'), 'This email domain cannot be used')
    .meta({ example: 'sara@example.com' });

/** NIST 800-63B style: length over composition. 72 bytes is bcrypt's input limit. */
export const zPassword = z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .refine((p) => Buffer.byteLength(p, 'utf8') <= 72, 'Password must be at most 72 bytes')
    .meta({ example: 'correct horse battery' });

export const zName = z.string().trim().min(2).max(100).meta({ example: 'Sara Ahmed' });

export const RegisterBody = z.object({
    name: zName,
    email: zEmail,
    password: zPassword,
    locale: zLocale.optional().meta({ description: 'Default: from the Accept-Language header, else en' }),
});
export const LoginBody = z.object({ email: zEmail, password: z.string().min(1).max(200) });
export const TokenBody = z.object({ token: z.string().min(20).max(200) });
export const EmailBody = z.object({ email: zEmail });
export const ResetPasswordBody = z.object({ token: z.string().min(20).max(200), password: zPassword });
export const ChangePasswordBody = z.object({ currentPassword: z.string().min(1).max(200), newPassword: zPassword });
/** Non-browser clients may send the refresh token in the body instead of the cookie. */
export const RefreshBody = z.object({ refreshToken: z.string().min(20).max(200).optional() });

export const MessageSchema = z.object({ message: z.string() }).meta({ id: 'Message' });

export const SessionSchema = z
    .object({
        accessToken: z.string(),
        tokenType: z.literal('Bearer'),
        expiresIn: z.number().meta({ description: 'Access token lifetime in seconds' }),
        user: PublicUserSchema,
    })
    .meta({ id: 'Session' });

export const TwoFactorChallengeSchema = z
    .object({
        twoFactorRequired: z.literal(true),
        challengeToken: z.string().meta({ description: 'Send it with the code to POST /auth/login/2fa' }),
        expiresIn: z.number().meta({ description: 'Seconds left to enter the code' }),
        methods: z.array(z.enum(['totp', 'recovery_code'])),
    })
    .meta({ id: 'TwoFactorChallenge' });
