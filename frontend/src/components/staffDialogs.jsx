/** Screen: move_to_a_colleague_deactivate. */
import { useState } from 'react';
import { api } from '../api/client.js';
import { Link } from '../router.jsx';
import { dateTime, money, time, ymdIn } from '../lib/format.js';
import { runCommand } from '../lib/bookingActions.js';
import Load from './Load.jsx';
import { Button } from './ui.jsx';
import { Field, Form, SubmitButton } from './form.jsx';
import { showDialog, toast } from './overlays.jsx';
import { Ms } from './kit.jsx';
import { t, pickField } from '../lib/i18n.js';
import { Note, Nothing, Person, Pill, sbtn } from './studio.jsx';

const OPEN = ['AWAITING_PAYMENT', 'PENDING', 'CONFIRMED'];

export const upcomingOf = async (staffId) => {
    const query = { as: 'provider', staffId, from: new Date().toISOString(), order: 'asc', limit: 100 };
    return (await api.get('/bookings', query)).data.filter((b) => OPEN.includes(b.status));
};

/** Deactivating or removing someone with upcoming bookings is refused: deal with each of them here. */
export const blockedDialog = (member, staff, user) =>
    showDialog((close) => <Blocked member={member} staff={staff} user={user} close={close} />, { className: 'wide-sheet' });

function Blocked({ member, staff, user, close }) {
    return (
        <div className="blocked flex flex-col gap-space-md p-space-lg">
            <div className="flex items-start gap-space-sm">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-error-container text-error">
                    <Ms name="person_off" />
                </span>
                <div>
                    <h2 className="font-headline-sm text-headline-sm">Deactivate {pickField(member, 'name')}?</h2>
                    <p className="font-body-sm text-body-sm text-error">Blocked: there are upcoming bookings.</p>
                </div>
            </div>
            <Note tone="red" icon="warning" title="Action needed first">
                Move or cancel their upcoming bookings first. Appointments cannot be left without a person.
            </Note>
            <Load load={() => upcomingOf(member.id)}>
                {(bookings, reload) =>
                    bookings.length ? (
                        <ul className="flex flex-col gap-space-sm">
                            {bookings.map((b) => (
                                <li key={b.id} className="flex flex-wrap items-center justify-between gap-space-sm rounded-xl bg-surface-container-low p-space-md">
                                    <div className="min-w-0">
                                        <p className="font-label-md text-label-md font-semibold">
                                            {pickField(b.customer, 'name')} · {pickField(b.service, 'name')}
                                        </p>
                                        <p className="font-body-sm text-body-sm text-on-surface-variant">
                                            {dateTime(b.startAt, user.timezone)} · {money(b.price, b.currency)}
                                        </p>
                                    </div>
                                    <div className="flex gap-space-sm">
                                        {b.allowedActions.includes('reschedule') && (
                                            <button
                                                type="button"
                                                className={sbtn.smallPrimary}
                                                onClick={async () => {
                                                    if (await moveDialog(b, member, staff, user)) await reload();
                                                }}
                                            >
                                                <Ms name="swap_horiz" className="text-[16px]" />
                                                Move to colleague
                                            </button>
                                        )}
                                        {b.allowedActions.includes('cancel') && (
                                            <Button
                                                className={sbtn.smallDanger}
                                                onClick={async () => {
                                                    if (await runCommand(b, 'cancel', user)) await reload();
                                                }}
                                            >
                                                Cancel booking
                                            </Button>
                                        )}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <Nothing icon="task_alt" title="No upcoming bookings left" text="You can deactivate them now." />
                    )
                }
            </Load>
            <div className="flex flex-col gap-space-sm sm:flex-row">
                <Link className={`flex-1 ${sbtn.primary}`} to={`/provider/schedule?staff=${member.id}`} onClick={() => close()}>
                    <Ms name="calendar_month" className="text-[18px]" />
                    Open their schedule
                </Link>
                <button type="button" className={`flex-1 ${sbtn.soft}`} onClick={() => close()}>
                    Close
                </button>
            </div>
        </div>
    );
}

/** Same time, another person. */
export const moveDialog = (booking, from, staff, user) =>
    showDialog((close) => <Move booking={booking} from={from} staff={staff} user={user} close={close} />);

function Move({ booking: b, from, staff, user, close }) {
    const tz = b.provider.timezone;
    const colleagues = staff.filter((m) => m.id !== from.id && m.isActive && m.services.some((s) => s.id === b.service.id));
    const [chosen, setChosen] = useState(null);
    /** Who the server still offers at this very time. */
    const free = async () => {
        const { data } = await api.get(`/services/${b.service.id}/slots`, { date: ymdIn(b.startAt, tz), days: 1, forBooking: b.id });
        const slot = data.days.flatMap((d) => d.slots).find((s) => Date.parse(s.startAt) === Date.parse(b.startAt));
        return new Set(slot?.staffIds ?? []);
    };
    return (
        <Form
            className="move flex flex-col gap-space-md p-space-lg"
            onSubmit={async (v) => {
                if (!chosen) throw { code: 'CUSTOM', message: 'Choose a colleague' };
                await api.post(`/bookings/${b.id}/reschedule`, { startAt: b.startAt, staffId: chosen, reason: v.reason || undefined });
                toast('Booking moved');
                close(true);
            }}
        >
            <h2 className="font-headline-sm text-headline-sm">Move booking to a colleague</h2>
            <div className="rounded-xl bg-surface-container-low p-space-md">
                <p className="font-title-md text-title-md">{pickField(b.customer, 'name')}</p>
                <p className="font-body-sm text-body-sm text-on-surface-variant">
                    {pickField(b.service, 'name')} · {dateTime(b.startAt, tz)}
                </p>
            </div>
            <Note icon="info">The time stays {time(b.startAt, tz)}. Only colleagues who perform this service are listed.</Note>
            <Load load={free}>
                {(available) =>
                    colleagues.length ? (
                        <fieldset className="flex flex-col gap-space-sm">
                            <legend className="font-label-md text-label-md font-semibold">Choose a colleague</legend>
                            {colleagues.map((m) => {
                                const ok = available.has(m.id);
                                return (
                                    <label key={m.id} className={`flex items-center gap-space-sm rounded-xl bg-surface-container-low p-space-md ${ok ? 'cursor-pointer has-checked:ring-2 has-checked:ring-primary' : 'opacity-60'}`}>
                                        <input type="radio" className="accent-primary" disabled={!ok} checked={chosen === m.id} onChange={() => setChosen(m.id)} />
                                        <span className="flex-1">
                                            <Person name={pickField(m, 'name')} sub={pickField(m, 'title')} />
                                        </span>
                                        <Pill tone={ok ? 'green' : 'grey'}>{ok ? 'Available' : 'Not free then'}</Pill>
                                    </label>
                                );
                            })}
                        </fieldset>
                    ) : (
                        <Nothing icon="group_off" title="No colleague performs this service" text="Move it to another time from the schedule, or cancel it." />
                    )
                }
            </Load>
            <Field name="reason" label="Reason (optional)" maxLength={500} />
            <div className="flex flex-col gap-space-sm sm:flex-row-reverse">
                <SubmitButton className={`flex-1 ${sbtn.primary}`}>Move booking</SubmitButton>
                <button type="button" className={`sm:flex-1 ${sbtn.soft}`} onClick={() => close()}>
                    Cancel
                </button>
            </div>
        </Form>
    );
}
