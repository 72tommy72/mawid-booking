/** Screens: booking_details, booking_requested_confirmed and pay_to_confirm. */
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { useMedia } from '../../hooks.js';
import { Link, navigate, withQuery } from '../../router.jsx';
import { t, pickField } from '../../lib/i18n.js';
import { ago, date, dateTime, duration, money, timeRange } from '../../lib/format.js';
import { refundable, refundDialog, runCommand } from '../../lib/bookingActions.js';
import { cancelSheet, reviewSheet } from '../../components/booking.jsx';
import Load from '../../components/Load.jsx';
import { Banner, Button } from '../../components/ui.jsx';
import { btn, card, IconButton, Img, MapPreview, Ms, Screen, StatusPill } from '../../components/kit.jsx';
import { confirmDialog, toast } from '../../components/overlays.jsx';
import Frame from '../../components/desktop/frame.jsx';
import { DesktopDone, DesktopPay } from '../desktop/Booking.jsx';
import DesktopDetails from '../desktop/Details.jsx';
import { useLarge } from '../desktop/shared.jsx';
import { addressOf, addToCalendar, copy, mapsLink, reference, useCountdown, useWaitForPayment, zoneOf } from './bookingParts.js';

export default function BookingDetails({ params, query, user }) {
    const { id } = params;
    const fresh = Boolean(query.get('new'));
    const [paying, setPaying] = useState(false);
    // "just booked" fills a phone; on larger screens it keeps the top bar
    const roomy = useMedia('(min-width: 768px)');
    const large = useLarge();
    const load = async () => {
        const [{ data: booking }, { data: events }] = await Promise.all([api.get(`/bookings/${id}`), api.get(`/bookings/${id}/events`)]);
        // pictures and the address; the booking stands on its own without them
        const optional = (path) => api.get(path).then((r) => r.data, () => null);
        const [service, provider] = await Promise.all([optional(`/services/${booking.service.id}`), optional(`/providers/${booking.provider.id}`)]);
        return { booking, events, service, provider };
    };
    const isDone = (b) => fresh && b.status !== 'AWAITING_PAYMENT';
    const isPay = (b) => b.status === 'AWAITING_PAYMENT' && b.allowedActions.includes('pay');
    // wide screens have their own designs, for the customer's view of the booking
    if (large)
        return (
            <Load
                load={load}
                frame={(state) => (
                    <Frame variant="C">
                        <main id="view" className="w-full pt-20 flex-1">{state}</main>
                    </Frame>
                )}
            >
                {(data, reload) => {
                    const props = { ...data, reload, query, user };
                    if (isDone(data.booking)) return <DesktopDone {...props} details={() => navigate(withQuery({ new: null }), { replace: true })} />;
                    if (isPay(data.booking)) return <DesktopPay {...props} />;
                    return <DesktopDetails {...props} />;
                }}
            </Load>
        );
    return (
        <Screen title={paying ? t('Review & payment') : t('Booking details')} back={fresh && roomy && !paying ? undefined : '/bookings'} bare={fresh && !roomy} width="split">
            <Load load={load}>
                {(data, reload) => {
                    const props = { ...data, reload, query, user };
                    if (isDone(data.booking)) return <Done {...props} />;
                    if (isPay(data.booking)) return <Pay {...props} onShown={setPaying} />;
                    return <Details {...props} />;
                }}
            </Load>
        </Screen>
    );
}

/* ---------------------------------------------------------------- just booked */

