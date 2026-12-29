export const homeFor = (user) => (user?.role === 'ADMIN' ? '/admin' : user?.role === 'PROVIDER' ? '/provider' : '/');

/** Only same-site paths may be used as a return target. */
export const safeNext = (next) => (next && /^\/(?![/\\])/.test(next) ? next : null);

export const bookingPath = (user, booking) =>
    user.role === 'ADMIN' ? `/admin/bookings/${booking.id}` : user.id === booking.provider.id ? `/provider/bookings/${booking.id}` : `/bookings/${booking.id}`;

export const loginPath = () => `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
