/** What a notification is about and where it leads. */

export function notificationTarget(n, user) {
    const d = n.data ?? {};
    if (d.bookingId) return user.role === 'ADMIN' ? `/admin/bookings/${d.bookingId}` : `/bookings/${d.bookingId}`;
    if (n.type === 'provider_application.approved') return user.role === 'PROVIDER' ? '/provider/setup' : '/become-a-provider';
    if (n.type === 'provider_application.rejected') return '/become-a-provider';
    if (n.type === 'service.suspended') return '/provider/services';
    if (n.type === 'report.resolved') return '/reports';
    if (d.serviceId) return `/services/${d.serviceId}${d.date ? `?date=${d.date}` : d.reviewId ? `#review-${d.reviewId}` : ''}`;
    return null;
}

export const kindOf = (type) => (/^(payment|refund)\./.test(type) ? 'payments' : /^(booking|waitlist)\./.test(type) ? 'bookings' : 'system');

/** The icon and its tint, by what the notification is about. */
export function look(type) {
    if (/confirmed|succeeded|approved|settled/.test(type)) return ['check_circle', 'bg-tertiary-fixed text-tertiary'];
    if (/remind/.test(type)) return ['alarm', 'bg-surface-container text-on-surface-variant'];
    if (/^(payment|refund)/.test(type)) return ['receipt_long', 'bg-primary-fixed text-primary'];
    if (/reschedul|moved/.test(type)) return ['sync_alt', 'bg-primary-fixed text-primary'];
    if (/^review/.test(type)) return ['star', 'bg-amber-50 text-amber-600'];
    if (/cancel|reject|failed|suspend|hidden/.test(type)) return ['event_busy', 'bg-error-container text-error'];
    return ['notifications', 'bg-primary-fixed text-primary'];
}
