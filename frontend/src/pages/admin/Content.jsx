/** Screens: categories, new_category_admin_drawer, reports_queue, report_detail. */
import { useState } from 'react';
import { api } from '../../api/client.js';
import { Link, navigate, withQuery } from '../../router.jsx';
import { ago, dateTime } from '../../lib/format.js';
import { categoryIcon } from '../../lib/categories.js';
import { label, page } from '../../lib/admin.js';
import Load from '../../components/Load.jsx';
import { Button, Stars } from '../../components/ui.jsx';
import { Field, Form, SubmitButton } from '../../components/form.jsx';
import { showDialog, toast } from '../../components/overlays.jsx';
import { Ms } from '../../components/kit.jsx';
import { Crumbs, DataTable, Head, Note, PageFooter, panel, Panel, Person, Pill, sbtn, Segments, Tile, Tiles } from '../../components/studio.jsx';

const PICKS = ['stethoscope', 'tooth', 'scissors', 'sparkles', 'dumbbell', 'camera'];

const editCategory = (category) => showDialog((close) => <CategoryForm category={category} close={close} />, { className: 'drawer' });

function CategoryForm({ category: c, close }) {
    const [icon, setIcon] = useState(c?.icon ?? '');
    return (
        <Form
            className="category flex min-h-full flex-col gap-space-md p-space-lg"
            onSubmit={async (v) => {
                if (c) await api.patch(`/admin/categories/${c.id}`, { ...v, icon: v.icon || null });
                else await api.post('/admin/categories', { ...v, icon: v.icon || undefined });
                toast('Saved');
                close(true);
            }}
        >
            <div className="flex items-start justify-between gap-space-sm">
                <div>
                    <p className="font-label-sm text-label-sm uppercase tracking-wider text-primary">Catalog</p>
                    <h2 className="font-headline-md text-headline-md">{c ? `Edit ${c.name.en}` : 'New category'}</h2>
                    <p className="font-body-sm text-body-sm text-on-surface-variant">Shown to customers in English and Arabic.</p>
                </div>
                <button type="button" aria-label="Close" className={`${sbtn.icon} bg-surface-container`} onClick={() => close()}>
                    <Ms name="close" className="text-[20px]" />
                </button>
            </div>
            <Field name="nameEn" label="Name (English)" value={c?.name.en} required minLength={2} maxLength={80} />
            <Field name="nameAr" label="Name (Arabic)" value={c?.name.ar} required minLength={2} maxLength={80} dir="rtl" />
            <Field name="slug" label="Slug" value={c?.slug} required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={60} hint="Lowercase letters, digits and dashes. Used in the address." />
            <div className="flex flex-col gap-1.5">
                <span className="font-label-md text-label-md font-semibold">Icon</span>
                <div className="flex flex-wrap gap-space-sm">
                    {PICKS.map((name) => (
                        <button
                            key={name}
                            type="button"
                            aria-label={name}
                            aria-pressed={icon === name}
                            className={`flex h-11 w-11 items-center justify-center rounded-xl ${icon === name ? 'bg-primary text-on-primary' : 'bg-surface-container-low'}`}
                            onClick={() => setIcon(name)}
                        >
                            <Ms name={categoryIcon(name)} />
                        </button>
                    ))}
                </div>
                <Field key={icon} name="icon" label="Icon name (optional)" value={icon} maxLength={40} />
            </div>
            <Field name="sortOrder" label="Display order" type="number" value={c?.sortOrder ?? 0} min={0} max={10000} required />
            <div className="sticky bottom-0 mt-auto flex flex-wrap gap-space-sm bg-surface-container-lowest py-space-sm">
                <button type="button" className={sbtn.soft} onClick={() => close()}>
                    Cancel
                </button>
                <div className="flex flex-1 flex-col gap-space-sm">
                    <SubmitButton className={`${sbtn.primary} w-full`}>{c ? 'Save' : 'Create category'}</SubmitButton>
                </div>
            </div>
        </Form>
    );
}

