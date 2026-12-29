import { z } from 'zod';
import { createRouter } from '../../core/http';
import { idParams } from '../../core/schemas';
import { Role } from '../../generated/prisma/enums';
import * as coupons from './coupons.service';
import {
    CouponCheckBody,
    CouponQuoteSchema,
    CouponSchema,
    CreateCouponBody,
    UpdateCouponBody,
} from './coupons.service';

const r = createRouter('/api/v1', ['Coupons']);
const provider = { auth: 'required' as const, roles: [Role.PROVIDER] };

r.get('/providers/me/coupons', {
    ...provider,
    summary: 'Your promo codes',
    response: z.array(CouponSchema),
    handler: ({ user }) => coupons.listCoupons(user),
});

r.post('/providers/me/coupons', {
    ...provider,
    summary: 'Create a promo code',
    description:
        'A percentage (1–100) or an amount off (in the service’s currency), for one of your services or all of them, ' +
        'within optional dates and limits (total uses, uses per customer; default 1). Codes are case-insensitive ' +
        '(stored upper-case). 409 COUPON_CODE_TAKEN for a code you already have.',
    request: { body: CreateCouponBody },
    status: 201,
    response: CouponSchema,
    errors: [404, 409],
    handler: ({ user, body }) => coupons.createCoupon(user, body),
});

r.patch('/providers/me/coupons/:id', {
    ...provider,
    summary: 'Pause, extend or limit a promo code',
    description: 'The code and the discount cannot change (bookings refer to them): create another code instead.',
    request: { params: idParams, body: UpdateCouponBody },
    response: CouponSchema,
    errors: [422],
    handler: ({ user, params, body }) => coupons.updateCoupon(user, params.id, body),
});

r.delete('/providers/me/coupons/:id', {
    ...provider,
    summary: 'Delete a promo code',
    description: 'A code that bookings used is deactivated instead (they keep their discount).',
    request: { params: idParams },
    status: 204,
    handler: ({ user, params }) => coupons.deleteCoupon(user, params.id),
});

r.post('/services/:id/coupon-check', {
    summary: 'Check a promo code before booking',
    description:
        'The discount and final price for you, or 422 COUPON_INVALID with `details.reason`: NOT_FOUND, INACTIVE, ' +
        'NOT_STARTED, EXPIRED, NOT_APPLICABLE, USED_UP or ALREADY_USED. Book with `couponCode` to use it.',
    auth: 'required',
    request: { params: idParams, body: CouponCheckBody },
    response: CouponQuoteSchema,
    errors: [422],
    handler: ({ user, params, body }) => coupons.quote(user, params.id, body.code),
});

export default r.router;
