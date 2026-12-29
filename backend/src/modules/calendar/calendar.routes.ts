import { createRouter } from '../../core/http';
import { Role } from '../../generated/prisma/enums';
import * as calendar from './calendar.service';
import { CalendarFeedSchema, CalendarFeedStatusSchema, FeedFileParams } from './calendar.service';

const r = createRouter('/api/v1', ['Calendar']);
const provider = { auth: 'required' as const, roles: [Role.PROVIDER] };

r.get('/providers/me/calendar-feed', {
    ...provider,
    summary: 'Whether your calendar feed is on',
    response: CalendarFeedStatusSchema,
    handler: ({ user }) => calendar.feedStatus(user),
});

r.post('/providers/me/calendar-feed', {
    ...provider,
    summary: 'Turn on your calendar feed, or get a new URL for it',
    description:
        'Returns a secret iCalendar URL with your bookings (30 days back, a year ahead; requests are TENTATIVE) to ' +
        'subscribe to from Google Calendar, Outlook or Apple Calendar. The URL is shown only now; asking again ' +
        'replaces it and the old one stops working.',
    response: CalendarFeedSchema,
    handler: ({ user }) => calendar.rotateFeed(user),
});

r.delete('/providers/me/calendar-feed', {
    ...provider,
    summary: 'Turn off your calendar feed',
    status: 204,
    handler: ({ user }) => calendar.deleteFeed(user),
});

r.get('/calendar/:file', {
    summary: 'A provider calendar feed (iCalendar, text/calendar)',
    description:
        'Public by secret URL, for calendar apps. 404 for an unknown or replaced URL. The body is iCalendar, not JSON.',
    request: { params: FeedFileParams },
    handler: async ({ params, res }) => {
        const ics = await calendar.renderFeed(params.file);
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.type('text/calendar; charset=utf-8').send(ics);
    },
});

export default r.router;
