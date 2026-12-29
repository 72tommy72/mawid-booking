/** Screen: overview (the admin console's first page). */
import { api } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { percent, PERIODS, periodOf, periodQuery, revenue } from '../../lib/stats.js';
import Load from '../../components/Load.jsx';
import { StatusBars } from '../../components/charts.jsx';
import { Ms } from '../../components/kit.jsx';
import { DataTable, Head, Panel, Person, sbtn, Tile, Tiles } from '../../components/studio.jsx';

const ROLES = [['CUSTOMER', 'Customers', 'bg-primary-container'], ['PROVIDER', 'Providers', 'bg-tertiary'], ['ADMIN', 'Admins', 'bg-amber-400']];

export default function Overview({ query }) {
    const days = periodOf(query);
    return (
        <>
            <Head crumbs={['Admin', 'Overview']} title="Platform overview" subtitle="Bookings, revenue and users across the platform.">
                <select className="h-11 rounded-xl bg-surface-container-low px-3 font-label-md text-label-md" aria-label="Period" value={days} onChange={(e) => navigate(`/admin?days=${e.target.value}`)}>
                    {PERIODS.map(([v, text]) => (
                        <option key={v} value={v}>
                            {text}
                        </option>
                    ))}
                </select>
            </Head>
            <Load load={() => Promise.all([api.get('/admin/stats', periodQuery(Number(days))), api.get('/admin/refunds'), api.get('/admin/reports', { status: 'OPEN', limit: 1 })])}>
                {([{ data: s }, { data: refunds }, reports]) => {
                    const by = (...states) => states.reduce((n, state) => n + (s.bookings.byStatus[state] ?? 0), 0);
                    const attention = [
                        ['how_to_reg', 'Provider applications', s.pendingProviderApplications, '/admin/applications'],
                        ['flag', 'Open reports', reports.meta.total, '/admin/reports'],
                        ['currency_exchange', 'Refunds to settle', refunds.length, '/admin/refunds'],
                    ];
                    return (
                        <>
                            <Tiles>
                                <Tile icon="event_available" label="Bookings" value={`${s.bookings.total}`} hint="In this period" to="/admin/bookings" />
                                <Tile icon="shield" tone="grey" label="Cancellation rate" value={percent(s.bookings.cancellationRate)} hint={`No-show rate ${percent(s.bookings.noShowRate)}`} />
                                <Tile icon="payments" tone="green" label="Revenue" value={revenue(s.bookings.revenue)} hint="In this period" />
                                <Tile icon="notification_important" tone="red" label="Attention required" value={`${attention.reduce((n, a) => n + a[2], 0)}`} hint="Items waiting for an admin" />
                            </Tiles>
                            <div className="grid grid-cols-1 gap-space-lg lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                                <Panel title={`${s.users.total} users`} icon="groups" subtitle="By role">
                                    <div className="flex h-3 overflow-hidden rounded-full bg-surface-container">
                                        {ROLES.map(([role, , color]) => (
                                            <span key={role} className={color} style={{ width: `${((s.users.byRole[role] ?? 0) / Math.max(1, s.users.total)) * 100}%` }} />
                                        ))}
                                    </div>
                                    <ul className="flex flex-wrap gap-space-md font-label-md text-label-md">
                                        {ROLES.map(([role, text, color]) => (
                                            <li key={role} className="flex items-center gap-2">
                                                <span className={`h-3 w-3 rounded ${color}`} />
                                                <Link to={`/admin/users?role=${role}`}>
                                                    {text}: <strong>{s.users.byRole[role] ?? 0}</strong>
                                                </Link>
                                            </li>
                                        ))}
                                    </ul>
                                </Panel>
                                <Panel title="User velocity" icon="trending_up">
                                    <div className="grid grid-cols-2 gap-space-md">
                                        <div className="rounded-xl bg-surface-container-low p-space-md">
                                            <p className="font-body-sm text-body-sm text-on-surface-variant">New users</p>
                                            <p className="font-headline-md text-headline-md">+{s.users.newInPeriod}</p>
                                        </div>
                                        <Link className="rounded-xl bg-surface-container-low p-space-md" to="/admin/users?isActive=false">
                                            <p className="font-body-sm text-body-sm text-on-surface-variant">Inactive users</p>
                                            <p className="font-headline-md text-headline-md">{s.users.inactive}</p>
                                        </Link>
                                    </div>
                                </Panel>
                                <Panel title="Bookings by status" icon="bar_chart" subtitle="In this period">
                                    <StatusBars counts={s.bookings.byStatus} />
                                </Panel>
                                <Panel title="Lifecycle" icon="donut_large" subtitle="Share of all appointments">
                                    <Donut total={s.bookings.total} parts={[['Completed', by('COMPLETED'), 'var(--color-primary-container)'], ['Upcoming', by('CONFIRMED', 'PENDING', 'AWAITING_PAYMENT'), 'var(--color-tertiary)'], ['Cancelled or missed', by('CANCELLED', 'REJECTED', 'EXPIRED', 'NO_SHOW'), 'var(--color-secondary)']]} />
                                </Panel>
                            </div>
                            <h2 className="font-headline-sm text-headline-sm">Needs attention</h2>
                            <div className="grid grid-cols-1 gap-space-md md:grid-cols-3">
                                {attention.map(([icon, text, n, to]) => (
                                    <Tile key={text} icon={icon} tone={n ? 'amber' : 'grey'} label={text} value={`${n}`} hint="Open the queue" to={to} />
                                ))}
                            </div>
                            <h2 className="font-headline-sm text-headline-sm">Top providers</h2>
                            <DataTable head={['Provider', 'Bookings', ['', 'text-right']]} rows={s.topProviders.length} empty="No bookings in this period">
                                {s.topProviders.map((p) => (
                                    <tr key={p.id}>
                                        <td>
                                            <Person name={p.name} to={`/admin/users/${p.id}`} />
                                        </td>
                                        <td className="font-semibold">{p.bookings}</td>
                                        <td className="text-right">
                                            <Link className={sbtn.small} to={`/admin/bookings?providerId=${p.id}`}>
                                                <Ms name="event" className="text-[16px]" />
                                                Their bookings
                                            </Link>
                                        </td>
                                    </tr>
                                ))}
                            </DataTable>
                        </>
                    );
                }}
            </Load>
        </>
    );
}

function Donut({ total, parts }) {
    const sum = Math.max(1, parts.reduce((n, p) => n + p[1], 0));
    let at = 0;
    const stops = parts.map(([, n, color]) => `${color} ${(at / sum) * 100}% ${((at += n) / sum) * 100}%`);
    return (
        <div className="flex flex-col items-center gap-space-md">
            <div className="flex h-36 w-36 items-center justify-center rounded-full" style={{ background: total ? `conic-gradient(${stops.join(', ')})` : 'var(--color-surface-container)' }}>
                <div className="flex h-24 w-24 flex-col items-center justify-center rounded-full bg-surface-container-lowest">
                    <span className="font-headline-md text-headline-md">{total ? `${Math.round((parts[0][1] / sum) * 100)}%` : '—'}</span>
                    <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">completed</span>
                </div>
            </div>
            <ul className="flex w-full flex-col gap-1">
                {parts.map(([text, n, color]) => (
                    <li key={text} className="flex items-center gap-2 rounded-lg bg-surface-container-low px-3 py-2 font-label-md text-label-md">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
                        <span className="flex-1">{text}</span>
                        <strong>{n}</strong>
                    </li>
                ))}
            </ul>
        </div>
    );
}
