/**
 * Screens: working_hours, time_off. The same editors serve the provider and each team member.
 */
import { useRef, useState } from 'react';
import { api } from '../api/client.js';
import { Link, useLocation } from '../router.jsx';
import { dateTime, timeZones, weekdayName, WEEKDAYS, zonedToIso } from '../lib/format.js';
import { Button } from './ui.jsx';
import { Field, Form, SubmitButton } from './form.jsx';
import { confirmDialog, toast } from './overlays.jsx';
import { Ms } from './kit.jsx';
import { Nothing, panel, Panel, Pill, sbtn } from './studio.jsx';

const TIME = '([01]\\d|2[0-3]):[0-5]\\d';
const ORDER = [0, 1, 2, 3, 4, 5, 6];
const span = ({ start, end }) => {
    const m = (x) => {
        const [h, min] = x.split(':').map(Number);
        return h * 60 + min;
    };
    return /^\d\d:\d\d$/.test(start) && /^\d\d:\d\d$/.test(end) ? Math.max(0, m(end) - m(start)) : 0;
};
const hoursText = (minutes) => `${Math.round((minutes / 60) * 10) / 10} h`;
const overlap = (list) => {
    const sorted = [...list].sort((a, b) => a.start.localeCompare(b.start));
    return sorted.find((w, i) => i > 0 && w.start < sorted[i - 1].end);
};

