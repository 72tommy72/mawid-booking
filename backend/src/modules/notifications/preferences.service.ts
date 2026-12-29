import { z } from 'zod';
import { UnprocessableError } from '../../core/errors';
import { prisma } from '../../core/prisma';
import { withTransaction } from '../../core/tx';
import type { Actor } from '../../core/types';
import { NotificationCategory, DevicePlatform } from '../../generated/prisma/enums';
import { clock } from '../../core/clock';
import { NotFoundError } from '../../core/errors';
import { pushSender } from '../../messaging/push';
import { textSender } from '../../messaging/sms';
import { DEFAULT_CHANNELS } from './delivery';

/**
 * Notification channels per category (booking updates, reminders, activity) and the devices
 * that receive push notifications. The in-app feed always gets everything.
 */

const CATEGORIES = Object.values(NotificationCategory);

const ChannelsSchema = z.object({
    email: z.boolean(),
    push: z.boolean(),
    sms: z.boolean(),
    whatsapp: z.boolean(),
});

export const NotificationPreferencesSchema = z
    .object({
        available: ChannelsSchema.meta({
            description:
                'Channels you can use now: SMS and WhatsApp need a confirmed phone number and the server enabling them',
        }),
        categories: z.array(ChannelsSchema.extend({ category: z.enum(NotificationCategory) })),
    })
    .meta({ id: 'NotificationPreferences' });

export const UpdatePreferencesBody = z.object({
    categories: z
        .array(ChannelsSchema.partial().extend({ category: z.enum(NotificationCategory) }))
        .min(1)
        .max(CATEGORIES.length),
});

async function available(userId: string) {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { phoneVerifiedAt: true } });
    const texts = textSender().channels;
    const phone = user.phoneVerifiedAt !== null;
    return {
        email: true,
        push: pushSender().name !== 'none',
        sms: phone && texts.has('sms'),
        whatsapp: phone && texts.has('whatsapp'),
    };
}

export async function getPreferences(actor: Actor) {
    const rows = await prisma.notificationPreference.findMany({ where: { userId: actor.id } });
    const byCategory = new Map(rows.map((r) => [r.category, r]));
    return {
        available: await available(actor.id),
        categories: CATEGORIES.map((category) => {
            const r = byCategory.get(category) ?? DEFAULT_CHANNELS;
            return { category, email: r.email, push: r.push, sms: r.sms, whatsapp: r.whatsapp };
        }),
    };
}

export async function updatePreferences(
    actor: Actor,
    input: { categories: (Partial<typeof DEFAULT_CHANNELS> & { category: NotificationCategory })[] },
) {
    const can = await available(actor.id);
    for (const c of input.categories) {
        for (const channel of ['sms', 'whatsapp'] as const) {
            if (c[channel] && !can[channel]) {
                const phone = await prisma.user.findUniqueOrThrow({
                    where: { id: actor.id },
                    select: { phoneVerifiedAt: true },
                });
                throw phone.phoneVerifiedAt
                    ? new UnprocessableError(
                          `${channel.toUpperCase()} is not available on this server`,
                          'CHANNEL_UNAVAILABLE',
                      )
                    : new UnprocessableError('Confirm your phone number first', 'PHONE_NOT_VERIFIED');
            }
        }
    }
    await withTransaction(async (tx) => {
        for (const { category, ...channels } of input.categories) {
            await tx.notificationPreference.upsert({
                where: { userId_category: { userId: actor.id, category } },
                create: { userId: actor.id, category, ...DEFAULT_CHANNELS, ...channels },
                update: channels,
            });
        }
    });
    return getPreferences(actor);
}

// ---- push devices ---------------------------------------------------------------------------------

export const RegisterDeviceBody = z.object({
    token: z.string().trim().min(20).max(512).meta({ description: 'Firebase Cloud Messaging registration token' }),
    platform: z.enum(DevicePlatform),
});

export const DeviceSchema = z
    .object({
        id: z.uuid(),
        platform: z.enum(DevicePlatform),
        createdAt: z.iso.datetime(),
        lastSeenAt: z.iso.datetime(),
    })
    .meta({ id: 'Device' });

const toDeviceDto = (d: { id: string; platform: DevicePlatform; createdAt: Date; lastSeenAt: Date }) => ({
    id: d.id,
    platform: d.platform,
    createdAt: d.createdAt.toISOString(),
    lastSeenAt: d.lastSeenAt.toISOString(),
});

/** A token belongs to one device: registering it again (even from another account) moves it here. */
export async function registerDevice(actor: Actor, input: { token: string; platform: DevicePlatform }) {
    const now = clock.now();
    const device = await prisma.deviceToken.upsert({
        where: { token: input.token },
        create: { userId: actor.id, token: input.token, platform: input.platform, createdAt: now, lastSeenAt: now },
        update: { userId: actor.id, platform: input.platform, lastSeenAt: now },
    });
    return toDeviceDto(device);
}

export async function listDevices(actor: Actor) {
    const rows = await prisma.deviceToken.findMany({
        where: { userId: actor.id },
        orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }],
    });
    return rows.map(toDeviceDto);
}

export async function removeDevice(actor: Actor, id: string) {
    const { count } = await prisma.deviceToken.deleteMany({ where: { id, userId: actor.id } });
    if (count === 0) throw new NotFoundError('Device');
}
