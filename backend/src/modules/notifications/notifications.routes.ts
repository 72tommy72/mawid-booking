import { z } from 'zod';
import { createRouter } from '../../core/http';
import { cursorQuery } from '../../core/pagination';
import { idParams, zBoolQuery } from '../../core/schemas';
import * as notifications from './notifications.service';

const NotificationSchema = z
    .object({
        id: z.uuid(),
        type: z.string().meta({ example: 'booking.customer.confirmed' }),
        title: z.string(),
        body: z.string(),
        data: z
            .record(z.string(), z.unknown())
            .nullable()
            .meta({ description: 'Links for the client, e.g. { bookingId }', example: { bookingId: '…' } }),
        read: z.boolean(),
        readAt: z.iso.datetime().nullable(),
        createdAt: z.iso.datetime(),
    })
    .meta({ id: 'Notification' });

const ListQuery = z.object({ unreadOnly: zBoolQuery.default(false), ...cursorQuery });

const r = createRouter('/api/v1/me/notifications', ['Notifications']);

r.get('/', {
    summary: 'Your notifications, newest first',
    description: 'Keyset pagination (`meta.nextCursor`); `meta.unreadCount` is the badge number.',
    auth: 'required',
    request: { query: ListQuery },
    response: NotificationSchema,
    paginated: true,
    handler: ({ user, query }) => notifications.listNotifications(user, query),
});

r.get('/unread-count', {
    summary: 'Number of unread notifications (cheap, for polling the badge)',
    auth: 'required',
    response: z.object({ count: z.number().int() }),
    handler: ({ user }) => notifications.unreadCount(user),
});

r.post('/read-all', {
    summary: 'Mark all your notifications read',
    auth: 'required',
    response: z.object({ updated: z.number().int() }),
    handler: ({ user }) => notifications.markAllRead(user),
});

r.post('/:id/read', {
    summary: 'Mark one notification read (idempotent)',
    auth: 'required',
    request: { params: idParams },
    response: NotificationSchema,
    handler: ({ user, params }) => notifications.markRead(user, params.id),
});

export default r.router;
