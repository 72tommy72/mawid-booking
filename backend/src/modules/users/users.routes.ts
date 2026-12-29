import { z } from 'zod';
import { createRouter } from '../../core/http';
import { prisma } from '../../core/prisma';
import { zPhone } from '../../core/schemas';
import { zLocale } from '../../i18n/locale';
import { withAvatar } from '../../media/dto';
import { uploaded } from '../../media/upload';
import * as media from '../media/media.service';
import { authLimiter } from '../../core/rate-limit';
import * as account from './account.service';
import { ChangeEmailBody, DataExportSchema, DeleteAccountBody, EmailChangeRequestedSchema } from './account.service';
import { zTimezone } from '../../core/time';
import { PublicUserSchema, toPublicUser } from './users.dto';
import * as twoFactor from '../auth/two-factor.service';
import {
    EnableTwoFactorBody,
    PasswordAndCodeBody,
    PasswordBody,
    RecoveryCodesSchema,
    TwoFactorSetupSchema,
    TwoFactorStatusSchema,
} from '../auth/two-factor.service';
import * as sessions from '../auth/sessions.service';
import * as auth from '../auth/auth.service';
import * as phone from './phone.service';
import { ConfirmPhoneBody, PhoneVerificationStartedSchema, StartPhoneVerificationBody } from './phone.service';
import * as prefs from '../notifications/preferences.service';
import {
    DeviceSchema,
    NotificationPreferencesSchema,
    RegisterDeviceBody,
    UpdatePreferencesBody,
} from '../notifications/preferences.service';
import { idParams } from '../../core/schemas';
import { SessionInfoSchema } from '../auth/sessions.service';

const r = createRouter('/api/v1/me', ['Me']);

r.get('/', {
    summary: 'The signed-in user',
    auth: 'required',
    response: PublicUserSchema,
    handler: async ({ user }) =>
        toPublicUser(await prisma.user.findUniqueOrThrow({ where: { id: user.id }, include: withAvatar })),
});

const UpdateMeBody = z
    .object({
        name: z.string().trim().min(2).max(100),
        phone: zPhone.nullable(),
        timezone: zTimezone,
        locale: zLocale,
    })
    .partial()
    .refine((b) => Object.keys(b).length > 0, 'Provide at least one field');

r.patch('/', {
    summary: 'Update your profile',
    description:
        'Name, phone, time zone and language (of emails and notifications). Providers: working hours are interpreted in this time zone, so changing it ' +
        'moves your future availability (existing bookings keep their instants). ' +
        'Email and password have their own flows (verification, /auth/password/change).',
    auth: 'required',
    request: { body: UpdateMeBody },
    response: PublicUserSchema,
    handler: async ({ user, body }) => {
        const current = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { phone: true } });
        // a new number must be confirmed again before it receives text messages
        const phoneChanged = body.phone !== undefined && body.phone !== current.phone;
        return toPublicUser(
            await prisma.user.update({
                where: { id: user.id },
                data: { ...body, ...(phoneChanged ? { phoneVerifiedAt: null } : {}) },
                include: withAvatar,
            }),
        );
    },
});

r.put('/avatar', {
    summary: 'Set or replace your profile picture',
    description:
        'multipart/form-data with the image in `file` (JPEG, PNG or WebP, at most MEDIA_MAX_UPLOAD_MB, default 5 MB). ' +
        'It is cropped to a square, stored as WebP (512 px and a 128 px thumbnail) without its metadata (EXIF, GPS).',
    auth: 'required',
    upload: { field: 'file', description: 'JPEG, PNG or WebP image' },
    response: PublicUserSchema,
    handler: ({ user, file }) => media.setAvatar(user.id, uploaded(file)),
});

r.delete('/avatar', {
    summary: 'Remove your profile picture',
    auth: 'required',
    status: 204,
    handler: ({ user }) => media.removeAvatar(user.id),
});

r.post('/email', {
    middleware: [authLimiter],
    summary: 'Change your email address',
    description:
        'Needs your password. A confirmation link goes to the new address (valid 24 hours); the change happens when ' +
        'it is opened (POST /auth/email-change/confirm). The answer is the same whether or not the address is ' +
        'already registered.',
    auth: 'required',
    request: { body: ChangeEmailBody },
    status: 202,
    response: EmailChangeRequestedSchema,
    errors: [422, 429],
    handler: ({ user, body }) => account.requestEmailChange(user.id, body),
});

