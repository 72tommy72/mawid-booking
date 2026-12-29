import { extendZodWithOpenApi, OpenAPIRegistry, OpenApiGeneratorV3 } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);

/**
 * Every route registers itself here from the same zod schemas that validate it,
 * so the published spec cannot drift from the implementation.
 */
export const registry = new OpenAPIRegistry();

registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
    description: 'Access token from POST /api/v1/auth/login or /auth/refresh',
});

export const ErrorResponseSchema = z
    .object({
        error: z.object({
            code: z.string().meta({ example: 'VALIDATION_ERROR' }),
            message: z.string(),
            details: z.unknown().optional(),
            requestId: z.string(),
        }),
    })
    .meta({ id: 'ErrorResponse' });

const TAGS = [
    {
        name: 'Auth',
        description:
            'Registration, email verification, sign-in with optional two-factor, sessions (access + rotating refresh tokens), passwords',
    },
    { name: 'Me', description: 'The signed-in user: profile, two-factor authentication, sessions, data export' },
    { name: 'Favorites', description: 'Providers a customer saved to book again' },
    { name: 'Waitlist', description: 'Waiting for a time on a fully booked day' },
    { name: 'Notifications', description: 'In-app notification feed and unread badge' },
    { name: 'Provider onboarding', description: 'Customers apply to become providers' },
    { name: 'Categories', description: 'Catalog sections, named in English and Arabic' },
    { name: 'Services', description: 'The catalog: browse, search and manage services' },
    { name: 'Availability', description: 'Bookable time slots' },
    { name: 'Providers', description: 'Provider profiles, working hours, time off and dashboard numbers' },
    { name: 'Staff', description: 'A provider’s team: who performs which services, their hours and time off' },
    { name: 'Bookings', description: 'Book, reschedule, confirm, cancel — the booking lifecycle' },
    { name: 'Payments', description: 'Prepaid bookings: checkout, refunds and provider webhooks' },
    { name: 'Coupons', description: 'Providers’ promo codes, checked and applied when booking' },
    { name: 'Reviews', description: 'Reviews of completed bookings and the providers’ replies' },
    { name: 'Reports', description: 'Reporting reviews and services that break the rules' },
    { name: 'Calendar', description: 'Providers’ bookings as an iCalendar feed for calendar apps' },
    {
        name: 'Admin',
        description: 'Users, roles, provider applications, moderation, bookings, statistics, audit log',
    },
    { name: 'System', description: 'Health probes' },
];

let cached: ReturnType<OpenApiGeneratorV3['generateDocument']> | undefined;

export function buildOpenApiDocument() {
    cached ??= new OpenApiGeneratorV3(registry.definitions).generateDocument({
        openapi: '3.0.3',
        info: {
            title: 'Booking System API',
            version: '1.0.0',
            description: [
                'Appointment booking API: providers publish services and working hours, customers book time slots.',
                '',
                '- Success bodies are `{ data, meta? }`; errors are `{ error: { code, message, details?, requestId } }`.',
                '- Instants are ISO-8601 with an offset (e.g. `2030-01-07T08:00:00Z`); working hours are local to the provider.',
                '- Authenticate with `Authorization: Bearer <accessToken>` from `POST /api/v1/auth/login`; refresh with the httpOnly cookie.',
                '- List endpoints paginate with `page`/`limit` (`meta.total`) or a keyset `cursor` (`meta.nextCursor`).',
                '- `POST /api/v1/bookings` and checkout accept an `Idempotency-Key` header for safe retries.',
                '- Every response carries `X-Request-Id`; quote it when reporting a problem.',
            ].join('\n'),
        },
        servers: [{ url: '/' }],
        tags: TAGS,
    });
    return cached;
}
