import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { clearTwoFactor } from '../auth/two-factor.service';
import { deactivateAllStaff } from '../staff/staff.service';
import { audit } from '../../core/audit';
import { clock } from '../../core/clock';
import { BadRequestError, ConflictError, ForbiddenError, UnprocessableError } from '../../core/errors';
import { toAmount } from '../../core/money';
import { prisma } from '../../core/prisma';
import { withTransaction } from '../../core/tx';
import type { Actor } from '../../core/types';
import { deliver } from '../../email/mailer';
import {
    accountDeletedEmail,
    emailChangedEmail,
    emailChangeEmail,
    emailChangeRequestedEmail,
    emailInUseEmail,
    maskEmail,
} from '../../email/templates';
import { ApplicationStatus, Prisma, Role, TokenPurpose } from '../../generated/prisma/client';
import { enqueue } from '../../jobs/queue';
import { mediaUrl } from '../../media/storage';
import { withAvatar } from '../../media/dto';
import { consumeOneTimeToken, createOneTimeToken } from '../auth/auth.service';
import { zEmail } from '../auth/auth.schemas';
import { ACTIVE_BOOKING_STATUSES, assertTransition } from '../bookings/booking.state';
import { bookingFacts, bookingInclude } from '../bookings/bookings.dto';
import { runCommand } from '../bookings/bookings.service';
import { removeMedia } from '../media/media.service';
import { lockAndCountUpcomingProviderBookings } from '../onboarding/onboarding.service';
import { toPublicUser } from './users.dto';

const EMAIL_CHANGE_TTL_MS = 24 * 60 * 60 * 1000;
export const DELETED_USER_NAME = 'Deleted user';

// ---- schemas ------------------------------------------------------------------------------------

const zCurrentPassword = z.string().min(1).max(200).meta({ description: 'Your current password (re-authentication)' });

export const ChangeEmailBody = z.object({ newEmail: zEmail, password: zCurrentPassword });
export const ConfirmEmailChangeBody = z.object({ token: z.string().min(20).max(200) });
export const DeleteAccountBody = z.object({ password: zCurrentPassword });

export const EmailChangeRequestedSchema = z
    .object({ message: z.string(), pendingEmail: z.string() })
    .meta({ id: 'EmailChangeRequested' });

const Row = z.record(z.string(), z.unknown());
export const DataExportSchema = z
    .object({
        exportedAt: z.iso.datetime(),
        account: Row,
        providerProfile: Row.nullable(),
        sessions: z.array(Row),
        bookingsAsCustomer: z.array(Row),
        bookingsAsProvider: z.array(Row),
        services: z.array(Row),
        reviews: z.array(Row),
        favoriteProviders: z.array(Row),
        waitlist: z.array(Row),
        reports: z.array(Row),
        pushDevices: z.array(Row),
        staff: z.array(Row),
        notificationPreferences: z.array(Row),
        payments: z.array(Row),
        notifications: z.array(Row),
        providerApplications: z.array(Row),
        images: z.array(Row),
    })
    .meta({ id: 'DataExport', description: 'Everything the service stores about you, as JSON' });

// ---- helpers ------------------------------------------------------------------------------------

async function verifyPassword(userId: string, password: string) {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await bcrypt.compare(password, user.passwordHash))) {
        throw new BadRequestError('Password is incorrect', 'INVALID_PASSWORD');
    }
    return user;
}

const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

// ---- email change -------------------------------------------------------------------------------

/**
 * Starts an email change: a confirmation link goes to the new address, and the change happens
 * only when it is opened (proving the address works and belongs to the user). The answer is the
 * same whether or not the address is already registered (no account enumeration); an address that
 * belongs to another account receives a notice instead of a link.
 */
export async function requestEmailChange(userId: string, input: { newEmail: string; password: string }) {
    const user = await verifyPassword(userId, input.password);
    if (input.newEmail === user.email) {
        throw new UnprocessableError('This is already your email address', 'SAME_EMAIL');
    }
    const taken = await prisma.user.findUnique({ where: { email: input.newEmail }, select: { locale: true } });
    if (taken) {
        await deliver(emailInUseEmail(input.newEmail, taken.locale));
    } else {
        const token = await createOneTimeToken(user, TokenPurpose.EMAIL_CHANGE, EMAIL_CHANGE_TTL_MS, input.newEmail);
        await deliver(emailChangeEmail(user, input.newEmail, token));
    }
    // the owner hears about it on the current address either way
    await deliver(emailChangeRequestedEmail(user, input.newEmail));
    return {
        message: 'Check the new address for a confirmation link. The change takes effect when you open it.',
        pendingEmail: input.newEmail,
    };
}

