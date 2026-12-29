/** Screen: provider_dashboard. */
import { api } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { pickField } from '../../lib/i18n.js';
import { dateTime, duration, money } from '../../lib/format.js';
import { percent, periodOf, periodQuery, PERIODS, revenue } from '../../lib/stats.js';
import { myServices } from '../../lib/services.js';
import Load from '../../components/Load.jsx';
import { Decisions } from '../../components/decisions.jsx';
import { Button } from '../../components/ui.jsx';
import { confirmDialog } from '../../components/overlays.jsx';
import { Ms } from '../../components/kit.jsx';
import { DataTable, Head, Nothing, Panel, Person, Pill, sbtn, Tile, Tiles } from '../../components/studio.jsx';
import { StatusBars } from '../../components/charts.jsx';

export const PeriodSelect = ({ base, days }) => (
    <label className="relative flex items-center rounded-xl bg-surface-container-lowest shadow-sm">
        <Ms name="calendar_today" className="pointer-events-none absolute left-3 text-[18px] text-primary" />
        <select aria-label="Period" className="period h-10 rounded-xl bg-transparent pl-10 pr-3 font-label-md text-label-md text-on-surface" value={days} onChange={(e) => navigate(`${base}?days=${e.target.value}`)}>
            {PERIODS.map(([value, text]) => (
                <option key={value} value={value}>
                    {text}
                </option>
            ))}
        </select>
    </label>
);

export default function Dashboard({ query, user }) {
    const days = periodOf(query);
    return (
        <>
            <Head title="Dashboard" subtitle={`Appointments, requests and revenue, ${user.name}.`}>
                <PeriodSelect base="/provider" days={days} />
                <Link className={sbtn.tint} to="/provider/setup">
                    <Ms name="checklist" className="text-[18px]" />
                    Setup checklist
                </Link>
            </Head>
            <Load
                load={async () => {
                    const [{ data: stats }, pending, services] = await Promise.all([
                        api.get('/providers/me/stats', periodQuery(Number(days))),
                        api.get('/bookings', { as: 'provider', status: 'PENDING', from: new Date().toISOString(), order: 'asc', limit: 20 }),
                        myServices(true),
                    ]);
                    return { stats, pending: pending.data, services };
                }}
            >
                {({ stats: s, pending, services }, reload) => (
                    <>
                        <Tiles>
                            <Tile icon="upcoming" label="Next 7 days" value={s.upcoming.next7Days} hint="Upcoming appointments" to="/provider/schedule" />
                            <Tile icon="pending_actions" tone="amber" label="Pending action" value={s.upcoming.awaitingConfirmation} hint="Awaiting confirmation" />
                            <Tile icon="payments" tone="green" label={`Revenue (${days}d)`} value={revenue(s.bookings.revenue)} hint={`${s.bookings.total} bookings`} />
                            <Tile icon="star" label="Satisfaction" value={s.rating.average ? `${s.rating.average.toFixed(1)} / 5` : '—'} hint={`From ${s.rating.count} reviews`} to="/provider/reviews" />
                            <Tile icon="event_busy" tone="grey" label="Cancellation" value={percent(s.bookings.cancellationRate)} hint={`Of bookings in ${days} days`} />
                            <Tile icon="person_off" tone="grey" label="No-show rate" value={percent(s.bookings.noShowRate)} hint={`In the last ${days} days`} />
                        </Tiles>
                        <div className="grid grid-cols-1 gap-space-lg xl:grid-cols-12">
                            <Panel className="xl:col-span-5" title="Bookings by status" subtitle={`${s.bookings.total} bookings in the last ${days} days`}>
                                <StatusBars counts={s.bookings.byStatus} />
                            </Panel>
                            <Panel
                                className="xl:col-span-7"
                                title="Top services"
                                subtitle="By number of bookings"
                                action={
                                    <Link to="/provider/services" className="flex items-center gap-1 font-label-md text-label-md text-primary">
                                        Services
                                        <Ms name="arrow_forward" className="text-[18px]" />
                                    </Link>
                                }
                            >
                                <DataTable head={['Service', 'Bookings', 'Duration', ['Price', 'text-right']]} rows={s.topServices.length} empty="No bookings in this period">
                                    {s.topServices.map((x) => {
                                        const service = services.find((v) => v.id === x.id);
                                        return (
                                            <tr key={x.id}>
                                                <td className="font-label-md text-label-md font-semibold text-on-surface">{x.name}</td>
                                                <td>
                                                    <Pill tone="blue" dot={false}>{x.bookings}</Pill>
                                                </td>
                                                <td className="whitespace-nowrap">{service ? duration(service.durationMin) : '—'}</td>
                                                <td className="whitespace-nowrap text-right font-semibold">{service ? money(service.price, service.currency) : '—'}</td>
                                            </tr>
                                        );
                                    })}
                                </DataTable>
                            </Panel>
                        </div>
                        <Panel
                            className="requests"
                            icon="notification_important"
                            title={`Needs attention · ${pending.length} pending`}
                            subtitle="Confirm or decline new booking requests"
                            action={
                                pending.filter((b) => b.allowedActions.includes('confirm')).length > 1 && (
                                    <Button
                                        className={sbtn.tint}
                                        onClick={async () => {
                                            const list = pending.filter((b) => b.allowedActions.includes('confirm'));
                                            const done = await confirmDialog({
                                                title: `Confirm ${list.length} requests?`,
                                                submit: async () => {
                                                    for (const b of list) await api.post(`/bookings/${b.id}/confirm`);
                                                },
                                            });
                                            // some may have been confirmed before a failure
                                            await reload();
                                            return done;
                                        }}
                                    >
                                        <Ms name="done_all" className="text-[18px]" />
                                        Confirm all
                                    </Button>
                                )
                            }
                        >
                            {pending.length ? (
                                pending.map((b) => <Request key={b.id} booking={b} reload={reload} />)
                            ) : (
                                <Nothing icon="task_alt" title="No requests waiting" />
                            )}
                        </Panel>
                    </>
                )}
            </Load>
        </>
    );
}

function Request({ booking: b, reload }) {
    return (
        <article className="booking flex flex-col justify-between gap-space-md rounded-xl bg-surface p-space-md lg:flex-row lg:items-center">
            <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-space-sm">
                    <Person name={pickField(b.customer, 'name')} to={`/provider/bookings/${b.id}`} />
                    <Pill tone="amber">Pending confirmation</Pill>
                </div>
                <div className="flex flex-wrap items-center gap-x-space-md gap-y-1 font-body-sm text-body-sm text-on-surface-variant">
                    <span className="flex items-center gap-1">
                        <Ms name="medical_services" className="text-[16px] text-primary" />
                        {[b.service.name, b.staff?.name].filter(Boolean).join(' · ')}
                    </span>
                    <span className="flex items-center gap-1">
                        <Ms name="calendar_today" className="text-[16px]" />
                        {dateTime(b.startAt, b.provider.timezone)}
                    </span>
                    <span className="flex items-center gap-1 font-semibold text-on-surface">
                        <Ms name="payments" className="text-[16px]" />
                        {money(b.price, b.currency)}
                    </span>
                </div>
                {b.notes && (
                    <p dir="auto" className="flex w-fit items-center gap-1.5 rounded-lg bg-surface-container-low px-space-sm py-1 font-body-sm text-body-sm">
                        <Ms name="chat_bubble" className="text-[14px] text-error" />
                        {b.notes}
                    </p>
                )}
            </div>
            <Decisions booking={b} onDone={reload} showDetails={false} />
        </article>
    );
}
