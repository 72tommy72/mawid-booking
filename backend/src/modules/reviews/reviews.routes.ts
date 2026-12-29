import { createRouter } from '../../core/http';
import { idParams } from '../../core/schemas';
import { CreateReviewBody, ListReviewsQuery, ReplyBody, ReviewSchema, UpdateReviewBody } from './reviews.schemas';
import * as reviews from './reviews.service';

const r = createRouter('/api/v1', ['Reviews']);

r.get('/services/:id/reviews', {
    summary: 'Reviews of a service',
    cache: 'public, max-age=60',
    request: { params: idParams, query: ListReviewsQuery },
    response: ReviewSchema,
    paginated: true,
    handler: ({ params, query }) => reviews.listReviews(params.id, query),
});

r.post('/bookings/:id/review', {
    summary: 'Review a completed booking (its customer, once)',
    description:
        'Updates the service rating in the same transaction. 422 BOOKING_NOT_COMPLETED before the visit, ' +
        '409 ALREADY_REVIEWED for a second review, 403 for the provider or an admin.',
    auth: 'required',
    request: { params: idParams, body: CreateReviewBody },
    status: 201,
    response: ReviewSchema,
    errors: [403, 409, 422],
    location: (r: { id: string }) => `/api/v1/reviews/${r.id}`,
    handler: ({ user, params, body }) => reviews.createReview(user, params.id, body),
});

r.patch('/reviews/:id', {
    summary: 'Edit your review',
    description: 'A rating change updates the service rating in the same transaction.',
    auth: 'required',
    request: { params: idParams, body: UpdateReviewBody },
    response: ReviewSchema,
    handler: ({ user, params, body }) => reviews.updateReview(user, params.id, body),
});

r.delete('/reviews/:id', {
    summary: 'Delete your review (admins: any review)',
    auth: 'required',
    request: { params: idParams },
    status: 204,
    handler: ({ user, params }) => reviews.deleteReview(user, params.id),
});

r.put('/reviews/:id/reply', {
    summary: 'Reply to a review of your service (provider)',
    description:
        'One public reply per review; sending again replaces it. The reviewer is notified of the first reply. ' +
        '403 NOT_SERVICE_PROVIDER for anyone but the provider of the service, 409 REVIEW_HIDDEN for a hidden review.',
    auth: 'required',
    request: { params: idParams, body: ReplyBody },
    response: ReviewSchema,
    errors: [403, 409],
    handler: ({ user, params, body }) => reviews.replyToReview(user, params.id, body.text),
});

r.delete('/reviews/:id/reply', {
    summary: 'Remove the reply to a review (its provider, or an admin)',
    auth: 'required',
    request: { params: idParams },
    status: 204,
    errors: [403],
    handler: ({ user, params }) => reviews.deleteReply(user, params.id),
});

export default r.router;
