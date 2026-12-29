/** Screens: booking_detail_admin, booking_detail_payment: one booking for its provider or an administrator. */
import { api } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { t, pickField } from '../../lib/i18n.js';
import { ago, date, dateTime, duration, money, time, timeRange, zoneNote } from '../../lib/format.js';
import { calendarFile, refundable, refundDialog, runCommand } from '../../lib/bookingActions.js';
import { download } from '../../lib/browser.js';
import Load from '../../components/Load.jsx';
import { Button } from '../../components/ui.jsx';
import { toast } from '../../components/overlays.jsx';
import { Ms } from '../../components/kit.jsx';
import { Crumbs, Note, Nothing, panel, Panel, Person, Pill, sbtn, State } from '../../components/studio.jsx';

export default function BookingDetails({ params, path, user }) {
    const { id } = params;
    return (
        <Load load={() => Promise.all([api.get(`/bookings/${id}`), api.get(`/bookings/${id}/events`)])}>
            {([{ data: booking }, { data: events }], reload) => <Details booking={booking} events={events} reload={reload} path={path} user={user} />}
        </Load>
    );
}

const BUTTONS = [
    ['confirm', 'Confirm', sbtn.primary, 'check'], ['complete', 'Complete', sbtn.primary, 'task_alt'], ['reschedule', 'Reschedule', sbtn.tint, 'edit_calendar'],
    ['no-show', 'No-show', sbtn.soft, 'person_off'], ['reject', 'Decline', sbtn.dangerSoft, 'block'], ['cancel', 'Cancel booking', sbtn.danger, 'block'],
];
const PAYMENT = { REQUIRES_PAYMENT: ['amber', 'Not paid yet'], SUCCEEDED: ['green', 'Paid'], CANCELED: ['grey', 'Payment cancelled'], REFUNDED: ['grey', 'Refunded'] };
const REFUND = { PENDING: ['blue', 'On its way', 'sync'], SUCCEEDED: ['green', 'Refunded', 'check'], FAILED: ['red', 'Failed', 'cancel'], UNKNOWN: ['amber', 'Being checked', 'pending'] };
const DOT = { CONFIRMED: 'bg-tertiary', COMPLETED: 'bg-tertiary', REFUNDED: 'bg-tertiary', CANCELLED: 'bg-error', REJECTED: 'bg-error', NO_SHOW: 'bg-error', EXPIRED: 'bg-outline' };

const Figure = ({ label, value, hint, className = '' }) => (
    <div className="rounded-xl bg-surface-container-low p-space-md">
        <p className="font-body-sm text-body-sm text-on-surface-variant">{label}</p>
        <p className={`font-headline-md text-headline-md ${className}`}>{value}</p>
        {hint && <p className="font-body-sm text-body-sm text-on-surface-variant">{hint}</p>}
    </div>
);

