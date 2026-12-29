/** The commands of a booking. Which ones a viewer may use comes from `allowedActions`. */
import { api, postOnce } from '../api/client.js';
import { t } from './i18n.js';
import { dateTime, money } from './format.js';
import { confirmDialog, formDialog, toast } from '../components/overlays.jsx';
import { reviewSheet } from '../components/booking.jsx';
import { refundBreakdown } from '../components/refund.jsx';

/** Returns true when the booking changed. */
export function runCommand(booking, command, user) {
    const base = `/bookings/${booking.id}`;
    const mustSayWhy = user.role === 'ADMIN' || user.id !== booking.customer.id;
    const reason = (required) => ({ name: 'reason', label: required ? t('Reason') : t('Reason (optional)'), type: 'textarea', minLength: 3, maxLength: 500, required });
    const simple = (title) =>
        confirmDialog({ title, text: `${booking.service.name} · ${dateTime(booking.startAt, booking.provider.timezone)}`, submit: () => api.post(`${base}/${command}`) });

    switch (command) {
        case 'pay':
            return pay(booking);
        case 'confirm':
            return simple(t('Confirm this booking?'));
        case 'complete':
            return simple(t('Mark as completed?'));
        case 'no-show':
            return simple(t('Mark as no-show?'));
        case 'reject':
            return formDialog({ icon: 'block', title: t('Decline booking'), confirm: t('Decline'), danger: true, fields: [reason(true)], submit: (v) => api.post(`${base}/reject`, v) });
        case 'cancel':
            return formDialog({
                icon: 'event_busy',
                title: user.role === 'ADMIN' ? 'Cancel on behalf of the platform?' : t('Cancel booking?'),
                cancel: t('Keep booking'),
                note: user.role === 'ADMIN' ? 'The customer and the provider are both told, with your reason.' : undefined,
                confirm: t('Cancel booking'),
                danger: true,
                text: booking.payment?.status === 'SUCCEEDED' ? t('The amount paid will be refunded.') : '',
                fields: [reason(mustSayWhy)],
                submit: (v) => api.post(`${base}/cancel`, { reason: v.reason || undefined }),
            });
        case 'review':
            return reviewSheet(t('How was your visit?'), {}, (v) => api.post(`${base}/review`, v), booking);
        default:
            return Promise.resolve(false);
    }
}

async function pay(booking) {
    const { data: checkout } = await postOnce(`/bookings/${booking.id}/payment`);
    if (checkout.status !== 'REQUIRES_PAYMENT') return true;
    if (checkout.provider === 'paymob' && /^https:\/\//.test(checkout.checkoutUrl ?? '')) {
        location.assign(checkout.checkoutUrl);
        return false;
    }
    if (checkout.provider === 'fake') {
        return confirmDialog({
            title: t('Test payment'),
            text: t('Development mode: no real money moves. Simulate a successful payment of {amount}?', { amount: money(checkout.amount, checkout.currency) }),
            confirm: t('Simulate payment'),
            submit: () => api.post(`/payments/fake/${checkout.paymentId}/succeed`),
        });
    }
    // Stripe needs Stripe.js and a publishable key, which the API does not provide
    throw { code: 'PAYMENT_UNSUPPORTED' };
}

export const refundable = (booking) => {
    if (booking.payment?.status !== 'SUCCEEDED') return 0;
    const used = booking.payment.refunds.filter((r) => r.status !== 'FAILED').reduce((sum, r) => sum + r.amount, 0);
    return Math.round((booking.payment.amount - used) * 100) / 100;
};

export async function refundDialog(booking) {
    const max = refundable(booking);
    const { payment } = booking;
    const sum = (...states) => payment.refunds.filter((r) => states.includes(r.status)).reduce((n, r) => n + r.amount, 0);
    const done = await formDialog({
        icon: 'currency_exchange',
        title: t('Refund'),
        text: `${booking.service.name} · ${booking.customer.name}`,
        children: refundBreakdown([
            ['Total paid', money(payment.amount, payment.currency)],
            ['Already refunded', money(sum('SUCCEEDED'), payment.currency)],
            ['Refund in review', money(sum('PENDING', 'UNKNOWN'), payment.currency)],
        ], t('Up to {amount}', { amount: money(max, payment.currency) })),
        confirm: t('Refund'),
        fields: [
            { name: 'amount', label: t('Amount'), type: 'number', min: 0.01, max, step: 0.01, required: true },
            { name: 'reason', label: t('Reason (the customer sees it)'), minLength: 3, maxLength: 200, required: true },
        ],
        submit: (v) => postOnce(`/bookings/${booking.id}/refunds`, v),
    });
    if (done) toast(t('Saved'));
    return done;
}

export function calendarFile(booking) {
    const stamp = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const text = (s) => String(s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, '\\$&');
    return [
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mawid//Web//EN', 'BEGIN:VEVENT', `UID:${booking.id}@mawid`, `DTSTAMP:${stamp(Date.now())}`,
        `DTSTART:${stamp(booking.startAt)}`, `DTEND:${stamp(booking.endAt)}`, `SUMMARY:${text(`${booking.service.name} — ${booking.provider.name}`)}`,
        `URL:${location.origin}/bookings/${booking.id}`, 'END:VEVENT', 'END:VCALENDAR',
    ].join('\r\n');
}
