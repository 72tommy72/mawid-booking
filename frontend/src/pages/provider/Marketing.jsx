/** Screens: promo_codes, new_promo_code_drawer, reviews. */
import { useState } from 'react';
import { api } from '../../api/client.js';
import { navigate, withQuery } from '../../router.jsx';
import { ago, date, localInput, money, zonedToIso } from '../../lib/format.js';
import { myServices } from '../../lib/services.js';
import Load from '../../components/Load.jsx';
import { reportDialog } from '../../components/cards.jsx';
import { Button, Pager, Stars } from '../../components/ui.jsx';
import { Field, Form, SubmitButton } from '../../components/form.jsx';
import { confirmDialog, formDialog, showDialog, toast } from '../../components/overlays.jsx';
import { Ms } from '../../components/kit.jsx';
import { DataTable, Head, Note, Nothing, panel, Person, Pill, sbtn, Segments, Tile, Tiles } from '../../components/studio.jsx';

const BASE = '/providers/me/coupons';
const count = (name, label, extra = {}) => ({ name, label, type: 'number', min: 1, step: 1, ...extra });

const stateOf = (c) =>
    (c.validUntil && Date.parse(c.validUntil) < Date.now()) || (c.maxRedemptions && c.redemptions >= c.maxRedemptions) ? 'expired' : c.isActive ? 'active' : 'paused';
const TONE = { active: ['green', 'Active'], paused: ['grey', 'Paused'], expired: ['red', 'Expired'] };

const newCoupon = (services, tz) => showDialog((close) => <NewCoupon services={services} tz={tz} close={close} />, { className: 'drawer' });

function NewCoupon({ services, tz, close }) {
    const [code, setCode] = useState('');
    const [kind, setKind] = useState('percentOff');
    const [value, setValue] = useState('');
    return (
        <Form
            className="flex min-h-full flex-col gap-space-md p-space-lg"
            onSubmit={async (v) => {
                if (kind === 'percentOff' && !(Number.isInteger(v.value) && v.value >= 1 && v.value <= 100)) {
                    throw { code: 'CUSTOM', message: 'A percentage is a whole number from 1 to 100' };
                }
                await api.post(BASE, {
                    code: v.code.toUpperCase(),
                    [kind]: v.value,
                    serviceId: v.serviceId || undefined,
                    validFrom: v.validFrom ? zonedToIso(v.validFrom, tz) : undefined,
                    validUntil: v.validUntil ? zonedToIso(v.validUntil, tz) : undefined,
                    maxRedemptions: v.maxRedemptions,
                    maxPerCustomer: v.maxPerCustomer,
                });
                toast('Promo code created');
                close(true);
            }}
        >
            <div className="flex items-start justify-between gap-space-sm">
                <div>
                    <p className="font-label-sm text-label-sm uppercase tracking-wider text-primary">Campaign</p>
                    <h2 className="font-headline-md text-headline-md">New promo code</h2>
                    <p className="font-body-sm text-body-sm text-on-surface-variant">Set the discount and its limits.</p>
                </div>
                <button type="button" aria-label="Close" className={`${sbtn.icon} bg-surface-container`} onClick={() => close()}>
                    <Ms name="close" className="text-[20px]" />
                </button>
            </div>
            <Field name="code" label="Code" required pattern="[A-Za-z0-9_\-]{3,30}" maxLength={30} hint="3–30 letters, digits, - or _. Saved in capitals." autoCapitalize="characters" onInput={(e) => setCode(e.target.value.toUpperCase())} />
            <div className="flex flex-col gap-1.5">
                <span className="font-label-md text-label-md font-semibold">Discount type</span>
                <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface-container-low p-1" role="group" aria-label="Discount type">
                    {[['percentOff', 'Percentage (%)'], ['amountOff', 'Fixed amount']].map(([id, text]) => (
                        <button key={id} type="button" aria-pressed={kind === id} className={`kind rounded-lg py-2 font-label-md text-label-md ${kind === id ? 'bg-surface-container-lowest text-primary shadow-sm' : 'text-on-surface-variant'}`} onClick={() => setKind(id)}>
                            {text}
                        </button>
                    ))}
                </div>
            </div>
            <Field name="value" label="Discount value" type="number" min={0.01} step={0.01} required onInput={(e) => setValue(e.target.value)} />
            <Field name="serviceId" label="Applies to" type="select" options={[['', 'All services'], ...services.filter((s) => s.isActive).map((s) => [s.id, s.name])]} />
            <div className="grid grid-cols-1 gap-space-sm sm:grid-cols-2">
                <Field name="validFrom" label="Starts (optional)" type="datetime-local" />
                <Field name="validUntil" label="Ends (optional)" type="datetime-local" />
                <Field {...count('maxRedemptions', 'Total uses (optional)')} />
                <Field {...count('maxPerCustomer', 'Uses per customer', { value: 1, max: 100, required: true })} />
            </div>
            <div className="rounded-xl bg-surface-container-low p-space-md">
                <p className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">Preview</p>
                <p className="font-title-md text-title-md">
                    {code || 'CODE'} · {value ? (kind === 'percentOff' ? `${value}% off` : `${money(Number(value))} off`) : 'discount'}
                </p>
            </div>
            <div className="sticky bottom-0 mt-auto flex gap-space-sm bg-surface-container-lowest py-space-sm [&>.form-error]:order-first">
                <button type="button" className={sbtn.soft} onClick={() => close()}>
                    Cancel
                </button>
                <div className="flex flex-1 flex-col gap-space-sm">
                    <SubmitButton className={`${sbtn.primary} w-full`}>
                        <Ms name="check_circle" className="text-[18px]" />
                        Create promo code
                    </SubmitButton>
                </div>
            </div>
        </Form>
    );
}