/**
 * Applies the change from the link. Works without being signed in (the link may be opened on
 * another device). Earlier verification and reset links, sent to the old address, stop working;
 * the old address is told about the change.
 */
export async function confirmEmailChange(token: string) {
    try {
        const { before, email } = await withTransaction(async (tx) => {
            const { userId, newEmail } = await consumeOneTimeToken(tx, token, TokenPurpose.EMAIL_CHANGE);
            const before = await tx.user.findUniqueOrThrow({ where: { id: userId } });
            if (!before.isActive || !newEmail) {
                throw new BadRequestError('This link is invalid or has expired', 'INVALID_TOKEN');
            }
            const now = clock.now();
            await tx.user.update({ where: { id: userId }, data: { email: newEmail, emailVerifiedAt: now } });
            await tx.oneTimeToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
            await audit(tx, {
                actorId: userId,
                action: 'user.email_changed',
                targetType: 'User',
                targetId: userId,
                details: { from: maskEmail(before.email), to: maskEmail(newEmail) },
            });
            return { before, email: newEmail };
        });
        await deliver(emailChangedEmail(before, email));
        return { email };
    } catch (e) {
        // registered by someone else after the link was sent
        if (isUniqueViolation(e)) {
            throw new ConflictError('This email address is already registered', 'EMAIL_TAKEN');
        }
        throw e;
    }
}

// ---- account deletion ---------------------------------------------------------------------------

/**
 * Deletes the caller's account: upcoming bookings are cancelled (paid ones refunded, providers
 * notified) and personal data is erased, while the row stays so the other party's history,
 * payments and reviews remain consistent (shown as "Deleted user").
 *
 * Refused when it would break a promise to someone else:
 * - a provider with upcoming appointments must cancel or complete them first;
 * - a customer booking that can no longer be cancelled (inside the provider's cancellation window)
 *   blocks deletion until it is over — deleting must not become a way around that window;
 * - administrators are removed by another administrator.
 */