function Done({ booking: b, service, provider }) {
    const tz = b.provider.timezone;
    const confirmed = b.status === 'CONFIRMED';
    const address = addressOf(provider);
    const details = () => navigate(withQuery({ new: null }), { replace: true });
    const Row = ({ icon, tone = 'text-primary', label, title, text, children }) => (
        <div className="flex items-start gap-space-sm p-2 rounded-lg bg-surface-container-low">
            <span className={`w-8 h-8 rounded-lg bg-surface-container flex items-center justify-center shrink-0 ${tone}`}>
                <Ms name={icon} className="text-[20px]" />
            </span>
            <span className="flex flex-col min-w-0 flex-1">
                <span className="font-label-sm text-label-sm text-on-surface-variant">{label}</span>
                <span className="font-label-md text-label-md text-on-surface font-semibold">{title}</span>
                {text && <span className="font-body-sm text-body-sm text-secondary">{text}</span>}
            </span>
            {children}
        </div>
    );
    return (
        <div className="done flex flex-col px-margin pb-space-xl md:grid md:grid-cols-2 md:grid-rows-[auto_1fr] md:items-start md:gap-x-space-lg md:pt-space-lg">
            <div className="flex items-center justify-between py-space-sm md:hidden">
                <span className="flex items-center gap-space-xs">
                    <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-secondary-container text-on-secondary-fixed">
                        <Ms name="verified" className="text-[18px]" />
                    </span>
                    <span className="font-label-md text-label-md text-on-surface">Mawid</span>
                </span>
                <IconButton icon="close" label={t('Close')} className="bg-surface-container" onClick={details} />
            </div>
            <div className="flex flex-col items-center text-center mt-space-sm mb-space-md md:col-start-1 md:row-start-1 md:mt-0 md:rounded-xl md:bg-surface-container-lowest md:p-space-lg md:shadow-sm">
                <span className="w-20 h-20 mb-space-md rounded-full bg-gradient-to-tr from-primary to-primary-container p-[3px] shadow-lg flex items-center justify-center">
                    <span className="w-full h-full rounded-full bg-surface-container-lowest flex items-center justify-center">
                        <span className="w-14 h-14 rounded-full bg-gradient-to-br from-tertiary to-tertiary-container text-on-tertiary flex items-center justify-center shadow-inner">
                            <Ms name="check" className="text-[32px] font-bold" />
                        </span>
                    </span>
                </span>
                <h1 className="font-headline-lg-mobile text-headline-lg-mobile text-on-surface tracking-tight mb-space-xs">
                    {confirmed ? t("You're booked!") : b.status === 'PENDING' ? t('Request sent') : t('Booking details')}
                </h1>
                <div className="mb-space-sm">
                    <StatusPill status={b.status} />
                </div>
                <p className="font-body-md text-body-md text-on-surface-variant max-w-[310px] leading-relaxed">
                    {confirmed ? t('Your time is reserved.') : b.status === 'PENDING' ? t("{name} will confirm soon. We'll notify you once it's reviewed.", { name: b.provider.name }) : ''}
                </p>
                <div className="mt-space-md inline-flex items-center gap-2 px-space-md py-1.5 bg-surface-container rounded-full text-on-surface-variant font-label-sm text-label-sm">
                    <Ms name="tag" className="text-[16px] text-primary" />
                    <span>
                        {t('Booking ID:')} <strong className="text-on-surface font-tabular-data" dir="ltr">{reference(b)}</strong>
                    </span>
                    <button type="button" className="text-primary" aria-label={t('Copy')} onClick={() => copy(b.id)}>
                        <Ms name="content_copy" className="text-[16px]" />
                    </button>
                </div>
            </div>
            <div className={`p-space-md mb-space-md flex flex-col gap-space-sm md:col-start-2 md:row-start-1 md:row-span-2 ${card}`}>
                <div className="flex items-start gap-space-md mb-space-xs">
                    <Img src={service?.images?.[0]?.thumbUrl} icon="storefront" className="w-14 h-14 rounded-xl shrink-0 shadow-sm" />
                    <div className="min-w-0 flex-1">
                        <h2 className="font-title-md text-title-md text-on-surface truncate">{pickField(b.service, 'name')}</h2>
                        <p className="font-body-sm text-body-sm text-on-surface-variant truncate">{[b.provider.name, b.staff?.name].filter(Boolean).map((v) => t(v)).join(' · ')}</p>
                    </div>
                </div>
                <Row icon="calendar_clock" label={t('Scheduled time')} title={`${date(b.startAt, tz)} · ${timeRange(b.startAt, b.endAt, tz)}`} text={zoneOf(tz)} />
                <Row icon="payments" tone="text-tertiary" label={t('Payment details')} title={money(b.price, b.currency)} text={b.payment?.status === 'SUCCEEDED' ? t('Paid') : t('Paid at the visit')} />
                {address.length > 0 && (
                    <Row icon="location_on" tone="text-error" label={t('Location')} title={<bdi>{address[0]}</bdi>} text={<bdi>{address.slice(1).join(', ')}</bdi>}>
                        <a className="self-center flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-container font-label-sm text-label-sm text-on-surface" target="_blank" rel="noreferrer" href={mapsLink(b, provider)}>
                            <Ms name="directions" className="text-[16px]" />
                            {t('Maps')}
                        </a>
                    </Row>
                )}
                <MapPreview location={provider?.location} className="h-24 md:h-56" />
            </div>
            <div className="flex flex-col gap-space-sm md:col-start-1 md:row-start-2">
                <button type="button" className={btn.soft} onClick={() => addToCalendar(b)}>
                    <Ms name="calendar_add_on" className="text-[20px]" />
                    {t('Add to calendar')}
                </button>
                <button type="button" className={`details ${btn.primary}`} onClick={details}>
                    {t('View booking details')}
                    <Ms name="arrow_forward" flip className="text-[20px]" />
                </button>
                <Link to="/" className={btn.text}>{t('Back to Discover')}</Link>
            </div>
        </div>
    );
}

