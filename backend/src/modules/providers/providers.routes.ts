import { z } from 'zod';
import { createRouter } from '../../core/http';
import { idParams } from '../../core/schemas';
import { Role } from '../../generated/prisma/client';
import {
    CreateTimeOffBody,
    ListProvidersQuery,
    ListTimeOffQuery,
    ProviderSchema,
    PutWorkingHoursBody,
    TimeOffCreatedSchema,
    TimeOffSchema,
    WorkingHoursSchema,
} from './providers.schemas';
import * as providers from './providers.service';
import * as profile from './provider-profile';
import { CitySchema, ProviderProfileSchema, UpdateProviderProfileBody } from './provider-profile';
import { providerStats, ProviderStatsSchema, StatsQuery } from '../stats/stats.service';

const r = createRouter('/api/v1/providers', ['Providers']);

// "me" routes are registered first so "/me/..." is never captured by "/:id"
r.put('/me/working-hours', {
    summary: 'Replace your weekly working hours (and optionally your time zone)',
    description: 'Times are local to the provider time zone. Windows on the same weekday must not overlap.',
    auth: 'required',
    roles: [Role.PROVIDER],
    request: { body: PutWorkingHoursBody },
    response: WorkingHoursSchema,
    errors: [409],
    handler: ({ user, body }) => providers.replaceWorkingHours(user.id, body),
});

r.get('/me/profile', {
    summary: 'Your business profile',
    auth: 'required',
    roles: [Role.PROVIDER],
    response: ProviderProfileSchema,
    handler: ({ user }) => profile.getOwnProfile(user.id),
});

r.patch('/me/profile', {
    summary: 'Update your business profile (name, bio, address, map pin, public phone)',
    description:
        'Set `location` (the map pin) to appear in "near me" searches, and `city`/`area` for the location filters. ' +
        'Send null to clear a field.',
    auth: 'required',
    roles: [Role.PROVIDER],
    request: { body: UpdateProviderProfileBody },
    response: ProviderProfileSchema,
    handler: ({ user, body }) => profile.updateOwnProfile(user.id, body),
});

r.get('/me/stats', {
    summary: 'Your dashboard numbers for a period',
    description:
        'Bookings by status, cancellation and no-show rates, revenue per currency, upcoming load, rating, top services.',
    auth: 'required',
    roles: [Role.PROVIDER],
    request: { query: StatsQuery },
    response: ProviderStatsSchema,
    handler: ({ user, query }) => providerStats(user.id, query),
});

r.get('/me/time-off', {
    summary: 'Your upcoming time off',
    auth: 'required',
    roles: [Role.PROVIDER],
    request: { query: ListTimeOffQuery },
    response: z.array(TimeOffSchema),
    handler: ({ user, query }) => providers.listTimeOff(user.id, query),
});

r.post('/me/time-off', {
    summary: 'Add time off (holiday, blackout, break)',
    description:
        'Existing bookings inside the period are returned in `overlappingBookings`; they are not cancelled automatically.',
    auth: 'required',
    roles: [Role.PROVIDER],
    request: { body: CreateTimeOffBody },
    status: 201,
    response: TimeOffCreatedSchema,
    handler: ({ user, body }) => providers.createTimeOff(user.id, body),
});

r.delete('/me/time-off/:id', {
    summary: 'Remove time off',
    auth: 'required',
    roles: [Role.PROVIDER],
    request: { params: idParams },
    status: 204,
    handler: ({ user, params }) => providers.deleteTimeOff(user.id, params.id),
});

r.get('/', {
    summary: 'Browse providers (active, with at least one active service)',
    description:
        'Filter by category, city/area, or `near=lat,lng` within `radiusKm` (default 10, max 50); ' +
        '`sort=distance` lists the closest first. Providers without a map pin are not in "near" results.',
    cache: 'public, max-age=60',
    request: { query: ListProvidersQuery },
    response: ProviderSchema,
    paginated: true,
    handler: ({ query }) => providers.listProviders(query),
});

r.get('/cities', {
    summary: 'Cities and areas that have providers (for a location picker)',
    cache: 'public, max-age=300',
    response: z.array(CitySchema),
    handler: () => profile.listCities(),
});

r.get('/:id', {
    summary: 'Public provider profile',
    description: 'Signed in, the answer also says whether the provider is in your favorites (`isFavorite`).',
    cache: 'public, max-age=60',
    auth: 'optional',
    request: { params: idParams },
    response: ProviderSchema.extend({ isFavorite: z.boolean().optional() }),
    handler: ({ params, user }) => providers.getProvider(params.id, user?.id),
});

r.get('/:id/working-hours', {
    summary: "A provider's weekly working hours",
    cache: 'public, max-age=60',
    request: { params: idParams },
    response: WorkingHoursSchema,
    handler: ({ params }) => providers.getWorkingHours(params.id),
});

export default r.router;
