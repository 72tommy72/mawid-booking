/** Screen: booking_details_desktop. Also shows what a provider may do with the booking. */
import { api } from '../../api/client.js';
import { Link } from '../../router.jsx';
import { categoryName, t, pickField } from '../../lib/i18n.js';
import { ago, date, dateTime, duration, timeRange } from '../../lib/format.js';
import { refundable, refundDialog, runCommand } from '../../lib/bookingActions.js';
import { cancelSheet, reviewSheet } from '../../components/booking.jsx';
import { Button } from '../../components/ui.jsx';
import { Ms, StatusPill } from '../../components/kit.jsx';
import { confirmDialog, toast } from '../../components/overlays.jsx';
import Frame, { soon } from '../../components/desktop/frame.jsx';
import { addressOf, addToCalendar, copy, mapsLink, reference, zoneOf } from '../customer/bookingParts.js';
import { amountText, Picture } from './shared.jsx';

const card = 'bg-surface-container-lowest rounded-xl shadow-sm p-space-lg flex flex-col gap-space-md';
const pill = 'px-2 py-0.5 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm';
const big = 'btn w-full h-12 rounded-xl font-label-md text-label-md flex items-center justify-center gap-2 shadow-sm transition-all';
const main = `${big} bg-primary text-on-primary hover:bg-primary/90`;
const soft = `${big} bg-surface-container-low text-primary hover:bg-surface-container`;
const danger = `${big} bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2]`;

const EVENT = {
    CREATED: ['add_task', 'bg-surface-container-high text-on-surface-variant'],
    CONFIRMED: ['check', 'bg-[#ECFDF5] text-[#059669]'],
    COMPLETED: ['check', 'bg-[#ECFDF5] text-[#059669]'],
    RESCHEDULED: ['update', 'bg-primary-container text-on-primary-container'],
    CANCELLED: ['close', 'bg-[#FEF2F2] text-[#DC2626]'],
    REJECTED: ['close', 'bg-[#FEF2F2] text-[#DC2626]'],
};

const Detail = ({ icon, label, children }) => (
    <div className="flex items-start gap-space-sm">
        <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <Ms name={icon} className="text-[22px]" />
        </div>
        <div className="flex flex-col min-w-0">
            <span className="font-label-sm text-label-sm text-outline uppercase tracking-wider">{label}</span>
            {children}
        </div>
    </div>
);

