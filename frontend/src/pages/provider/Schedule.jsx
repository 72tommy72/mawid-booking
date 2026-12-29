/** Screens: schedule_by_staff and schedule (the time grid, then the list view). */
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { Link, navigate, withQuery } from '../../router.jsx';
import { addDays, calendarDate, dateTime, money, time, timeRange, WEEKDAYS, ymdIn, zonedToIso } from '../../lib/format.js';
import { t, pickField } from '../../lib/i18n.js';
import Load from '../../components/Load.jsx';
import { Decisions } from '../../components/decisions.jsx';
import { openBooking } from '../../components/bookingDrawer.jsx';
import { Ms } from '../../components/kit.jsx';
import { DataTable, Head, Note, Person, sbtn, State } from '../../components/studio.jsx';

const STATUSES = ['AWAITING_PAYMENT', 'PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'REJECTED', 'EXPIRED', 'NO_SHOW'];
const GONE = ['CANCELLED', 'REJECTED', 'EXPIRED'];
const HOUR = 76; // pixels

async function load(range) {
    const [{ data: staff }, { data: timeOff }] = await Promise.all([api.get('/providers/me/staff'), api.get('/providers/me/time-off', { from: range.from, to: range.to })]);
    const bookings = [];
    for (let cursor, page = 0; page < 10; page++) {
        const result = await api.get('/bookings', { ...range, cursor });
        bookings.push(...result.data);
        cursor = result.meta.nextCursor;
        if (!cursor) break;
    }
    return { staff: staff.filter((m) => m.isActive !== false), timeOff, bookings };
}

const minutes = (iso, tz) => {
    const [h, m] = time(iso, tz).split(':').map(Number);
    return h * 60 + m;
};
const clockMinutes = (hhmm) => {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
};

/** Overlapping bookings of one column share its width. */
function lanes(items) {
    const ends = [];
    const placed = items.map((b) => {
        let lane = ends.findIndex((end) => end <= Date.parse(b.startAt));
        if (lane < 0) lane = ends.length;
        // a short block is drawn at least this tall, so it takes that much room too
        ends[lane] = Math.max(Date.parse(b.endAt), Date.parse(b.startAt) + (48 / HOUR) * 3600000);
        return { b, lane };
    });
    return { placed, count: Math.max(1, ends.length) };
}

export default function Schedule({ query, user }) {
    const tz = user.timezone;
    const view = query.get('view') === 'week' ? 'week' : 'day';
    const step = view === 'day' ? 1 : 7;
    const today = ymdIn(Date.now(), tz);
    const start = /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') ?? '') ? query.get('date') : today;
    const staffId = query.get('staff') || undefined;
    const status = query.get('status') || undefined;
    const range = { as: 'provider', from: zonedToIso(start, tz), to: zonedToIso(addDays(start, step), tz), staffId, status, order: 'asc', limit: 100 };
    const link = (change) => withQuery({ date: start, view, ...change });
    const days = Array.from({ length: step }, (_, i) => addDays(start, i));
    const arrow = 'flex h-9 w-9 items-center justify-center rounded-lg hover:bg-surface-container-high';
    return (
        <>
            <Head crumbs={['Workspace', 'Schedule']} title="Schedule" subtitle={`Times are in ${tz}.`}>
                <div className="flex items-center gap-1 rounded-xl bg-surface-container-low p-1">
                    <Link aria-label="Previous" className={arrow} to={link({ date: addDays(start, -step) })}>
                        <Ms name="chevron_left" className="text-[20px]" />
                    </Link>
                    <label className="relative flex items-center gap-2 px-2 font-title-md text-title-md">
                        {calendarDate(start, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                        <Ms name="calendar_month" className="text-[18px]" />
                        <input className="absolute inset-0 cursor-pointer opacity-0" type="date" aria-label="Date" value={start} onClick={(e) => e.currentTarget.showPicker?.()} onChange={(e) => e.target.value && navigate(link({ date: e.target.value }))} />
                    </label>
                    <Link aria-label="Next" className={arrow} to={link({ date: addDays(start, step) })}>
                        <Ms name="chevron_right" className="text-[20px]" />
                    </Link>
                    <Link className="rounded-lg bg-surface-container-lowest px-3 py-2 font-label-md text-label-md text-primary shadow-sm" to={link({ date: today })}>
                        Today
                    </Link>
                </div>
                <div className="flex rounded-xl bg-surface-container-low p-1">
                    {[['day', 'Day'], ['week', 'Week']].map(([id, text]) => (
                        <Link key={id} to={link({ view: id })} className={`view rounded-lg px-4 py-2 font-label-md text-label-md ${view === id ? 'active bg-surface-container-lowest text-primary shadow-sm' : 'text-on-surface-variant'}`}>
                            {text}
                        </Link>
                    ))}
                </div>
            </Head>
            <Load load={() => load(range)}>
                {({ staff, timeOff, bookings }, reload) => (
                    <>
                        <div className="flex flex-wrap items-center justify-between gap-space-sm">
                            <Legend bookings={bookings} />
                            <div className="flex flex-wrap gap-space-sm">
                                {staff.length > 0 && (
                                    <select className="h-10 rounded-xl bg-surface-container-low px-3 font-label-md text-label-md" aria-label="Team member" value={staffId ?? ''} onChange={(e) => navigate(link({ staff: e.target.value }))}>
                                        <option value="">All staff ({staff.length})</option>
                                        {staff.map((m) => (
                                            <option key={m.id} value={m.id}>
                                                {m.name}
                                            </option>
                                        ))}
                                    </select>
                                )}
                                <select className="h-10 rounded-xl bg-surface-container-low px-3 font-label-md text-label-md" aria-label="Status" value={status ?? ''} onChange={(e) => navigate(link({ status: e.target.value }))}>
                                    <option value="">All statuses</option>
                                    {STATUSES.map((s) => (
                                        <option key={s} value={s}>
                                            {t(`status.${s}`)}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>
                        {timeOff.map((o) => (
                            <Note tone="amber" icon="event_busy" key={o.id}>
                                Time off {dateTime(o.startAt, tz)} – {dateTime(o.endAt, tz)}
                                {o.reason && ` · ${o.reason}`}
                            </Note>
                        ))}
                        <Grid view={view} days={days} staff={staffId ? staff.filter((m) => m.id === staffId) : staff} bookings={status ? bookings : bookings.filter((b) => !GONE.includes(b.status))} timeOff={timeOff} user={user} reload={reload} today={today} />
                        <h2 className="font-headline-sm text-headline-sm">List view</h2>
                        <DataTable head={['When', 'Customer', 'Service', 'With', ['Price', 'text-right'], 'Status', ['', 'text-right']]} rows={bookings.length} empty="No bookings" emptyIcon="event_available">
                            {bookings.map((b) => (
                                <tr key={b.id}>
                                    <td className="whitespace-nowrap font-semibold">
                                        {view === 'week' && <span className="block font-body-sm text-body-sm font-normal text-on-surface-variant">{calendarDate(ymdIn(b.startAt, tz))}</span>}
                                        {timeRange(b.startAt, b.endAt, tz)}
                                    </td>
                                    <td>
                                        <Person name={pickField(b.customer, 'name')} sub={b.customer.phone} />
                                    </td>
                                    <td>{pickField(b.service, 'name')}</td>
                                    <td>{b.staff?.name ?? 'You'}</td>
                                    <td className="whitespace-nowrap text-right font-semibold">{money(b.price, b.currency)}</td>
                                    <td>
                                        <State status={b.status} />
                                    </td>
                                    <td className="text-right">
                                        <div className="flex justify-end gap-space-sm">
                                            <Decisions booking={b} onDone={reload} showDetails={false} />
                                            <button type="button" className={`open-booking ${sbtn.small}`} onClick={() => openBooking(b, user, reload)}>
                                                Details
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </DataTable>
                    </>
                )}
            </Load>
        </>
    );
}

function Legend({ bookings }) {
    const count = (...states) => bookings.filter((b) => states.includes(b.status)).length;
    return (
        <ul className="flex flex-wrap gap-space-md font-label-md text-label-md">
            {[
                ['bg-tertiary', count('COMPLETED'), 'Completed'],
                ['bg-primary-container', count('CONFIRMED'), 'Confirmed'],
                ['bg-amber-400', count('PENDING', 'AWAITING_PAYMENT'), 'Waiting'],
                ['bg-error', count('CANCELLED', 'REJECTED', 'NO_SHOW'), 'Cancelled or missed'],
            ].map(([dot, n, text]) => (
                <li key={text} className="flex items-center gap-1.5">
                    <span className={`h-3 w-3 rounded-full ${dot}`} />
                    {n} {text}
                </li>
            ))}
        </ul>
    );
}

const BLOCK = {
    COMPLETED: 'bg-surface-container-high',
    CONFIRMED: 'bg-primary-fixed',
    PENDING: 'bg-amber-50 ring-1 ring-amber-300',
    AWAITING_PAYMENT: 'bg-amber-50 ring-1 ring-amber-300',
    NO_SHOW: 'bg-error-container',
};

/** Working hours of everyone shown, for shading the time they are off. Missing data shades nothing. */
function useHours(user, staff) {
    const [hours, setHours] = useState({});
    const ids = staff.map((m) => m.id).join();
    useEffect(() => {
        let shown = true;
        const paths = staff.length ? staff.map((m) => [m.id, `/providers/me/staff/${m.id}/working-hours`]) : [['me', `/providers/${user.id}/working-hours`]];
        Promise.all(paths.map(([id, path]) => api.get(path).then((r) => [id, r.data.hours ?? r.data], () => [id, null]))).then((all) => shown && setHours(Object.fromEntries(all)));
        return () => {
            shown = false;
        };
    }, [ids]);
    return hours;
}

/** Columns are the team members on a day, or the days of a week. */
function Grid({ view, days, staff, bookings, user, reload, today }) {
    const tz = user.timezone;
    const hours = useHours(user, staff);
    const byStaff = view === 'day' && staff.length > 0;
    const columns = byStaff
        ? staff.map((m) => ({ key: m.id, title: m.name, sub: m.title, day: days[0], staff: m.id, items: bookings.filter((b) => b.staff?.id === m.id) }))
        : days.map((day) => ({ key: day, title: calendarDate(day, { weekday: 'short', day: 'numeric' }), sub: day === today ? 'Today' : null, day, staff: view === 'day' && !staff.length ? 'me' : null, items: bookings.filter((b) => ymdIn(b.startAt, tz) === day) }));
    // bookings without a team member still need a column of their own
    const loose = byStaff ? bookings.filter((b) => !b.staff || !staff.some((m) => m.id === b.staff.id)) : [];
    if (loose.length) columns.push({ key: 'loose', title: 'Not assigned', day: days[0], items: loose });

    const shifts = (column) => {
        const list = column.staff && hours[column.staff];
        if (!Array.isArray(list)) return null;
        const weekday = WEEKDAYS[new Date(`${column.day}T00:00:00Z`).getUTCDay()];
        return list.filter((h) => h.weekday === weekday).map((h) => [clockMinutes(h.start), clockMinutes(h.end)]);
    };
    const edges = [...bookings.flatMap((b) => [minutes(b.startAt, tz), minutes(b.startAt, tz) + b.service.durationMin]), ...columns.flatMap((c) => shifts(c)?.flat() ?? [])];
    const from = Math.floor(Math.min(9 * 60, ...edges) / 60);
    const to = Math.ceil(Math.max(18 * 60, ...edges) / 60);
    const height = (to - from) * HOUR;
    const y = (min) => ((min - from * 60) / 60) * HOUR;
    const now = ymdIn(Date.now(), tz) === days[0] || view === 'week' ? minutes(new Date().toISOString(), tz) : null;

    return (
        <section className="grid-view card overflow-x-auto rounded-xl bg-surface-container-lowest shadow-sm">
            <div className="flex min-w-fit">
                <div className="sticky left-0 z-20 w-16 shrink-0 bg-surface-container-lowest">
                    <div className="flex h-16 items-end justify-center pb-2 font-label-sm text-label-sm text-on-surface-variant">Time</div>
                    <div className="relative" style={{ height }}>
                        {Array.from({ length: to - from }, (_, i) => (
                            <span key={i} className="absolute left-0 w-full text-center font-label-md text-label-md text-on-surface" style={{ top: i * HOUR + 6 }}>
                                {String(from + i).padStart(2, '0')}:00
                            </span>
                        ))}
                    </div>
                </div>
                {columns.map((column) => {
                    const { placed, count } = lanes(column.items);
                    const on = shifts(column);
                    return (
                        <div key={column.key} className={`column flex-1 border-l border-surface-container ${view === 'week' ? 'min-w-[150px]' : 'min-w-[240px]'}`}>
                            <div className="flex h-16 items-center justify-center gap-space-sm bg-surface-container-low px-2">
                                {byStaff && column.key !== 'loose' ? (
                                    <Person name={column.title} sub={column.sub} />
                                ) : (
                                    <span className="text-center">
                                        <span className="block font-title-md text-title-md">{column.title}</span>
                                        {column.sub && <span className="block font-body-sm text-body-sm text-on-surface-variant">{column.sub}</span>}
                                    </span>
                                )}
                            </div>
                            <div className={`relative ${on ? 'bg-surface-container' : ''}`} style={{ height }}>
                                {on?.map(([a, b]) => (
                                    <span key={a} className="absolute inset-x-0 bg-surface-container-lowest" style={{ top: y(a), height: y(b) - y(a) }} />
                                ))}
                                {Array.from({ length: to - from }, (_, i) => (
                                    <span key={i} className="absolute inset-x-0 border-t border-surface-container" style={{ top: i * HOUR }} />
                                ))}
                                {on?.length === 0 && (
                                    <span className="absolute inset-x-0 top-1/3 flex flex-col items-center gap-1 text-on-surface-variant">
                                        <Ms name="bedtime" />
                                        <span className="font-title-md text-title-md">Off duty</span>
                                    </span>
                                )}
                                {now !== null && column.day === today && now >= from * 60 && now <= to * 60 && <span className="now absolute inset-x-0 z-10 border-t-2 border-error" style={{ top: y(now) }} />}
                                {placed.map(({ b, lane }) => (
                                    <button
                                        key={b.id}
                                        type="button"
                                        className={`block-booking absolute z-10 flex flex-col justify-between overflow-hidden rounded-xl p-2 text-left shadow-sm hover:shadow-md ${BLOCK[b.status] ?? 'bg-surface-container-high'}`}
                                        style={{ top: y(minutes(b.startAt, tz)) + 2, height: Math.max(44, (b.service.durationMin / 60) * HOUR - 4), left: `calc(${(lane / count) * 100}% + 4px)`, width: `calc(${100 / count}% - 8px)` }}
                                        onClick={() => openBooking(b, user, reload)}
                                        title={`${pickField(b.customer, 'name')} · ${pickField(b.service, 'name')} · ${time(b.startAt, tz)}`}
                                    >
                                        <span className="truncate font-label-md text-label-md font-semibold">{pickField(b.customer, 'name')} • {pickField(b.service, 'name')}</span>
                                        {/* short visits only have room for one line */}
                                        {b.service.durationMin >= 45 && (
                                            <span className="flex items-center justify-between gap-1 font-body-sm text-body-sm text-on-surface-variant">
                                                <span className="truncate">{timeRange(b.startAt, b.endAt, tz)} · {t(`status.${b.status}`)}</span>
                                                <span className="shrink-0 font-semibold text-primary">{money(b.price, b.currency)}</span>
                                            </span>
                                        )}
                                    </button>
                                ))}
                            </div>
                        </div>
                    );
                })}
            </div>
        </section>
    );
}
