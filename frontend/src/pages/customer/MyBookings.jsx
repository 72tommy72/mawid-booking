/** Screen: my_bookings. */
import { useEffect, useState } from 'react';
import { Link, navigate } from '../../router.jsx';
import { t, pickField } from '../../lib/i18n.js';
import { calendarDate, dateTime, money, time, ymdIn, zoneNote } from '../../lib/format.js';
import { runCommand } from '../../lib/bookingActions.js';
import { cancelSheet } from '../../components/booking.jsx';
import { CursorList } from '../../components/Load.jsx';
import { Button } from '../../components/ui.jsx';
import { btn, card, EmptyState, Ms, Screen, StatusPill } from '../../components/kit.jsx';
import DesktopBookings, { loadBookings } from '../desktop/Bookings.jsx';
import { Loaded, useLarge } from '../desktop/shared.jsx';

export default function MyBookings({ query, user }) {
    const tab = query.get('tab') === 'past' ? 'past' : 'upcoming';
    // fixed while the page is open, so "load more" continues the same list
    const [now] = useState(() => new Date(Math.floor(Date.now() / 60000) * 60000).toISOString());
    const [version, setVersion] = useState(0);
    const filter = { as: 'customer', limit: 20, ...(tab === 'upcoming' ? { from: now, order: 'asc' } : { to: now, order: 'desc' }) };
    const reload = () => setVersion((v) => v + 1);
    const large = useLarge();
    const tabClass = (on) =>
        `flex-1 py-2 text-center rounded-lg font-label-md text-label-md font-semibold transition-all ${on ? 'active bg-surface-container-lowest text-primary shadow-sm' : 'text-on-surface-variant'}`;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone.split('/').pop().replaceAll('_', ' ');
    if (large)
        return (
            <Loaded key={tab} variant="B" load={() => loadBookings(tab, now)}>
                {(data, refresh) => <DesktopBookings {...data} tab={tab} now={now} user={user} reload={refresh} />}
            </Loaded>
        );
    return (
        <Screen title={t('Bookings')} icon="calendar_month" boxedIcon tab="bookings" width="wide">
            <div className="px-margin pt-space-sm pb-space-lg flex flex-col md:[&_.list]:grid md:[&_.list]:grid-cols-[repeat(auto-fit,minmax(320px,1fr))] md:[&_.list]:items-start">
                <div className="flex items-center gap-2 py-2 px-3 mb-space-sm bg-surface-container rounded-xl">
                    <Ms name="schedule" className="text-[16px] text-primary" />
                    <span className="font-label-sm text-label-sm text-on-surface-variant">{t("Times are shown in the provider's local time (you are in {zone})", { zone })}</span>
                </div>
                <nav className="tabs flex p-1 mb-space-md bg-surface-container rounded-xl md:max-w-sm">
                    <Link to="/bookings" className={tabClass(tab === 'upcoming')}>{t('Upcoming')}</Link>
                    <Link to="/bookings?tab=past" className={tabClass(tab === 'past')}>{t('Past')}</Link>
                </nav>
                <CursorList
                    key={`${tab} ${version}`}
                    path="/bookings"
                    query={filter}
                    empty={
                        <EmptyState icon="calendar_today" title={tab === 'upcoming' ? t('No upcoming bookings') : t('No past bookings')} text={t('When you book a clinic, salon, or studio, your appointments appear here.')}>
                            <Link className={btn.primary} to="/">
                                <Ms name="search" className="text-[20px]" />
                                {t('Find a service')}
                            </Link>
                        </EmptyState>
                    }
                >
                    {(b) =>
                        tab === 'upcoming' ? <Upcoming key={b.id} booking={b} user={user} reload={reload} /> : <Past key={b.id} booking={b} user={user} reload={reload} />
                    }
                </CursorList>
            </div>
        </Screen>
    );
}

/** Whole minutes left until `until`, refreshed while the card is shown. */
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

const InfoRow = ({ icon, title, text, children }) => (
    <div className="flex items-center gap-3 p-2 rounded-xl bg-surface-container-low">
        <span className="w-10 h-10 rounded-lg bg-surface-container flex items-center justify-center text-primary shrink-0">
            <Ms name={icon} className="text-[20px]" />
        </span>
        <span className="flex flex-col min-w-0 flex-1">
            <span className="font-label-sm text-label-sm text-on-surface truncate">{title}</span>
            {text && <span className="font-body-sm text-body-sm text-secondary truncate">{text}</span>}
        </span>
        {children}
    </div>
);

const soft = 'btn h-11 px-4 rounded-xl bg-surface-container text-primary font-label-md text-label-md font-semibold flex items-center justify-center gap-2';