export function HoursEditor({ hours, timezone, onSave }) {
    const nextKey = useRef(0);
    const keyed = (list) => list.map((h) => ({ ...h, key: nextKey.current++ }));
    const [rows, setRows] = useState(() => keyed(hours));
    const change = (key, field, value) => setRows((list) => list.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
    const add = (weekday) => setRows((list) => [...list, { weekday, start: '09:00', end: '17:00', key: nextKey.current++ }]);
    const zones = timezone && (timeZones().includes(timezone) ? timeZones() : [timezone, ...timeZones()]);
    const week = rows.reduce((n, r) => n + span(r), 0);
    const busiest = Math.max(1, ...WEEKDAYS.map((d) => rows.filter((r) => r.weekday === d).reduce((n, r) => n + span(r), 0)));
    /** The first open day's hours, put on every other open day. */
    const copyToOpenDays = () => {
        const source = ORDER.map((i) => WEEKDAYS[i]).find((d) => rows.some((r) => r.weekday === d));
        if (!source) return;
        const pattern = rows.filter((r) => r.weekday === source);
        setRows((list) => WEEKDAYS.flatMap((d) => (list.some((r) => r.weekday === d) ? keyed(pattern.map(({ start, end }) => ({ weekday: d, start, end }))) : [])));
    };
    return (
        <Form
            className="hours flex flex-col gap-space-md"
            onSubmit={async (values) => {
                const list = rows.map(({ weekday, start, end }) => ({ weekday, start, end }));
                for (const day of WEEKDAYS) {
                    const windows = list.filter((h) => h.weekday === day);
                    if (windows.some((h) => h.start >= h.end)) throw { code: 'CUSTOM', message: `${weekdayName(day)}: the start must be before the end` };
                    if (overlap(windows)) throw { code: 'CUSTOM', message: `${weekdayName(day)}: two time windows overlap` };
                }
                await onSave(list, values.timezone);
                toast('Working hours saved');
            }}
        >
            <div className="flex items-start gap-space-sm rounded-xl bg-surface-container p-space-md">
                <Ms name="info" className="text-primary" />
                <p className="font-body-sm text-body-sm">
                    <strong className="block font-label-md text-label-md">New hours apply to new bookings</strong>
                    Saving changes the times customers can book from now on. Confirmed appointments stay as they are.
                </p>
            </div>
            {timezone && (
                <div className={`max-w-sm p-space-md ${panel}`}>
                    <Field name="timezone" label="Operating time zone" type="select" value={timezone} options={zones.map((z) => [z, z])} />
                </div>
            )}
            <Panel
                title="Weekly recurring schedule"
                icon="calendar_month"
                action={<span className="font-label-sm text-label-sm text-on-surface-variant">{new Set(rows.map((r) => r.weekday)).size} open days</span>}
            >
                {ORDER.map((i) => {
                    const day = WEEKDAYS[i];
                    const windows = rows.filter((r) => r.weekday === day);
                    const open = windows.length > 0;
                    const clash = overlap(windows);
                    return (
                        <div className={`day-row flex flex-col gap-space-sm rounded-xl p-space-md ${open ? 'bg-surface-container-low' : ''}`} key={day} data-day={day}>
                            <div className="flex flex-col gap-space-sm md:flex-row md:items-center">
                                <label className="flex w-44 shrink-0 cursor-pointer items-center gap-space-sm">
                                    <input
                                        className="switch"
                                        type="checkbox"
                                        role="switch"
                                        aria-label={`Open on ${weekdayName(day)}`}
                                        checked={open}
                                        onChange={(e) => (e.target.checked ? add(day) : setRows((list) => list.filter((r) => r.weekday !== day)))}
                                    />
                                    <span>
                                        <span className={`block font-title-md text-title-md ${open ? '' : 'text-outline'}`}>{weekdayName(day)}</span>
                                        <span className={`block font-body-sm text-body-sm ${open ? 'text-tertiary' : 'text-outline'}`}>{open ? 'Open for bookings' : 'Closed'}</span>
                                    </span>
                                </label>
                                <div className="flex flex-1 flex-wrap items-center gap-space-sm">
                                    {windows.map((w) => (
                                        <span className="window flex items-center gap-1 rounded-xl bg-surface-container-lowest p-1 ps-2 shadow-sm" key={w.key}>
                                            <Ms name="schedule" className="text-[16px] text-primary" />
                                            <input className="w-14 bg-transparent text-center font-label-md text-label-md" value={w.start} onChange={(e) => change(w.key, 'start', e.target.value)} pattern={TIME} placeholder="09:00" required aria-label="From" />
                                            <span>–</span>
                                            <input className="w-14 bg-transparent text-center font-label-md text-label-md" value={w.end} onChange={(e) => change(w.key, 'end', e.target.value)} pattern={`(${TIME})|24:00`} placeholder="17:00" required aria-label="To" />
                                            <button type="button" className="flex h-7 w-7 items-center justify-center rounded-lg text-on-surface-variant hover:bg-error-container hover:text-error" aria-label="Remove" onClick={() => setRows((list) => list.filter((r) => r.key !== w.key))}>
                                                <Ms name="close" className="text-[16px]" />
                                            </button>
                                        </span>
                                    ))}
                                    <button type="button" className={`add-hours ${sbtn.small}`} onClick={() => add(day)}>
                                        <Ms name="add" className="text-[16px]" />
                                        Add hours
                                    </button>
                                </div>
                                <div className="shrink-0 text-end">
                                    <span className="block font-body-sm text-body-sm text-on-surface-variant">Daily capacity</span>
                                    <span className="font-label-md text-label-md font-semibold">{hoursText(windows.reduce((n, r) => n + span(r), 0))}</span>
                                </div>
                            </div>
                            {clash && (
                                <p role="alert" className="flex items-center gap-1.5 rounded-lg bg-error-container/50 px-space-sm py-1.5 font-body-sm text-body-sm text-error">
                                    <Ms name="error" className="text-[16px]" />
                                    {clash.start}–{clash.end} overlaps another window on this day.
                                </p>
                            )}
                        </div>
                    );
                })}
                <div className="flex items-center justify-between gap-space-md rounded-xl bg-surface-container p-space-md">
                    <p className="font-title-md text-title-md">Weekly total: {hoursText(week)}</p>
                    <div className="flex h-8 items-end gap-1" aria-hidden="true">
                        {ORDER.map((i) => {
                            const m = rows.filter((r) => r.weekday === WEEKDAYS[i]).reduce((n, r) => n + span(r), 0);
                            return <span key={i} className={`w-2.5 rounded-sm ${m ? 'bg-primary' : 'bg-outline-variant'}`} style={{ height: `${Math.max(12, (m / busiest) * 100)}%` }} />;
                        })}
                    </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-space-sm pt-space-sm">
                    <button type="button" className="flex items-center gap-1.5 font-label-md text-label-md text-primary" onClick={copyToOpenDays}>
                        <Ms name="content_copy" className="text-[18px]" />
                        Copy the first day's hours to all open days
                    </button>
                    <div className="flex flex-wrap items-center gap-space-sm">
                        <button type="button" className={sbtn.soft} onClick={() => setRows(keyed(hours))}>
                            Reset
                        </button>
                        <SubmitButton className={sbtn.primary}>
                            <Ms name="save" className="text-[18px]" />
                            Save hours
                        </SubmitButton>
                    </div>
                </div>
            </Panel>
        </Form>
    );
}

const length = (o) => {
    const h = (Date.parse(o.endAt) - Date.parse(o.startAt)) / 3600000;
    return h >= 24 ? `${Math.round((h / 24) * 10) / 10} days` : `${Math.round(h * 10) / 10} hours`;
};

export function TimeOffSection({ items, base, timezone: tz, reload }) {
    const [overlapping, setOverlapping] = useState([]);
    const [allDay, setAllDay] = useState(false);
    useLocation();
    return (
        <>
            {overlapping.length > 0 && (
                <div className="banner warn flex flex-col gap-space-sm rounded-xl bg-amber-50 p-space-md" role="alert">
                    <div className="flex items-start justify-between gap-space-sm">
                        <p className="flex items-start gap-space-sm">
                            <Ms name="warning" className="text-amber-600" />
                            <span>
                                <strong className="block font-title-md text-title-md">Conflicting bookings</strong>
                                <span className="font-body-sm text-body-sm">
                                    Time off saved. {overlapping.length} booking(s) fall inside it and were not cancelled. Move them or contact the customers.
                                </span>
                            </span>
                        </p>
                        <button type="button" className={sbtn.small} onClick={() => setOverlapping([])}>
                            Dismiss
                        </button>
                    </div>
                    <div className="flex flex-wrap gap-space-sm">
                        {overlapping.map((b) => (
                            <Link key={b.id} to={`/provider/bookings/${b.id}`} className="flex items-center gap-space-sm rounded-xl bg-surface-container-lowest px-space-md py-space-sm shadow-sm">
                                <span>
                                    <span className="block font-label-md text-label-md font-semibold">{b.customer?.name ?? b.service?.name ?? 'Booking'}</span>
                                    <span className="block font-body-sm text-body-sm text-on-surface-variant">{dateTime(b.startAt, tz)}</span>
                                </span>
                                <span className="flex items-center font-label-sm text-label-sm text-primary">
                                    Review <Ms name="arrow_forward" className="text-[16px]" />
                                </span>
                            </Link>
                        ))}
                    </div>
                </div>
            )}
            <div className="grid grid-cols-1 items-start gap-space-lg xl:grid-cols-[minmax(0,1fr)_380px]">
                <Panel title={`Upcoming (${items.length})`} icon="event_busy">
                    {items.length ? (
                        items.map((o) => (
                            <article key={o.id} className="time-off flex items-start gap-space-md rounded-xl bg-surface-container-low p-space-md">
                                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-fixed text-primary">
                                    <Ms name="beach_access" />
                                </span>
                                <div className="min-w-0 flex-1">
                                    <h3 className="font-title-md text-title-md">{o.reason || 'Time off'}</h3>
                                    <p className="flex flex-wrap items-center gap-x-space-sm font-body-sm text-body-sm text-on-surface-variant">
                                        <span>
                                            {dateTime(o.startAt, tz)} → {dateTime(o.endAt, tz)}
                                        </span>
                                        <Pill dot={false}>{length(o)}</Pill>
                                    </p>
                                </div>
                                <Button
                                    className={`${sbtn.icon} !text-error`}
                                    aria-label="Delete"
                                    title="Delete"
                                    onClick={async () => {
                                        const done = await confirmDialog({ icon: 'delete', title: 'Delete this time off?', text: 'Customers can book these times again.', confirm: 'Delete', danger: true, submit: () => api.del(`${base}/${o.id}`) });
                                        if (done) await reload();
                                    }}
                                >
                                    <Ms name="delete" className="text-[18px]" />
                                </Button>
                            </article>
                        ))
                    ) : (
                        <Nothing icon="event_available" title="No time off planned" />
                    )}
                </Panel>
                <Panel title="Schedule time off" icon="add_circle" subtitle="Customers cannot book this period">
                    <Form
                        key={String(allDay)}
                        className="time-off-form flex flex-col gap-space-md"
                        onSubmit={async (v, form) => {
                            // "all day" covers from the start of the first day to the end of the last
                            const startAt = zonedToIso(v.startAt, tz);
                            const next = (ymd) => new Date(Date.parse(`${ymd}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
                            const endAt = zonedToIso(allDay ? next(v.endAt) : v.endAt, tz);
                            const { data } = await api.post(base, { startAt, endAt, reason: v.reason || undefined });
                            form.reset();
                            // bookings are not cancelled automatically: show them so the provider can act
                            setOverlapping(data.overlappingBookings ?? []);
                            await reload();
                        }}
                    >
                        <Field name="reason" label="Reason (optional)" maxLength={200} placeholder="Annual leave, conference…" />
                        <label className="flex cursor-pointer items-center justify-between gap-space-sm rounded-xl bg-surface-container-low p-space-md">
                            <span>
                                <span className="block font-label-md text-label-md font-semibold">All day</span>
                                <span className="block font-body-sm text-body-sm text-on-surface-variant">Block whole days</span>
                            </span>
                            <input className="switch" type="checkbox" role="switch" aria-label="All day" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
                        </label>
                        <div className="grid grid-cols-1 gap-space-sm sm:grid-cols-2">
                            <Field name="startAt" label="From" type={allDay ? 'date' : 'datetime-local'} required />
                            <Field name="endAt" label={allDay ? 'Last day' : 'To'} type={allDay ? 'date' : 'datetime-local'} required />
                        </div>
                        <p className="font-body-sm text-body-sm text-on-surface-variant">{tz} time</p>
                        <SubmitButton className={`${sbtn.primary} !h-11`}>
                            <Ms name="add_circle" className="text-[18px]" />
                            Add time off
                        </SubmitButton>
                    </Form>
                </Panel>
            </div>
        </>
    );
}