/* ---------------------------------------------------------------- waiting for payment */

const HoldTimer = ({ until }) => {
    const left = useCountdown(until);
    return (
        <div className="hold flex items-start gap-space-sm p-space-md rounded-xl bg-amber-50 text-amber-900">
            <Ms name="schedule" className="text-amber-600 text-[22px]" />
            <div>
                <p className="font-label-md text-label-md font-semibold">
                    {t("We're holding your time")} — <span dir="ltr">{left}</span>
                </p>
                <p className="font-body-sm text-body-sm">{t('Complete the payment to secure your appointment before the timer ends.')}</p>
            </div>
        </div>
    );
};

function Pay({ booking: b, service, provider, reload, query, user, onShown }) {
    // the top bar names this state differently
    useEffect(() => {
        onShown(true);
        return () => onShown(false);
    }, [onShown]);
    const tz = b.provider.timezone;
    const waiting = query.get('payment') === 'done';
    useWaitForPayment(waiting, reload);
    return (
        <div className="px-margin pt-space-md pb-space-lg flex flex-col gap-space-md md:grid md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] md:items-start">
            <div className="flex flex-col gap-space-md">
            {b.holdExpiresAt && <HoldTimer until={b.holdExpiresAt} />}
            {waiting && <Banner kind="warn" icon="hourglass_top">{t('Checking your payment…')}</Banner>}
            <div className={`p-space-md flex flex-col gap-space-sm ${card}`}>
                <div className="flex items-start justify-between gap-space-sm">
                    <div className="flex items-center gap-space-md min-w-0">
                        <Img src={service?.images?.[0]?.thumbUrl} icon="storefront" className="w-12 h-12 rounded-xl shrink-0" />
                        <div className="min-w-0">
                            <h2 className="font-title-md text-title-md text-on-surface">{pickField(b.service, 'name')}</h2>
                            <p className="font-body-sm text-body-sm text-on-surface-variant truncate">{[b.provider.name, b.staff?.name].filter(Boolean).map((v) => t(v)).join(' · ')}</p>
                        </div>
                    </div>
                    <StatusPill status={b.status} />
                </div>
                <div className="h-px bg-surface-container" />
                <p className="flex items-center gap-2 font-label-md text-label-md text-on-surface">
                    <Ms name="calendar_today" className="text-[18px] text-primary" />
                    {date(b.startAt, tz)}, {timeRange(b.startAt, b.endAt, tz)} ({zoneOf(tz)})
                </p>
                {addressOf(provider).length > 0 && (
                    <p className="flex items-center gap-2 font-body-sm text-body-sm text-on-surface-variant">
                        <Ms name="location_on" className="text-[18px]" />
                        <bdi>{addressOf(provider).join(', ')}</bdi>
                    </p>
                )}
                <div className="h-px bg-surface-container" />
                <div className="flex items-center justify-between">
                    <span className="font-body-md text-body-md text-on-surface-variant">{t('Total amount')}</span>
                    <span className="font-headline-md text-headline-md text-on-surface font-bold">{money(b.price, b.currency)}</span>
                </div>
            </div>
            </div>
            <div className="flex flex-col gap-space-md md:sticky md:top-20 md:rounded-xl md:bg-surface-container-lowest md:p-space-md md:shadow-sm">
            <Button
                className={`pay ${btn.primary} !h-[52px]`}
                onClick={async () => {
                    if (await runCommand(b, 'pay', user)) await reload();
                }}
            >
                <Ms name="lock" className="text-[20px]" />
                {t('Pay {amount}', { amount: money(b.price, b.currency) })}
            </Button>
            {b.allowedActions.includes('cancel') && (
                <Button
                    className={`cancel ${btn.text}`}
                    onClick={async () => {
                        if (await cancelSheet(b, user)) await reload();
                    }}
                >
                    {t('Cancel booking')}
                </Button>
            )}
            </div>
        </div>
    );
}

