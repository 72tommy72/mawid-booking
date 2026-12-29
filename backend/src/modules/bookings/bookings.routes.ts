import { createRouter } from '../../core/http';
import { bookingCreateTotal, countOutcome } from '../../core/metrics';
import { idParams } from '../../core/schemas';
import { z } from 'zod';
import {
    BookingEventSchema,
    BookingSchema,
    CreateBookingBody,
    ListBookingsQuery,
    ReasonBody,
    RequiredReasonBody,
    RescheduleBody,
} from './bookings.schemas';
import * as bookings from './bookings.service';

const r = createRouter('/api/v1/bookings', ['Bookings']);

r.post('/', {
    summary: 'Book a time slot',
    description:
        'Provider and price come from the service. The booking is CONFIRMED immediately when the service auto-confirms, ' +
        'otherwise PENDING until the provider confirms. For a prepaid service it is AWAITING_PAYMENT: the slot is held ' +
        'until `holdExpiresAt`; pay with POST /bookings/:id/payment. A slot taken meanwhile answers 409 SLOT_TAKEN. ' +
        'Send an Idempotency-Key to retry safely.',
    auth: 'required',
    request: { body: CreateBookingBody },
    status: 201,
    response: BookingSchema,
    errors: [403, 404, 409, 422],
    location: (b: { id: string }) => `/api/v1/bookings/${b.id}`,
    idempotent: true,
    handler: ({ user, body }) => countOutcome(bookingCreateTotal, () => bookings.createBooking(user, body)),
});

r.get('/', {
    summary: 'Your bookings (as customer) or your schedule (as provider)',
    description: 'Keyset pagination: pass `meta.nextCursor` as `cursor` to get the next page.',
    auth: 'required',
    request: { query: ListBookingsQuery },
    response: BookingSchema,
    paginated: true,
    handler: ({ user, query }) => bookings.listBookings(user, query),
});

r.get('/:id', {
    summary: 'A booking (customer, provider or admin)',
    auth: 'required',
    request: { params: idParams },
    response: BookingSchema,
    handler: ({ user, params }) => bookings.getBooking(user, params.id),
});

r.get('/:id/events', {
    summary: 'Full history of a booking',
    auth: 'required',
    request: { params: idParams },
    response: z.array(BookingEventSchema),
    handler: ({ user, params }) => bookings.listEvents(user, params.id),
});

const commandErrors = [403, 409, 422];

r.post('/:id/confirm', {
    summary: 'Confirm a pending booking (provider)',
    auth: 'required',
    request: { params: idParams },
    response: BookingSchema,
    errors: commandErrors,
    handler: ({ user, params }) => bookings.applyCommand(user, params.id, 'confirm'),
});

r.post('/:id/reject', {
    summary: 'Reject a pending booking (provider, reason required)',
    auth: 'required',
    request: { params: idParams, body: RequiredReasonBody },
    response: BookingSchema,
    errors: commandErrors,
    handler: ({ user, params, body }) => bookings.applyCommand(user, params.id, 'reject', body.reason),
});

r.post('/:id/cancel', {
    summary: 'Cancel a booking',
    description:
        'Customers: pending bookings any time before the start; confirmed bookings until the service cancellation cutoff. ' +
        'Providers: before the start, with a reason. Admins: any time, with a reason.',
    auth: 'required',
    request: { params: idParams, body: ReasonBody },
    response: BookingSchema,
    errors: commandErrors,
    handler: ({ user, params, body }) => bookings.applyCommand(user, params.id, 'cancel', body.reason),
});

r.post('/:id/reschedule', {
    summary: 'Move a booking to another time',
    description:
        'Pending or confirmed bookings, before they start. Customers: confirmed bookings only until the cancellation ' +
        'cutoff (422 RESCHEDULE_WINDOW_PASSED); moving a confirmed booking of a manually confirmed service sends it back ' +
        'to PENDING for the provider to confirm. Providers and admins: any time before the start. The new time is checked ' +
        'like a new booking (409 SLOT_TAKEN / CUSTOMER_OVERLAP, 422 OUTSIDE_WORKING_HOURS …). ' +
        'Get free times with GET /services/:id/slots?forBooking=<id>.',
    auth: 'required',
    request: { params: idParams, body: RescheduleBody },
    response: BookingSchema,
    errors: commandErrors,
    handler: ({ user, params, body }) => bookings.rescheduleBooking(user, params.id, body),
});

r.post('/:id/complete', {
    summary: 'Mark a confirmed booking as completed (provider, after it starts)',
    auth: 'required',
    request: { params: idParams },
    response: BookingSchema,
    errors: commandErrors,
    handler: ({ user, params }) => bookings.applyCommand(user, params.id, 'complete'),
});

r.post('/:id/no-show', {
    summary: 'Mark a confirmed booking as a no-show (provider, after it starts)',
    auth: 'required',
    request: { params: idParams },
    response: BookingSchema,
    errors: commandErrors,
    handler: ({ user, params }) => bookings.applyCommand(user, params.id, 'no-show'),
});

export default r.router;
