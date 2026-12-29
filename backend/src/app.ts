import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import swaggerUi from 'swagger-ui-express';
import { config } from './config/env';
import { requestId } from './core/request-id';
import { createHttpLogger } from './core/http-logger';
import { logger } from './core/logger';
import { httpMetrics, metricsEndpoint } from './core/metrics';
import { errorHandler, notFoundHandler } from './core/error-handler';
import { buildOpenApiDocument } from './core/openapi';
import { globalLimiter } from './core/rate-limit';
import authRoutes from './modules/auth/auth.routes';
import meRoutes from './modules/users/users.routes';
import reviewRoutes from './modules/reviews/reviews.routes';
import serviceRoutes from './modules/services/services.routes';
import providerRoutes from './modules/providers/providers.routes';
import availabilityRoutes from './modules/availability/availability.routes';
import bookingRoutes from './modules/bookings/bookings.routes';
import { createHealthRouter } from './modules/health/health.routes';
import onboardingRoutes from './modules/onboarding/onboarding.routes';
import adminRoutes from './modules/admin/admin.routes';
import notificationRoutes from './modules/notifications/notifications.routes';
import categoryRoutes from './modules/categories/categories.routes';
import favoriteRoutes from './modules/favorites/favorites.routes';
import reportRoutes from './modules/reports/reports.routes';
import calendarRoutes from './modules/calendar/calendar.routes';
import waitlistRoutes from './modules/waitlist/waitlist.routes';
import couponRoutes from './modules/coupons/coupons.routes';
import staffRoutes from './modules/staff/staff.routes';
import { serveLocalMedia } from './media/serve';
import { fakePaymentsRouter, paymentActionsRouter, webhookRouter } from './modules/payments/payments.routes';

const app = express();

// behind N reverse proxies, req.ip must come from X-Forwarded-For (rate limits, logs)
app.set('trust proxy', config.trustProxy);

app.use(requestId);
app.use(createHttpLogger(logger));
app.use(httpMetrics);
app.use(helmet());
// Browsers may call the API only from the configured web origins. `credentials` lets the
// httpOnly refresh cookie travel to /api/v1/auth.
app.use(
    cors({
        origin: config.corsOrigins,
        credentials: true,
        exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed', 'Location'],
    }),
);
// payment webhooks need the raw body for signature checks: mounted before the JSON parser
app.use(webhookRouter);
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));
app.use(cookieParser());

// probes, metrics, API docs and images are served outside the rate limiter
app.use(createHealthRouter());
app.get('/metrics', metricsEndpoint({ token: config.metricsToken, production: config.isProduction }));
app.get('/api-docs.json', (_req, res) => {
    res.json(buildOpenApiDocument());
});
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(undefined, { swaggerOptions: { url: '/api-docs.json' } }));
// uploaded images (local storage only; with S3 the bucket or its CDN serves them)
if (config.media.storage === 'local') app.use('/media', serveLocalMedia(config.media.dir));

app.use(globalLimiter);

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/me/provider-application', onboardingRoutes);
app.use('/api/v1/me/notifications', notificationRoutes);
app.use('/api/v1/me/favorites', favoriteRoutes);
app.use('/api/v1/me', meRoutes);
app.use('/api/v1/categories', categoryRoutes);
app.use('/api/v1/services', serviceRoutes);
app.use('/api/v1/services', availabilityRoutes);
app.use('/api/v1/providers', providerRoutes);
app.use('/api/v1/providers', staffRoutes);
app.use('/api/v1/bookings', bookingRoutes);
app.use('/api/v1/bookings', paymentActionsRouter);
if (config.payments.provider === 'fake' && !config.isProduction) app.use('/api/v1/payments/fake', fakePaymentsRouter);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1', reviewRoutes);
app.use('/api/v1', reportRoutes);
app.use('/api/v1', calendarRoutes);
app.use('/api/v1', waitlistRoutes);
app.use('/api/v1', couponRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
