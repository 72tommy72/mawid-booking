/** Screens: review_your_booking_desktop, pay_to_confirm_desktop and booking_requested_confirmed_desktop. */
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { Link } from '../../router.jsx';
import { categoryName, errorMessage, t, pickField } from '../../lib/i18n.js';
import { date, duration, time, timeRange } from '../../lib/format.js';
import { runCommand } from '../../lib/bookingActions.js';
import { cancelSheet } from '../../components/booking.jsx';
import { Form, FormError, SubmitButton } from '../../components/form.jsx';
import { km } from '../../components/discovery.jsx';
import { Banner, Button } from '../../components/ui.jsx';
import { MapPreview, Ms, StatusPill } from '../../components/kit.jsx';
import Frame from '../../components/desktop/frame.jsx';
import { addressOf, addToCalendar, copy, mapsLink, reference, useCountdown, useWaitForPayment, zoneOf } from '../customer/bookingParts.js';
import { amountText, CATEGORY, optional, Picture, stars } from './shared.jsx';

const WIDE = 'max-w-[1440px] 2xl:max-w-[1720px] mx-auto';
const box = 'bg-surface-container-lowest rounded-xl p-space-lg shadow-sm';
const Page = ({ children }) => (
    <Frame variant="B">
        <main id="view" className="w-full pt-20 bg-surface flex-1">
            <div className="flex flex-col w-full">{children}</div>
        </main>
    </Frame>
);

/* ---------------------------------------------------------------- review */

const PastStep = ({ n, label, to }) => (
    <Link to={to} className="flex items-center gap-space-sm p-space-sm rounded-xl bg-surface-container-low hover:bg-surface-container transition-colors">
        <span className="w-7 h-7 rounded-full bg-tertiary text-on-tertiary flex items-center justify-center shrink-0">
            <Ms name="check" className="text-[16px]" />
        </span>
        <span className="min-w-0">
            <span className="block font-label-sm text-label-sm text-outline leading-tight">{t('Step {n}', { n })}</span>
            <span className="block font-title-md text-title-md text-on-surface truncate">{label}</span>
        </span>
    </Link>
);

const Slot = ({ icon, label, value, note }) => (
    <div className="flex items-start gap-space-sm p-space-md rounded-xl bg-surface-container-low">
        <Ms name={icon} className="text-primary text-[22px] mt-0.5" />
        <div>
            <p className="font-label-sm text-label-sm text-outline">{label}</p>
            <p className="font-title-md text-title-md text-on-surface mt-0.5">{value}</p>
            <p className="font-body-sm text-body-sm text-on-surface-variant">{note}</p>
        </div>
    </div>
);