export async function deleteAccount(actor: Actor, input: { password: string }) {
    if (actor.role === Role.ADMIN) {
        throw new ForbiddenError('Administrator accounts are removed by another administrator', 'ADMIN_SELF_DELETE');
    }
    const user = await verifyPassword(actor.id, input.password);

    await withTransaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${actor.id} FOR UPDATE`;
        const now = clock.now();

        if (user.role === Role.PROVIDER) {
            const upcomingBookings = await lockAndCountUpcomingProviderBookings(tx, actor.id);
            if (upcomingBookings > 0) {
                throw new ConflictError(
                    'You have upcoming appointments; cancel or complete them before deleting your account',
                    'PROVIDER_HAS_UPCOMING_BOOKINGS',
                    { upcomingBookings },
                );
            }
        }

        const upcoming = await tx.booking.findMany({
            where: { customerId: actor.id, status: { in: ACTIVE_BOOKING_STATUSES }, startAt: { gt: now } },
            include: bookingInclude,
            orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
        });
        const stuck = upcoming.filter((b) => {
            try {
                assertTransition('cancel', bookingFacts(b), 'customer', now);
                return false;
            } catch {
                return true;
            }
        });
        if (stuck.length) {
            throw new ConflictError(
                'Some upcoming bookings can no longer be cancelled; you can delete your account once they are over',
                'BOOKINGS_CANNOT_BE_CANCELLED',
                { bookings: stuck.map((b) => ({ id: b.id, startAt: b.startAt.toISOString() })) },
            );
        }
        for (const b of upcoming) {
            await runCommand(actor, b.id, 'cancel', 'The customer deleted their account', tx);
        }

        // provider side: out of the catalog, schedule and business profile gone
        const { count: archivedServices } = await tx.service.updateMany({
            where: { providerId: actor.id, isActive: true },
            data: { isActive: false },
        });
        await tx.coupon.updateMany({ where: { providerId: actor.id }, data: { isActive: false } });
        await deactivateAllStaff(tx, actor.id);
        await tx.workingHours.deleteMany({ where: { providerId: actor.id } });
        await tx.timeOff.deleteMany({ where: { providerId: actor.id } });
        await tx.providerProfile.deleteMany({ where: { userId: actor.id } });
        await tx.providerApplication.updateMany({
            where: { userId: actor.id, status: ApplicationStatus.PENDING },
            data: {
                status: ApplicationStatus.REJECTED,
                reviewedAt: now,
                decisionReason: 'Withdrawn: the account was deleted',
            },
        });
        // what the applicant wrote about themselves goes too; the decisions stay for the audit trail
        await tx.providerApplication.updateMany({
            where: { userId: actor.id },
            data: { businessName: DELETED_USER_NAME, message: null },
        });

        // images (avatar, service photos), sessions, links, notifications
        const images = await tx.media.findMany({ where: { ownerId: actor.id }, select: { id: true } });
        await tx.user.update({ where: { id: actor.id }, data: { avatarId: null } });
        await removeMedia(
            tx,
            images.map((m) => m.id),
        );
        await tx.refreshToken.deleteMany({ where: { userId: actor.id } });
        await tx.oneTimeToken.deleteMany({ where: { userId: actor.id } });
        await clearTwoFactor(tx, actor.id);
        await tx.notification.deleteMany({ where: { userId: actor.id } });
        await tx.favorite.deleteMany({ where: { OR: [{ userId: actor.id }, { providerId: actor.id }] } });
        await tx.waitlistEntry.deleteMany({ where: { customerId: actor.id } });
        await tx.calendarFeed.deleteMany({ where: { providerId: actor.id } });
        await tx.deviceToken.deleteMany({ where: { userId: actor.id } });
        await tx.phoneVerification.deleteMany({ where: { userId: actor.id } });
        await tx.notificationPreference.deleteMany({ where: { userId: actor.id } });
        await tx.idempotencyKey.deleteMany({ where: { userId: actor.id } });

        // the goodbye goes to the real address, which is erased right after
        await enqueue(tx, 'email.send', accountDeletedEmail(user));
        await tx.user.update({
            where: { id: actor.id },
            data: {
                name: DELETED_USER_NAME,
                email: `deleted-${actor.id}@deleted.invalid`,
                // a hash of random bytes nobody knows: the account can never sign in again
                passwordHash: await bcrypt.hash(randomBytes(32).toString('hex'), 4),
                phone: null,
                phoneVerifiedAt: null,
                googleSubject: null,
                emailVerifiedAt: null,
                isActive: false,
                deletedAt: now,
            },
        });
        await audit(tx, {
            actorId: actor.id,
            action: 'user.deleted',
            targetType: 'User',
            targetId: actor.id,
            details: {
                role: user.role,
                cancelledBookings: upcoming.length,
                archivedServices,
                removedImages: images.length,
            },
        });
    });
}

// ---- data export --------------------------------------------------------------------------------

const iso = (d: Date | null) => d?.toISOString() ?? null;

/** Everything stored about the caller, in one JSON document (right of access / portability). */
export async function exportData(userId: string) {
    const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        include: { ...withAvatar, providerProfile: true },
    });
    const [
        asCustomer,
        asProvider,
        services,
        reviews,
        payments,
        notifications,
        applications,
        sessions,
        images,
        favorites,
        waitlist,
        reports,
        devices,
        preferences,
        staff,
    ] = await Promise.all([
        prisma.booking.findMany({
            where: { customerId: userId },
            include: {
                service: { select: { id: true, name: true } },
                provider: { select: { id: true, name: true } },
            },
            orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
        }),
        prisma.booking.findMany({
            where: { providerId: userId },
            include: {
                service: { select: { id: true, name: true } },
                customer: { select: { id: true, name: true } },
            },
            orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
        }),
        prisma.service.findMany({ where: { providerId: userId }, orderBy: [{ createdAt: 'asc' }] }),
        prisma.review.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }] }),
        prisma.payment.findMany({
            where: { booking: { customerId: userId } },
            include: { refunds: true },
            orderBy: [{ createdAt: 'asc' }],
        }),
        prisma.notification.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }] }),
        prisma.providerApplication.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }] }),
        prisma.refreshToken.findMany({
            where: { userId, revokedAt: null, expiresAt: { gt: clock.now() } },
            orderBy: [{ createdAt: 'asc' }],
        }),
        prisma.media.findMany({ where: { ownerId: userId }, orderBy: [{ createdAt: 'asc' }] }),
        prisma.favorite.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }] }),
        prisma.waitlistEntry.findMany({ where: { customerId: userId }, orderBy: [{ createdAt: 'asc' }] }),
        prisma.report.findMany({ where: { reporterId: userId }, orderBy: [{ createdAt: 'asc' }] }),
        prisma.deviceToken.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }] }),
        prisma.notificationPreference.findMany({ where: { userId } }),
        prisma.staffMember.findMany({
            where: { providerId: userId },
            include: { services: { select: { serviceId: true } } },
            orderBy: [{ createdAt: 'asc' }],
        }),
    ]);

    const booking = (b: (typeof asCustomer)[number] | (typeof asProvider)[number]) => ({
        id: b.id,
        service: b.service,
        startAt: iso(b.startAt),
        endAt: iso(b.endAt),
        status: b.status,
        price: toAmount(b.priceAmount),
        discount: toAmount(b.discountAmount),
        currency: b.currency,
        notes: b.notes,
        cancelReason: b.cancelReason,
        createdAt: iso(b.createdAt),
    });
    const p = user.providerProfile;
    return {
        exportedAt: clock.now().toISOString(),
        account: { ...toPublicUser(user), isActive: user.isActive, updatedAt: iso(user.updatedAt) },
        providerProfile: p
            ? {
                  businessName: p.businessName,
                  bio: p.bio,
                  city: p.city,
                  area: p.area,
                  addressLine: p.addressLine,
                  latitude: p.latitude,
                  longitude: p.longitude,
                  contactPhone: p.contactPhone,
                  updatedAt: iso(p.updatedAt),
              }
            : null,
        // no token material: when and from what each signed-in session started
        sessions: sessions.map((s) => ({
            startedAt: iso(s.createdAt),
            expiresAt: iso(s.expiresAt),
            userAgent: s.userAgent,
        })),
        bookingsAsCustomer: asCustomer.map((b) => ({ ...booking(b), provider: b.provider })),
        bookingsAsProvider: asProvider.map((b) => ({ ...booking(b), customer: b.customer })),
        services: services.map((s) => ({
            id: s.id,
            name: s.name,
            description: s.description,
            durationMin: s.durationMin,
            price: toAmount(s.price),
            currency: s.currency,
            isActive: s.isActive,
            createdAt: iso(s.createdAt),
        })),
        reviews: reviews.map((r) => ({
            id: r.id,
            bookingId: r.bookingId,
            serviceId: r.serviceId,
            rating: r.rating,
            comment: r.comment,
            providerReply: r.reply,
            hiddenByModeration: r.hiddenAt !== null,
            createdAt: iso(r.createdAt),
        })),
        favoriteProviders: favorites.map((f) => ({ providerId: f.providerId, addedAt: iso(f.createdAt) })),
        waitlist: waitlist.map((w) => ({
            serviceId: w.serviceId,
            date: w.date,
            notifiedAt: iso(w.notifiedAt),
            createdAt: iso(w.createdAt),
        })),
        staff: staff.map((m) => ({
            name: m.name,
            title: m.title,
            bio: m.bio,
            isActive: m.isActive,
            serviceIds: m.services.map((s) => s.serviceId),
            createdAt: iso(m.createdAt),
        })),
        // the push token itself is a secret of the device: not exported
        pushDevices: devices.map((d) => ({
            platform: d.platform,
            registeredAt: iso(d.createdAt),
            lastSeenAt: iso(d.lastSeenAt),
        })),
        notificationPreferences: preferences.map((p) => ({
            category: p.category,
            email: p.email,
            push: p.push,
            sms: p.sms,
            whatsapp: p.whatsapp,
        })),
        reports: reports.map((r) => ({
            targetType: r.targetType,
            targetId: r.targetId,
            reason: r.reason,
            details: r.details,
            status: r.status,
            createdAt: iso(r.createdAt),
        })),
        payments: payments.map((pay) => ({
            id: pay.id,
            bookingId: pay.bookingId,
            amount: toAmount(pay.amount),
            currency: pay.currency,
            status: pay.status,
            amountRefunded: toAmount(pay.amountRefunded),
            succeededAt: iso(pay.succeededAt),
            createdAt: iso(pay.createdAt),
            refunds: pay.refunds.map((r) => ({
                amount: toAmount(r.amount),
                status: r.status,
                reason: r.reason,
                createdAt: iso(r.createdAt),
            })),
        })),
        notifications: notifications.map((n) => ({
            type: n.type,
            title: n.title,
            body: n.body,
            readAt: iso(n.readAt),
            createdAt: iso(n.createdAt),
        })),
        providerApplications: applications.map((a) => ({
            businessName: a.businessName,
            message: a.message,
            status: a.status,
            decisionReason: a.decisionReason,
            createdAt: iso(a.createdAt),
        })),
        images: images.map((m) => ({
            kind: m.kind,
            serviceId: m.serviceId,
            url: mediaUrl(m.key),
            createdAt: iso(m.createdAt),
        })),
    };
}