export function Categories() {
    const [search, setSearch] = useState('');
    return (
        <Load load={() => api.get('/admin/categories')}>
            {({ data }, reload) => {
                const save = async (category) => {
                    if (await editCategory(category)) await reload();
                };
                const top = [...data].sort((a, b) => b.servicesCount - a.servicesCount)[0];
                const visible = [...data].sort((a, b) => a.sortOrder - b.sortOrder).filter((c) => `${c.name.en} ${c.name.ar} ${c.slug}`.toLowerCase().includes(search.trim().toLowerCase()));
                return (
                    <>
                        <Head crumbs={['Admin', 'Categories']} title="Service categories" subtitle="Names in both languages, order and visibility.">
                            <button type="button" className={`${sbtn.primary} !h-12`} onClick={() => save()}>
                                <Ms name="add" className="text-[20px]" />
                                New category
                            </button>
                        </Head>
                        <Tiles>
                            <Tile icon="category" label="Categories" value={`${data.length}`} hint="In the catalog" />
                            <Tile icon="visibility" tone="green" label="Visible" value={`${data.filter((c) => c.isActive).length}`} hint="Shown to customers" />
                            <Tile icon="medical_services" tone="grey" label="Services" value={`${data.reduce((n, c) => n + c.servicesCount, 0)}`} hint="Across all categories" />
                            <Tile icon="leaderboard" label="Top category" value={top?.name.en ?? '—'} hint={top ? `${top.servicesCount} services` : ''} />
                        </Tiles>
                        <label className="flex h-11 w-full max-w-md items-center gap-space-sm rounded-xl bg-surface-container-lowest px-space-md shadow-sm">
                            <Ms name="search" className="text-[20px] text-outline" />
                            <input className="w-full bg-transparent font-body-md text-body-md" type="search" placeholder="Search by name or slug…" aria-label="Search categories" value={search} onChange={(e) => setSearch(e.target.value)} />
                        </label>
                        <DataTable head={['Order', 'Icon', 'English name', ['Arabic name', 'text-right'], 'Slug', 'Services', 'Visible', ['Actions', 'text-right']]} rows={visible.length} empty="No categories" emptyIcon="category" footer={<span>Showing {visible.length} of {data.length} categories</span>}>
                            {visible.map((c) => (
                                <tr key={c.id} className={c.isActive ? '' : 'opacity-60'}>
                                    <td>{c.sortOrder}</td>
                                    <td>
                                        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-fixed text-primary">
                                            <Ms name={categoryIcon(c.icon)} className="text-[20px]" />
                                        </span>
                                    </td>
                                    <td className="font-title-md text-title-md">{c.name.en}</td>
                                    <td dir="rtl">{c.name.ar}</td>
                                    <td>
                                        <span className="rounded-md bg-surface-container px-2 py-1 font-body-sm text-body-sm text-primary">{c.slug}</span>
                                    </td>
                                    <td>
                                        <Pill tone="blue">{c.servicesCount} services</Pill>
                                    </td>
                                    <td>
                                        <input
                                            className="switch"
                                            type="checkbox"
                                            role="switch"
                                            aria-label={`Show ${c.name.en}`}
                                            checked={c.isActive}
                                            onChange={async () => {
                                                try {
                                                    await api.patch(`/admin/categories/${c.id}`, { isActive: !c.isActive });
                                                } finally {
                                                    await reload();
                                                }
                                            }}
                                        />
                                    </td>
                                    <td className="text-right">
                                        <button type="button" className={sbtn.icon} aria-label={`Edit ${c.name.en}`} title="Edit" onClick={() => save(c)}>
                                            <Ms name="edit" className="text-[18px]" />
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </DataTable>
                    </>
                );
            }}
        </Load>
    );
}

const STATES = ['OPEN', 'ACTIONED', 'DISMISSED'];
const STATE_TEXT = { OPEN: ['amber', 'Open'], ACTIONED: ['red', 'Action taken'], DISMISSED: ['grey', 'Dismissed'] };

export function Reports({ query }) {
    const status = STATES.includes(query.get('status')) ? query.get('status') : 'OPEN';
    const targetType = query.get('targetType') || undefined;
    const selected = query.get('report');
    const list = () => api.get('/admin/reports', { status, targetType, page: page(query), limit: 20 });
    if (selected) {
        return (
            <Load load={list}>
                {(result) => <Case report={result.data.find((r) => r.id === selected)} all={result.data} />}
            </Load>
        );
    }
    return (
        <>
            <Head crumbs={['Admin', 'Reports']} title="Reports moderation queue" subtitle="Reviews and services that people reported. One decision closes every open report on that item." />
            <Load load={() => Promise.all([list(), ...STATES.map((s) => api.get('/admin/reports', { status: s, limit: 1 }).then((r) => r.meta.total, () => undefined))])}>
                {([result, ...totals]) => (
                    <>
                        <Tiles>
                            <Tile icon="flag" tone="red" label="Open" value={`${totals[0] ?? '—'}`} hint="Waiting for a decision" />
                            <Tile icon="gavel" label="Action taken" value={`${totals[1] ?? '—'}`} hint="Content hidden or suspended" />
                            <Tile icon="check_circle" tone="grey" label="Dismissed" value={`${totals[2] ?? '—'}`} hint="Content kept" />
                        </Tiles>
                        <div className="flex flex-wrap items-center justify-between gap-space-sm">
                            <Segments active={status} items={STATES.map((s, i) => [s, STATE_TEXT[s][1], withQuery({ status: s, page: null }), totals[i]])} />
                            <Segments active={targetType ?? ''} items={[['', 'All types'], ['REVIEW', 'Reviews'], ['SERVICE', 'Services']].map(([v, text]) => [v, text, withQuery({ targetType: v || null, page: null })])} />
                        </div>
                        <DataTable head={['Type', 'Reported content', 'Author', 'Reason', 'Reporter', 'Open', 'Reported', ['', 'text-right']]} rows={result.data.length} empty="No reports here" emptyIcon="flag" footer={<PageFooter meta={result.meta} noun="reports" />}>
                            {result.data.map((r) => (
                                <tr key={r.id}>
                                    <td>
                                        <Pill tone="blue" dot={false}>{label(r.targetType)}</Pill>
                                    </td>
                                    <td className="min-w-[200px] max-w-[280px]">
                                        <span className="block font-label-md text-label-md font-semibold">
                                            {r.target.rating ? `${r.target.rating}★ ` : ''}
                                            {r.target.title ?? 'Removed content'}
                                        </span>
                                        <span dir="auto" className="line-clamp-2 font-body-sm text-body-sm text-on-surface-variant">{r.target.text}</span>
                                    </td>
                                    <td>{r.target.authorName ?? '—'}</td>
                                    <td>
                                        <Pill tone="red">{label(r.reason)}</Pill>
                                    </td>
                                    <td>{r.reporter.name}</td>
                                    <td>{r.openReportsOnTarget}</td>
                                    <td className="whitespace-nowrap font-body-sm text-body-sm">{ago(r.createdAt)}</td>
                                    <td className="text-right">
                                        <Link className={r.status === 'OPEN' ? sbtn.smallPrimary : sbtn.small} to={withQuery({ report: r.id })}>
                                            {r.status === 'OPEN' ? 'Review' : 'View'}
                                        </Link>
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

function Case({ report: r, all }) {
    const back = withQuery({ report: null });
    if (!r) {
        return (
            <Note tone="amber" icon="info" title="This report is no longer in the queue">
                <Link className="text-primary" to={back}>
                    Back to the reports
                </Link>
            </Note>
        );
    }
    const related = all.filter((x) => x.targetType === r.targetType && x.targetId === r.targetId);
    const review = r.targetType === 'REVIEW';
    return (
        <>
            <Crumbs items={[['Reports', back], `Report #${r.id.slice(0, 8).toUpperCase()}`]} />
            <div className={`card flex flex-wrap items-center justify-between gap-space-md p-space-md ${panel}`}>
                <div>
                    <h1 className="flex flex-wrap items-center gap-space-sm font-headline-md text-headline-md">
                        {review ? 'Reported review' : 'Reported service'}
                        <Pill tone={STATE_TEXT[r.status][0]}>{STATE_TEXT[r.status][1]}</Pill>
                    </h1>
                    <p className="font-body-sm text-body-sm text-on-surface-variant">
                        {r.openReportsOnTarget} open report(s) on this item · main reason: {label(r.reason).toLowerCase()}
                    </p>
                </div>
            </div>
            <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-2">
                <Panel title="Reported content" icon="visibility" action={<Pill tone={r.target.hidden || !r.target.exists ? 'grey' : 'green'}>{!r.target.exists ? 'Removed' : r.target.hidden ? 'Hidden' : 'Live'}</Pill>}>
                    {r.target.authorName && <Person name={r.target.authorName} to={r.target.authorId ? `/admin/users/${r.target.authorId}` : undefined} />}
                    <div className="flex flex-wrap items-center gap-space-sm">
                        {r.target.rating > 0 && <Stars value={r.target.rating} />}
                        <strong>{r.target.title ?? 'Removed content'}</strong>
                    </div>
                    {r.target.text && <blockquote dir="auto" className="rounded-xl bg-error-container/30 p-space-md">{r.target.text}</blockquote>}
                    <div className="flex flex-wrap gap-space-sm">
                        {r.targetType === 'SERVICE' && r.target.exists && (
                            <Link className={sbtn.tint} to={`/services/${r.targetId}`}>
                                Open the service
                            </Link>
                        )}
                        {r.target.authorId && (
                            <Link className={sbtn.soft} to={`/admin/users/${r.target.authorId}`}>
                                Open the author's account
                            </Link>
                        )}
                    </div>
                </Panel>
                <div className="flex flex-col gap-space-lg">
                    <Panel title="Submitted reports" icon="warning">
                        {related.map((x) => (
                            <article key={x.id} className="rounded-xl bg-surface-container-low p-space-md">
                                <div className="flex flex-wrap justify-between gap-space-sm">
                                    <strong className="font-label-md text-label-md">{x.reporter.name}</strong>
                                    <span className="font-body-sm text-body-sm text-on-surface-variant">{ago(x.createdAt)}</span>
                                </div>
                                <p className="font-label-sm text-label-sm text-error">{label(x.reason)}</p>
                                {x.details && <p dir="auto" className="font-body-sm text-body-sm">“{x.details}”</p>}
                            </article>
                        ))}
                    </Panel>
                    {r.status === 'OPEN' ? (
                        <Decision report={r} back={back} />
                    ) : (
                        <Note icon="gavel" title={`Decided by ${r.resolvedBy?.name ?? 'an administrator'}${r.resolvedAt ? ` · ${dateTime(r.resolvedAt)}` : ''}`}>
                            {r.resolution ?? 'No note.'}
                        </Note>
                    )}
                </div>
            </div>
        </>
    );
}

function Decision({ report: r, back }) {
    const take = r.targetType === 'REVIEW' ? 'hide' : 'suspend';
    const [text, setText] = useState('');
    const [missing, setMissing] = useState(false);
    const resolve = (action) => async () => {
        const resolution = text.trim();
        // an action against content must say why: its author is told
        if (action !== 'dismiss' && resolution.length < 3) return setMissing(true);
        if (resolution && resolution.length < 3) return setMissing(true);
        await api.post(`/admin/reports/${r.id}/resolve`, { action, resolution: resolution || undefined });
        toast('Saved');
        return navigate(back);
    };
    return (
        <Panel title="Decision" icon="gavel" subtitle="Settles every open report on this item">
            <label className="flex flex-col gap-1.5">
                <span className="font-label-md text-label-md font-semibold">Resolution note (required to act; the author sees it)</span>
                <textarea
                    className="min-h-24 w-full rounded-xl bg-surface-container-low p-3 font-body-md text-body-md"
                    name="resolution"
                    maxLength={500}
                    value={text}
                    aria-invalid={missing || undefined}
                    onChange={(e) => {
                        setText(e.target.value);
                        setMissing(false);
                    }}
                />
                {missing && <span role="alert" className="font-body-sm text-body-sm text-error">Write at least 3 characters explaining the decision.</span>}
            </label>
            <div className="flex flex-wrap gap-space-sm">
                <Button className={`flex-1 ${sbtn.danger}`} onClick={resolve(take)}>
                    <Ms name="visibility_off" className="text-[18px]" />
                    {take === 'hide' ? 'Hide review' : 'Suspend service'}
                </Button>
                <Button className={`flex-1 ${sbtn.tint}`} onClick={resolve('dismiss')}>
                    <Ms name="check_circle" className="text-[18px]" />
                    Dismiss and keep it
                </Button>
            </div>
        </Panel>
    );
}