export default function DesktopDetails({ booking: b, events, service, provider, reload, user }) {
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
    const over = ['COMPLETED', 'CANCELLED', 'REJECTED', 'EXPIRED'].includes(b.status);
    const deadline = b.customerCancellationDeadline;
    const back = asCustomer ? ['/bookings', t('Back to my bookings')] : user.role === 'ADMIN' ? ['/admin', t('Back')] : ['/provider/schedule', t('Back')];

    return (
        <Frame variant="C">
            <main id="view" className="w-full pt-20 bg-surface flex-1">
                <div className="details max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin-md py-margin-lg flex flex-col">
                    <div className="flex items-center justify-between gap-space-md mb-space-lg">
                        <div className="flex items-center gap-space-sm">
                            <Link className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface-container-low text-on-surface-variant hover:text-primary hover:bg-surface-container transition-colors font-label-md text-label-md" to={back[0]}>
                                <Ms name="arrow_back" flip className="text-[18px]" />
                                <span>{back[1]}</span>
                            </Link>
                            <span className="text-outline-variant font-label-md text-label-md">/</span>
                            <h1 className="font-headline-sm text-headline-sm text-on-surface">{t('Booking details')}</h1>
                        </div>
                        <div className="flex items-center gap-space-sm">
                            <StatusPill status={b.status} />
                            <div className="flex items-center gap-2 px-3 py-1 bg-surface-container-lowest shadow-sm rounded-xl font-tabular-data text-tabular-data">
                                <span className="font-body-sm text-body-sm text-outline">{t('Ref:')}</span>
                                <span className="font-semibold text-on-surface" dir="ltr">{reference(b)}</span>
                                <button type="button" className="flex items-center text-outline hover:text-primary transition-colors" aria-label={t('Copy')} title={t('Copy')} onClick={() => copy(b.id)}>
                                    <Ms name="content_copy" className="text-[16px]" />
                                </button>
                            </div>
                            <button type="button" className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface-variant hover:text-on-surface transition-colors font-label-sm text-label-sm" onClick={soon}>
                                <Ms name="help_outline" className="text-[18px] text-primary" />
                                <span>{t('Support')}</span>
                            </button>
                        </div>
                    </div>

                    <div className="grid grid-cols-12 gap-space-lg items-start">
                        <div className="col-span-8 flex flex-col gap-space-lg min-w-0">
                            <div className={card}>
                                <div className="flex items-center justify-between gap-space-md">
                                    <div className="flex items-center gap-space-md min-w-0">
                                        <div className="w-16 h-16 rounded-xl overflow-hidden shadow-sm shrink-0 bg-surface-container">
                                            <Picture src={provider?.avatar?.thumbUrl} icon="storefront" />
                                        </div>
                                        <div className="flex flex-col min-w-0">
                                            <div className="flex items-center gap-1.5">
                                                <h2 className="font-headline-sm text-headline-sm text-on-surface truncate">{pickField(b.provider, 'name')}</h2>
                                                <Ms name="verified" className="text-primary text-[20px]" fill />
                                            </div>
                                            {provider && (
                                                <div className="flex items-center gap-1 text-on-surface-variant font-body-sm text-body-sm mt-0.5">
                                                    <Ms name="location_on" className="text-[16px] text-outline" />
                                                    <bdi>{[provider.area, provider.city].filter(Boolean).join(', ')}</bdi>
                                                </div>
                                            )}
                                            <Link to={`/providers/${b.provider.id}`} className="provider font-label-sm text-label-sm text-primary hover:underline mt-1 inline-flex items-center gap-0.5">
                                                <span>{t('View profile')}</span>
                                                <Ms name="arrow_forward" flip className="text-[14px]" />
                                            </Link>
                                        </div>
                                    </div>
                                    {service && <span className="px-space-sm py-1 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm">{categoryName(service.category.name)}</span>}
                                </div>
                                <div className="p-space-md rounded-xl bg-surface-container-low flex items-center justify-between gap-space-sm">
                                    <div className="flex flex-col gap-0.5 min-w-0">
                                        <div className="flex items-center gap-2">
                                            <Link to={`/services/${b.service.id}`} className="font-title-md text-title-md text-on-surface hover:text-primary">{pickField(b.service, 'name')}</Link>
                                            <span className="px-2 py-0.5 rounded-full bg-primary-container text-on-primary-container font-label-sm text-label-sm whitespace-nowrap">{duration(b.service.durationMin)}</span>
                                        </div>
                                        <p className="font-body-md text-body-md text-on-surface-variant truncate">{[b.staff && t('with {name}', { name: b.staff.name }), service?.description].filter(Boolean).join(' · ')}</p>
                                    </div>
                                    <span className="text-primary font-tabular-data text-headline-sm whitespace-nowrap">{amountText(b.price, b.currency)}</span>
                                </div>
                            </div>

                            <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-lg flex flex-col gap-space-lg">
                                <div className="grid grid-cols-2 gap-space-lg">
                                    <Detail icon="calendar_month" label={t('Date & Schedule')}>
                                        <span className="font-title-md text-title-md text-on-surface mt-0.5">{date(b.startAt, tz)}</span>
                                        <span className="font-tabular-data text-body-md text-on-surface-variant">
                                            <span dir="ltr">{timeRange(b.startAt, b.endAt, tz, ' – ')}</span> <span className="font-body-sm text-body-sm text-outline">({zoneOf(tz)})</span>
                                        </span>
                                    </Detail>
                                    <Detail icon="apartment" label={t('Location')}>
                                        <span dir="auto" className="font-body-md text-body-md text-on-surface mt-0.5">{address.join(', ') || t('Not provided')}</span>
                                        <a className="mt-2 inline-flex items-center gap-1 text-primary font-label-md text-label-md hover:underline" target="_blank" rel="noreferrer" href={mapsLink(b, provider)}>
                                            <Ms name="map" className="text-[16px]" />
                                            <span>{t('Open in Maps')}</span>
                                        </a>
                                    </Detail>
                                </div>
                                {!asCustomer && (
                                    <Detail icon="person" label={t('Customer')}>
                                        <span className="font-title-md text-title-md text-on-surface mt-0.5">{pickField(b.customer, 'name')}</span>
                                        {b.customer.phone && <a href={`tel:${b.customer.phone.replace(/[^+\d]/g, '')}`} className="font-body-md text-body-md text-primary" dir="ltr">{b.customer.phone}</a>}
                                    </Detail>
                                )}
                                {b.notes && (
                                    <div className="p-space-md rounded-xl bg-surface-container-low flex flex-col gap-1">
                                        <div className="flex items-center gap-1.5 text-on-surface-variant font-label-sm text-label-sm">
                                            <Ms name="edit_note" className="text-[18px] text-primary" />
                                            <span className="font-medium">{t('Notes for the provider')}</span>
                                        </div>
                                        <p dir="auto" className="font-body-md text-body-md italic text-on-surface px-1">“{b.notes}”</p>
                                    </div>
                                )}
                            </div>

                            {(b.cancelReason || (can('cancel') && deadline)) && (
                                <div className="p-space-md rounded-xl bg-surface-container flex items-start gap-space-sm shadow-sm">
                                    <Ms name="info" className="text-primary text-[22px] shrink-0 mt-0.5" />
                                    <div className="flex flex-col gap-0.5">
                                        <span className="font-label-md text-label-md font-semibold text-on-surface">{b.cancelReason ? t('Reason') : t('Flexible Cancellation')}</span>
                                        <p dir="auto" className="font-body-md text-body-md text-on-surface-variant">{b.cancelReason || t('Free until {time}', { time: dateTime(deadline, tz) })}</p>
                                    </div>
                                </div>
                            )}

                            <div className={card}>
                                <div className="flex items-center justify-between">
                                    <h3 className="font-title-md text-title-md text-on-surface">{t('Booking activity')}</h3>
                                    <span className="px-2.5 py-0.5 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm">{t('{n} events', { n: events.length })}</span>
                                </div>
                                <ol className="timeline relative flex flex-col gap-space-lg pt-space-xs ps-2">
                                    <li aria-hidden="true" className="absolute start-[21px] top-3 bottom-3 w-0.5 bg-surface-container" />
                                    {events.map((e) => {
                                        const [icon, tone] = EVENT[e.type] ?? EVENT[e.type?.split('_').pop()] ?? ['history', 'bg-surface-container-high text-on-surface-variant'];
                                        return (
                                            <li className="relative flex items-start gap-space-md" key={e.id}>
                                                <span className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 z-10 shadow-sm ${tone}`}>
                                                    <Ms name={icon} className="text-[14px]" />
                                                </span>
                                                <div className="flex flex-col flex-1 min-w-0">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <span className="font-title-md text-title-md text-on-surface">{t(`event.${e.type}`)}</span>
                                                        {[b.customer.id, b.provider.id].includes(e.actor?.id) && <span className={pill}>{e.actor.id === b.customer.id ? t('Customer') : t('Provider')}</span>}
                                                    </div>
                                                    {e.metadata?.from?.startAt && e.metadata?.to?.startAt && (
                                                        <p className="font-body-md text-body-md text-on-surface mt-0.5">{dateTime(e.metadata.from.startAt, tz)} → {dateTime(e.metadata.to.startAt, tz)}</p>
                                                    )}
                                                    {e.reason && <p dir="auto" className="font-body-md text-body-md text-on-surface mt-0.5">{e.reason}</p>}
                                                    <span className="font-body-sm text-body-sm text-outline mt-1">{e.actor?.name ?? t('System')} • {ago(e.createdAt)}</span>
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ol>
                            </div>
                        </div>

                        <div className="col-span-4 flex flex-col gap-space-lg min-w-0">
                            <div className={`actions ${card}`}>
                                <h3 className="font-title-md text-title-md text-on-surface">{t('Manage Appointment')}</h3>
                                {can('confirm') && <Button className={main} onClick={run('confirm')}>{t('Confirm')}</Button>}
                                {can('complete') && <Button className={main} onClick={run('complete')}>{t('Complete')}</Button>}
                                {can('pay') && <Button className={`pay ${main}`} onClick={run('pay')}>{t('Pay {amount}', { amount: amountText(b.price, b.currency) })}</Button>}
                                {can('review') && (
                                    <Button className={`review-button ${main}`} onClick={run('review')}>
                                        <Ms name="star" className="text-[20px]" />
                                        {t('Write a review')}
                                    </Button>
                                )}
                                {can('no-show') && <Button className={soft} onClick={run('no-show')}>{t('No-show')}</Button>}
                                {can('reject') && <Button className={danger} onClick={run('reject')}>{t('Decline')}</Button>}
                                {(can('reschedule') || can('cancel')) && (
                                    <div className="grid grid-flow-col auto-cols-fr gap-space-sm">
                                        {can('reschedule') && (
                                            <Link className={`reschedule ${soft} !h-11`} to={`/services/${b.service.id}/book?booking=${b.id}`}>
                                                <Ms name="edit_calendar" className="text-[18px]" />
                                                <span>{t('Reschedule')}</span>
                                            </Link>
                                        )}
                                        {can('cancel') && (
                                            <Button className={`cancel ${danger} !h-11`} onClick={run('cancel')}>
                                                <Ms name="close" className="text-[18px]" />
                                                <span>{t('Cancel booking')}</span>
                                            </Button>
                                        )}
                                    </div>
                                )}
                                {calendar && (
                                    <button type="button" className={`calendar ${main}`} onClick={() => addToCalendar(b)}>
                                        <Ms name="calendar_add_on" className="text-[20px]" />
                                        <span>{t('Add to calendar')} (.ics)</span>
                                    </button>
                                )}
                                {over && !can('review') && (
                                    <Link className={soft} to={`/services/${b.service.id}`}>
                                        <Ms name="replay" className="text-[18px]" />
                                        {t('Book again')}
                                    </Link>
                                )}
                                {asCustomer && b.reviewId && (
                                    <div className="flex items-center justify-between gap-space-sm p-3 rounded-xl bg-surface-container-low">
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

                            <div className={card}>
                                <div className="flex items-center justify-between gap-space-sm">
                                    <h3 className="font-title-md text-title-md text-on-surface">{t('Payment details')}</h3>
                                    <span className="px-2.5 py-1 rounded-full bg-surface-container-low text-on-surface font-label-sm text-label-sm">{b.payment ? t(`status.${b.payment.status}`) : t('Paid at the visit')}</span>
                                </div>
                                <div className="flex flex-col gap-2 pt-space-xs">
                                    <Row label={pickField(b.service, 'name')} value={amountText(b.price + (b.discount || 0), b.currency)} />
                                    {b.discount > 0 && <Row label={`${t('Discount')}${b.couponCode ? ` (${b.couponCode})` : ''}`} value={`−${amountText(b.discount, b.currency)}`} />}
                                    {b.discount > 0 && <Row label={t('Total amount')} value={amountText(b.price, b.currency)} />}
                                    {b.payment?.succeededAt && <Row label={t('Paid on')} value={dateTime(b.payment.succeededAt, tz)} />}
                                </div>
                                {b.payment?.refunds.map((r) => (
                                    <div className="refund flex items-start gap-2 p-3 rounded-xl bg-surface-container-low" key={r.id}>
                                        <Ms name={r.status === 'SUCCEEDED' ? 'check_circle' : r.status === 'FAILED' ? 'warning' : 'hourglass_top'} className="text-primary text-[18px]" />
                                        <span className="flex-1 min-w-0">
                                            <span className="block font-label-md text-label-md text-on-surface font-semibold">{t('Refund of {amount}', { amount: amountText(r.amount, b.payment.currency) })}</span>
                                            <span dir="auto" className="block font-body-sm text-body-sm text-on-surface-variant">{r.reason}</span>
                                        </span>
                                        <span className="font-label-sm text-label-sm">{t(`status.${r.status}`)}</span>
                                    </div>
                                ))}
                                {canRefund && (
                                    <Button
                                        className={soft}
                                        onClick={async () => {
                                            if (await refundDialog(b)) await reload();
                                        }}
                                    >
                                        {t('Refund')}
                                    </Button>
                                )}
                                {service && (
                                    <div className="p-space-sm rounded-xl bg-surface-container-low flex items-center gap-2 text-on-surface-variant">
                                        <Ms name="verified_user" className="text-primary text-[18px] shrink-0" fill />
                                        <span className="font-body-sm text-body-sm">{t('Free cancellation until {n} h before', { n: service.cancellationCutoffHours })}</span>
                                    </div>
                                )}
                            </div>

                            <div className="p-space-lg rounded-xl bg-surface-container-low flex items-start gap-space-sm shadow-sm">
                                <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                                    <Ms name="support_agent" className="text-[20px]" />
                                </div>
                                <div className="flex flex-col items-start gap-1 min-w-0">
                                    <p className="font-body-md text-body-md text-on-surface">{t('Need urgent support with this appointment?')}</p>
                                    <button type="button" className="font-label-md text-label-md text-primary hover:underline font-semibold flex items-center gap-0.5" onClick={soon}>
                                        <span>{t('Contact Mawid Care')}</span>
                                        <Ms name="chevron_right" flip className="text-[16px]" />
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </main>
        </Frame>
    );
}

const Row = ({ label, value }) => (
    <div className="flex items-center justify-between gap-space-sm font-body-md text-body-md">
        <span className="text-on-surface-variant">{label}</span>
        <span className="font-tabular-data text-tabular-data text-on-surface text-end">{value}</span>
    </div>
);
