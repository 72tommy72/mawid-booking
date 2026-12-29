/** Screens: review_your_booking and that_time_is_no_longer_available. */
import { useState } from 'react';
import { api, postOnce } from '../../api/client.js';
import { Link, navigate, Navigate } from '../../router.jsx';
import { errorMessage, t, pickField } from '../../lib/i18n.js';
import { date, duration, money, time, ymdIn, zoneNote } from '../../lib/format.js';
import Load from '../../components/Load.jsx';
import { Form, FormError, SubmitButton } from '../../components/form.jsx';
import { BottomBar, btn, card, Img, Ms, Screen } from '../../components/kit.jsx';
import Frame from '../../components/desktop/frame.jsx';
import { DesktopReview } from '../desktop/Booking.jsx';
import { Loaded, useLarge } from '../desktop/shared.jsx';

/** The chosen time stopped being available between looking and booking. */
const TIME_GONE = ['SLOT_TAKEN', 'OUTSIDE_WORKING_HOURS', 'PROVIDER_UNAVAILABLE', 'NO_STAFF_AVAILABLE', 'TOO_SOON'];

export default function ReviewBooking({ params, query }) {
    const { id } = params;
    const large = useLarge();
    const startAt = query.get('startAt');
    const staffId = query.get('staff') || undefined;
    if (!startAt || Number.isNaN(Date.parse(startAt))) return <Navigate to={`/services/${id}/book`} />;
    const load = async () => {
        const { data: service } = await api.get(`/services/${id}`);
        const staff = staffId ? (await api.get(`/providers/${service.provider.id}/staff`)).data.find((m) => m.id === staffId) : null;
        // the street address is on the provider's public page
        const provider = await api.get(`/providers/${service.provider.id}`).then((r) => r.data, () => null);
        return { service, staff, provider };
    };
    const summary = (data) => <Summary {...data} staffId={staffId} startAt={startAt} />;
    if (large)
        return (
            <Loaded variant="B" load={load}>
                {summary}
            </Loaded>
        );
    return (
        <Screen width="split" title={t('Review your booking')} back={`/services/${id}/book`}>
            <Load load={load}>{summary}</Load>
        </Screen>
    );
}

const Line = ({ icon, title, text }) => (
    <div className="flex items-start gap-3 px-1">
        <span className="w-8 h-8 rounded-lg bg-surface-container flex items-center justify-center shrink-0 text-primary">
            <Ms name={icon} className="text-[20px]" />
        </span>
        <span className="flex flex-col">
            <span className="font-label-md text-label-md text-on-surface font-semibold">{title}</span>
            {text && <span className="font-body-sm text-body-sm text-secondary">{text}</span>}
        </span>
    </div>
);

const kind = (s) => (s.requiresPrepayment ? t('Pay when booking') : s.autoConfirm ? t('Instant confirmation') : t('Needs approval'));