function Details({ booking: b, events, reload, path, user }) {
    const tz = b.provider.timezone;
    const admin = user.role === 'ADMIN';
    const reference = b.id.slice(0, 8).toUpperCase();
    const can = (action) => b.allowedActions.includes(action);
    const canRefund = (user.id === b.provider.id || admin) && refundable(b) > 0;
    const back = path.startsWith('/admin') ? ['Bookings', '/admin/bookings'] : ['Schedule', '/provider/schedule'];
    const money_ = (n) => money(n, b.payment?.currency ?? b.currency);

    return (
        <>
            <div className="flex flex-wrap items-center gap-space-sm">
                <Crumbs items={[back, `#${reference}`]} />
                {admin && <Pill tone="blue" dot={false}>Admin view</Pill>}
            </div>
            <div className={`booking-head card flex flex-wrap items-start justify-between gap-space-md p-space-md ${panel}`}>
                <div>
                    <h1 className="flex flex-wrap items-center gap-space-sm font-headline-md text-headline-md">
                        {pickField(b.service, 'name')}
                        <State status={b.status} />
                    </h1>
                    <div className="flex flex-wrap items-center gap-space-md font-body-sm text-body-sm text-on-surface-variant">
                        <button type="button" className="flex items-center gap-1 rounded-lg bg-surface-container px-2.5 py-1 font-label-md text-label-md font-bold text-on-surface" title={b.id} aria-label="Copy the booking reference" onClick={() => navigator.clipboard?.writeText(b.id).then(() => toast('Copied'))}>
                            #{reference}
                            <Ms name="content_copy" className="text-[14px]" />
                        </button>
                        <span className="flex items-center gap-1">
                            <Ms name="event" className="text-[16px]" />
                            Created {dateTime(b.createdAt, tz)}
                        </span>
                    </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                    <div className="actions flex flex-wrap justify-end gap-space-sm">
                        {BUTTONS.filter(([action]) => can(action)).map(([action, label, className, icon]) => (
                            <Button
                                key={action}
                                className={className}
                                onClick={async () => {
                                    if (action === 'reschedule') return navigate(`/services/${b.service.id}/book?booking=${b.id}`);
                                    if (await runCommand(b, action, user)) await reload();
                                    return undefined;
                                }}
                            >
                                <Ms name={icon} className="text-[18px]" />
                                {t(label)}
                            </Button>
                        ))}
                        {['PENDING', 'CONFIRMED'].includes(b.status) && (
                            <Button className={sbtn.soft} onClick={() => download('booking.ics', calendarFile(b), 'text/calendar')}>
                                <Ms name="calendar_add_on" className="text-[18px]" />
                                {t('Add to calendar')}
                            </Button>
                        )}
                    </div>
                    {admin && can('cancel') && <p className="font-body-sm text-body-sm text-on-surface-variant">Admins can cancel on behalf of the platform.</p>}
                </div>
            </div>
            <div className="grid grid-cols-1 items-start gap-space-lg xl:grid-cols-[minmax(0,1fr)_340px]">
                <div className="flex min-w-0 flex-col gap-space-lg">
                    <Panel title="Who and when" icon="groups">
                        <div className="grid grid-cols-1 gap-space-md md:grid-cols-2">
                            <div className="flex flex-col gap-space-sm rounded-xl bg-surface-container-low p-space-md">
                                <Person name={pickField(b.customer, 'name')} sub={t('Customer')} to={admin ? `/admin/users/${b.customer.id}` : undefined} />
                                {b.customer.phone ? (
                                    <a className="flex items-center gap-2 font-label-md text-label-md" href={`tel:${b.customer.phone.replace(/[^+\d]/g, '')}`}>
                                        <Ms name="call" className="text-[18px]" />
                                        <span dir="ltr">{b.customer.phone}</span>
                                    </a>
                                ) : (
                                    <p className="font-body-sm text-body-sm text-on-surface-variant">No phone number</p>
                                )}
                            </div>
                            <div className="flex flex-col gap-space-sm rounded-xl bg-surface-container-low p-space-md">
                                <Person name={pickField(b.provider, 'name')} sub={t('Provider')} to={admin ? `/admin/users/${b.provider.id}` : `/providers/${b.provider.id}`} />
                                {b.staff && (
                                    <p className="flex items-center gap-2 font-label-md text-label-md">
                                        <Ms name="badge" className="text-[18px]" />
                                        {pickField(b.staff, 'name')}
                                    </p>
                                )}
                                <p className="flex items-center gap-2 font-body-sm text-body-sm text-on-surface-variant">
                                    <Ms name="public" className="text-[18px]" />
                                    {tz}
                                </p>
                            </div>
                        </div>
                        <div className="flex items-center gap-space-md rounded-xl bg-surface-container p-space-md">
                            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary-container text-on-primary">
                                <Ms name="event_seat" />
                            </span>
                            <div>
                                <p className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">Appointment</p>
                                <p className="font-title-md text-title-md">
                                    {date(b.startAt, tz)} • {timeRange(b.startAt, b.endAt, tz)} <span className="font-body-sm text-body-sm text-on-surface-variant">{zoneNote(tz)}</span>
                                </p>
                                <p className="font-body-sm text-body-sm text-on-surface-variant">{duration(b.service.durationMin)}</p>
                            </div>
                        </div>
                    </Panel>
                    <Panel
                        title="Money"
                        icon="payments"
                        className="payment"
                        action={<Pill tone={b.payment ? PAYMENT[b.payment.status]?.[0] : 'grey'}>{b.payment ? (PAYMENT[b.payment.status]?.[1] ?? b.payment.status) : 'Paid at the visit'}</Pill>}
                    >
                        <div className="grid grid-cols-1 gap-space-md sm:grid-cols-3">
                            <Figure label="Booking price" value={money(b.price, b.currency)} hint={b.discount > 0 ? `Discount ${money(b.discount, b.currency)}${b.couponCode ? ` (${b.couponCode})` : ''}` : undefined} />
                            <Figure label="Paid online" value={money_(b.payment && b.payment.status !== 'REQUIRES_PAYMENT' && b.payment.status !== 'CANCELED' ? b.payment.amount : 0)} hint={b.payment?.provider} />
                            <Figure label="Refunded" value={money_(b.payment?.amountRefunded ?? 0)} className="text-tertiary" hint={b.payment && refundable(b) > 0 ? `${money_(refundable(b))} can still be refunded` : undefined} />
                        </div>
                        {b.payment?.refunds.map((r) => {
                            const [tone, text, icon] = REFUND[r.status] ?? ['grey', r.status, 'help'];
                            return (
                                <div className="refund flex flex-wrap items-center justify-between gap-space-sm rounded-xl bg-surface-container-low p-space-md" key={r.id}>
                                    <div className="flex items-center gap-space-sm">
                                        <Ms name={icon} />
                                        <div>
                                            <p className="flex flex-wrap items-center gap-space-sm font-label-md text-label-md font-bold">
                                                {money_(r.amount)} <Pill tone={tone}>{text}</Pill>
                                            </p>
                                            <p className="font-body-sm text-body-sm text-on-surface-variant">{[r.reason, dateTime(r.completedAt ?? r.createdAt, tz)].filter(Boolean).join(' · ')}</p>
                                        </div>
                                    </div>
                                    {admin && r.status === 'UNKNOWN' && (
                                        <Link className={sbtn.smallPrimary} to="/admin/refunds">
                                            Settle
                                        </Link>
                                    )}
                                </div>
                            );
                        })}
                        {canRefund && (
                            <Button
                                className={`self-start ${sbtn.tint}`}
                                onClick={async () => {
                                    if (await refundDialog(b)) await reload();
                                }}
                            >
                                <Ms name="currency_exchange" className="text-[18px]" />
                                {t('Refund')}
                            </Button>
                        )}
                    </Panel>
                    <Panel title="History" icon="history">
                        {events.length ? (
                            <ol className="history flex flex-col">
                                {events.map((e) => (
                                    <li className="relative flex gap-space-md pb-space-md last:pb-0" key={e.id}>
                                        <span className={`relative z-10 mt-1.5 h-3 w-3 shrink-0 rounded-full ${DOT[e.type] ?? 'bg-primary'}`} />
                                        <span className="absolute bottom-0 left-[5px] top-3 w-0.5 bg-surface-container-high" />
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap justify-between gap-x-space-md">
                                                <b className="font-label-md text-label-md">{t(`event.${e.type}`)}</b>
                                                <span className="font-body-sm text-body-sm text-on-surface-variant" title={dateTime(e.createdAt, tz)}>
                                                    {ago(e.createdAt)} · {time(e.createdAt, tz)}
                                                </span>
                                            </div>
                                            <p className="font-body-sm text-body-sm text-on-surface-variant">
                                                {e.actor?.name ?? t('System')}
                                                {e.reason && ` — ${e.reason}`}
                                            </p>
                                            {e.metadata?.from?.startAt && e.metadata?.to?.startAt && (
                                                <p className="font-body-sm text-body-sm text-on-surface-variant">
                                                    {dateTime(e.metadata.from.startAt, tz)} → {dateTime(e.metadata.to.startAt, tz)}
                                                </p>
                                            )}
                                        </div>
                                    </li>
                                ))}
                            </ol>
                        ) : (
                            <Nothing icon="history" title="No history yet" />
                        )}
                    </Panel>
                </div>
                <div className="flex flex-col gap-space-lg">
                    {admin && (
                        <Panel title="Admin notice" icon="policy">
                            <p className="font-body-sm text-body-sm">Cancelling here is recorded in the audit log, and both sides are told the reason. An online payment is refunded.</p>
                            <Link className={sbtn.small} to={`/admin/audit-log?targetType=Booking&targetId=${b.id}`}>
                                Open the audit log
                            </Link>
                        </Panel>
                    )}
                    <Panel title="Customer notes" icon="sticky_note_2">
                        {b.notes ? (
                            <blockquote dir="auto" className="rounded-xl bg-surface-container-low p-space-md font-body-md text-body-md italic">
                                “{b.notes}”
                            </blockquote>
                        ) : (
                            <p className="font-body-sm text-body-sm text-on-surface-variant">No notes.</p>
                        )}
                    </Panel>
                    {b.cancelReason && (
                        <Note tone="red" icon="gavel" title="Reason">
                            {b.cancelReason}
                        </Note>
                    )}
                </div>
            </div>
        </>
    );
}
