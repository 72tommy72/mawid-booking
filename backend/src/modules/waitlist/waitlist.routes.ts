import { z } from 'zod';
import { createRouter } from '../../core/http';
import { idParams } from '../../core/schemas';
import * as waitlist from './waitlist.service';
import { WaitlistBody, WaitlistEntrySchema, WaitlistQuery } from './waitlist.service';

const r = createRouter('/api/v1', ['Waitlist']);

r.post('/services/:id/waitlist', {
    summary: 'Wait for a time on a fully booked day',
    description:
        'When time frees up on that day (a cancellation, a move…) and the service fits, everyone waiting is told at ' +
        'once in the app and by email; book quickly. 409 SLOTS_AVAILABLE while the day still has free times, ' +
        '422 PROVIDER_NOT_WORKING / DATE_OUT_OF_RANGE / WAITLIST_LIMIT (20 days at a time). Joining again re-arms ' +
        'an entry that was already notified.',
    auth: 'required',
    request: { params: idParams, body: WaitlistBody },
    status: 201,
    response: WaitlistEntrySchema,
    errors: [403, 409, 422],
    handler: ({ user, params, body }) => waitlist.joinWaitlist(user, params.id, body),
});

r.delete('/services/:id/waitlist', {
    summary: 'Leave the waiting list of a day',
    description: 'Idempotent.',
    auth: 'required',
    request: { params: idParams, query: WaitlistQuery },
    status: 204,
    handler: ({ user, params, query }) => waitlist.leaveWaitlist(user, params.id, query.date),
});

r.get('/me/waitlist', {
    summary: 'The days you are waiting for (soonest first)',
    auth: 'required',
    response: z.array(WaitlistEntrySchema),
    handler: ({ user }) => waitlist.listMyWaitlist(user),
});

export default r.router;
