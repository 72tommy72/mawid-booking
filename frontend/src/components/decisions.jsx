import { api } from '../api/client.js';
import { Link } from '../router.jsx';
import { Button } from './ui.jsx';
import { formDialog, toast } from './overlays.jsx';
import { sbtn } from './studio.jsx';
import { Ms } from './kit.jsx';
import { pickField } from '../lib/i18n.js';
import { dateTime } from '../lib/format.js';

const REASONS = ['Fully booked at that time', 'Outside my services', 'Emergency on our side', 'Personal leave', 'Please choose another time'];

export const declineDialog = (booking) =>
    formDialog({
        icon: 'block',
        title: 'Decline this request?',
        text: `${pickField(booking.customer, 'name')} asked for ${pickField(booking.service, 'name')} on ${dateTime(booking.startAt, booking.provider.timezone)}.`,
        confirm: 'Decline request',
        cancel: 'Keep request',
        danger: true,
        note: 'The customer is told right away. Anything already paid is refunded in full.',
        fields: [{ name: 'reason', label: 'Reason for declining (the customer sees it)', type: 'textarea', required: true, minLength: 3, maxLength: 500, presets: REASONS }],
        submit: (v) => api.post(`/bookings/${booking.id}/reject`, v),
    });

/** Confirm / decline a booking request. Renders nothing when there is nothing to decide. */
export function Decisions({ booking, onDone, showDetails = true }) {
    if (!booking.allowedActions.includes('confirm')) return null;
    return (
        <div className="flex flex-wrap items-center gap-space-sm">
            <Button
                className={sbtn.soft}
                onClick={async () => {
                    const done = await declineDialog(booking);
                    if (done) await onDone();
                }}
            >
                <Ms name="close" className="text-[18px]" />
                Decline
            </Button>
            <Button
                className={sbtn.primary}
                onClick={async () => {
                    await api.post(`/bookings/${booking.id}/confirm`);
                    toast('Booking confirmed');
                    await onDone();
                }}
            >
                <Ms name="check" className="text-[18px]" />
                Confirm
            </Button>
            {showDetails && (
                <Link className={sbtn.small} to={`/provider/bookings/${booking.id}`}>
                    Details
                </Link>
            )}
        </div>
    );
}