function Summary({ service: s, staff, provider, staffId, startAt }) {
    const [quote, setQuote] = useState(null);
    const [coupon, setCoupon] = useState(null);
    const [conflict, setConflict] = useState(null);
    const large = useLarge();
    const tz = s.provider.timezone;
    const times = `/services/${s.id}/book?date=${ymdIn(startAt, tz)}`;
    const total = quote?.finalPrice ?? s.price;
    const zone = zoneNote(tz) || t('{zone} time', { zone: tz.split('/').pop().replaceAll('_', ' ') });
    const place = [provider?.addressLine, s.provider.area, s.provider.city].filter(Boolean).map((v) => t(v));
    const box = 'bg-surface-container-lowest rounded-xl p-5 shadow-[0_1px_3px_0_rgba(17,24,39,0.05),0_1px_2px_0_rgba(17,24,39,0.02)] flex flex-col gap-4';

    if (conflict?.code && TIME_GONE.includes(conflict.code)) {
        const gone = <TimeGone service={s} staffId={staffId} startAt={startAt} times={times} onBook={(at) => navigate(`/services/${s.id}/confirm?${new URLSearchParams({ startAt: at, ...(staffId ? { staff: staffId } : {}) })}`, { replace: true })} />;
        if (!large) return gone;
        return (
            <Frame variant="B">
                <main id="view" className="w-full max-w-[640px] mx-auto pt-24 pb-space-xl flex-1">{gone}</main>
            </Frame>
        );
    }

    const book = async ({ notes }) => {
        setConflict(null);
        try {
            const { data: created } = await postOnce('/bookings', { serviceId: s.id, startAt, staffId, couponCode: quote?.code, notes: notes || undefined });
            navigate(`/bookings/${created.id}?new=1`, { replace: true });
        } catch (e) {
            if (TIME_GONE.includes(e.code) || e.code === 'CUSTOMER_OVERLAP') setConflict(e);
            if (!TIME_GONE.includes(e.code)) throw e;
        }
    };
    const checkCode = async ({ code }) => {
        setQuote(null);
        setCoupon(null);
        if (!code) return;
        try {
            setQuote((await api.post(`/services/${s.id}/coupon-check`, { code })).data);
        } catch (e) {
            if (e.code !== 'COUPON_INVALID') throw e;
            setCoupon(e);
        }
    };
    if (large) return <DesktopReview {...{ service: s, staff, provider, startAt, times, quote, setQuote, couponError: coupon, checkCode, conflict, book }} />;

    return (
        <div className="flex flex-col pb-space-md">
            <div className="px-margin pt-4 pb-2 flex items-center justify-between gap-space-sm">
                <div className="flex items-center gap-space-xs">
                    <span className="w-6 h-6 rounded-full bg-primary flex items-center justify-center text-on-primary font-label-sm text-label-sm">3</span>
                    <span className="font-label-md text-label-md text-on-surface font-semibold">{t('Final review')}</span>
                </div>
                <Link to={times} className="flex items-center gap-1.5 bg-surface-container px-2.5 py-1 rounded-full text-primary font-label-sm text-label-sm">
                    <Ms name="edit_calendar" className="text-[16px]" />
                    {t('Change time')}
                </Link>
            </div>
            <div className="px-margin flex flex-col gap-space-md mt-2 lg:grid lg:grid-cols-2 lg:items-start">
                <div className="flex min-w-0 flex-col gap-space-md">
                <div className={box}>
                    <div className="flex items-start justify-between gap-space-sm">
                        <div className="flex items-center gap-3 min-w-0">
                            <Img src={s.images[0]?.thumbUrl} icon="storefront" className="w-12 h-12 rounded-xl shrink-0 shadow-sm" />
                            <div className="min-w-0">
                                <h2 className="font-title-md text-title-md text-on-surface">{pickField(s, 'name')}</h2>
                                <p className="font-body-sm text-body-sm text-secondary truncate">{pickField(s.provider, 'businessName')}</p>
                            </div>
                        </div>
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-container-high text-primary font-label-sm text-label-sm shrink-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                            {kind(s)}
                        </span>
                    </div>
                    <div className="w-full h-px bg-surface-container" />
                    <div className="flex flex-col gap-3">
                        <div className="flex items-center gap-2.5 p-2.5 rounded-lg bg-surface-container-low">
                            <span className="w-8 h-8 rounded-full bg-primary-fixed text-on-primary-fixed flex items-center justify-center shrink-0">
                                <Ms name={staff ? 'person' : 'group'} className="text-[18px]" />
                            </span>
                            <span className="min-w-0">
                                <span className="block font-label-md text-label-md text-on-surface font-semibold truncate">{staff ? t('with {name}', { name: staff.name }) : t('Whoever is free')}</span>
                                {staff?.title && <span className="block font-body-sm text-body-sm text-secondary truncate">{pickField(staff, 'title')}</span>}
                            </span>
                        </div>
                        <Line icon="calendar_today" title={`${date(startAt, tz)} · ${time(startAt, tz)}`} text={`${zone} (${duration(s.durationMin)})`} />
                        {place.length > 0 && <Line icon="location_on" title={<bdi>{place[0]}</bdi>} text={<bdi>{place.slice(1).join(', ')}</bdi>} />}
                    </div>
                </div>

                <Form
                    id="book-form"
                    className="flex flex-col gap-space-sm"
                    onSubmit={book}
                >
                    <label className={`${box} !gap-2`}>
                        <span className="font-title-md text-title-md text-on-surface">
                            {t('Notes for the provider')} <span className="font-body-sm text-body-sm text-secondary">({t('Optional')})</span>
                        </span>
                        <textarea className="w-full min-h-24 p-3 rounded-xl bg-surface-container-low font-body-md text-body-md placeholder:text-outline" name="notes" maxLength={500} placeholder={t('Anything the provider should know before your visit')} />
                    </label>
                    <FormError />
                    {conflict?.code === 'CUSTOMER_OVERLAP' && (
                        <div className="flex items-center justify-between gap-space-sm p-3 rounded-xl bg-surface-container-low">
                            <span className="font-label-md text-label-md text-on-surface">{t('You already have a booking at this time')}</span>
                            <Link to="/bookings" className="font-label-md text-label-md text-primary font-semibold">{t('View my bookings')}</Link>
                        </div>
                    )}
                </Form>
                </div>
                <div className="flex min-w-0 flex-col gap-space-md">
                <div className={box}>
                    <h3 className="flex items-center gap-2 font-title-md text-title-md text-on-surface">
                        <Ms name="confirmation_number" className="text-primary text-[20px]" />
                        {t('Promo code')}
                    </h3>
                    {quote && (
                        <div className="coupon-ok flex items-start gap-space-sm p-3 rounded-lg bg-tertiary-fixed/30">
                            <span className="w-7 h-7 rounded-full bg-tertiary text-on-tertiary flex items-center justify-center shrink-0">
                                <Ms name="check" className="text-[18px]" />
                            </span>
                            <span className="flex-1">
                                <span className="block font-label-md text-label-md text-tertiary font-bold" dir="ltr">{quote.code}</span>
                                <span className="block font-body-sm text-body-sm text-tertiary">{t('You save {amount}', { amount: money(quote.discount, quote.currency) })}</span>
                            </span>
                            <button type="button" aria-label={t('Remove')} className="w-8 h-8 rounded-full bg-surface-container-lowest flex items-center justify-center text-on-surface-variant" onClick={() => setQuote(null)}>
                                <Ms name="close" className="text-[18px]" />
                            </button>
                        </div>
                    )}
                    <Form
                        className="coupon flex flex-wrap items-center gap-space-sm"
                        onSubmit={checkCode}
                    >
                        <label className="relative flex-1 min-w-0 flex items-center">
                            <Ms name="sell" className="absolute start-3 text-secondary text-[20px] pointer-events-none" />
                            <input className="w-full h-11 ps-11 pe-3 rounded-xl bg-surface-container-low font-label-md text-label-md uppercase placeholder:normal-case placeholder:text-outline" name="code" maxLength={30} placeholder={t('Promo code')} aria-label={t('Promo code')} />
                        </label>
                        <SubmitButton className={`apply ${btn.primary} !h-11`}>{t('Apply')}</SubmitButton>
                    </Form>
                    {coupon && (
                        <div className="coupon-error flex items-start gap-space-sm p-3 rounded-lg bg-error-container/40" role="alert">
                            <Ms name="error" className="text-error text-[20px]" />
                            <p className="font-body-sm text-body-sm text-error font-semibold">{errorMessage(coupon)}</p>
                        </div>
                    )}
                </div>

                <div className={box}>
                    <h3 className="font-title-md text-title-md text-on-surface">{t('Payment summary')}</h3>
                    <div className="flex flex-col gap-2 font-body-md text-body-md">
                        <div className="flex justify-between gap-space-sm">
                            <span className="text-secondary">{pickField(s, 'name')}</span>
                            <span className="text-on-surface font-semibold whitespace-nowrap">{money(s.price, s.currency)}</span>
                        </div>
                        {quote && (
                            <div className="flex justify-between gap-space-sm text-tertiary font-semibold">
                                <span>{t('Discount')} ({quote.code})</span>
                                <span className="whitespace-nowrap">−{money(quote.discount, quote.currency)}</span>
                            </div>
                        )}
                    </div>
                    <div className="w-full h-px bg-surface-container" />
                    <div className="flex items-end justify-between gap-space-sm">
                        <div>
                            <p className="font-title-md text-title-md text-on-surface font-bold">{t('Total to pay')}</p>
                            <p className="font-body-sm text-body-sm text-secondary">{s.requiresPrepayment ? t('Paid online now') : t('Paid at the visit')}</p>
                        </div>
                        <span className="total font-headline-md text-headline-md text-primary font-bold whitespace-nowrap">{money(total, s.currency)}</span>
                    </div>
                    <div className="flex items-start gap-space-sm p-3 rounded-lg bg-surface-container-low font-body-sm text-body-sm text-secondary">
                        <Ms name="update" className="text-[18px]" />
                        <span>
                            {s.requiresPrepayment ? t('Your time is held while you pay.') : s.autoConfirm ? '' : t("Needs provider approval — we'll notify you when it's confirmed.")}{' '}
                            {t('Free cancellation until {n} h before', { n: s.cancellationCutoffHours })}
                        </span>
                    </div>
                </div>
                </div>
            </div>
            <BottomBar>
                <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-space-sm px-1">
                        <span className="font-headline-sm text-headline-sm text-on-surface font-bold">{money(total, s.currency)}</span>
                        {quote && <span className="px-2 py-0.5 rounded-full bg-tertiary-fixed/40 text-tertiary font-label-sm text-label-sm font-semibold">{t('You save {amount}', { amount: money(quote.discount, quote.currency) })}</span>}
                    </div>
                    <button type="submit" form="book-form" className={`confirm w-full ${btn.primary} !h-[52px] !font-bold`}>
                        {s.requiresPrepayment ? t('Continue to payment') : s.autoConfirm ? t('Confirm booking') : t('Request booking')}
                        <Ms name="arrow_forward" flip className="text-[20px]" />
                    </button>
                </div>
            </BottomBar>
        </div>
    );
}