const editLimits = (c, tz) =>
    formDialog({
        icon: 'event_repeat',
        title: `Limits of ${c.code}`,
        fields: [
            { name: 'validUntil', label: 'Ends (empty = no end)', type: 'datetime-local', value: c.validUntil ? localInput(c.validUntil, tz) : '' },
            count('maxRedemptions', 'Total uses (empty = unlimited)', { value: c.maxRedemptions }),
            count('maxPerCustomer', 'Uses per customer', { value: c.maxPerCustomer, max: 100, required: true }),
        ],
        submit: (v) =>
            api.patch(`${BASE}/${c.id}`, {
                validUntil: v.validUntil ? zonedToIso(v.validUntil, tz) : null,
                maxRedemptions: v.maxRedemptions ?? null,
                maxPerCustomer: v.maxPerCustomer,
            }),
    });

export function PromoCodes({ query, user }) {
    const tz = user.timezone;
    const show = query.get('show') || 'all';
    const [search, setSearch] = useState('');
    return (
        <Load load={() => Promise.all([api.get(BASE), myServices(true)])}>
            {([{ data: coupons }, services], reload) => {
                const named = (c) => (c.serviceId ? (services.find((s) => s.id === c.serviceId)?.name ?? '—') : 'All services');
                const of = (s) => coupons.filter((c) => stateOf(c) === s).length;
                const percents = coupons.filter((c) => c.percentOff);
                const visible = coupons.filter((c) => show === 'all' || stateOf(c) === show).filter((c) => `${c.code} ${named(c)}`.toLowerCase().includes(search.trim().toLowerCase()));
                return (
                    <>
                        <Head crumbs={['Marketing', 'Promo codes']} title="Promo codes" subtitle="Create discount codes, limit their use and follow how often they are used.">
                            <Button
                                className={`${sbtn.primary} !h-12`}
                                onClick={async () => {
                                    if (await newCoupon(services, tz)) await reload();
                                }}
                            >
                                <Ms name="add" className="text-[20px]" />
                                New promo code
                            </Button>
                        </Head>
                        <Tiles>
                            <Tile icon="sell" label="Total codes" value={`${coupons.length}`} hint={`${of('active')} active`} />
                            <Tile icon="how_to_reg" tone="green" label="Total redemptions" value={`${coupons.reduce((n, c) => n + c.redemptions, 0)}`} hint="Bookings that used a code" />
                            <Tile icon="pause_circle" tone="grey" label="Paused or expired" value={`${of('paused') + of('expired')}`} hint="Not usable now" />
                            <Tile icon="percent" label="Average discount" value={percents.length ? `${Math.round(percents.reduce((n, c) => n + c.percentOff, 0) / percents.length)}%` : '—'} hint="Of percentage codes" />
                        </Tiles>
                        <div className="flex flex-wrap items-center gap-space-sm">
                            <label className="flex h-11 w-full max-w-sm items-center gap-space-sm rounded-xl bg-surface-container-lowest px-space-md shadow-sm">
                                <Ms name="search" className="text-[20px] text-outline" />
                                <input className="w-full bg-transparent font-body-md text-body-md" type="search" placeholder="Search a code or service…" aria-label="Search codes" value={search} onChange={(e) => setSearch(e.target.value)} />
                            </label>
                            <Segments active={show} items={[['all', 'All', withQuery({ show: null }), coupons.length], ...Object.entries(TONE).map(([id, [, text]]) => [id, text, withQuery({ show: id }), of(id)])]} />
                        </div>
                        <DataTable
                            head={['Code', 'Discount', 'Applies to', 'Validity', 'Usage', 'Status', ['Actions', 'text-right']]}
                            rows={visible.length}
                            empty={coupons.length ? 'No codes match' : 'No promo codes yet'}
                            emptyIcon="sell"
                            footer={<span>Showing {visible.length} of {coupons.length} codes</span>}
                        >
                            {visible.map((c) => {
                                const state = stateOf(c);
                                return (
                                    <tr key={c.id} className={state === 'expired' ? 'opacity-60' : ''}>
                                        <td>
                                            <button
                                                type="button"
                                                className="flex items-center gap-1.5 rounded-lg bg-surface-container px-3 py-1.5 font-label-md text-label-md font-bold text-primary"
                                                title="Copy the code"
                                                onClick={() => navigator.clipboard?.writeText(c.code).then(() => toast('Copied'))}
                                            >
                                                {c.code}
                                                <Ms name="content_copy" className="text-[14px]" />
                                            </button>
                                        </td>
                                        <td className="whitespace-nowrap">
                                            <span className="block font-title-md text-title-md">{c.percentOff ? `${c.percentOff}% off` : money(c.amountOff)}</span>
                                            <span className="block font-body-sm text-body-sm text-on-surface-variant">{c.percentOff ? 'Percentage' : 'Fixed amount'}</span>
                                        </td>
                                        <td>{named(c)}</td>
                                        <td className="whitespace-nowrap font-body-sm text-body-sm">
                                            {c.validFrom && Date.parse(c.validFrom) > Date.now() && <span className="block">From {date(c.validFrom, tz)}</span>}
                                            <span className="block">{c.validUntil ? `Until ${date(c.validUntil, tz)}` : 'No end date'}</span>
                                        </td>
                                        <td className="min-w-[110px]">
                                            <span className="font-body-sm text-body-sm">
                                                {c.redemptions}
                                                {c.maxRedemptions ? ` / ${c.maxRedemptions}` : ''} uses
                                            </span>
                                            {c.maxRedemptions > 0 && (
                                                <span className="mt-1 block h-1.5 rounded-full bg-surface-container-high">
                                                    <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (c.redemptions / c.maxRedemptions) * 100)}%` }} />
                                                </span>
                                            )}
                                            <span className="block pt-1 font-body-sm text-body-sm text-on-surface-variant">{c.maxPerCustomer} per customer</span>
                                        </td>
                                        <td>
                                            <Pill tone={TONE[state][0]}>{TONE[state][1]}</Pill>
                                        </td>
                                        <td>
                                            <div className="flex justify-end gap-1">
                                                <Button
                                                    className={sbtn.small}
                                                    onClick={async () => {
                                                        await api.patch(`${BASE}/${c.id}`, { isActive: !c.isActive });
                                                        await reload();
                                                    }}
                                                >
                                                    {c.isActive ? 'Pause' : 'Resume'}
                                                </Button>
                                                <Button
                                                    className={sbtn.small}
                                                    onClick={async () => {
                                                        if (await editLimits(c, tz)) await reload();
                                                    }}
                                                >
                                                    Extend
                                                </Button>
                                                <Button
                                                    className={`${sbtn.icon} !text-error`}
                                                    aria-label="Delete"
                                                    title="Delete"
                                                    onClick={async () => {
                                                        const done = await confirmDialog({
                                                            icon: 'delete',
                                                            title: `Delete ${c.code}?`,
                                                            text: 'A code that was already used is turned off instead.',
                                                            confirm: 'Delete',
                                                            danger: true,
                                                            submit: () => api.del(`${BASE}/${c.id}`),
                                                        });
                                                        if (done) await reload();
                                                    }}
                                                >
                                                    <Ms name="delete" className="text-[18px]" />
                                                </Button>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </DataTable>
                        <Note icon="info">Deleting a used code only turns it off, so past bookings keep their discount.</Note>
                    </>
                );
            }}
        </Load>
    );
}

export function Reviews({ query }) {
    return (
        <Load load={() => myServices(true)}>
            {(services) => {
                const rated = services.filter((s) => s.rating.count);
                const total = rated.reduce((n, s) => n + s.rating.count, 0);
                const average = total ? rated.reduce((n, s) => n + s.rating.average * s.rating.count, 0) / total : null;
                const serviceId = services.some((s) => s.id === query.get('service')) ? query.get('service') : (rated[0] ?? services[0])?.id;
                return (
                    <>
                        <Head crumbs={['Marketing', 'Reviews']} title="Reviews" subtitle="Read what customers say and answer them. Replies are public.">
                            {average !== null && (
                                <div className={`flex items-center gap-space-md p-space-md ${panel}`}>
                                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary-fixed text-primary">
                                        <Ms name="star" />
                                    </span>
                                    <span>
                                        <span className="block font-headline-md text-headline-md">
                                            {average.toFixed(1)} <small className="font-body-sm text-body-sm text-on-surface-variant">/ 5</small>
                                        </span>
                                        <span className="block font-body-sm text-body-sm text-on-surface-variant">{total} reviews</span>
                                    </span>
                                </div>
                            )}
                        </Head>
                        {services.length ? (
                            <>
                                <select className="h-11 w-full max-w-sm rounded-xl bg-surface-container-lowest px-3 font-label-md text-label-md shadow-sm" aria-label="Service" value={serviceId} onChange={(e) => navigate(`/provider/reviews?service=${e.target.value}`)}>
                                    {services.map((s) => (
                                        <option key={s.id} value={s.id}>
                                            {s.name} ({s.rating.count})
                                        </option>
                                    ))}
                                </select>
                                <ServiceReviews key={serviceId} serviceId={serviceId} service={services.find((s) => s.id === serviceId)} page={query.get('page') || 1} show={query.get('show') || 'all'} />
                            </>
                        ) : (
                            <Nothing icon="reviews" title="No services yet" />
                        )}
                    </>
                );
            }}
        </Load>
    );
}

const ServiceReviews = ({ serviceId, service, page, show }) => (
    <Load load={() => api.get(`/services/${serviceId}/reviews`, { page, limit: 10 })}>
        {(result, reload) => {
            const waiting = result.data.filter((r) => !r.reply).length;
            const visible = result.data.filter((r) => (show === 'unanswered' ? !r.reply : show === 'answered' ? r.reply : true));
            return (
                <>
                    <Segments
                        active={show}
                        items={[
                            ['all', 'All on this page', withQuery({ show: null }), result.data.length],
                            ['unanswered', 'Unanswered', withQuery({ show: 'unanswered' }), waiting],
                            ['answered', 'Answered', withQuery({ show: 'answered' }), result.data.length - waiting],
                        ]}
                    />
                    {visible.map((r) => (
                        <Review key={r.id} review={r} service={service} reload={reload} />
                    ))}
                    {!visible.length && <Nothing icon="reviews" title={result.data.length ? 'Nothing here' : 'No reviews for this service yet'} />}
                    <Pager meta={result.meta} />
                </>
            );
        }}
    </Load>
);

function Review({ review: r, service, reload }) {
    const [editing, setEditing] = useState(false);
    const writing = editing || !r.reply;
    return (
        <article id={`review-${r.id}`} className={`review card flex flex-col gap-space-sm p-space-md ${panel}`}>
            <div className="flex items-start justify-between gap-space-sm">
                <Person name={r.author.name} sub={service?.name} />
                <div className="text-end">
                    <span className="flex items-center justify-end gap-1">
                        <Stars value={r.rating} />
                        <strong>{r.rating}.0</strong>
                    </span>
                    <span className="font-body-sm text-body-sm text-on-surface-variant">{ago(r.createdAt)}</span>
                </div>
            </div>
            {r.comment && <p dir="auto">{r.comment}</p>}
            {writing ? (
                <Form
                    className="reply-box flex flex-col gap-space-sm rounded-xl bg-surface-container-low p-space-md"
                    onSubmit={async (v) => {
                        await api.put(`/reviews/${r.id}/reply`, { text: v.text });
                        toast('Reply published');
                        setEditing(false);
                        await reload();
                    }}
                >
                    <Field name="text" label={r.reply ? 'Edit your reply' : 'Write a reply'} type="textarea" value={r.reply?.text} required maxLength={1000} />
                    <div className="flex flex-wrap items-center justify-between gap-space-sm">
                        <span className="flex items-center gap-1.5 font-body-sm text-body-sm text-on-surface-variant">
                            <Ms name="lock_open" className="text-[16px]" />
                            Visible to everyone under this review.
                        </span>
                        <div className="flex gap-space-sm">
                            {r.reply && (
                                <button type="button" className={sbtn.small} onClick={() => setEditing(false)}>
                                    Discard
                                </button>
                            )}
                            <SubmitButton className={sbtn.smallPrimary}>
                                <Ms name="send" className="text-[16px]" />
                                Publish reply
                            </SubmitButton>
                        </div>
                    </div>
                </Form>
            ) : (
                <div className="reply flex flex-col gap-1 rounded-xl bg-surface-container-low p-space-md">
                    <div className="flex flex-wrap items-center justify-between gap-space-sm">
                        <strong className="font-label-md text-label-md">Your reply · {ago(r.reply.repliedAt)}</strong>
                        <div className="flex gap-space-sm">
                            <button type="button" className={sbtn.small} onClick={() => setEditing(true)}>
                                <Ms name="edit" className="text-[16px]" />
                                Edit reply
                            </button>
                            <Button
                                className={sbtn.smallDanger}
                                onClick={async () => {
                                    await api.del(`/reviews/${r.id}/reply`);
                                    await reload();
                                }}
                            >
                                Delete reply
                            </Button>
                        </div>
                    </div>
                    <p dir="auto">{r.reply.text}</p>
                </div>
            )}
            <button type="button" className="self-end font-label-sm text-label-sm text-on-surface-variant hover:text-error" onClick={() => reportDialog('REVIEW', r.id)}>
                Report review
            </button>
        </article>
    );
}
