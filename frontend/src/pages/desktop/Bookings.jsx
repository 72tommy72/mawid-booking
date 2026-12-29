/** Screen: my_bookings_desktop. */
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { Link } from '../../router.jsx';
import { t, pickField } from '../../lib/i18n.js';
import { calendarDate, duration, time, ymdIn } from '../../lib/format.js';
import { runCommand } from '../../lib/bookingActions.js';
import { cancelSheet } from '../../components/booking.jsx';
import { Button } from '../../components/ui.jsx';
import { toastError } from '../../components/overlays.jsx';
import { Ms, StatusPill } from '../../components/kit.jsx';
import Frame from '../../components/desktop/frame.jsx';
import { amountText, CATEGORY, optional, Picture } from './shared.jsx';

const PAGE = 100;
const primary = 'btn inline-flex items-center justify-center gap-space-xs px-space-lg py-space-sm bg-primary hover:bg-primary-container text-on-primary rounded-xl font-title-md text-title-md shadow-sm transition-all';
const quiet = 'btn inline-flex items-center justify-center gap-space-xs px-space-md py-space-sm bg-surface-container-low hover:bg-surface-container text-on-surface rounded-xl font-title-md text-title-md transition-colors shadow-sm';
const tinted = 'btn inline-flex items-center justify-center gap-space-xs px-space-md py-space-sm bg-primary-fixed hover:bg-primary-fixed-dim text-on-primary-fixed-variant rounded-xl font-title-md text-title-md transition-colors shadow-sm';

/** The coloured edge of a row and the colour of its date. */
const TONE = {
    AWAITING_PAYMENT: ['bg-error', 'text-error'],
    CONFIRMED: ['bg-tertiary', 'text-tertiary'],
    PENDING: ['bg-secondary', 'text-secondary'],
    COMPLETED: ['bg-primary-container', 'text-primary'],
};
const GREY = ['bg-outline-variant', 'text-outline'];

const LEGEND = [
    ['status.CONFIRMED', 'bg-[#ECFDF5] text-[#065F46]', 'bg-[#059669]'],
    ['status.AWAITING_PAYMENT', 'bg-[#FEF2F2] text-[#991B1B]', 'bg-[#DC2626]'],
    ['status.PENDING', 'bg-secondary-container text-on-secondary-container', 'bg-secondary'],
    ['status.COMPLETED', 'bg-[#EEF2FF] text-[#3730A3]', 'bg-[#4F46E5]'],
    ['status.CANCELLED', 'bg-[#F3F4F6] text-[#4B5563]', 'bg-[#9CA3AF]'],
    ['status.EXPIRED', 'bg-surface-container text-outline', 'bg-outline-variant'],
];

const cairoOffset = () =>
    new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', timeZoneName: 'shortOffset' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName').value;

export const bookingFilter = (tab, now) => ({ as: 'customer', limit: PAGE, ...(tab === 'upcoming' ? { from: now, order: 'asc' } : { to: now, order: 'desc' }) });

/** Both tabs are loaded, so each tab can show how many it holds. */
export async function loadBookings(tab, now) {
    const other = tab === 'upcoming' ? 'past' : 'upcoming';
    const [mine, rest] = await Promise.all([api.get('/bookings', bookingFilter(tab, now)), api.get('/bookings', bookingFilter(other, now))]);
    const count = (r) => `${r.data.length}${r.meta?.nextCursor ? '+' : ''}`;
    return { first: mine, counts: { [tab]: count(mine), [other]: count(rest) } };
}