/** Someone else took the time: offer the closest free ones of the same day. */
function TimeGone({ service: s, staffId, startAt, times, onBook }) {
    const tz = s.provider.timezone;
    const day = ymdIn(startAt, tz);
    const [picked, setPicked] = useState(null);
    return (
        <div className="gone px-margin pt-4 pb-space-lg flex flex-col gap-space-sm">
            <span className="flex items-center gap-space-xs px-3 py-1.5 rounded-full bg-error-container text-on-error-container w-fit shadow-sm font-label-sm text-label-sm">
                <Ms name="error" className="text-[16px]" />
                {t('That time is no longer available')}
            </span>
            <Load load={() => api.get(`/services/${s.id}/slots`, { date: day, days: 1, staffId })}>
                {({ data }) => {
                    const wanted = Date.parse(startAt);
                    const closest = [...(data.days[0]?.slots ?? [])]
                        .filter((x) => x.startAt !== startAt)
                        .sort((a, b) => Math.abs(Date.parse(a.startAt) - wanted) - Math.abs(Date.parse(b.startAt) - wanted))
                        .slice(0, 3);
                    const chosen = closest.find((x) => x.startAt === picked) ?? closest[0];
                    return (
                        <section className={`p-5 flex flex-col gap-space-sm ${card}`}>
                            <span className="w-14 h-14 rounded-xl bg-surface-container-high text-primary flex items-center justify-center">
                                <Ms name="event_busy" className="text-[28px]" />
                            </span>
                            <h2 className="font-headline-sm text-headline-sm text-on-surface">{t('Someone just booked {time}', { time: time(startAt, tz) })}</h2>
                            <p className="font-body-md text-body-md text-on-surface-variant">
                                {closest.length ? t('Pick another time — here are the closest free ones on {date}:', { date: date(startAt, tz) }) : t('There are no other free times on {date}.', { date: date(startAt, tz) })}
                            </p>
                            {closest.map((x, i) => {
                                const on = x === chosen;
                                return (
                                    <button type="button" key={x.startAt} aria-pressed={on} onClick={() => setPicked(x.startAt)} className={`slot flex items-center justify-between px-3.5 py-3 rounded-lg text-start ${on ? 'bg-primary-container text-on-primary shadow-sm' : 'bg-surface-container-low text-on-surface'}`}>
                                        <span className="flex items-center gap-2.5">
                                            <Ms name={on ? 'verified' : 'schedule'} className="text-[18px]" />
                                            <span className="font-tabular-data text-tabular-data" dir="ltr">{x.start}</span>
                                        </span>
                                        <span className="font-label-sm text-label-sm">{i === 0 ? t('Closest') : t('Available')}</span>
                                    </button>
                                );
                            })}
                            {chosen && (
                                <button type="button" className={`mt-space-sm ${btn.primary}`} onClick={() => onBook(chosen.startAt)}>
                                    <Ms name="check_circle" className="text-[18px]" />
                                    {t('Book {time} instead', { time: chosen.start })}
                                </button>
                            )}
                            <Link to={times} className="flex items-center justify-center gap-1.5 py-2 text-primary font-label-md text-label-md hover:underline">
                                {t('Choose another time')}
                                <Ms name="arrow_forward" flip className="text-[16px]" />
                            </Link>
                        </section>
                    );
                }}
            </Load>
        </div>
    );
}
