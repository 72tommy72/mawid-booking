/** Screens: booking_request_drawer and the side panel of schedule_by_staff. */
import { Link } from '../router.jsx';
import { api } from '../api/client.js';
import { date, duration, money, timeRange } from '../lib/format.js';
import { bookingPath } from '../lib/paths.js';
import { runCommand } from '../lib/bookingActions.js';
import { Button } from './ui.jsx';
import { Ms } from './kit.jsx';
import { t, pickField } from '../lib/i18n.js';
import { showDialog, toast } from './overlays.jsx';
import { declineDialog } from './decisions.jsx';
import { Note, Person, sbtn, State } from './studio.jsx';

const Title = ({ children }) => <h3 className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">{children}</h3>;

const payment = (b) =>
    !b.payment ? 'Paid at the visit' : b.payment.status === 'SUCCEEDED' ? `Paid online · ${money(b.payment.amount, b.payment.currency)}` : b.payment.status === 'REFUNDED' ? 'Refunded' : 'Online payment not completed';

/** Opens the panel; `reload` runs after an action changed the booking. */
export const openBooking = (booking, user, reload) =>
    showDialog((close) => <Drawer booking={booking} user={user} close={close} reload={reload} />, { className: 'drawer' });

function Drawer({ booking: b, user, close, reload }) {
    const tz = b.provider.timezone;
    const can = (action) => b.allowedActions.includes(action);
    const finish = async (changed) => {
        if (!changed) return;
        close();
        await reload();
    };
    const command = (action) => async () => finish(await runCommand(b, action, user));
    return (
        <div className="drawer-body flex min-h-full flex-col">
            <div className="flex items-start justify-between gap-space-sm bg-surface-container-low p-space-md">
                <div>
                    <h2 className="font-title-md text-title-md text-on-surface">
                        Booking details · <span className="text-primary">#{b.id.slice(0, 8).toUpperCase()}</span>
                    </h2>
                    <p className="font-body-sm text-body-sm text-on-surface-variant">Booked on {date(b.createdAt ?? b.startAt, tz)}</p>
                </div>
                <button type="button" aria-label="Close" className={`${sbtn.icon} bg-surface-container`} onClick={() => close()}>
                    <Ms name="close" className="text-[20px]" />
                </button>
            </div>
            <div className="flex flex-1 flex-col gap-space-md p-space-md">
                <div className="flex flex-col gap-space-sm rounded-xl bg-surface-container-low p-space-md">
                    <div className="flex items-center justify-between">
                        <span className="font-label-md text-label-md">Appointment state</span>
                        <State status={b.status} />
                    </div>
                    <p className="flex items-center gap-1.5 font-body-sm text-body-sm text-on-surface-variant">
                        <Ms name="payments" className="text-[16px]" />
                        {payment(b)}
                    </p>
                </div>
                <Title>Customer</Title>
                <div className="rounded-xl bg-surface-container-lowest p-space-md shadow-sm">
                    <Person name={pickField(b.customer, 'name')} sub={b.customer.phone ?? 'No phone number'} />
                </div>
                <Title>Service & time</Title>
                <div className="flex flex-col gap-space-sm rounded-xl bg-surface-container-lowest p-space-md shadow-sm">
                    <div className="flex items-start justify-between gap-space-sm">
                        <div>
                            <p className="font-title-md text-title-md">{pickField(b.service, 'name')}</p>
                            <p className="font-body-sm text-body-sm text-on-surface-variant">{duration(b.service.durationMin)}</p>
                        </div>
                        <p className="font-headline-sm text-headline-sm font-bold text-primary">{money(b.price, b.currency)}</p>
                    </div>
                    <p className="flex items-center gap-2 font-label-md text-label-md">
                        <Ms name="calendar_today" className="text-[18px] text-primary" />
                        {date(b.startAt, tz)}
                    </p>
                    <p className="flex items-center gap-2 font-label-md text-label-md">
                        <Ms name="schedule" className="text-[18px] text-primary" />
                        {timeRange(b.startAt, b.endAt, tz, ' – ')}
                    </p>
                </div>
                {b.staff && (
                    <>
                        <Title>Assigned to</Title>
                        <div className="rounded-xl bg-surface-container-lowest p-space-md shadow-sm">
                            <Person name={pickField(b.staff, 'name')} />
                        </div>
                    </>
                )}
                {b.notes && (
                    <Note icon="chat_bubble" title="Customer notes">
                        <p dir="auto">{b.notes}</p>
                    </Note>
                )}
                {b.cancelReason && <Note tone="red" title="Reason">{b.cancelReason}</Note>}
            </div>
            <div className="sticky bottom-0 grid grid-cols-2 gap-space-sm bg-surface-container-lowest p-space-md">
                {can('confirm') && (
                    <Button
                        className={`${sbtn.primary} col-span-2 !h-12`}
                        onClick={async () => {
                            await api.post(`/bookings/${b.id}/confirm`);
                            toast('Booking confirmed');
                            await finish(true);
                        }}
                    >
                        <Ms name="check" className="text-[18px]" />
                        Confirm booking
                    </Button>
                )}
                {can('complete') && <Button className={`${sbtn.primary} col-span-2 !h-12`} onClick={command('complete')}>Complete</Button>}
                {can('reject') && (
                    <Button className={sbtn.dangerSoft} onClick={async () => finish(await declineDialog(b))}>
                        <Ms name="close" className="text-[18px]" />
                        Decline
                    </Button>
                )}
                {can('reschedule') && (
                    <Link className={sbtn.tint} to={`/services/${b.service.id}/book?booking=${b.id}`}>
                        <Ms name="schedule" className="text-[18px]" />
                        Move booking
                    </Link>
                )}
                {can('no-show') && <Button className={sbtn.soft} onClick={command('no-show')}>No-show</Button>}
                {can('cancel') && (
                    <Button className={sbtn.dangerSoft} onClick={command('cancel')}>
                        <Ms name="delete" className="text-[18px]" />
                        Cancel booking
                    </Button>
                )}
                <Link className={`${sbtn.soft} col-span-2`} to={bookingPath(user, b)} onClick={() => close()}>
                    Open full details
                </Link>
            </div>
        </div>
    );
}
