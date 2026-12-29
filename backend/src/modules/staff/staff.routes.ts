import { z } from 'zod';
import { createRouter } from '../../core/http';
import { idParams, zId } from '../../core/schemas';
import { Role } from '../../generated/prisma/enums';
import * as staff from './staff.service';
import {
    CreateStaffBody,
    PublicStaffSchema,
    StaffHoursBody,
    StaffHoursSchema,
    StaffSchema,
    StaffServicesBody,
    StaffTimeOffBody,
    StaffTimeOffSchema,
    UpdateStaffBody,
} from './staff.service';

const r = createRouter('/api/v1/providers', ['Staff']);
const provider = { auth: 'required' as const, roles: [Role.PROVIDER] };

r.get('/me/staff', {
    ...provider,
    summary: 'Your staff (active first)',
    response: z.array(StaffSchema),
    handler: ({ user }) => staff.listStaff(user),
});

r.post('/me/staff', {
    ...provider,
    summary: 'Add a staff member',
    description:
        'Staff members don’t sign in: you set the services they perform, their weekly hours and time off. Once a ' +
        'service has staff, it is booked with one of them (customers pick someone or take whoever is free). Set ' +
        'their hours (PUT /providers/me/staff/:id/working-hours) before assigning services that take bookings.',
    request: { body: CreateStaffBody },
    status: 201,
    response: StaffSchema,
    errors: [404],
    handler: ({ user, body }) => staff.createStaff(user, body),
});

r.patch('/me/staff/:id', {
    ...provider,
    summary: 'Edit or deactivate a staff member',
    description:
        'Deactivating someone with upcoming bookings answers 409 STAFF_HAS_UPCOMING_BOOKINGS: move those bookings ' +
        'to a colleague (POST /bookings/:id/reschedule with `staffId`) or cancel them first.',
    request: { params: idParams, body: UpdateStaffBody },
    response: StaffSchema,
    errors: [409],
    handler: ({ user, params, body }) => staff.updateStaff(user, params.id, body),
});

r.delete('/me/staff/:id', {
    ...provider,
    summary: 'Remove a staff member',
    description: 'Someone with past bookings is deactivated instead (the history keeps their name).',
    request: { params: idParams },
    status: 204,
    errors: [409],
    handler: ({ user, params }) => staff.deleteStaff(user, params.id),
});

r.put('/me/staff/:id/services', {
    ...provider,
    summary: 'Set the services a staff member performs',
    request: { params: idParams, body: StaffServicesBody },
    response: StaffSchema,
    handler: ({ user, params, body }) => staff.setServices(user, params.id, body.serviceIds),
});

r.get('/me/staff/:id/working-hours', {
    ...provider,
    summary: 'A staff member’s weekly hours',
    request: { params: idParams },
    response: StaffHoursSchema,
    handler: ({ user, params }) => staff.getHours(user, params.id),
});

r.put('/me/staff/:id/working-hours', {
    ...provider,
    summary: 'Replace a staff member’s weekly hours',
    description: 'In your time zone. Windows on the same day must not overlap.',
    request: { params: idParams, body: StaffHoursBody },
    response: StaffHoursSchema,
    handler: ({ user, params, body }) => staff.replaceHours(user, params.id, body),
});

r.get('/me/staff/:id/time-off', {
    ...provider,
    summary: 'A staff member’s upcoming time off',
    description: 'Your own time off (/providers/me/time-off) closes everyone.',
    request: { params: idParams },
    response: z.array(StaffTimeOffSchema),
    handler: ({ user, params }) => staff.listTimeOff(user, params.id),
});

r.post('/me/staff/:id/time-off', {
    ...provider,
    summary: 'Add time off for a staff member',
    request: { params: idParams, body: StaffTimeOffBody },
    status: 201,
    response: StaffTimeOffSchema,
    handler: ({ user, params, body }) => staff.createTimeOff(user, params.id, body),
});

r.delete('/me/staff/:id/time-off/:timeOffId', {
    ...provider,
    summary: 'Remove a staff member’s time off',
    request: { params: z.object({ id: zId, timeOffId: zId }) },
    status: 204,
    handler: ({ user, params }) => staff.deleteTimeOff(user, params.id, params.timeOffId),
});

r.get('/:id/staff', {
    summary: 'A provider’s team',
    description: 'Active staff members and the services each performs.',
    cache: 'public, max-age=60',
    request: { params: idParams },
    response: z.array(PublicStaffSchema),
    handler: ({ params }) => staff.publicStaff(params.id),
});

export default r.router;