r.get('/export', {
    summary: 'Download everything stored about you (JSON)',
    description:
        'Account, business profile, bookings, reviews, payments, notifications, applications, signed-in sessions, ' +
        'images, favorite providers, waiting lists and reports you filed.',
    auth: 'required',
    response: DataExportSchema,
    handler: async ({ user, res }) => {
        res.setHeader('Content-Disposition', 'attachment; filename="my-booking-data.json"');
        return account.exportData(user.id);
    },
});

r.post('/delete', {
    middleware: [authLimiter],
    summary: 'Delete your account',
    description:
        'Needs your password. Upcoming bookings are cancelled (paid ones refunded, providers notified), personal data ' +
        'is erased and every session ends. Past bookings, payments and reviews stay for the other party, shown as ' +
        '"Deleted user". Refused (409) for a provider with upcoming appointments, or while a booking can no longer ' +
        'be cancelled; administrators are removed by another administrator (403).',
    auth: 'required',
    request: { body: DeleteAccountBody },
    status: 204,
    errors: [409, 429],
    handler: ({ user, body }) => account.deleteAccount(user, body),
});

// ---- two-factor authentication ------------------------------------------------------------------

r.get('/2fa', {
    summary: 'Two-factor authentication status',
    auth: 'required',
    response: TwoFactorStatusSchema,
    handler: ({ user }) => twoFactor.status(user),
});

r.post('/2fa/setup', {
    middleware: [authLimiter],
    summary: 'Start setting up two-factor authentication',
    description:
        'Needs your password. Returns a new secret and its otpauth:// URI: show the URI as a QR code for the ' +
        'authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…), then confirm with ' +
        'POST /me/2fa/enable. Starting again replaces an unconfirmed secret.',
    auth: 'required',
    request: { body: PasswordBody },
    response: TwoFactorSetupSchema,
    errors: [409, 429],
    handler: ({ user, body }) => twoFactor.startSetup(user, body),
});

r.post('/2fa/enable', {
    middleware: [authLimiter],
    summary: 'Turn two-factor authentication on with a code from the app',
    description: 'Returns 10 recovery codes, shown only this once. Your other sessions are signed out; this one stays.',
    auth: 'required',
    request: { body: EnableTwoFactorBody },
    response: RecoveryCodesSchema,
    errors: [409, 429],
    handler: ({ user, body }) => twoFactor.enable(user, body),
});

r.post('/2fa/disable', {
    middleware: [authLimiter],
    summary: 'Turn two-factor authentication off',
    description:
        'Needs your password and a current code (or a recovery code). Administrators cannot turn it off when it is ' +
        'required (403 TWO_FACTOR_REQUIRED).',
    auth: 'required',
    request: { body: PasswordAndCodeBody },
    status: 204,
    errors: [401, 409, 429],
    handler: ({ user, body }) => twoFactor.disable(user, body),
});

r.post('/2fa/recovery-codes', {
    middleware: [authLimiter],
    summary: 'Replace your recovery codes',
    description: 'Needs your password and a current code. Every previous recovery code stops working.',
    auth: 'required',
    request: { body: PasswordAndCodeBody },
    response: RecoveryCodesSchema,
    errors: [401, 409, 429],
    handler: ({ user, body }) => twoFactor.regenerateRecoveryCodes(user, body),
});

// ---- sessions ---------------------------------------------------------------------------------------

r.get('/sessions', {
    summary: 'Where you are signed in',
    description: 'One entry per sign-in (device or browser), newest activity first; `current` marks this one.',
    auth: 'required',
    response: z.array(SessionInfoSchema),
    handler: ({ user }) => sessions.listSessions(user),
});

r.delete('/sessions/:id', {
    summary: 'Sign one session out',
    description: 'Its refresh token stops working at once; an access token it already holds lapses within minutes.',
    auth: 'required',
    request: { params: z.object({ id: z.uuid() }) },
    status: 204,
    handler: ({ user, params }) => sessions.revokeSession(user, params.id),
});