export function DesktopReview({ service: s, staff, provider, startAt, times, quote, setQuote, couponError, checkCode, conflict, book }) {
    const [notes, setNotes] = useState('');
    const tz = s.provider.timezone;
    const total = quote?.finalPrice ?? s.price;
    const end = new Date(Date.parse(startAt) + s.durationMin * 60000).toISOString();
    const address = addressOf(provider);
    const action = s.requiresPrepayment ? t('Continue to payment') : s.autoConfirm ? t('Confirm booking') : t('Request booking');
    const kind = s.requiresPrepayment ? t('Pay when booking') : s.autoConfirm ? t('Instant confirmation') : t('Provider approval required');
    const policy = s.requiresPrepayment ? t('Your time is held while you pay.') : s.autoConfirm ? t('Your booking is confirmed at once') : t("Needs provider approval — we'll notify you when it's confirmed.");
    const footnote = s.requiresPrepayment ? t("You'll pay on the next step.") : s.autoConfirm ? t('You pay at the visit.') : t("You won't be charged until the provider accepts.");
    return (
        <Page>
            <div className={`w-full ${WIDE} px-gutter-lg py-space-xl`}>
                <div className="w-full mb-space-xl">
                    <div className="flex items-center justify-between gap-space-md mb-space-md">
                        <div>
                            <span className="font-label-sm text-label-sm uppercase tracking-wider text-outline">{t('Checkout Step {n} of {total}', { n: 3, total: 3 })}</span>
                            <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight mt-space-xs">{t('Review your booking')}</h1>
                        </div>
                    </div>
                    <div className="grid grid-cols-3 gap-space-sm">
                        <PastStep n={1} label={t('Select Service')} to={`/services/${s.id}`} />
                        <PastStep n={2} label={t('Choose Time')} to={times} />
                        <div className="flex items-center gap-space-sm p-space-sm rounded-xl bg-primary text-on-primary shadow-sm">
                            <div className="w-7 h-7 rounded-full bg-on-primary text-primary flex items-center justify-center shrink-0 font-label-sm text-label-sm font-bold">3</div>
                            <div className="min-w-0">
                                <p className="font-label-sm text-label-sm text-on-primary-container leading-tight">{t('Step {n}', { n: 3 })}</p>
                                <p className="font-title-md text-title-md text-on-primary truncate">{t('Review & Confirmation')}</p>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="grid grid-cols-12 gap-space-xl items-start">
                    <div className="col-span-7 flex flex-col gap-space-lg min-w-0">
                        <div className={`${box} flex items-center justify-between gap-space-lg`}>
                            <div className="flex items-center gap-space-md min-w-0">
                                <div className="w-16 h-16 rounded-xl bg-surface-container-high overflow-hidden shrink-0">
                                    <Picture src={provider?.avatar?.thumbUrl ?? s.images[0]?.thumbUrl} icon="storefront" />
                                </div>
                                <div className="min-w-0">
                                    <div className="flex items-center gap-space-xs flex-wrap">
                                        <span className="inline-flex items-center gap-1 font-label-sm text-label-sm text-tertiary bg-surface-container-low px-2 py-0.5 rounded-full">
                                            <Ms name="verified" className="text-[14px]" />
                                            {t('Verified Provider')}
                                        </span>
                                        <span className="font-label-sm text-label-sm text-on-surface-variant bg-surface-container px-2 py-0.5 rounded-full">{categoryName(s.category.name)}</span>
                                    </div>
                                    <h2 className="font-headline-sm text-headline-sm text-on-surface mt-1 truncate">{pickField(s.provider, 'businessName')}</h2>
                                    <p className="font-body-md text-body-md text-on-surface-variant">{staff ? t('Specialist: {name}', { name: staff.name }) : t('Specialist: {name}', { name: t('Whoever is free') })}</p>
                                </div>
                            </div>
                            <div className="flex flex-col items-end">
                                <span className="font-label-sm text-label-sm text-outline">{t('Booking type')}</span>
                                <span className="font-title-md text-title-md text-primary font-semibold text-end">{kind}</span>
                            </div>
                        </div>

                        <div className={box}>
                            <div className="flex items-center justify-between gap-space-sm pb-space-md mb-space-md border-b border-surface-container-high">
                                <div className="flex items-center gap-space-sm">
                                    <div className="w-9 h-9 rounded-lg bg-surface-container flex items-center justify-center text-primary">
                                        <Ms name={CATEGORY[s.category.slug]?.[0] ?? 'event'} className="text-[20px]" />
                                    </div>
                                    <div>
                                        <p className="font-label-sm text-label-sm text-outline uppercase tracking-wider">{t('Service Selected')}</p>
                                        <h3 className="font-headline-sm text-headline-sm text-on-surface">{pickField(s, 'name')}</h3>
                                    </div>
                                </div>
                                <span className="inline-flex items-center gap-1.5 font-label-sm text-label-sm text-on-primary bg-primary px-3 py-1 rounded-full whitespace-nowrap">
                                    <Ms name="timer" className="text-[14px]" />
                                    {duration(s.durationMin)}
                                </span>
                            </div>
                            <div className="grid grid-cols-2 gap-space-md">
                                <Slot icon="event" label={t('Date')} value={date(startAt, tz)} note={<Link to={times} className="text-primary hover:underline">{t('Change time')}</Link>} />
                                <Slot icon="schedule" label={t('Time Window')} value={<span dir="ltr">{timeRange(startAt, end, tz, ' – ')}</span>} note={zoneOf(tz)} />
                            </div>
                        </div>

                        {address.length > 0 && (
                            <div className={box}>
                                <div className="flex items-center justify-between gap-space-md mb-space-md">
                                    <div className="flex items-start gap-space-sm">
                                        <div className="w-9 h-9 rounded-lg bg-surface-container flex items-center justify-center text-primary shrink-0">
                                            <Ms name="location_on" className="text-[20px]" />
                                        </div>
                                        <div>
                                            <p className="font-label-sm text-label-sm text-outline uppercase tracking-wider">{t('Address')}</p>
                                            <h4 className="font-title-md text-title-md text-on-surface"><bdi>{[s.provider.area, s.provider.city].filter(Boolean).map((v) => t(v)).join(', ')}</bdi></h4>
                                            {provider?.addressLine && (
                                                <p dir="auto" className="font-body-md text-body-md text-on-surface-variant mt-0.5">
                                                    {pickField(provider, 'addressLine')}
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                    <a className="inline-flex items-center gap-space-xs font-label-md text-label-md text-primary bg-surface-container-low hover:bg-surface-container px-space-md py-space-sm rounded-lg transition-colors shrink-0" target="_blank" rel="noreferrer" href={mapsLink({ provider: { name: s.provider.businessName } }, provider)}>
                                        <Ms name="near_me" className="text-[18px]" />
                                        <span>{t('Open in Maps')}</span>
                                    </a>
                                </div>
                                <MapPreview location={provider?.location} className="h-56 shadow-inner" />
                            </div>
                        )}

                        <div className={box}>
                            <div className="flex items-center justify-between mb-space-sm">
                                <label className="font-title-md text-title-md text-on-surface flex items-center gap-space-xs" htmlFor="provider-notes">
                                    <Ms name="edit_note" className="text-outline text-[20px]" />
                                    {t('Notes for the provider')}
                                    <span className="font-body-sm text-body-sm text-outline font-normal">({t('Optional')})</span>
                                </label>
                                <span className="font-tabular-data text-tabular-data text-outline" dir="ltr">{notes.length} / 500</span>
                            </div>
                            <Form id="book-form" className="flex flex-col gap-space-sm" onSubmit={book}>
                                <textarea id="provider-notes" name="notes" rows={4} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full bg-surface-container-low focus:bg-surface-container-lowest rounded-xl p-space-md font-body-md text-body-md text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-primary/20 transition-all resize-none" placeholder={t('Anything the provider should know before your visit')} />
                                <FormError />
                                {conflict?.code === 'CUSTOMER_OVERLAP' && (
                                    <div className="flex items-center justify-between gap-space-sm p-3 rounded-xl bg-surface-container-low">
                                        <span className="font-label-md text-label-md text-on-surface">{t('You already have a booking at this time')}</span>
                                        <Link to="/bookings" className="font-label-md text-label-md text-primary font-semibold">{t('View my bookings')}</Link>
                                    </div>
                                )}
                            </Form>
                        </div>
                    </div>

                    <div className="col-span-5 flex flex-col gap-space-lg sticky top-24">
                        <div className={box}>
                            <div className="flex items-center gap-space-xs mb-space-sm">
                                <span className={`inline-flex items-center gap-1.5 font-label-sm text-label-sm font-medium px-3 py-1 rounded-full ${s.autoConfirm && !s.requiresPrepayment ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>
                                    <span className={`w-2 h-2 rounded-full ${s.autoConfirm && !s.requiresPrepayment ? 'bg-emerald-600' : 'bg-amber-500'}`} />
                                    {kind}
                                </span>
                            </div>
                            <p className="font-body-md text-body-md text-on-surface-variant leading-relaxed">
                                {policy} {t('Free cancellation until {n} h before', { n: s.cancellationCutoffHours })}
                            </p>
                        </div>

                        <div className={box}>
                            <h3 className="font-title-md text-title-md text-on-surface pb-space-sm border-b border-surface-container-high">{t('Payment summary')}</h3>
                            <div className="divide-y divide-surface-container-high">
                                <div className="py-space-md flex items-center justify-between gap-space-sm font-body-md text-body-md">
                                    <span className="text-on-surface-variant">{pickField(s, 'name')}</span>
                                    <span className="font-tabular-data text-tabular-data text-on-surface whitespace-nowrap">{amountText(s.price, s.currency)}</span>
                                </div>
                                <div className="py-space-md flex items-center justify-between font-body-md text-body-md">
                                    <div className="flex items-center gap-1.5 text-on-surface-variant">
                                        <span>{t('Platform service fee')}</span>
                                        <Ms name="info" className="text-outline text-[16px]" />
                                    </div>
                                    <span className="font-tabular-data text-tabular-data text-tertiary uppercase font-bold">{t('FREE')} ({amountText(0, s.currency)})</span>
                                </div>
                                {/* the design has no promo code, the backend does */}
                                <div className="py-space-md flex flex-col gap-space-sm">
                                    {quote ? (
                                        <div className="coupon-ok flex items-center justify-between gap-space-sm font-body-md text-body-md text-tertiary">
                                            <span className="flex items-center gap-1.5">
                                                <Ms name="sell" className="text-[18px]" />
                                                {t('Discount')} (<span dir="ltr">{quote.code}</span>)
                                                <button type="button" aria-label={t('Remove')} className="w-6 h-6 rounded-full bg-surface-container flex items-center justify-center text-on-surface-variant" onClick={() => setQuote(null)}>
                                                    <Ms name="close" className="text-[14px]" />
                                                </button>
                                            </span>
                                            <span className="font-tabular-data text-tabular-data whitespace-nowrap">−{amountText(quote.discount, quote.currency)}</span>
                                        </div>
                                    ) : (
                                        <Form className="coupon flex flex-wrap items-center gap-space-sm" onSubmit={checkCode}>
                                            <input name="code" maxLength={30} placeholder={t('Promo code')} aria-label={t('Promo code')} className="flex-1 min-w-0 h-10 px-3 rounded-lg bg-surface-container-low font-label-md text-label-md uppercase placeholder:normal-case placeholder:text-outline" />
                                            <SubmitButton className="apply h-10 px-space-md rounded-lg bg-surface-container text-primary font-label-md text-label-md">{t('Apply')}</SubmitButton>
                                        </Form>
                                    )}
                                    {couponError && (
                                        <p className="coupon-error font-body-sm text-body-sm text-error font-semibold" role="alert">{errorMessage(couponError)}</p>
                                    )}
                                </div>
                                <div className="pt-space-md flex items-center justify-between gap-space-sm">
                                    <div>
                                        <p className="font-headline-sm text-headline-sm text-on-surface">{t('Total payable')}</p>
                                        <p className="font-body-sm text-body-sm text-outline">{s.requiresPrepayment ? t('Paid online now') : t('Paid at the visit')}</p>
                                    </div>
                                    <span className="total font-headline-md text-headline-md text-primary font-bold whitespace-nowrap">{amountText(total, s.currency)}</span>
                                </div>
                            </div>
                            <div className="mt-space-lg">
                                <button type="submit" form="book-form" className="confirm w-full h-14 bg-primary hover:bg-on-primary-fixed-variant active:bg-primary-container text-on-primary rounded-xl font-title-md text-title-md flex items-center justify-center gap-space-sm transition-all shadow-md group">
                                    <span>{action}</span>
                                    <span className="w-1.5 h-1.5 rounded-full bg-on-primary/60" />
                                    <span className="font-tabular-data text-tabular-data">{amountText(total, s.currency)}</span>
                                    <Ms name="arrow_forward" flip className="text-[20px] transition-transform duration-200 group-hover:translate-x-1" />
                                </button>
                                <p className="flex items-center justify-center gap-1.5 font-body-sm text-body-sm text-outline text-center mt-space-md">
                                    <Ms name="lock" className="text-[16px] text-tertiary" />
                                    {footnote}
                                </p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </Page>
    );
}

/* ---------------------------------------------------------------- pay */

const Fact = ({ icon, label, title, text }) => (
    <div className="flex items-start gap-space-md">
        <div className="w-10 h-10 rounded-lg bg-surface-container flex items-center justify-center text-primary shrink-0">
            <Ms name={icon} className="text-[22px]" />
        </div>
        <div className="flex flex-col">
            <span className="font-label-sm text-label-sm text-outline">{label}</span>
            <span className="font-title-md text-title-md text-on-surface">{title}</span>
            <span className="font-body-sm text-body-sm text-outline">{text}</span>
        </div>
    </div>
);

function Countdown({ until }) {
    const left = useCountdown(until);
    return (
        <div className="hold w-full bg-[#FFFBEB] text-[#92400E] px-gutter-lg py-space-sm shadow-sm">
            <div className={`${WIDE} flex items-center justify-between gap-space-md`}>
                <div className="flex items-center gap-space-sm font-label-md text-label-md">
                    <Ms name="timer" className="text-[#D97706] text-[20px] animate-pulse" />
                    <span>
                        {t("We're holding your time")} — <strong className="font-bold text-[#B45309]" dir="ltr">{left}</strong> · {t('Complete the payment to secure your appointment before the timer ends.')}
                    </span>
                </div>
                <div className="flex items-center gap-space-xs font-label-sm text-label-sm text-[#B45309] bg-[#FEF3C7] px-space-sm py-1 rounded-full whitespace-nowrap">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#D97706] animate-ping" />
                    {t('Reserved in real time')}
                </div>
            </div>
        </div>
    );
}

export function DesktopPay({ booking: b, service, provider, reload, query, user }) {
    const tz = b.provider.timezone;
    const waiting = query.get('payment') === 'done';
    useWaitForPayment(waiting, reload);
    const address = addressOf(provider);
    const cancel = b.allowedActions.includes('cancel');
    return (
        <Page>
            {b.holdExpiresAt && <Countdown until={b.holdExpiresAt} />}
            <div className={`w-full ${WIDE} px-gutter-lg py-space-xl`}>
                <div className="mb-space-xl">
                    <nav aria-label={t('Breadcrumb')} className="flex items-center gap-space-xs font-label-sm text-label-sm text-outline mb-space-xs">
                        <Link to="/bookings" className="hover:text-on-surface transition-colors">{t('Bookings')}</Link>
                        <Ms name="chevron_right" flip className="text-[14px]" />
                        <span className="text-on-surface-variant font-medium">{t('Review & payment')}</span>
                    </nav>
                    <div className="flex items-baseline justify-between gap-space-xs">
                        <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight">{t('Pay to confirm appointment')}</h1>
                        <span className="font-label-md text-label-md text-outline">
                            {t('Reference:')} <span className="font-tabular-data text-on-surface-variant" dir="ltr">{reference(b)}</span>
                        </span>
                    </div>
                </div>
                <div className="grid grid-cols-12 gap-space-xl items-start">
                    <section className="col-span-7 flex flex-col gap-space-lg">
                        {waiting && <Banner kind="warn" icon="hourglass_top">{t('Checking your payment…')}</Banner>}
                        <div className="bg-surface-container-lowest rounded-xl shadow-sm p-8 flex flex-col gap-space-lg">
                            <div className="flex items-center justify-between gap-space-md bg-surface-container-low/50 -mx-8 -mt-8 p-6 rounded-t-xl">
                                <div className="flex items-center gap-space-sm">
                                    <div className="w-9 h-9 rounded-lg bg-primary-container text-on-primary flex items-center justify-center">
                                        <Ms name="credit_card" className="text-[20px]" />
                                    </div>
                                    <div>
                                        <h2 className="font-title-md text-title-md text-on-surface">{t('Credit or Debit Card')}</h2>
                                        <p className="font-body-sm text-body-sm text-outline">{t('Online card payment')}</p>
                                    </div>
                                </div>
                                <div className="flex items-center gap-space-xs" dir="ltr">
                                    <span className="px-2.5 py-1 bg-surface-container-lowest text-on-surface text-xs font-bold rounded shadow-sm tracking-wider">VISA</span>
                                    <span className="px-2.5 py-1 bg-surface-container-lowest text-on-surface text-xs font-bold rounded shadow-sm tracking-wider">Mastercard</span>
                                    <span className="px-2.5 py-1 bg-[#EEF2FF] text-primary text-xs font-bold rounded shadow-sm tracking-wider">Meeza</span>
                                </div>
                            </div>
                            {/* card details are typed on the payment provider's page, never here */}
                            <div className="flex flex-col items-center text-center gap-space-sm py-space-xl px-space-lg rounded-xl bg-surface-container-low">
                                <Ms name="payment" className="text-primary text-[40px]" />
                                <p className="font-title-md text-title-md text-on-surface">{t('Card details are entered on the secure payment page')}</p>
                                <p className="font-body-md text-body-md text-outline max-w-md">{t('Press the pay button to continue. Mawid never sees or stores your card number.')}</p>
                            </div>
                            <div className="flex items-center gap-space-sm p-space-sm bg-surface-container-low rounded-lg text-on-surface-variant font-body-sm text-body-sm">
                                <Ms name="verified_user" className="text-tertiary text-[20px] shrink-0" />
                                <span>{t('Payments are processed by our payment provider.')}</span>
                            </div>
                            <div className="flex flex-col gap-space-sm pt-space-xs">
                                <Button
                                    className="btn pay w-full h-[52px] bg-primary-container hover:bg-[#4338CA] active:bg-[#3730A3] text-on-primary rounded-xl font-headline-sm text-headline-sm flex items-center justify-center gap-space-sm shadow-md transition-all"
                                    onClick={async () => {
                                        if (await runCommand(b, 'pay', user)) await reload();
                                    }}
                                >
                                    <Ms name="lock" className="text-[20px]" />
                                    <span>{t('Pay {amount}', { amount: amountText(b.price, b.currency) })}</span>
                                </Button>
                                {cancel && (
                                    <Button
                                        className="btn cancel w-full h-11 hover:bg-surface-container-low text-secondary hover:text-error rounded-xl font-label-md text-label-md transition-colors flex items-center justify-center gap-space-xs"
                                        onClick={async () => {
                                            if (await cancelSheet(b, user)) await reload();
                                        }}
                                    >
                                        <Ms name="close" className="text-[18px]" />
                                        <span>{t('Cancel booking')}</span>
                                    </Button>
                                )}
                            </div>
                        </div>
                    </section>

                    <aside className="col-span-5 sticky top-28">
                        <div className="bg-surface-container-lowest rounded-xl shadow-sm overflow-hidden flex flex-col">
                            <div className="relative w-full h-48 bg-surface-container">
                                <Picture src={service?.images?.[0]?.url} icon="storefront" />
                                <div className="absolute inset-0 bg-gradient-to-t from-on-background/80 via-on-background/20 to-transparent" />
                                <span className="absolute top-4 start-4 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFFBEB] text-[#92400E] font-label-sm text-label-sm font-semibold">
                                    <span className="w-2 h-2 rounded-full bg-[#D97706]" />
                                    {t('Requires payment')}
                                </span>
                                <div className="absolute bottom-4 inset-x-4 text-on-primary">
                                    <h3 className="font-headline-md text-headline-md font-bold tracking-tight">{pickField(b.service, 'name')}</h3>
                                    <p className="font-body-md text-body-md text-surface-container-highest">{[b.provider.name, b.staff?.name].filter(Boolean).join(' · ')}</p>
                                </div>
                            </div>
                            <div className="p-6 flex flex-col gap-space-md">
                                <Fact icon="calendar_month" label={t('Date & time')} title={<>{date(b.startAt, tz)}, <span dir="ltr">{timeRange(b.startAt, b.endAt, tz)}</span></>} text={zoneOf(tz)} />
                                {address.length > 0 && <Fact icon="location_on" label={t('Location')} title={<bdi>{address.slice(1).join(', ') || address[0]}</bdi>} text={<bdi>{address.length > 1 ? address[0] : ''}</bdi>} />}
                                <div className="h-px w-full bg-surface-container-high my-space-xs" />
                                <div className="flex flex-col gap-space-sm">
                                    <span className="font-label-md text-label-md text-on-surface">{t('Cost Breakdown')}</span>
                                    <Line label={t('Service total')} value={amountText(b.price + (b.discount || 0), b.currency)} />
                                    {b.discount > 0 && <Line label={`${t('Discount')}${b.couponCode ? ` (${b.couponCode})` : ''}`} value={`−${amountText(b.discount, b.currency)}`} tone="text-tertiary" />}
                                    <Line label={t('Booking fee')} value={`${amountText(0, b.currency)} (${t('Free')})`} tone="text-tertiary font-medium" />
                                    <div className="h-px w-full bg-surface-container-high my-space-xs" />
                                    <div className="flex items-baseline justify-between pt-space-xs">
                                        <span className="font-headline-sm text-headline-sm text-on-surface">{t('Total amount')}</span>
                                        <span className="font-headline-lg text-headline-lg text-primary font-bold whitespace-nowrap">{amountText(b.price, b.currency)}</span>
                                    </div>
                                </div>
                                <div className="mt-space-sm p-space-sm rounded-lg bg-surface-container-low flex items-center gap-space-sm text-on-surface-variant">
                                    <Ms name="shield" className="text-primary text-[20px] shrink-0" />
                                    <p className="font-body-sm text-body-sm">
                                        {t('Protected by Mawid Booking Guarantee.')} {service && t('Free cancellation until {n} h before', { n: service.cancellationCutoffHours })}
                                    </p>
                                </div>
                            </div>
                        </div>
                    </aside>
                </div>
            </div>
        </Page>
    );
}

const Line = ({ label, value, tone = 'text-on-surface' }) => (
    <div className="flex items-center justify-between gap-space-sm font-body-md text-body-md text-on-surface-variant">
        <span>{label}</span>
        <span className={`font-tabular-data whitespace-nowrap ${tone}`}>{value}</span>
    </div>
);

/* ---------------------------------------------------------------- just booked */

const card = 'bg-surface-container-lowest rounded-2xl p-space-lg shadow-sm';

const Metric = ({ icon, label, children }) => (
    <div className="flex items-center gap-space-sm">
        <div className="w-9 h-9 rounded-lg bg-surface-container-lowest flex items-center justify-center text-primary shadow-sm">
            <Ms name={icon} className="text-[20px]" />
        </div>
        <div>
            <div className="font-label-sm text-[11px] text-outline uppercase font-semibold">{label}</div>
            <div className="font-title-md text-title-md text-on-surface font-semibold">{children}</div>
        </div>
    </div>
);

export function DesktopDone({ booking: b, service, provider, details }) {
    const tz = b.provider.timezone;
    const confirmed = b.status === 'CONFIRMED';
    const pending = b.status === 'PENDING';
    const paid = b.payment?.status === 'SUCCEEDED';
    const address = addressOf(provider);
    const area = [provider?.area, provider?.city].filter(Boolean).join(', ');
    const distance = km(service?.provider?.distanceKm);
    const [others, setOthers] = useState([]);
    useEffect(() => {
        let live = true;
        optional(api.get('/bookings', { as: 'customer', from: new Date().toISOString(), order: 'asc', limit: 10 })).then(
            (list) => live && list && setOthers(list.filter((o) => o.id !== b.id && ['PENDING', 'CONFIRMED', 'AWAITING_PAYMENT'].includes(o.status))),
        );
        return () => {
            live = false;
        };
    }, [b.id]);

    return (
        <Page>
            <div className={`done ${WIDE} w-full px-gutter-lg py-space-xl`}>
                <div className="flex items-center gap-space-sm text-outline font-label-md text-label-md mb-space-lg">
                    <span className="flex items-center gap-space-xs text-primary font-title-md text-title-md">
                        <Ms name="verified" className="text-[18px]" />
                        {t('Mawid Booking')}
                    </span>
                    {area && (
                        <>
                            <span>/</span>
                            <bdi>{area}</bdi>
                        </>
                    )}
                    <span>/</span>
                    <span className="text-on-surface">{t('Reference {id}', { id: reference(b) })}</span>
                </div>

                <div className="relative overflow-hidden rounded-2xl bg-surface-container-lowest shadow-sm mb-space-xl p-space-xl">
                    <div className="absolute -end-24 -top-24 w-96 h-96 bg-primary-fixed/30 rounded-full blur-3xl pointer-events-none" />
                    <div className="absolute -start-20 -bottom-20 w-80 h-80 bg-tertiary-fixed/20 rounded-full blur-3xl pointer-events-none" />
                    <div className="relative z-10 flex items-center justify-between gap-space-xl">
                        <div className="flex items-center gap-space-lg">
                            <div className="relative shrink-0 w-20 h-20 rounded-2xl bg-surface-container-low flex items-center justify-center shadow-inner">
                                <div className="absolute inset-0 rounded-2xl bg-emerald-500/10 animate-ping opacity-75" />
                                <div className="w-14 h-14 rounded-xl bg-tertiary flex items-center justify-center text-on-tertiary shadow-md">
                                    <Ms name="check_circle" className="text-[38px]" />
                                </div>
                            </div>
                            <div className="space-y-space-xs">
                                <div className="flex flex-wrap items-center gap-space-sm">
                                    <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight">{confirmed ? t("You're booked!") : pending ? t('Request sent') : t('Booking details')}</h1>
                                    {pending ? (
                                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 text-amber-900 font-label-sm text-label-sm">
                                            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                                            {t('Pending provider confirmation')}
                                        </span>
                                    ) : (
                                        <StatusPill status={b.status} />
                                    )}
                                </div>
                                <p className="font-body-lg text-body-lg text-on-surface-variant max-w-2xl">
                                    {confirmed ? t('Your time is reserved.') : pending ? t("{name} will confirm soon. We'll notify you once it's reviewed.", { name: b.provider.name }) : ''}
                                </p>
                            </div>
                        </div>
                        <div className="flex flex-col items-end gap-space-xs bg-surface-container-low/70 px-space-lg py-space-md rounded-xl backdrop-blur-sm shrink-0">
                            <span className="font-label-sm text-label-sm text-outline uppercase tracking-wider">{t('Ticket Code')}</span>
                            <div className="flex items-center gap-space-xs">
                                <span className="font-tabular-data text-on-surface font-bold text-[16px] tracking-wide">
                                    {t('Booking ID:')} <span dir="ltr">{reference(b)}</span>
                                </span>
                                <button type="button" className="p-1 rounded-md text-primary hover:bg-surface-container-high transition-colors" aria-label={t('Copy')} onClick={() => copy(b.id)}>
                                    <Ms name="content_copy" className="text-[18px]" />
                                </button>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="grid grid-cols-12 gap-space-xl items-start">
                    <div className="col-span-7 xl:col-span-8 flex flex-col gap-space-lg min-w-0">
                        <div className="bg-surface-container-lowest rounded-2xl p-space-xl shadow-sm flex gap-space-lg">
                            <div className="relative w-56 min-h-48 rounded-xl overflow-hidden shrink-0 bg-surface-container">
                                <span className="absolute inset-0">
                                    <Picture src={service?.images?.[0]?.url} icon="storefront" />
                                </span>
                                {service?.rating?.count > 0 && (
                                    <span className="absolute top-3 start-3 bg-surface-container-lowest/90 backdrop-blur-md px-2.5 py-1 rounded-lg flex items-center gap-1">
                                        <Ms name="star" className="text-amber-500 text-[16px]" fill />
                                        <span className="font-label-sm text-label-sm text-on-surface font-bold">{stars(service.rating)}</span>
                                        <span className="text-[11px] text-outline">({service.rating.count})</span>
                                    </span>
                                )}
                                <span className="absolute bottom-3 inset-x-3 bg-surface-container-lowest/90 backdrop-blur-sm py-1 px-2 rounded-md text-center font-label-sm text-[11px] text-primary font-semibold">{t('Verified Provider')}</span>
                            </div>
                            <div className="flex-1 min-w-0 flex flex-col justify-between py-1">
                                <div>
                                    {service && <span className="block mb-space-xs font-label-sm text-label-sm uppercase tracking-wider text-primary font-bold">{categoryName(service.category.name)}</span>}
                                    <h2 className="font-headline-md text-headline-md text-on-surface font-bold leading-tight mb-1">{pickField(b.service, 'name')}</h2>
                                    <div className="flex items-center gap-space-xs text-on-surface-variant font-body-md text-body-md mb-space-md">
                                        <Ms name="storefront" className="text-outline text-[18px]" />
                                        <span className="font-medium text-on-surface">{pickField(b.provider, 'name')}</span>
                                        {b.staff && (
                                            <>
                                                <span className="text-outline">•</span>
                                                <span className="text-outline text-body-sm">{pickField(b.staff, 'name')}</span>
                                            </>
                                        )}
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-space-sm bg-surface-container-low/50 p-space-md rounded-xl">
                                    <Metric icon="calendar_today" label={t('Scheduled Date')}>{date(b.startAt, tz)}</Metric>
                                    <Metric icon="schedule" label={t('Time Slot')}>
                                        <span dir="ltr">{timeRange(b.startAt, b.endAt, tz)}</span>
                                        <span className="block font-body-sm text-[12px] font-normal text-outline">{zoneOf(tz)}</span>
                                    </Metric>
                                </div>
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-space-lg">
                            <div className={`${card} flex flex-col justify-between`}>
                                <div>
                                    <div className="flex items-center justify-between mb-space-sm">
                                        <div className="flex items-center gap-space-xs text-outline font-label-md text-label-md">
                                            <Ms name="payments" className="text-[20px] text-primary" />
                                            <span>{t('Payment details')}</span>
                                        </div>
                                        <span className="font-label-sm text-label-sm bg-surface-container text-on-surface-variant px-2.5 py-0.5 rounded-full">{paid ? t('Paid') : t('On-Site')}</span>
                                    </div>
                                    <div className="mt-space-sm">
                                        <div className="text-on-surface font-headline-md text-headline-md font-bold">{amountText(b.price, b.currency)}</div>
                                        <p className="font-body-md text-body-md text-on-surface-variant mt-1">{paid ? t('Paid online') : t('Paid at the visit')}</p>
                                    </div>
                                </div>
                                {service && (
                                    <div className="mt-space-md flex items-center gap-1 text-body-sm text-outline bg-surface-container-low/60 p-space-sm rounded-lg">
                                        <Ms name="check_circle" className="text-[16px] text-tertiary" />
                                        {t('Free cancellation until {n} h before', { n: service.cancellationCutoffHours })}
                                    </div>
                                )}
                            </div>
                            <div className={`${card} flex flex-col justify-between`}>
                                <div>
                                    <div className="flex items-center justify-between mb-space-sm">
                                        <div className="flex items-center gap-space-xs text-outline font-label-md text-label-md">
                                            <Ms name="pin_drop" className="text-[20px] text-primary" />
                                            <span>{t('Destination')}</span>
                                        </div>
                                        <a className="inline-flex items-center gap-1 font-label-md text-label-md text-primary font-semibold hover:underline" target="_blank" rel="noreferrer" href={mapsLink(b, provider)}>
                                            <span>{t('Maps')}</span>
                                            <Ms name="open_in_new" className="text-[16px]" />
                                        </a>
                                    </div>
                                    <div className="mt-space-sm">
                                        <div dir="auto" className="font-title-md text-title-md text-on-surface font-bold">{address[0] ?? b.provider.name}</div>
                                        <div className="font-body-md text-body-md text-on-surface-variant"><bdi>{address.slice(1).join(', ')}</bdi></div>
                                    </div>
                                </div>
                                {distance && (
                                    <div className="mt-space-md flex items-center gap-space-sm text-body-sm bg-surface-container-low/60 p-space-sm rounded-lg text-on-surface">
                                        <Ms name="directions_car" className="text-primary text-[18px]" />
                                        <span className="font-medium">{t('{distance} from your location', { distance })}</span>
                                    </div>
                                )}
                            </div>
                        </div>

                        {provider?.location && (
                            <div className={card}>
                                <div className="flex items-center justify-between gap-space-sm mb-space-md">
                                    <div className="flex items-center gap-space-sm">
                                        <div className="w-8 h-8 rounded-lg bg-surface-container flex items-center justify-center text-primary">
                                            <Ms name="navigation" className="text-[18px]" />
                                        </div>
                                        <span className="font-title-md text-title-md text-on-surface font-semibold">{t('Route Overview')}</span>
                                    </div>
                                    <a className="px-space-md py-2 bg-primary text-on-primary font-label-md text-label-md rounded-xl hover:bg-primary-container transition-colors shadow-sm flex items-center gap-1" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${provider.location.latitude},${provider.location.longitude}`}>
                                        <span>{t('Start Nav')}</span>
                                        <Ms name="turn_right" flip className="text-[16px]" />
                                    </a>
                                </div>
                                <MapPreview location={provider.location} className="h-72" />
                            </div>
                        )}
                    </div>

                    <div className="col-span-5 xl:col-span-4 flex flex-col gap-space-lg">
                        <div className="bg-surface-container-lowest rounded-2xl p-space-xl shadow-sm">
                            <h3 className="font-title-md text-title-md text-on-surface font-bold mb-space-sm">{t('Reservation Management')}</h3>
                            <p className="font-body-sm text-body-sm text-on-surface-variant mb-space-lg">{t('Save this slot to your calendar or see the full booking details.')}</p>
                            <div className="flex flex-col gap-space-sm">
                                <button type="button" className="calendar w-full h-12 px-space-md bg-surface-container-low hover:bg-surface-container text-on-surface font-label-md text-label-md rounded-xl transition-all flex items-center justify-center gap-space-xs font-semibold" onClick={() => addToCalendar(b)}>
                                    <Ms name="event_available" className="text-primary text-[20px]" />
                                    <span>{t('Add to Google / Apple Calendar')}</span>
                                </button>
                                <button type="button" className="details w-full h-12 px-space-md bg-primary hover:bg-primary-container text-on-primary font-title-md text-title-md rounded-xl shadow-sm hover:shadow-md transition-all flex items-center justify-center gap-space-xs" onClick={details}>
                                    <span>{t('View booking details')}</span>
                                    <Ms name="arrow_forward" flip className="text-[20px]" />
                                </button>
                                <div className="text-center pt-space-xs">
                                    <Link className="inline-flex items-center gap-1 font-label-md text-label-md text-outline hover:text-primary transition-colors py-1" to="/">
                                        <Ms name="chevron_left" flip className="text-[16px]" />
                                        <span>{t('Back to Discover')}</span>
                                    </Link>
                                </div>
                            </div>
                            <div className="mt-space-lg bg-surface-container-low/40 p-space-md rounded-xl flex items-start gap-space-sm">
                                <Ms name="verified_user" className="text-tertiary text-[20px] mt-0.5" />
                                <div className="text-body-sm text-on-surface-variant">
                                    <span className="font-semibold text-on-surface">{t('Mawid Punctuality Promise:')}</span> {t('We send you a reminder before your confirmed appointment.')}
                                </div>
                            </div>
                        </div>
                        {others.length > 0 && (
                            <div className="bg-surface-container-lowest rounded-2xl p-space-xl shadow-sm flex flex-col gap-space-sm">
                                <div className="flex items-center justify-between mb-space-xs">
                                    <div>
                                        <h3 className="font-title-md text-title-md text-on-surface font-bold">{t('Other appointments')}</h3>
                                        <p className="font-body-sm text-body-sm text-outline">{t('Upcoming in your schedule')}</p>
                                    </div>
                                    <span className="font-label-sm text-label-sm text-primary font-semibold bg-surface-container-low px-2 py-0.5 rounded-full">{t('{n} upcoming', { n: others.length })}</span>
                                </div>
                                {others.slice(0, 2).map((o) => (
                                    <Link key={o.id} to={`/bookings/${o.id}`} className="group block bg-surface-container-low hover:bg-surface-container-high/60 transition-all rounded-xl p-space-md">
                                        <span className="flex items-start justify-between gap-space-sm mb-space-sm">
                                            <span className="flex items-center gap-space-sm min-w-0">
                                                <span className="w-11 h-11 rounded-xl bg-surface-container-lowest flex items-center justify-center text-primary shadow-sm shrink-0">
                                                    <Ms name="event" className="text-[22px]" />
                                                </span>
                                                <span className="min-w-0">
                                                    <span className="block font-title-md text-title-md text-on-surface font-semibold group-hover:text-primary transition-colors truncate">{pickField(o.provider, 'name')}</span>
                                                    <span className="block font-body-sm text-body-sm text-on-surface-variant truncate">{pickField(o.service, 'name')}</span>
                                                </span>
                                            </span>
                                            <StatusPill status={o.status} />
                                        </span>
                                        <span className="flex items-center justify-between text-body-sm text-outline">
                                            <span className="flex items-center gap-space-xs">
                                                <Ms name="schedule" className="text-[16px] text-primary" />
                                                <span className="font-medium text-on-surface">{date(o.startAt, o.provider.timezone)} • {time(o.startAt, o.provider.timezone)}</span>
                                            </span>
                                            <span className="flex items-center gap-1 text-primary font-label-sm font-semibold">
                                                <span>{t('Manage')}</span>
                                                <Ms name="chevron_right" flip className="text-[18px]" />
                                            </span>
                                        </span>
                                    </Link>
                                ))}
                            </div>
                        )}
                        {b.allowedActions.includes('reschedule') && (
                            <div className="bg-gradient-to-br from-surface-container-low to-surface-container p-space-lg rounded-2xl flex items-center justify-between shadow-sm">
                                <div className="flex items-center gap-space-md">
                                    <div className="w-10 h-10 rounded-full bg-surface-container-lowest flex items-center justify-center text-primary shadow-sm">
                                        <Ms name="support_agent" className="text-[20px]" />
                                    </div>
                                    <div className="font-label-md text-label-md text-on-surface font-bold">{t('Need to reschedule?')}</div>
                                </div>
                                <Link to={`/services/${b.service.id}/book?booking=${b.id}`} className="px-space-md py-1.5 rounded-lg bg-surface-container-lowest hover:bg-surface-bright text-on-surface font-label-md text-label-md transition-colors font-medium shadow-sm">{t('Reschedule')}</Link>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </Page>
    );
}
