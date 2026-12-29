import type { Tx } from '../../core/types';
import type { OutgoingEmail } from '../../email/mailer';
import type { NotificationCategory } from '../../generated/prisma/enums';
import { enqueue } from '../../jobs/queue';
import { textSender } from '../../messaging/sms';
import type { NewNotification } from './notifications.service';

/**
 * One message to one user, fanned out to the channels they chose for its category: the in-app
 * feed always, then email, push, SMS and WhatsApp per their preferences (SMS and WhatsApp only to
 * a confirmed phone number). Each channel is a job in the same transaction (outbox).
 */
export interface Delivery {
    category: NotificationCategory;
    /** The in-app notification; its (user, sourceKey) makes the whole delivery happen once. */
    notification: NewNotification;
    email?: OutgoingEmail;
    /** Short text for SMS and WhatsApp; default: the title and body. */
    text?: string;
}

export interface ChannelChoice {
    email: boolean;
    push: boolean;
    sms: boolean;
    whatsapp: boolean;
}

export const DEFAULT_CHANNELS: ChannelChoice = { email: true, push: true, sms: false, whatsapp: false };

const TEXT_LIMIT = 320;

/** Returns how many deliveries were new (the others had already been delivered). */
export async function dispatch(tx: Tx, items: Delivery[]): Promise<number> {
    if (items.length === 0) return 0;
    const userIds = [...new Set(items.map((i) => i.notification.userId))];
    const [prefs, users] = await Promise.all([
        tx.notificationPreference.findMany({ where: { userId: { in: userIds } } }),
        tx.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, phone: true, phoneVerifiedAt: true },
        }),
    ]);
    const choice = new Map(prefs.map((p) => [`${p.userId}:${p.category}`, p]));
    const phoneOf = new Map(users.map((u) => [u.id, u.phoneVerifiedAt ? u.phone : null]));
    const texts = textSender().channels;

    let delivered = 0;
    for (const item of items) {
        const n = item.notification;
        // the in-app row is the claim: a retried job finds it and sends nothing twice
        const { count } = await tx.notification.createMany({ data: [n], skipDuplicates: true });
        if (count === 0) continue;
        delivered++;
        const c = choice.get(`${n.userId}:${item.category}`) ?? DEFAULT_CHANNELS;
        if (item.email && c.email) await enqueue(tx, 'email.send', item.email);
        if (c.push) {
            await enqueue(tx, 'push.send', {
                userId: n.userId,
                title: n.title,
                body: n.body,
                data: Object.fromEntries(
                    Object.entries({ type: n.type, ...(n.data ?? {}) }).map(([k, v]) => [k, String(v)]),
                ),
            });
        }
        const phone = phoneOf.get(n.userId);
        if (phone) {
            const body = (item.text ?? `${n.title}. ${n.body}`).slice(0, TEXT_LIMIT);
            if (c.sms && texts.has('sms')) await enqueue(tx, 'text.send', { channel: 'sms', to: phone, body });
            if (c.whatsapp && texts.has('whatsapp')) {
                await enqueue(tx, 'text.send', { channel: 'whatsapp', to: phone, body });
            }
        }
    }
    return delivered;
}
