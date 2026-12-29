import { z } from 'zod';
import { createRouter } from '../../core/http';
import { idParams, zLocalDate } from '../../core/schemas';
import { getServiceSlots } from './availability.service';

const SlotsQuery = z.object({
    date: zLocalDate.optional().meta({ description: "First local date in the provider's time zone (default: today)" }),
    days: z.coerce.number().int().min(1).max(14).default(1),
    forBooking: z.uuid().optional().meta({
        description:
            'Rescheduling: the booking being moved. Its own time is not counted as busy and its booked duration is used. Requires sign-in.',
    }),
    staffId: z.uuid().optional().meta({ description: 'Services with staff: only this staff member’s times' }),
});

const SlotsSchema = z
    .object({
        serviceId: z.uuid(),
        providerId: z.uuid(),
        timezone: z.string(),
        durationMin: z.number(),
        staff: z
            .array(z.object({ id: z.uuid(), name: z.string() }))
            .meta({ description: 'Who performs this service; empty when the provider serves it themselves' }),
        days: z.array(
            z.object({
                date: z.string().meta({ example: '2026-10-04' }),
                slots: z.array(
                    z.object({
                        startAt: z.iso.datetime().meta({ description: 'UTC instant to send when booking' }),
                        endAt: z.iso.datetime(),
                        start: z.string().meta({ example: '09:30', description: 'Local time for display' }),
                        staffIds: z
                            .array(z.uuid())
                            .optional()
                            .meta({ description: 'Services with staff: who is free at this time' }),
                    }),
                ),
            }),
        ),
    })
    .meta({ id: 'Slots' });

const r = createRouter('/api/v1/services', ['Availability']);

r.get('/:id/slots', {
    summary: 'Bookable time slots of a service',
    description:
        'Working hours minus time off and active bookings (including buffers), on a fixed grid, ' +
        'respecting the minimum lead time and the booking horizon. Slots are a snapshot: booking a taken slot answers 409 SLOT_TAKEN. ' +
        'For a service with staff the times of every staff member who performs it are merged, each slot listing who ' +
        'is free (`staffIds`); `staffId` narrows to one person.',
    auth: 'optional',
    request: { params: idParams, query: SlotsQuery },
    response: SlotsSchema,
    errors: [401, 404, 422],
    handler: ({ params, query, user }) => getServiceSlots(params.id, query, user),
});

export default r.router;
