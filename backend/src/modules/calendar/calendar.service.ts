import { z } from 'zod';
import { config } from '../../config/env';
import { clock } from '../../core/clock';
import { NotFoundError } from '../../core/errors';
import { prisma } from '../../core/prisma';
import type { Actor } from '../../core/types';
import { BookingStatus, Role } from '../../generated/prisma/client';
import { hashToken, newOpaqueToken } from '../auth/auth.tokens';

/**
 * A provider's bookings as an iCalendar feed (RFC 5545) that Google Calendar, Outlook or Apple
 * Calendar subscribe to. The URL carries a secret token (only its hash is stored); rotating the
 * feed invalidates the old URL. The feed holds what the provider already sees in the app: the
 * service, the customer's name and the booking notes, never contact details.
 */

const PAST_DAYS = 30;
const FUTURE_DAYS = 366;
const MAX_EVENTS = 2000;
const FEED_STATUSES = [BookingStatus.PENDING, BookingStatus.CONFIRMED, BookingStatus.COMPLETED];

export const CalendarFeedSchema = z
    .object({
        url: z.string().meta({ description: 'Shown only now: subscribe to it from your calendar app' }),
        webcalUrl: z.string().meta({ description: 'The same feed as a webcal:// link (opens the calendar app)' }),
        createdAt: z.iso.datetime(),
    })
    .meta({ id: 'CalendarFeed' });

export const CalendarFeedStatusSchema = z
    .object({
        active: z.boolean(),
        createdAt: z.iso.datetime().nullable(),
        lastFetchedAt: z.iso.datetime().nullable().meta({ description: 'Last time a calendar app read the feed' }),
    })
    .meta({ id: 'CalendarFeedStatus' });

export const FeedFileParams = z.object({
    file: z
        .string()
        .regex(/^[A-Za-z0-9_-]{43}\.ics$/, 'Not a calendar feed')
        .meta({ example: 'kq3V…Zg.ics' }),
});

// ---- management -----------------------------------------------------------------------------------

export async function feedStatus(actor: Actor) {
    const feed = await prisma.calendarFeed.findUnique({ where: { providerId: actor.id } });
    return {
        active: feed !== null,
        createdAt: feed?.createdAt.toISOString() ?? null,
        lastFetchedAt: feed?.lastFetchedAt?.toISOString() ?? null,
    };
}

/** Creates the feed, or replaces its URL (the previous one stops working). */
export async function rotateFeed(actor: Actor) {
    const token = newOpaqueToken();
    const now = clock.now();
    await prisma.calendarFeed.upsert({
        where: { providerId: actor.id },
        create: { providerId: actor.id, tokenHash: hashToken(token), createdAt: now },
        update: { tokenHash: hashToken(token), createdAt: now, lastFetchedAt: null },
    });
    const url = `${config.publicApiUrl}/api/v1/calendar/${token}.ics`;
    return { url, webcalUrl: url.replace(/^https?:/, 'webcal:'), createdAt: now.toISOString() };
}

export async function deleteFeed(actor: Actor) {
    await prisma.calendarFeed.deleteMany({ where: { providerId: actor.id } });
}

// ---- the feed -------------------------------------------------------------------------------------

/** RFC 5545 TEXT escaping. */
export function icsText(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Lines longer than 75 octets continue on the next line after a space (RFC 5545 §3.1). */
export function foldLine(line: string): string {
    const bytes = Buffer.from(line, 'utf8');
    if (bytes.length <= 75) return line;
    const parts: string[] = [];
    let current = '';
    let size = 0;
    for (const ch of line) {
        const n = Buffer.byteLength(ch, 'utf8');
        const limit = parts.length === 0 ? 75 : 74; // continuation lines start with a space
        if (size + n > limit) {
            parts.push(current);
            current = '';
            size = 0;
        }
        current += ch;
        size += n;
    }
    parts.push(current);
    return parts.join('\r\n ');
}

const icsDate = (d: Date) =>
    d
        .toISOString()
        .replace(/[-:]/g, '')
        .replace(/\.\d{3}/, '');

export async function renderFeed(file: string): Promise<string> {
    const token = file.slice(0, -'.ics'.length);
    const feed = await prisma.calendarFeed.findUnique({
        where: { tokenHash: hashToken(token) },
        include: {
            provider: {
                select: {
                    id: true,
                    name: true,
                    role: true,
                    isActive: true,
                    timezone: true,
                    providerProfile: { select: { businessName: true } },
                },
            },
        },
    });
    if (!feed || !feed.provider.isActive || feed.provider.role !== Role.PROVIDER) throw new NotFoundError('Calendar');
    const now = clock.now();
    const bookings = await prisma.booking.findMany({
        where: {
            providerId: feed.providerId,
            status: { in: FEED_STATUSES },
            startAt: {
                gte: new Date(now.getTime() - PAST_DAYS * 86_400_000),
                lte: new Date(now.getTime() + FUTURE_DAYS * 86_400_000),
            },
        },
        orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
        take: MAX_EVENTS,
        select: {
            id: true,
            startAt: true,
            endAt: true,
            status: true,
            notes: true,
            updatedAt: true,
            service: { select: { name: true } },
            customer: { select: { name: true, deletedAt: true } },
            staff: { select: { name: true } },
        },
    });
    await prisma.calendarFeed.update({ where: { providerId: feed.providerId }, data: { lastFetchedAt: now } });

    const calendarName = `${feed.provider.providerProfile?.businessName ?? feed.provider.name} — bookings`;
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Booking System//Provider bookings//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        `X-WR-CALNAME:${icsText(calendarName)}`,
        `X-WR-TIMEZONE:${feed.provider.timezone}`,
        'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
        'X-PUBLISHED-TTL:PT1H',
    ];
    for (const b of bookings) {
        const customer = b.customer.deletedAt ? 'Deleted user' : b.customer.name;
        const status =
            b.status === BookingStatus.PENDING ? 'Request (awaiting your confirmation)' : b.status.toLowerCase();
        const description = [
            `Status: ${status}`,
            b.notes ? `Notes: ${b.notes}` : '',
            `${config.appUrl}/bookings/${b.id}`,
        ]
            .filter(Boolean)
            .join('\n');
        lines.push(
            'BEGIN:VEVENT',
            `UID:${b.id}@booking-api`,
            `DTSTAMP:${icsDate(now)}`,
            `LAST-MODIFIED:${icsDate(b.updatedAt)}`,
            `DTSTART:${icsDate(b.startAt)}`,
            `DTEND:${icsDate(b.endAt)}`,
            `SUMMARY:${icsText(`${b.service.name} — ${customer}${b.staff ? ` (${b.staff.name})` : ''}`)}`,
            `DESCRIPTION:${icsText(description)}`,
            `STATUS:${b.status === BookingStatus.PENDING ? 'TENTATIVE' : 'CONFIRMED'}`,
            `URL:${config.appUrl}/bookings/${b.id}`,
            'END:VEVENT',
        );
    }
    lines.push('END:VCALENDAR');
    return `${lines.map(foldLine).join('\r\n')}\r\n`;
}
