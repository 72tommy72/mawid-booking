import { createRouter } from '../../core/http';
import { ApplyBody, ProviderApplicationSchema } from './onboarding.schemas';
import * as onboarding from './onboarding.service';

/** The signed-in customer's side of becoming a provider. Admin decisions live in /api/v1/admin. */
const r = createRouter('/api/v1/me/provider-application', ['Provider onboarding']);

r.post('/', {
    summary: 'Apply to become a provider',
    description:
        'Customers only. One application can wait for review at a time (409 APPLICATION_PENDING). ' +
        'On approval the account becomes a provider and the time zone given here is applied.',
    auth: 'required',
    request: { body: ApplyBody },
    status: 201,
    response: ProviderApplicationSchema,
    errors: [403, 409],
    location: () => '/api/v1/me/provider-application',
    handler: ({ user, body }) => onboarding.apply(user, body),
});

r.get('/', {
    summary: 'Your latest provider application',
    description: '404 when you have never applied.',
    auth: 'required',
    response: ProviderApplicationSchema,
    errors: [404],
    handler: ({ user }) => onboarding.latestApplication(user),
});

export default r.router;