function Upcoming({ booking: b, user, reload }) {
    const tz = b.provider.timezone;
    const day = ymdIn(b.startAt, tz);
    const minutes = useMinutesLeft(b.status === 'AWAITING_PAYMENT' ? b.holdExpiresAt : null);
    const can = (action) => b.allowedActions.includes(action);
    const to = `/bookings/${b.id}`;
    return (
        <article className={`booking p-4 flex flex-col gap-3 ${card}`}>
            <Link to={to} className="flex items-start justify-between gap-3">
                <span className="flex items-center gap-3 min-w-0">
                    <span className="w-12 min-h-14 rounded-xl bg-surface-container-high flex flex-col items-center justify-center text-center p-1 shrink-0">
                        <span className="text-[10px] font-bold text-secondary uppercase tracking-wider">{calendarDate(day, { weekday: 'short' })}</span>
                        <span className="font-headline-sm text-headline-sm font-bold text-on-surface leading-none">{calendarDate(day, { day: '2-digit' })}</span>
                        <span className="text-[9px] text-secondary font-semibold uppercase">{calendarDate(day, { month: 'short' })}</span>
                    </span>
                    <span className="min-w-0">
                        <span className="flex items-center gap-1.5">
                            <Ms name="alarm" className="text-[14px] text-secondary" />
                            <span className="font-label-sm text-label-sm font-semibold text-on-surface" dir="ltr">{time(b.startAt, tz)} – {time(b.endAt, tz)}</span>
                        </span>
                        <span className="block font-title-md text-title-md text-on-surface tracking-tight">{pickField(b.service, 'name')}</span>
                        <span className="block font-body-sm text-body-sm text-secondary truncate">
                            {[b.provider.name, zoneNote(tz)].filter(Boolean).map((v) => t(v)).join(' · ')}
                        </span>
                    </span>
                </span>
                <StatusPill status={b.status} />
            </Link>
            <InfoRow icon={b.staff ? 'person' : 'storefront'} title={b.staff?.name ?? b.provider.name} text={b.status === 'PENDING' ? t('Awaiting confirmation') : undefined}>
                <span className="text-end shrink-0">
                    <span className="block text-[11px] text-secondary">{b.payment?.status === 'SUCCEEDED' ? t('Paid') : t('Total')}</span>
                    <span className="font-tabular-data text-tabular-data text-on-surface font-bold">{money(b.price, b.currency)}</span>
                </span>
            </InfoRow>
            {can('pay') ? (
                <div className="flex flex-col gap-2 pt-1">
                    {b.holdExpiresAt && (
                        <div className="flex items-center justify-between text-[11px] text-error px-0.5 font-medium">
                            <span className="flex items-center gap-1">
                                <Ms name="hourglass_top" className="text-[14px]" />
                                {t('Time held temporarily')}
                            </span>
                            <span className="font-tabular-data">{t('{n} min left', { n: minutes })}</span>
                        </div>
                    )}
                    <div className="flex items-center gap-2">
                        <Button
                            className={`pay flex-1 ${btn.primary} !h-11`}
                            onClick={async () => {
                                if (await runCommand(b, 'pay', user)) reload();
                            }}
                        >
                            <Ms name="lock_clock" className="text-[18px]" />
                            {minutes > 0 ? `${t('Pay now')} · ${t('{n} min left', { n: minutes })}` : t('Pay now')}
                        </Button>
                        <Link to={to} aria-label={t('View details')} className="w-11 h-11 rounded-xl bg-surface-container flex items-center justify-center text-on-surface">
                            <Ms name="more_vert" className="text-[20px]" />
                        </Link>
                    </div>
                </div>
            ) : b.status === 'PENDING' ? (
                <div className="flex items-center justify-end gap-2">
                    {can('cancel') && (
                        <Button
                            className="btn cancel h-11 px-4 rounded-xl text-error font-label-md text-label-md font-semibold"
                            onClick={async () => {
                                if (await cancelSheet(b, user)) reload();
                            }}
                        >
                            {t('Cancel request')}
                        </Button>
                    )}
                    {can('reschedule') ? (
                        <Link className={soft} to={`/services/${b.service.id}/book?booking=${b.id}`}>{t('Change time')}</Link>
                    ) : (
                        <Link className={soft} to={to}>{t('View details')}</Link>
                    )}
                </div>
            ) : (
                <div className="flex items-center gap-2">
                    <Link className={`flex-1 ${soft}`} to={to}>
                        <Ms name="receipt_long" className="text-[18px]" />
                        {t('View details')}
                    </Link>
                    {b.status === 'CONFIRMED' && (
                        <a className={soft} target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.provider.name)}`}>
                            <Ms name="near_me" className="text-[18px]" />
                            {t('Directions')}
                        </a>
                    )}
                </div>
            )}
        </article>
    );
}

function Past({ booking: b, user, reload }) {
    const tz = b.provider.timezone;
    const can = (action) => b.allowedActions.includes(action);
    return (
        <article className={`booking p-4 flex flex-col gap-3 ${card}`}>
            <Link to={`/bookings/${b.id}`} className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                    <span className="block font-label-sm text-label-sm font-semibold text-secondary mb-0.5">{dateTime(b.startAt, tz)}</span>
                    <span className="block font-title-md text-title-md text-on-surface">{pickField(b.service, 'name')}</span>
                    <span className="block font-body-sm text-body-sm text-secondary">{pickField(b.provider, 'name')}</span>
                </span>
                <StatusPill status={b.status} />
            </Link>
            <div className="flex items-center justify-between gap-space-sm bg-surface-container-low p-2.5 rounded-xl">
                <span className="font-tabular-data text-tabular-data text-on-surface">
                    {b.payment?.amountRefunded > 0 ? t('Refunded {amount}', { amount: money(b.payment.amountRefunded, b.currency) }) : money(b.price, b.currency)}
                </span>
                {can('review') ? (
                    <Button
                        className="btn review-button inline-flex items-center gap-1 text-primary font-label-md text-label-md font-semibold"
                        onClick={async () => {
                            if (await runCommand(b, 'review', user)) reload();
                        }}
                    >
                        <Ms name="star" fill className="text-[16px]" />
                        {t('Leave a review')}
                    </Button>
                ) : (
                    <button type="button" className="inline-flex items-center gap-1 text-primary font-label-md text-label-md font-semibold" onClick={() => navigate(`/services/${b.service.id}`)}>
                        {t('Book again')}
                        <Ms name="arrow_forward" flip className="text-[16px]" />
                    </button>
                )}
            </div>
        </article>
    );
}