export default function DesktopBookings({ tab, now, first, counts, user, reload }) {
    const [list, setList] = useState({ items: first.data, cursor: first.meta?.nextCursor });
    useEffect(() => setList({ items: first.data, cursor: first.meta?.nextCursor }), [first]);
    const [search, setSearch] = useState('');
    const [reversed, setReversed] = useState(false);
    // pictures and areas come from the service; a booking holds neither
    const [services, setServices] = useState({});
    const ids = [...new Set(list.items.map((b) => b.service.id))].join();
    useEffect(() => {
        let live = true;
        const missing = ids.split(',').filter((id) => id && !(id in services));
        Promise.all(missing.map(async (id) => [id, await optional(api.get(`/services/${id}`))])).then((found) => live && found.length && setServices((s) => ({ ...s, ...Object.fromEntries(found) })));
        return () => {
            live = false;
        };
    }, [ids]);

    const wanted = search.trim().toLowerCase();
    let shown = wanted ? list.items.filter((b) => [b.provider.name, b.service.name].some((v) => v.toLowerCase().includes(wanted))) : list.items;
    if (reversed) shown = [...shown].reverse();
    const soonest = (tab === 'upcoming') !== reversed;
    const tabClass = (on) => `px-space-lg py-space-xs rounded-lg font-title-md text-title-md transition-all ${on ? 'active bg-surface-container-lowest text-primary shadow-sm' : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low/60'}`;
    const badge = (on) => `ms-1.5 px-2 py-0.5 rounded-full text-label-sm font-label-sm ${on ? 'bg-primary-fixed text-on-primary-fixed' : 'bg-surface-container-high text-secondary'}`;
    const more = async () => {
        try {
            const next = await api.get('/bookings', { ...bookingFilter(tab, now), cursor: list.cursor });
            setList((l) => ({ items: [...l.items, ...next.data], cursor: next.meta?.nextCursor }));
        } catch (error) {
            toastError(error);
        }
    };

    return (
        <Frame variant="B">
            <main id="view" className="w-full pt-20 bg-surface flex-1">
        <div className="w-full max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-gutter-lg py-space-xl">
            <div className="flex flex-col gap-space-lg mb-space-xl">
                <div className="flex items-center justify-between gap-space-md">
                    <div>
                        <div className="flex items-center gap-space-sm mb-space-xs">
                            <span className="font-label-sm text-label-sm text-outline tracking-wider uppercase">{t('Client Dashboard')}</span>
                            <span className="w-1.5 h-1.5 rounded-full bg-outline-variant" />
                            <span className="font-label-sm text-label-sm text-primary font-semibold">{t('Active Portal')}</span>
                        </div>
                        <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight">{t('My bookings')}</h1>
                    </div>
                    <div className="flex items-center gap-space-md">
                        <div className="inline-flex items-center gap-space-xs px-space-md py-space-xs bg-surface-container-low rounded-full shadow-sm text-on-surface-variant font-label-sm text-label-sm">
                            <Ms name="schedule" className="text-[16px] text-primary" />
                            <span>{t('Cairo Local Time')} (<span dir="ltr">{cairoOffset()}</span>)</span>
                        </div>
                        <div className="flex items-center gap-space-xs bg-surface-container-low rounded-xl px-space-md py-space-xs w-72 shadow-sm focus-within:ring-2 focus-within:ring-primary/20">
                            <Ms name="search" className="text-outline text-[18px]" />
                            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t('Search provider or service...')} placeholder={t('Search provider or service...')} className="booking-search w-full bg-transparent border-0 font-body-sm text-body-sm text-on-surface placeholder:text-outline focus:outline-none" />
                        </div>
                    </div>
                </div>
                <div className="flex items-center justify-between">
                    <nav className="tabs inline-flex p-1 bg-surface-container rounded-xl shadow-inner gap-1">
                        {[['upcoming', '/bookings', t('Upcoming')], ['past', '/bookings?tab=past', t('Past')]].map(([key, to, label]) => (
                            <Link key={key} to={to} className={tabClass(tab === key)}>
                                {label}
                                <span className={badge(tab === key)}>{counts[key]}</span>
                            </Link>
                        ))}
                    </nav>
                    <div className="flex items-center gap-space-xs text-outline font-body-sm text-body-sm">
                        <span>{t('Sort:')}</span>
                        <button type="button" className="sort font-label-md text-label-md text-on-surface flex items-center" onClick={() => setReversed((r) => !r)}>
                            {soonest ? (tab === 'upcoming' ? t('Soonest first') : t('Oldest first')) : tab === 'upcoming' ? t('Latest first') : t('Newest first')}
                            <Ms name="expand_more" className="text-[16px]" />
                        </button>
                    </div>
                </div>
            </div>

            {shown.length > 0 ? (
                <div className="list flex flex-col gap-space-lg">
                    {shown.map((b) => (
                        <Row key={b.id} booking={b} service={services[b.service.id]} tab={tab} user={user} reload={reload} />
                    ))}
                </div>
            ) : (
                <div className="empty flex flex-col items-center justify-center py-20 px-space-lg text-center bg-surface-container-lowest rounded-2xl shadow-sm">
                    <div className="w-20 h-20 rounded-full bg-surface-container-low flex items-center justify-center text-outline mb-space-md">
                        <Ms name="event_busy" className="text-[40px]" />
                    </div>
                    <h3 className="font-headline-md text-headline-md text-on-surface mb-space-xs">{t('No bookings found')}</h3>
                    <p className="font-body-md text-body-md text-on-surface-variant max-w-md mb-space-lg">
                        {wanted ? t('Nothing in this list matches your search.') : t('You do not have any appointments in this view. Browse trusted doctors, salons, and specialists across Cairo to book your next slot.')}
                    </p>
                    {wanted ? (
                        <button type="button" className={primary} onClick={() => setSearch('')}>
                            <Ms name="replay" className="text-[18px]" />
                            {t('Restore view')}
                        </button>
                    ) : (
                        <Link className={primary} to="/">
                            <Ms name="search" className="text-[18px]" />
                            {t('Find a service')}
                        </Link>
                    )}
                </div>
            )}
            {list.cursor && (
                <div className="flex justify-center mt-space-lg">
                    <button type="button" className={`more ${quiet}`} onClick={more}>{t('Load more')}</button>
                </div>
            )}

            <section className="mt-space-xl pt-space-lg">
                <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex items-center justify-between gap-space-md">
                    <div className="flex items-center gap-space-sm shrink-0">
                        <Ms name="info" className="text-outline text-[20px]" />
                        <span className="font-label-sm text-label-sm font-bold text-outline tracking-wider uppercase">{t('Status indicators · Mawid Standard')}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-space-md">
                        {LEGEND.map(([key, tone, dot]) => (
                            <span key={key} className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-label-sm font-label-sm shadow-sm ${tone}`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
                                {t(key)}
                            </span>
                        ))}
                    </div>
                </div>
            </section>
        </div>
            </main>
        </Frame>
    );
}

/** Whole minutes left until `until`, refreshed while the row is shown. */
function useMinutesLeft(until) {
    const left = () => (until ? Math.max(0, Math.ceil((Date.parse(until) - Date.now()) / 60000)) : 0);
    const [minutes, setMinutes] = useState(left);
    useEffect(() => {
        if (!until) return undefined;
        const timer = setInterval(() => setMinutes(left()), 10_000);
        return () => clearInterval(timer);
    }, [until]);
    return minutes;
}

function Row({ booking: b, service, tab, user, reload }) {
    const tz = b.provider.timezone;
    const day = ymdIn(b.startAt, tz);
    const can = (action) => b.allowedActions.includes(action);
    const minutes = useMinutesLeft(b.status === 'AWAITING_PAYMENT' ? b.holdExpiresAt : null);
    const to = `/bookings/${b.id}`;
    const [edge, ink] = TONE[b.status] ?? GREY;
    const price = amountText(b.price, b.currency);
    const paid = b.payment?.status === 'SUCCEEDED';
    const area = service?.provider.area;
    const run = (action) => async () => {
        const changed = action === 'cancel' ? await cancelSheet(b, user) : await runCommand(b, action, user);
        if (changed) await reload();
    };
    const directions = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([b.provider.name, area, service?.provider.city].filter(Boolean).join(', '))}`;
    const note =
        b.status === 'AWAITING_PAYMENT'
            ? b.holdExpiresAt && ['timer', t('Time held temporarily') + ' · ' + t('{n} min left', { n: minutes }), 'text-error bg-error-container/40 px-2 rounded-full']
            : b.status === 'PENDING'
              ? ['sync', `${t('Awaiting confirmation')} · ${price}`, 'text-on-surface-variant bg-surface-container px-2 rounded-full']
              : b.payment?.amountRefunded > 0
                ? ['undo', t('Refunded {amount}', { amount: amountText(b.payment.amountRefunded, b.currency) }), 'text-primary']
                : paid && ['credit_card', `${t('Paid online')} · ${price}`, 'text-tertiary'];

    return (
        <article className="booking bg-surface-container-lowest rounded-xl p-space-lg shadow-sm hover:shadow-md transition-all relative overflow-hidden group">
            <div className={`absolute start-0 top-0 bottom-0 w-1.5 ${edge}`} />
            <div className="flex items-center justify-between gap-space-lg">
                <div className="flex items-center gap-space-lg flex-1 min-w-0">
                    <div className="flex flex-col items-center justify-center bg-surface-container-low rounded-xl p-space-md w-28 text-center shrink-0 shadow-sm">
                        <span className={`font-label-sm text-label-sm font-bold tracking-wider uppercase ${ink}`}>{calendarDate(day, { weekday: 'short', day: '2-digit', month: 'short' })}</span>
                        <span className="font-tabular-data text-tabular-data text-on-surface mt-0.5 whitespace-nowrap" dir="ltr">{time(b.startAt, tz)} – {time(b.endAt, tz)}</span>
                        <span className="font-body-sm text-body-sm text-outline mt-1">{tab === 'past' ? calendarDate(day, { year: 'numeric' }) : duration(b.service.durationMin)}</span>
                    </div>
                    <Link to={to} tabIndex={-1} aria-hidden="true" className="relative w-16 h-16 rounded-xl overflow-hidden shrink-0 bg-surface-container shadow-sm">
                        <Picture src={service?.images?.[0]?.thumbUrl} icon="storefront" className="group-hover:scale-105 transition-transform duration-300" />
                    </Link>
                    <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-space-sm mb-1">
                            <StatusPill status={b.status} />
                            {note && (
                                <span className={`inline-flex items-center gap-1 py-0.5 font-body-sm text-body-sm font-medium ${note[2]}`}>
                                    <Ms name={note[0]} className="text-[15px]" />
                                    {note[1]}
                                </span>
                            )}
                        </div>
                        <h2 className="font-headline-sm text-headline-sm text-on-surface truncate">
                            <Link to={to} className="hover:text-primary">{pickField(b.service, 'name')}</Link>
                        </h2>
                        <div className="flex items-center gap-space-xs font-body-md text-body-md text-on-surface-variant mt-0.5">
                            <Ms name={CATEGORY[service?.category?.slug]?.[0] ?? 'storefront'} className="text-[18px] text-outline" />
                            <span className="truncate">{[b.provider.name, area].filter(Boolean).map((v) => t(v)).join(' · ')}</span>
                        </div>
                        {b.staff && (
                            <p className="font-body-sm text-body-sm text-outline mt-1 truncate">
                                {t('Specialist:')} <span className="text-on-surface">{pickField(b.staff, 'name')}</span>
                            </p>
                        )}
                    </div>
                </div>
                <div className="flex flex-col items-end justify-center gap-space-md shrink-0">
                    <div className="text-end">
                        <span className={`font-body-sm text-body-sm block ${b.status === 'CONFIRMED' ? 'text-tertiary font-medium' : 'text-outline'}`}>{b.status === 'CONFIRMED' ? t('Verified Appointment') : t('Total amount')}</span>
                        <span className="font-headline-sm text-headline-sm text-on-surface font-bold whitespace-nowrap">{price}</span>
                    </div>
                    <div className="flex items-center gap-space-sm">
                        {can('pay') ? (
                            <>
                                <Button className={`pay ${primary}`} onClick={run('pay')}>
                                    <Ms name="lock" className="text-[18px]" />
                                    <span>{minutes > 0 ? `${t('Pay now')} · ${t('{n} min left', { n: minutes })}` : t('Pay now')}</span>
                                </Button>
                                <Link to={to} aria-label={t('View details')} title={t('View details')} className="w-10 h-10 rounded-xl bg-surface-container-low hover:bg-surface-container flex items-center justify-center text-on-surface-variant transition-colors">
                                    <Ms name="more_vert" className="text-[20px]" />
                                </Link>
                            </>
                        ) : b.status === 'PENDING' && tab === 'upcoming' ? (
                            <>
                                {can('cancel') && (
                                    <Button className="btn cancel inline-flex items-center justify-center px-space-md py-space-sm rounded-xl text-error hover:bg-error-container/30 font-title-md text-title-md transition-colors" onClick={run('cancel')}>{t('Cancel request')}</Button>
                                )}
                                {can('reschedule') && (
                                    <Link className={quiet} to={`/services/${b.service.id}/book?booking=${b.id}`}>
                                        <Ms name="edit_calendar" className="text-[18px]" />
                                        <span>{t('Change time')}</span>
                                    </Link>
                                )}
                                <Link className={tinted} to={to}>{t('View details')}</Link>
                            </>
                        ) : (
                            <>
                                <Link className={quiet} to={to}>
                                    <Ms name="menu_book" className="text-[18px]" />
                                    <span>{t('View details')}</span>
                                </Link>
                                {can('review') ? (
                                    <Button className={`review-button ${tinted}`} onClick={run('review')}>
                                        <Ms name="star" className="text-[18px]" fill />
                                        <span>{t('Leave a review')}</span>
                                    </Button>
                                ) : tab === 'upcoming' && b.status === 'CONFIRMED' ? (
                                    <a className={tinted} target="_blank" rel="noreferrer" href={directions}>
                                        <Ms name="north_east" flip className="text-[18px]" />
                                        <span>{t('Directions')}</span>
                                    </a>
                                ) : (
                                    <Link className={tinted} to={`/services/${b.service.id}`}>
                                        <Ms name="replay" className="text-[18px]" />
                                        <span>{t('Book again')}</span>
                                    </Link>
                                )}
                            </>
                        )}
                    </div>
                </div>
            </div>
        </article>
    );
}