// ---- phone number -----------------------------------------------------------------------------------

r.post('/phone/verification', {
    middleware: [authLimiter],
    summary: 'Send a code by SMS to confirm your phone number',
    description:
        'To the given number, or the one on your profile. Local numbers get the default country code ' +
        '(01001234567 → +201001234567). The code is valid 10 minutes; one code a minute, 5 an hour (429). ' +
        '422 SMS_UNAVAILABLE when the server sends no SMS.',
    auth: 'required',
    request: { body: StartPhoneVerificationBody },
    status: 202,
    response: PhoneVerificationStartedSchema,
    errors: [409, 422, 429],
    handler: ({ user, body }) => phone.startVerification(user, body),
});

r.post('/phone/verify', {
    middleware: [authLimiter],
    summary: 'Confirm your phone number with the code',
    description: 'The number becomes your profile phone, confirmed. 5 wrong codes end the code (422 CODE_EXPIRED).',
    auth: 'required',
    request: { body: ConfirmPhoneBody },
    response: PublicUserSchema,
    errors: [422, 429],
    handler: ({ user, body }) => phone.confirmVerification(user, body),
});

// ---- notification channels and devices -------------------------------------------------------------

r.get('/notification-preferences', {
    summary: 'Your notification channels per category',
    description:
        'Categories: BOOKING_UPDATES, REMINDERS, ACTIVITY (review replies, waiting lists, reports). Default: email and ' +
        'push on, SMS and WhatsApp off. The in-app feed always gets everything; security emails are always sent.',
    auth: 'required',
    response: NotificationPreferencesSchema,
    handler: ({ user }) => prefs.getPreferences(user),
});

r.put('/notification-preferences', {
    summary: 'Choose your notification channels',
    description:
        'Send only the categories and channels you change. SMS and WhatsApp need a confirmed phone number ' +
        '(422 PHONE_NOT_VERIFIED) and a server that sends them (422 CHANNEL_UNAVAILABLE).',
    auth: 'required',
    request: { body: UpdatePreferencesBody },
    response: NotificationPreferencesSchema,
    errors: [422],
    handler: ({ user, body }) => prefs.updatePreferences(user, body),
});

r.post('/devices', {
    summary: 'Register this device for push notifications',
    description:
        'The Firebase Cloud Messaging registration token of the app or browser. Registering a known token updates ' +
        'it (and moves it to you if another account had it). Remove it when signing out.',
    auth: 'required',
    request: { body: RegisterDeviceBody },
    response: DeviceSchema,
    handler: ({ user, body }) => prefs.registerDevice(user, body),
});

r.get('/devices', {
    summary: 'Devices that receive your push notifications',
    auth: 'required',
    response: z.array(DeviceSchema),
    handler: ({ user }) => prefs.listDevices(user),
});

r.delete('/devices/:id', {
    summary: 'Stop push notifications to a device',
    auth: 'required',
    request: { params: idParams },
    status: 204,
    handler: ({ user, params }) => prefs.removeDevice(user, params.id),
});

// ---- Google -----------------------------------------------------------------------------------------

r.post('/google', {
    middleware: [authLimiter],
    summary: 'Link your Google account',
    description:
        'Needs your password; you are emailed. Afterwards you can sign in with Google too. 409 GOOGLE_ACCOUNT_IN_USE ' +
        'if it is linked elsewhere. A password reset unlinks it.',
    auth: 'required',
    request: { body: z.object({ idToken: z.string().min(100).max(4096), password: z.string().min(1).max(200) }) },
    response: PublicUserSchema,
    errors: [401, 409, 422, 429],
    handler: ({ user, body }) => auth.linkGoogle(user.id, body),
});

r.delete('/google', {
    middleware: [authLimiter],
    summary: 'Unlink your Google account',
    description: 'Needs your password (an account created with Google has none: set one with "forgot password" first).',
    auth: 'required',
    request: { body: z.object({ password: z.string().min(1).max(200) }) },
    status: 204,
    errors: [409, 429],
    handler: ({ user, body }) => auth.unlinkGoogle(user.id, body.password),
});

export default r.router;
