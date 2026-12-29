/** Screens: all_bookings, refunds_to_settle, settle_a_refund, audit_log, audit_log_a_booking_s_history. */
import { Fragment, useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { Link, navigate, withQuery } from '../../router.jsx';
import { addDays, browserZone, date, dateTime, money, time, zonedToIso } from '../../lib/format.js';
import { label, page, reasonField } from '../../lib/admin.js';
import { percent, revenue } from '../../lib/stats.js';
import { t, pickField } from '../../lib/i18n.js';
import Load from '../../components/Load.jsx';
import { Button } from '../../components/ui.jsx';
import { Field, Form, SubmitButton } from '../../components/form.jsx';
import { showDialog, toast } from '../../components/overlays.jsx';
import { Ms } from '../../components/kit.jsx';
import { DataTable, Head, Note, PageFooter, Person, Pill, sbtn, Segments, State, Tile, Tiles } from '../../components/studio.jsx';

const STATUSES = ['AWAITING_PAYMENT', 'PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'REJECTED', 'EXPIRED', 'NO_SHOW'];
const IDS = ['providerId', 'customerId', 'serviceId'];
const control = 'h-11 rounded-xl bg-surface-container-lowest px-3 font-label-md text-label-md shadow-sm';

export function AllBookings({ query }) {
    const get = (k) => query.get(k) || undefined;
    const from = get('fromDate');
    const to = get('toDate');
    const filter = {
        status: get('status'), providerId: get('providerId'), customerId: get('customerId'), serviceId: get('serviceId'), order: get('order') ?? 'desc', limit: 25,
        from: from && zonedToIso(from, browserZone), to: to && zonedToIso(addDays(to, 1), browserZone),
    };
    return (
        <>
            <Head crumbs={['Admin', 'Bookings']} title="All bookings" subtitle="Every appointment on the platform.">
                {IDS.some(get) && (
                    <Link className={sbtn.tint} to="/admin/bookings">
                        <Ms name="filter_alt_off" className="text-[18px]" />
                        Show everyone
                    </Link>
                )}
            </Head>
            <Load quiet load={() => Promise.all([api.get('/admin/stats'), api.get('/admin/refunds')])}>
                {([{ data: s }, { data: refunds }]) => (
                    <Tiles>
                        <Tile icon="receipt_long" label="Bookings" value={`${s.bookings.total}`} hint="Last 30 days" />
                        <Tile icon="payments" tone="green" label="Revenue" value={revenue(s.bookings.revenue)} hint="Last 30 days" />
                        <Tile icon="priority_high" tone="red" label="Refunds to settle" value={`${refunds.length}`} hint="Outcome unknown" to="/admin/refunds" />
                        <Tile icon="task_alt" tone="grey" label="Completion rate" value={percent(s.bookings.total ? (s.bookings.byStatus.COMPLETED ?? 0) / s.bookings.total : null)} hint="Last 30 days" />
                    </Tiles>
                )}
            </Load>
            <Segments active={filter.status ?? ''} items={[['', 'All', withQuery({ status: null })], ...STATUSES.map((s) => [s, t(`status.${s}`), withQuery({ status: s })])]} />
            <div className="flex flex-wrap items-center gap-space-sm">
                <label className={`flex items-center gap-2 ${control}`}>
                    From
                    <input type="date" className="bg-transparent" aria-label="From" value={from ?? ''} onChange={(e) => navigate(withQuery({ fromDate: e.target.value }))} />
                </label>
                <label className={`flex items-center gap-2 ${control}`}>
                    To
                    <input type="date" className="bg-transparent" aria-label="To" value={to ?? ''} onChange={(e) => navigate(withQuery({ toDate: e.target.value }))} />
                </label>
                <select className={control} aria-label="Order" value={filter.order} onChange={(e) => navigate(withQuery({ order: e.target.value }))}>
                    <option value="desc">Latest first</option>
                    <option value="asc">Earliest first</option>
                </select>
            </div>
            <Load load={() => api.get('/admin/bookings', filter)}>{(first) => <BookingTable first={first} filter={filter} />}</Load>
        </>
    );
}

/** A keyset-paginated table with "Load more". */
function BookingTable({ first, filter }) {
    const [list, setList] = useState({ items: first.data, cursor: first.meta.nextCursor });
    useEffect(() => setList({ items: first.data, cursor: first.meta.nextCursor }), [first]);
    return (
        <DataTable
            head={['Start', 'Service', 'Provider', 'Customer', 'Price', 'Status', ['', 'text-right']]}
            rows={list.items.length}
            empty="No bookings match"
            emptyIcon="event_busy"
            footer={
                <>
                    <span>{list.items.length} shown</span>
                    {list.cursor && (
                        <Button
                            className={sbtn.tint}
                            onClick={async () => {
                                const next = await api.get('/admin/bookings', { ...filter, cursor: list.cursor });
                                setList((l) => ({ items: [...l.items, ...next.data], cursor: next.meta.nextCursor }));
                            }}
                        >
                            Load more
                        </Button>
                    )}
                </>
            }
        >
            {list.items.map((b) => (
                <tr key={b.id}>
                    <td className="whitespace-nowrap">
                        <span className="block font-label-md text-label-md font-semibold">{date(b.startAt, b.provider.timezone)}</span>
                        <span className="font-body-sm text-body-sm text-on-surface-variant">{time(b.startAt, b.provider.timezone)}</span>
                    </td>
                    <td className="font-semibold">{pickField(b.service, 'name')}</td>
                    <td>
                        <Person name={pickField(b.provider, 'name')} sub={b.staff?.name} to={`/admin/users/${b.provider.id}`} />
                    </td>
                    <td>
                        <Person name={pickField(b.customer, 'name')} sub={b.customer.phone} to={`/admin/users/${b.customer.id}`} />
                    </td>
                    <td className="whitespace-nowrap font-semibold">{money(b.price, b.currency)}</td>
                    <td>
                        <State status={b.status} />
                    </td>
                    <td className="text-right">
                        <Link className={sbtn.icon} to={`/admin/bookings/${b.id}`} aria-label={`Open ${pickField(b.service, 'name')} of ${pickField(b.customer, 'name')}`} title="Open">
                            <Ms name="chevron_right" className="text-[20px]" />
                        </Link>
                    </td>
                </tr>
            ))}
        </DataTable>
    );
}

export const Refunds = () => (
    <>
        <Head crumbs={['Admin', 'Refunds to settle']} title="Refunds to settle" subtitle="The payment provider did not answer these refund requests. Check each one in its dashboard, then record what happened." />
        <Load load={() => api.get('/admin/refunds')}>
            {({ data }, reload) => {
                const totals = data.reduce((all, r) => ({ ...all, [r.currency]: (all[r.currency] ?? 0) + r.amount }), {});
                return (
                    <>
                        <Tiles>
                            <Tile icon="pending_actions" tone="amber" label="Unsettled" value={`${data.length} pending`} hint="Needs a manual check" />
                            <Tile icon="payments" label="Total unsettled value" value={revenue(Object.entries(totals).map(([currency, amount]) => ({ currency, amount })))} hint="Counted against each booking" />
                        </Tiles>
                        <DataTable
                            head={['Requested', 'Booking', 'Provider', 'Charge reference', 'Amount', 'Reason & last error', ['', 'text-right']]}
                            rows={data.length}
                            empty="Nothing to settle"
                            emptyIcon="task_alt"
                            footer={<span>{data.length} unresolved</span>}
                        >
                            {data.map((r) => (
                                <tr key={r.id}>
                                    <td className="whitespace-nowrap font-body-sm text-body-sm">{dateTime(r.createdAt)}</td>
                                    <td>
                                        <Link className="font-label-md text-label-md font-semibold text-primary" to={`/admin/bookings/${r.bookingId}`}>
                                            #{r.bookingId.slice(0, 8).toUpperCase()}
                                        </Link>
                                    </td>
                                    <td>
                                        <Pill tone="blue">{r.provider}</Pill>
                                    </td>
                                    <td>
                                        <button type="button" className="flex items-center gap-1 rounded-lg bg-surface-container px-2 py-1 font-label-md text-label-md" title="Copy" onClick={() => navigator.clipboard?.writeText(r.chargeRef).then(() => toast('Copied'))}>
                                            {r.chargeRef}
                                            <Ms name="content_copy" className="text-[14px]" />
                                        </button>
                                    </td>
                                    <td className="whitespace-nowrap font-title-md text-title-md">{money(r.amount, r.currency)}</td>
                                    <td>
                                        <span className="block">{r.reason}</span>
                                        {r.lastError && <span className="block font-body-sm text-body-sm text-amber-700">{r.lastError}</span>}
                                    </td>
                                    <td className="text-right">
                                        <button
                                            type="button"
                                            className={`settle ${sbtn.smallPrimary}`}
                                            onClick={async () => {
                                                if (await showDialog((close) => <Settle refund={r} close={close} />)) await reload();
                                            }}
                                        >
                                            Settle
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </DataTable>
                        <Note icon="info">Check the payment provider's dashboard with the charge reference, then record whether the money was returned.</Note>
                    </>
                );
            }}
        </Load>
    </>
);

function Settle({ refund: r, close }) {
    const note = reasonField('note', 'Note');
    return (
        <Form
            className="flex flex-col gap-space-md p-space-lg"
            onSubmit={async (v) => {
                await api.post(`/admin/refunds/${r.id}/resolve`, { outcome: v.outcome, note: v.note, providerRef: v.providerRef || undefined });
                toast('Saved');
                close(true);
            }}
        >
            <h2 className="font-headline-sm text-headline-sm">Settle refund</h2>
            <dl className="grid grid-cols-2 gap-space-sm rounded-xl bg-surface-container-low p-space-md">
                <div>
                    <dt className="font-body-sm text-body-sm text-on-surface-variant">Refund amount</dt>
                    <dd className="font-headline-sm text-headline-sm text-error">{money(r.amount, r.currency)}</dd>
                    <dd className="font-body-sm text-body-sm">via {r.provider}</dd>
                </div>
                <div className="min-w-0">
                    <dt className="font-body-sm text-body-sm text-on-surface-variant">Charge reference</dt>
                    <dd className="break-all font-label-md text-label-md">{r.chargeRef}</dd>
                    <dd className="font-body-sm text-body-sm">{r.reason}</dd>
                </div>
            </dl>
            <fieldset className="flex flex-col gap-1.5">
                <legend className="pb-1.5 font-label-md text-label-md font-semibold">What happened at the payment provider?</legend>
                <div className="grid grid-cols-1 gap-1 rounded-xl bg-surface-container-low p-1 sm:grid-cols-2">
                    {[['succeeded', 'check_circle', 'The money was refunded'], ['failed', 'cancel', 'No refund was made']].map(([value, icon, text], i) => (
                        <label key={value} className="flex cursor-pointer items-center justify-center gap-2 rounded-lg px-3 py-2.5 font-label-md text-label-md has-checked:bg-surface-container-lowest has-checked:text-primary has-checked:shadow-sm">
                            <input type="radio" className="sr-only" name="outcome" value={value} defaultChecked={i === 0} />
                            <Ms name={icon} className="text-[18px]" />
                            {text}
                        </label>
                    ))}
                </div>
            </fieldset>
            <Field name="providerRef" label="Refund ID at the provider (optional)" maxLength={100} />
            <Field {...note} />
            <div className="flex flex-col gap-space-sm sm:flex-row-reverse">
                <SubmitButton className={`flex-1 ${sbtn.primary}`}>Record outcome</SubmitButton>
                <button type="button" className={`sm:flex-1 ${sbtn.soft}`} onClick={() => close()}>
                    Cancel
                </button>
            </div>
        </Form>
    );
}

const TARGET_TYPES = ['User', 'ProviderApplication', 'Booking', 'Report', 'Review', 'Service'];
const TARGET_LINKS = { User: '/admin/users/', Booking: '/admin/bookings/' };

/** The first few facts of an entry, in words. */
const summary = (details) =>
    Object.entries(details ?? {})
        .filter(([, v]) => v !== null && typeof v !== 'object')
        .slice(0, 3)
        .map(([k, v]) => `${k}: ${v}`)
        .join(' · ');

export function AuditLog({ query }) {
    const filter = Object.fromEntries(['targetType', 'targetId', 'actorId'].map((k) => [k, query.get(k) || undefined]));
    const [open, setOpen] = useState(null);
    return (
        <>
            <Head crumbs={['Admin', 'Audit log']} title="Audit log" subtitle="Every administrative action, newest first." />
            <Form
                className="filters flex flex-wrap items-end gap-space-sm"
                onSubmit={(v) => navigate(`/admin/audit?${new URLSearchParams(Object.entries(v).filter(([, x]) => x !== ''))}`)}
            >
                <Field name="targetType" label="Target type" type="select" value={filter.targetType} options={[['', 'All types'], ...TARGET_TYPES.map((v) => [v, v])]} />
                <Field name="targetId" label="Target id" value={filter.targetId} />
                <Field name="actorId" label="Admin id" value={filter.actorId} />
                <SubmitButton className={`${sbtn.primary} !h-11`}>
                    <Ms name="filter_alt" className="text-[18px]" />
                    Filter
                </SubmitButton>
                {Object.values(filter).some(Boolean) && (
                    <Link className={`${sbtn.soft} !h-11`} to="/admin/audit">
                        Clear
                    </Link>
                )}
            </Form>
            <Load load={() => api.get('/admin/audit-log', { ...filter, page: page(query), limit: 30 })}>
                {(result) => (
                    <DataTable head={['Time', 'Admin', 'Action', 'Target', 'Summary', ['', 'text-right']]} rows={result.data.length} empty="No entries" emptyIcon="history" footer={<PageFooter meta={result.meta} noun="events" />}>
                        {result.data.map((e) => (
                            <Fragment key={e.id}>
                                <tr>
                                    <td className="whitespace-nowrap font-body-sm text-body-sm">{dateTime(e.createdAt)}</td>
                                    <td>{e.actor ? <Person name={e.actor.name} /> : '—'}</td>
                                    <td>
                                        <Pill tone={/reject|cancel|deactivat|suspend|hide/i.test(e.action) ? 'red' : /approve|activat|settle|resolve/i.test(e.action) ? 'green' : 'blue'}>{label(e.action.replaceAll('.', ' '))}</Pill>
                                    </td>
                                    <td>
                                        <span className="block font-label-sm text-label-sm uppercase text-on-surface-variant">{e.targetType}</span>
                                        {TARGET_LINKS[e.targetType] ? (
                                            <Link className="font-label-md text-label-md text-primary" to={`${TARGET_LINKS[e.targetType]}${e.targetId}`} title={e.targetId}>
                                                #{String(e.targetId).slice(0, 8)}
                                            </Link>
                                        ) : (
                                            <span title={e.targetId}>#{String(e.targetId).slice(0, 8)}</span>
                                        )}
                                    </td>
                                    <td className="min-w-[220px] max-w-[280px] break-words font-body-sm text-body-sm">{summary(e.details) || '—'}</td>
                                    <td className="text-right">
                                        <button type="button" className={sbtn.icon} aria-expanded={open === e.id} aria-label="Details" onClick={() => setOpen(open === e.id ? null : e.id)}>
                                            <Ms name={open === e.id ? 'expand_less' : 'expand_more'} className="text-[20px]" />
                                        </button>
                                    </td>
                                </tr>
                                {open === e.id && (
                                    <tr>
                                        <td colSpan={6}>
                                            <pre dir="ltr" className="payload max-h-80 overflow-auto rounded-xl bg-inverse-surface p-space-md font-mono text-xs text-inverse-on-surface">
                                                {JSON.stringify({ id: e.id, action: e.action, actor: e.actor, target: { type: e.targetType, id: e.targetId }, details: e.details, createdAt: e.createdAt }, null, 2)}
                                            </pre>
                                        </td>
                                    </tr>
                                )}
                            </Fragment>
                        ))}
                    </DataTable>
                )}
            </Load>
        </>
    );
}