/* ---------------------------------------------------------------- details */

const Section = ({ icon, title, aside, children }) => (
    <section className={`p-4 flex flex-col gap-3 ${card}`}>
        <div className="flex items-center justify-between gap-space-sm">
            <h2 className="flex items-center gap-2 font-title-md text-title-md text-on-surface">
                <Ms name={icon} className="text-primary text-[20px]" />
                {title}
            </h2>
            {aside}
        </div>
        {children}
    </section>
);

const Fact = ({ icon, label, title, text, children }) => (
    <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-lg bg-surface-container flex items-center justify-center text-primary shrink-0">
            <Ms name={icon} className="text-[20px]" />
        </span>
        <div className="min-w-0">
            <p className="font-label-sm text-[11px] text-secondary uppercase tracking-wider">{label}</p>
            <p className="font-title-md text-title-md text-on-surface">{title}</p>
            {text && <p className="font-body-sm text-body-sm text-on-surface-variant">{text}</p>}
            {children}
        </div>
    </div>
);

const REFUND_TONE = {
    SUCCEEDED: ['check_circle', 'bg-tertiary-fixed/20 border-s-tertiary text-tertiary'],
    FAILED: ['warning', 'bg-error-container/30 border-s-error text-error'],
};

function Details({ booking: b, events, service, provider, reload, user }) {
    const tz = b.provider.timezone;
    const can = (action) => b.allowedActions.includes(action);
    const asCustomer = user.id === b.customer.id;
    const canRefund = !asCustomer && (user.id === b.provider.id || user.role === 'ADMIN') && refundable(b) > 0;
    const address = addressOf(provider);
    const run = (action) => async () => {
        const changed = action === 'cancel' ? await cancelSheet(b, user) : await runCommand(b, action, user);
        if (changed) await reload();
    };
    const calendar = ['PENDING', 'CONFIRMED'].includes(b.status);
    const wide = 'w-full h-12 font-title-md text-title-md';

    return (
        <div className="details px-margin pt-space-md pb-space-lg flex flex-col gap-space-md lg:grid lg:grid-cols-2 lg:items-start">
            <div className="flex min-w-0 flex-col gap-space-md">
            <div className={`p-5 flex flex-col gap-4 ${card}`}>
                <div className="flex items-center justify-between gap-space-sm">
                    <StatusPill status={b.status} />
                    <span className="flex items-center gap-1.5">
                        <span className="font-label-sm text-label-sm text-on-surface-variant">
                            {t('Ref:')} <span dir="ltr">{reference(b)}</span>
                        </span>
                        <button type="button" className="p-1 rounded-lg text-primary hover:bg-surface-container" aria-label={t('Copy')} onClick={() => copy(b.id)}>
                            <Ms name="content_copy" className="text-[18px]" />
                        </button>
                    </span>
                </div>
                <Link to={`/providers/${b.provider.id}`} className="provider flex items-center gap-3.5">
                    <Img src={provider?.avatar?.thumbUrl} icon="storefront" className="w-14 h-14 rounded-full shrink-0 shadow-sm" />
                    <span className="flex-1 min-w-0">
                        <span className="block font-title-md text-title-md text-on-surface truncate">{pickField(b.provider, 'name')}</span>
                        {provider && <span className="block font-body-sm text-body-sm text-on-surface-variant truncate">{[provider.area, provider.city].filter(Boolean).map((v) => t(v)).join(', ')}</span>}
                        <span className="inline-flex items-center gap-0.5 mt-0.5 font-label-sm text-label-sm text-primary">
                            {t('View profile')}
                            <Ms name="chevron_right" flip className="text-[14px]" />
                        </span>
                    </span>
                </Link>
                <Link to={`/services/${b.service.id}`} className="p-3 bg-surface-container-low rounded-lg flex items-center justify-between gap-space-sm">
                    <span className="flex items-center gap-2.5 min-w-0">
                        <span className="w-8 h-8 rounded-full bg-primary-fixed flex items-center justify-center text-primary shrink-0">
                            <Ms name="event_available" className="text-[18px]" />
                        </span>
                        <span className="min-w-0">
                            <span className="block font-label-md text-label-md text-on-surface font-semibold truncate">{pickField(b.service, 'name')}</span>
                            {b.staff && <span className="block font-body-sm text-body-sm text-on-surface-variant">{t('with {name}', { name: b.staff.name })}</span>}
                        </span>
                    </span>
                    <span className="flex items-center gap-1 text-on-surface-variant shrink-0 bg-surface-container-lowest px-2.5 py-1 rounded-full">
                        <Ms name="schedule" className="text-[15px]" />
                        <span className="font-tabular-data text-tabular-data text-on-surface">{duration(b.service.durationMin)}</span>
                    </span>
                </Link>
            </div>

            <div className={`p-4 flex flex-col gap-4 ${card}`}>
                <Fact icon="calendar_today" label={t('Date & time')} title={date(b.startAt, tz)} text={`${timeRange(b.startAt, b.endAt, tz, ' – ')} (${zoneOf(tz)})`} />
                {address.length > 0 && (
                    <Fact icon="location_on" label={t('Location')} title={<bdi>{address[0]}</bdi>} text={<bdi>{address.slice(1).join(', ')}</bdi>}>
                        <a className="inline-flex items-center gap-1 mt-1.5 px-2.5 py-1 rounded-lg bg-surface-container font-label-sm text-label-sm text-primary" target="_blank" rel="noreferrer" href={mapsLink(b, provider)}>
                            <Ms name="directions" className="text-[16px]" />
                            {t('Open in Maps')}
                        </a>
                    </Fact>
                )}
                {!asCustomer && (
                    <Fact icon="person" label={t('Customer')} title={pickField(b.customer, 'name')}>
                        {b.customer.phone && (
                            <a href={`tel:${b.customer.phone.replace(/[^+\d]/g, '')}`} className="font-body-sm text-body-sm text-primary" dir="ltr">
                                {b.customer.phone}
                            </a>
                        )}
                    </Fact>
                )}
                {b.notes && (
                    <div className="p-3 rounded-lg bg-surface-container-low">
                        <p className="flex items-center gap-1 font-label-sm text-label-sm text-on-surface font-semibold">
                            <Ms name="edit_note" className="text-[16px]" />
                            {t('Notes for the provider')}
                        </p>
                        <p dir="auto" className="font-body-sm text-body-sm text-on-surface-variant italic mt-1">{b.notes}</p>
                    </div>
                )}
            </div>

            {(b.cancelReason || (asCustomer && can('cancel') && b.customerCancellationDeadline)) && (
                <div className="bg-surface-container-low rounded-xl p-4 flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-secondary-fixed flex items-center justify-center text-secondary shrink-0">
                        <Ms name="info" className="text-[16px]" />
                    </span>
                    <div>
                        <p className="font-label-sm text-label-sm text-on-surface font-semibold">{b.cancelReason ? t('Reason') : t('Cancellation policy')}</p>
                        <p className="font-body-sm text-body-sm text-on-surface-variant mt-0.5">
                            {b.cancelReason || t('Free until {time}', { time: dateTime(b.customerCancellationDeadline, tz) })}
                        </p>
                    </div>
                </div>
            )}

            </div>
            <div className="flex min-w-0 flex-col gap-space-md">
            <div className="actions flex flex-col gap-space-sm">
                {can('confirm') && <Button className={`${btn.primary} ${wide}`} onClick={run('confirm')}>{t('Confirm')}</Button>}
                {can('complete') && <Button className={`${btn.primary} ${wide}`} onClick={run('complete')}>{t('Complete')}</Button>}
                {can('review') && (
                    <Button className={`review-button ${btn.primary} ${wide}`} onClick={run('review')}>
                        <Ms name="star" className="text-[20px]" />
                        {t('Write a review')}
                    </Button>
                )}
                {can('no-show') && <Button className={`${btn.soft} ${wide}`} onClick={run('no-show')}>{t('No-show')}</Button>}
                {can('reject') && <Button className={`${btn.dangerSoft} ${wide}`} onClick={run('reject')}>{t('Decline')}</Button>}
                {(can('reschedule') || can('cancel')) && (
                    <div className="grid grid-flow-col auto-cols-fr gap-space-sm">
                        {can('reschedule') && (
                            <Link className={`reschedule ${btn.soft} !h-12`} to={`/services/${b.service.id}/book?booking=${b.id}`}>
                                <Ms name="edit_calendar" className="text-[20px]" />
                                {t('Reschedule')}
                            </Link>
                        )}
                        {can('cancel') && (
                            <Button className={`cancel ${btn.dangerSoft} !h-12`} onClick={run('cancel')}>
                                <Ms name="cancel" className="text-[20px]" />
                                {t('Cancel booking')}
                            </Button>
                        )}
                    </div>
                )}
                {calendar && (
                    <button type="button" className={`calendar ${btn.soft}`} onClick={() => addToCalendar(b)}>
                        <Ms name="event" className="text-[18px]" />
                        {t('Add to calendar')} (.ics)
                    </button>
                )}
                {!can('review') && ['COMPLETED', 'CANCELLED', 'REJECTED', 'EXPIRED'].includes(b.status) && (
                    <Link className={btn.soft} to={`/services/${b.service.id}`}>
                        <Ms name="replay" className="text-[18px]" />
                        {t('Book again')}
                    </Link>
                )}
                {asCustomer && b.reviewId && (
                    <div className={`flex items-center justify-between gap-space-sm p-3 ${card}`}>
                        <span className="font-label-md text-label-md text-on-surface-variant">{t('You reviewed this visit')}</span>
                        <span className="flex gap-space-sm">
                            <Button
                                className="btn edit-review px-3 py-1.5 rounded-lg bg-surface-container text-primary font-label-md text-label-md"
                                onClick={async () => {
                                    const { data } = await api.get(`/services/${b.service.id}/reviews`, { limit: 50 });
                                    const current = data.find((r) => r.id === b.reviewId) ?? {};
                                    if (await reviewSheet(t('Edit your review'), current, (v) => api.patch(`/reviews/${b.reviewId}`, v), b)) toast(t('Saved'));
                                }}
                            >
                                {t('Edit')}
                            </Button>
                            <Button
                                className="btn delete-review px-3 py-1.5 rounded-lg text-error font-label-md text-label-md"
                                onClick={async () => {
                                    if (await confirmDialog({ title: t('Delete your review?'), danger: true, submit: () => api.del(`/reviews/${b.reviewId}`) })) await reload();
                                }}
                            >
                                {t('Delete')}
                            </Button>
                        </span>
                    </div>
                )}
            </div>

            {b.payment && (
                <Section icon="receipt_long" title={t('Payment details')} aside={<span className="px-2 py-0.5 rounded-full bg-surface-container font-label-sm text-label-sm text-on-surface-variant">{t(`status.${b.payment.status}`)}</span>}>
                    <div className="flex items-center justify-between font-body-md text-body-md">
                        <span className="text-on-surface-variant">{pickField(b.service, 'name')}</span>
                        <span className="font-semibold text-on-surface">{money(b.price, b.currency)}</span>
                    </div>
                    {b.discount > 0 && (
                        <div className="flex items-center justify-between font-body-sm text-body-sm text-tertiary">
                            <span>{t('Discount')}{b.couponCode && ` (${b.couponCode})`}</span>
                            <span>−{money(b.discount, b.currency)}</span>
                        </div>
                    )}
                    {b.payment.succeededAt && (
                        <div className="flex items-center justify-between font-body-sm text-body-sm text-secondary">
                            <span>{t('Paid on')}</span>
                            <span>{dateTime(b.payment.succeededAt, tz)}</span>
                        </div>
                    )}
                    {b.payment.refunds.map((r) => {
                        const [icon, tone] = REFUND_TONE[r.status] ?? ['hourglass_top', 'bg-surface-container-low border-s-primary text-primary'];
                        return (
                            <div className={`refund flex items-start gap-2 p-3 rounded-lg border-s-4 ${tone}`} key={r.id}>
                                <Ms name={icon} className="text-[18px]" />
                                <span className="flex-1 min-w-0">
                                    <span className="block font-label-md text-label-md text-on-surface font-semibold">{t('Refund of {amount}', { amount: money(r.amount, b.payment.currency) })}</span>
                                    <span className="block font-body-sm text-body-sm text-on-surface-variant">{r.reason}</span>
                                </span>
                                <span className="font-label-sm text-label-sm">{t(`status.${r.status}`)}</span>
                            </div>
                        );
                    })}
                    {canRefund && (
                        <Button
                            className={btn.soft}
                            onClick={async () => {
                                if (await refundDialog(b)) await reload();
                            }}
                        >
                            {t('Refund')}
                        </Button>
                    )}
                </Section>
            )}

            <Section icon="history" title={t('Booking activity')} aside={<span className="font-label-sm text-label-sm text-secondary">{t('{n} events', { n: events.length })}</span>}>
                <ol className="timeline flex flex-col">
                    {events.map((e, i) => (
                        <li className="flex gap-3" key={e.id}>
                            <span className="flex flex-col items-center">
                                <span className="w-3 h-3 mt-1 rounded-full bg-primary ring-4 ring-primary-fixed" />
                                {i < events.length - 1 && <span className="flex-1 w-0.5 bg-surface-container-high my-1" />}
                            </span>
                            <span className="flex-1 pb-space-md">
                                <span className="flex items-center gap-space-sm flex-wrap">
                                    <span className="font-label-md text-label-md text-on-surface font-semibold">{t(`event.${e.type}`)}</span>
                                    {[b.customer.id, b.provider.id].includes(e.actor?.id) && (
                                        <span className="px-2 py-0.5 rounded-full bg-surface-container font-label-sm text-label-sm text-on-surface-variant">
                                            {e.actor.id === b.customer.id ? t('Customer') : t('Provider')}
                                        </span>
                                    )}
                                </span>
                                {e.metadata?.from?.startAt && e.metadata?.to?.startAt && (
                                    <span className="block font-body-sm text-body-sm text-on-surface-variant">
                                        {dateTime(e.metadata.from.startAt, tz)} → {dateTime(e.metadata.to.startAt, tz)}
                                    </span>
                                )}
                                {e.reason && <span className="block font-body-sm text-body-sm text-on-surface-variant">{e.reason}</span>}
                                <span className="block font-body-sm text-body-sm text-secondary">
                                    {e.actor?.name ?? t('System')} · {ago(e.createdAt)}
                                </span>
                            </span>
                        </li>
                    ))}
                </ol>
            </Section>
            </div>
        </div>
    );
}
