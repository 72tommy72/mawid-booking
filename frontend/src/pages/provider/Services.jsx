/** Screens: my_services, create_edit_service, service_photos. */
import { useState } from 'react';
import { api } from '../../api/client.js';
import { Link, navigate, withQuery } from '../../router.jsx';
import { categoryName } from '../../lib/i18n.js';
import { duration, money } from '../../lib/format.js';
import { imageForm } from '../../lib/browser.js';
import { myServices } from '../../lib/services.js';
import Load from '../../components/Load.jsx';
import { Button, FileButton } from '../../components/ui.jsx';
import { Field, Form, SubmitButton } from '../../components/form.jsx';
import { confirmDialog, toast } from '../../components/overlays.jsx';
import { Img, Ms } from '../../components/kit.jsx';
import { DataTable, Head, Note, panel, Panel, Pill, sbtn, Segments, Tile, Tiles } from '../../components/studio.jsx';

const state = (s) => (s.suspended ? ['red', 'Suspended'] : s.isActive ? ['green', 'Active'] : ['grey', 'Archived']);

export function Services({ query }) {
    const show = query.get('show') || 'all';
    const [search, setSearch] = useState('');
    return (
        <Load load={() => myServices(true)}>
            {(list, reload) => {
                const active = list.filter((s) => s.isActive && !s.suspended);
                const rated = list.filter((s) => s.rating?.count);
                const score = rated.length ? rated.reduce((n, s) => n + s.rating.average * s.rating.count, 0) / rated.reduce((n, s) => n + s.rating.count, 0) : null;
                const visible = list
                    .filter((s) => (show === 'active' ? s.isActive && !s.suspended : show === 'archived' ? !s.isActive || s.suspended : true))
                    .filter((s) => `${s.name} ${s.category?.name.en ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()));
                return (
                    <>
                        <Head crumbs={['Catalog', 'Offerings']} title="Services" subtitle="What you offer: durations, prices and confirmation rules.">
                            <Link className={`${sbtn.primary} !h-12`} to="/provider/services/new">
                                <Ms name="add_circle" className="text-[20px]" />
                                New service
                            </Link>
                        </Head>
                        <Tiles>
                            <Tile icon="medical_services" label="Catalog size" value={`${list.length}`} hint={`${active.length} bookable`} />
                            <Tile icon="verified" tone="green" label="Average score" value={score ? `${score.toFixed(1)} ★` : '—'} hint="Across your reviews" />
                            <Tile icon="avg_time" tone="grey" label="Average buffer" value={list.length ? duration(Math.round(list.reduce((n, s) => n + s.bufferMin, 0) / list.length)) : '—'} hint="Between appointments" />
                        </Tiles>
                        <div className="flex flex-col gap-space-sm">
                            <label className="flex h-12 max-w-xl items-center gap-space-sm rounded-xl bg-surface-container-lowest px-space-md shadow-sm">
                                <Ms name="search" className="text-[20px] text-outline" />
                                <input className="w-full bg-transparent font-body-md text-body-md" type="search" placeholder="Search services by name or category…" aria-label="Search services" value={search} onChange={(e) => setSearch(e.target.value)} />
                            </label>
                            <Segments
                                active={show}
                                items={[
                                    ['all', 'All', withQuery({ show: null }), list.length],
                                    ['active', 'Active', withQuery({ show: 'active' }), active.length],
                                    ['archived', 'Archived', withQuery({ show: 'archived' }), list.length - active.length],
                                ]}
                            />
                        </div>
                        <DataTable
                            head={['Service', 'Duration & buffer', 'Price', 'Booking policy', 'State', ['Actions', 'text-right']]}
                            rows={visible.length}
                            empty={list.length ? 'No services match' : 'No services yet'}
                            emptyIcon="medical_services"
                            footer={<span>Showing {visible.length} of {list.length} services</span>}
                        >
                            {visible.map((s) => (
                                <tr key={s.id} className={s.isActive ? '' : 'opacity-60'}>
                                    <td>
                                        <div className="flex items-center gap-space-md">
                                            <Img src={s.images[0]?.thumbUrl} icon="image" className="h-14 w-14 shrink-0 rounded-lg" />
                                            <div className="min-w-[160px]">
                                                <Link className="font-title-md text-title-md text-on-surface hover:text-primary" to={`/provider/services/${s.id}`}>
                                                    {s.name}
                                                </Link>
                                                <div className="font-body-sm text-body-sm text-on-surface-variant">{s.category?.name.en ?? 'No category'}</div>
                                            </div>
                                        </div>
                                    </td>
                                    <td className="whitespace-nowrap">
                                        <span className="flex items-center gap-2">
                                            <Ms name="schedule" className="text-[18px]" />
                                            <strong>{duration(s.durationMin)}</strong>
                                            {s.bufferMin > 0 && <span className="rounded-full bg-surface-container px-2.5 py-0.5 font-body-sm text-body-sm">+{s.bufferMin} min buffer</span>}
                                        </span>
                                    </td>
                                    <td className="whitespace-nowrap font-title-md text-title-md">{money(s.price, s.currency)}</td>
                                    <td>
                                        <div className="flex flex-col items-start gap-1">
                                            {s.autoConfirm ? <Pill tone="green">Instant booking</Pill> : <Pill tone="amber">Manual review</Pill>}
                                            <Pill tone={s.requiresPrepayment ? 'blue' : 'grey'} dot={false}>{s.requiresPrepayment ? 'Pays when booking' : 'Pays at the visit'}</Pill>
                                        </div>
                                    </td>
                                    <td>
                                        <Pill tone={state(s)[0]}>{state(s)[1]}</Pill>
                                    </td>
                                    <td>
                                        <div className="flex justify-end gap-1">
                                            <Link className={sbtn.small} to={`/provider/services/${s.id}`}>
                                                Edit
                                            </Link>
                                            {s.isActive && (
                                                <Button
                                                    className={`${sbtn.icon} !text-error`}
                                                    aria-label="Archive"
                                                    title="Archive"
                                                    onClick={async () => {
                                                        const done = await confirmDialog({
                                                            icon: 'archive',
                                                            title: 'Archive this service?',
                                                            text: 'Customers can no longer book it. Existing bookings stay.',
                                                            submit: () => api.del(`/services/${s.id}`),
                                                        });
                                                        if (done) await reload();
                                                    }}
                                                >
                                                    <Ms name="archive" className="text-[18px]" />
                                                </Button>
                                            )}
                                            {!s.isActive && !s.suspended && (
                                                <Button
                                                    className={sbtn.small}
                                                    onClick={async () => {
                                                        await api.patch(`/services/${s.id}`, { isActive: true });
                                                        await reload();
                                                    }}
                                                >
                                                    Restore
                                                </Button>
                                            )}
                                        </div>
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

const NEW_SERVICE = { name: '', description: '', durationMin: 30, bufferMin: 0, price: 0, currency: 'EGP', cancellationCutoffHours: 24, autoConfirm: false, requiresPrepayment: false, images: [] };

export function ServiceForm({ params, user }) {
    const { id } = params;
    const isNew = id === 'new';
    return (
        <Load
            load={async () => {
                const [{ data: categories }, list, provider] = await Promise.all([
                    api.get('/categories'),
                    isNew ? [] : myServices(true),
                    api.get(`/providers/${user.id}`).then((r) => r.data, () => null),
                ]);
                const service = isNew ? NEW_SERVICE : list.find((s) => s.id === id);
                if (!service) throw { status: 404, code: 'NOT_FOUND' };
                return { categories, service, provider };
            }}
        >
            {(data, reload) => <Editor {...data} id={id} isNew={isNew} reload={reload} user={user} />}
        </Load>
    );
}

const Section = ({ icon, title, subtitle, step, children }) => (
    <section className={`card overflow-hidden ${panel}`}>
        <div className="flex items-center justify-between gap-space-sm bg-surface-container-low px-space-md py-space-sm">
            <div className="flex items-center gap-space-sm">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-fixed text-primary">
                    <Ms name={icon} className="text-[20px]" />
                </span>
                <div>
                    <h2 className="font-title-md text-title-md">{title}</h2>
                    <p className="font-body-sm text-body-sm text-on-surface-variant">{subtitle}</p>
                </div>
            </div>
            <span className="rounded-full bg-surface-container px-3 py-1 font-body-sm text-body-sm">Step {step} of 3</span>
        </div>
        <div className="flex flex-col gap-space-md p-space-md">{children}</div>
    </section>
);

const Toggle = ({ name, title, text, checked, onChange }) => (
    <label className="flex cursor-pointer items-center justify-between gap-space-md rounded-xl bg-surface-container-low p-space-md">
        <span>
            <span className="block font-label-md text-label-md font-semibold">{title}</span>
            <span className="block font-body-sm text-body-sm text-on-surface-variant">{text}</span>
        </span>
        <input className="switch" type="checkbox" role="switch" name={name} defaultChecked={checked} onChange={onChange} />
    </label>
);

function Editor({ categories, service: s, provider, id, isNew, reload, user }) {
    const options = [['', 'No category'], ...categories.map((c) => [c.id, categoryName(c.name)])];
    if (s.category && !categories.some((c) => c.id === s.category.id)) options.push([s.category.id, categoryName(s.category.name)]);
    // the preview beside the form follows what is typed
    const [draft, setDraft] = useState({ ...s, categoryId: s.category?.id ?? '' });
    const follow = (e) => {
        const { name, type, checked, value } = e.target;
        if (name) setDraft((d) => ({ ...d, [name]: type === 'checkbox' ? checked : value }));
    };
    const save = (
        <>
            <Link className={sbtn.soft} to="/provider/services">
                <Ms name="close" className="text-[18px]" />
                Cancel
            </Link>
            <button type="submit" form="service-form" className={sbtn.primary}>
                <Ms name="save" className="text-[18px]" />
                {isNew ? 'Create service' : 'Save service'}
            </button>
        </>
    );
    return (
        <>
            <Head crumbs={[['Services', '/provider/services'], isNew ? 'New service' : `Edit: ${s.name}`]} title={isNew ? 'New service' : `Edit service: ${s.name}`} badge={!isNew && <Pill tone={state(s)[0]}>{state(s)[1]}</Pill>}>
                {save}
            </Head>
            {s.suspended && <Note tone="red" icon="block">This service was suspended by an administrator.</Note>}
            <div className="grid grid-cols-1 items-start gap-space-lg xl:grid-cols-[minmax(0,1fr)_340px]">
                <div className="flex min-w-0 flex-col gap-space-lg">
                    <div onChange={follow} className="contents">
                        <Form
                            id="service-form"
                            className="flex flex-col gap-space-lg"
                            onSubmit={async (v) => {
                                if (isNew) {
                                    const { data } = await api.post('/services', { ...v, description: v.description || undefined, categoryId: v.categoryId || undefined });
                                    toast('Service created');
                                    navigate(`/provider/services/${data.id}`, { replace: true });
                                } else {
                                    await api.patch(`/services/${id}`, { ...v, description: v.description || null, categoryId: v.categoryId || null });
                                    toast('Saved');
                                    await reload();
                                }
                            }}
                        >
                            <Section icon="assignment" title="General information" subtitle="Name, category and what customers read" step={1}>
                                <Field name="name" label="Service name" value={s.name} required minLength={2} maxLength={120} hint="Shown in search results and on your page." />
                                <Field name="categoryId" label="Category" type="select" options={options} value={s.category?.id} />
                                <Field name="description" label="Description and what's included" type="textarea" value={s.description} maxLength={2000} hint={`${(draft.description ?? '').length} / 2000`} />
                            </Section>
                            <Section icon="schedule" title="Appointment timing" subtitle="Length, the break after it, and cancelling" step={2}>
                                <div className="grid grid-cols-1 gap-space-md md:grid-cols-2">
                                    <Field name="durationMin" label="Duration (minutes)" type="number" value={s.durationMin} min={5} max={480} required hint="The time blocked in your calendar." />
                                    <Field name="bufferMin" label="Buffer after (minutes)" type="number" value={s.bufferMin} min={0} max={240} required hint="Time to get ready before the next booking." />
                                    <Field name="cancellationCutoffHours" label="Free cancellation until (hours before)" type="number" value={s.cancellationCutoffHours} min={0} max={720} required hint="After this, customers can't cancel or move it." />
                                </div>
                            </Section>
                            <Section icon="payments" title="Pricing & booking policy" subtitle="Fee and how bookings are accepted" step={3}>
                                <div className="grid grid-cols-1 gap-space-md md:grid-cols-[minmax(0,1fr)_120px]">
                                    <Field name="price" label="Service fee" type="number" value={s.price} min={0} step={0.01} required />
                                    <Field name="currency" label="Currency" value={s.currency} pattern="[A-Z]{3}" maxLength={3} required />
                                </div>
                                <Toggle name="autoConfirm" title="Confirm bookings automatically" text="When off, you approve or decline each request." checked={s.autoConfirm} />
                                <Toggle name="requiresPrepayment" title="Customers pay when booking" text="Their time is held while they pay online." checked={s.requiresPrepayment} />
                            </Section>
                        </Form>
                    </div>
                    {isNew ? <Note icon="photo_library">Create the service first, then add its photos here.</Note> : <Photos service={s} reload={reload} />}
                    <div className={`flex flex-wrap items-center justify-end gap-space-sm p-space-md ${panel}`}>{save}</div>
                </div>
                <Preview draft={draft} service={s} provider={provider} user={user} categories={categories} />
            </div>
        </>
    );
}

function Preview({ draft: d, service: s, provider, user, categories }) {
    const category = categories.find((c) => c.id === d.categoryId);
    const price = Number(d.price) || 0;
    const money_ = /^[A-Z]{3}$/.test(d.currency) ? money(price, d.currency) : price;
    return (
        <aside className="preview sticky top-20 hidden flex-col gap-space-sm xl:flex">
            <div className="flex items-center gap-2 rounded-xl bg-surface-container px-space-md py-2 font-label-md text-label-md">
                <Ms name="visibility" className="text-[18px] text-primary" />
                What customers see
            </div>
            <div className={`flex flex-col gap-space-sm p-space-sm ${panel}`}>
                <div className="relative">
                    <Img src={s.images[0]?.url} icon="image" className="aspect-[16/10] w-full rounded-xl" />
                    {category && <span className="absolute bottom-2 left-2 rounded-full bg-primary px-2.5 py-0.5 font-label-sm text-label-sm text-on-primary">{categoryName(category.name)}</span>}
                </div>
                <h3 className="font-headline-sm text-headline-sm">{d.name || 'Service name'}</h3>
                <p className="font-body-sm text-body-sm text-on-surface-variant">{[provider?.businessName ?? user.name, provider?.area].filter(Boolean).join(' • ')}</p>
                <div className="grid grid-cols-2 gap-space-sm font-label-md text-label-md">
                    <span className="flex items-center gap-2 rounded-lg bg-surface-container-low p-2">
                        <Ms name="schedule" className="text-[18px] text-primary" />
                        {duration(Number(d.durationMin) || 0)}
                    </span>
                    <span className="flex items-center gap-2 rounded-lg bg-surface-container-low p-2">
                        <Ms name="payments" className="text-[18px] text-tertiary" />
                        {money_}
                    </span>
                </div>
                <span className="rounded-lg bg-surface-container-low p-2 font-body-sm text-body-sm">{d.requiresPrepayment ? 'Pay when booking' : d.autoConfirm ? 'Instant confirmation' : 'Needs provider approval'}</span>
                <span className="rounded-lg bg-surface-container-low p-2 font-body-sm text-body-sm">Free cancellation until {Number(d.cancellationCutoffHours) || 0} h before</span>
                {d.description && <p dir="auto" className="line-clamp-4 font-body-sm text-body-sm text-on-surface-variant">{d.description}</p>}
            </div>
        </aside>
    );
}

function Photos({ service, reload }) {
    const base = `/services/${service.id}/images`;
    async function move(index, to) {
        const ids = service.images.map((i) => i.id);
        const [moved] = ids.splice(index, 1);
        ids.splice(to, 0, moved);
        await api.put(`${base}/order`, { imageIds: ids });
        await reload();
    }
    const upload = async (file) => {
        await api.post(base, imageForm(file));
        await reload();
    };
    return (
        <Panel className="photos" icon="photo_library" title={`Photos · ${service.images.length} of 8`} subtitle="The first photo is the cover. JPEG, PNG or WebP, up to 5 MB.">
            <div className="grid grid-cols-2 gap-space-md md:grid-cols-4">
                {service.images.map((image, i) => (
                    <figure className="photo-card flex flex-col overflow-hidden rounded-xl bg-surface-container-low" key={image.id}>
                        <div className="relative">
                            <img className="aspect-square w-full object-cover" src={image.thumbUrl} alt={`Photo ${i + 1}`} />
                            {i === 0 && <span className="absolute left-2 top-2 rounded-full bg-primary px-2.5 py-0.5 font-label-sm text-label-sm text-on-primary">Cover</span>}
                        </div>
                        <figcaption className="flex items-center justify-between gap-1 p-1">
                            <span className="flex">
                                <Button className={sbtn.icon} disabled={i === 0} aria-label="Move earlier" title="Move earlier" onClick={() => move(i, i - 1)}>
                                    <Ms name="arrow_back" className="text-[18px]" />
                                </Button>
                                <Button className={sbtn.icon} disabled={i === service.images.length - 1} aria-label="Move later" title="Move later" onClick={() => move(i, i + 1)}>
                                    <Ms name="arrow_forward" className="text-[18px]" />
                                </Button>
                                {i > 0 && (
                                    <Button className={sbtn.icon} aria-label="Make cover" title="Make cover" onClick={() => move(i, 0)}>
                                        <Ms name="star" className="text-[18px]" />
                                    </Button>
                                )}
                            </span>
                            <Button
                                className={`${sbtn.icon} !text-error`}
                                aria-label="Delete"
                                title="Delete"
                                onClick={async () => {
                                    const done = await confirmDialog({ icon: 'delete', danger: true, title: 'Delete this photo?', confirm: 'Delete', submit: () => api.del(`${base}/${image.id}`) });
                                    if (done) await reload();
                                }}
                            >
                                <Ms name="delete" className="text-[18px]" />
                            </Button>
                        </figcaption>
                    </figure>
                ))}
                {service.images.length < 8 && (
                    <FileButton onFile={upload} className="add-photo flex aspect-square cursor-pointer flex-col items-center justify-center gap-2 rounded-xl bg-surface-container text-center hover:bg-surface-container-high">
                        <Ms name="add_photo_alternate" className="text-primary" />
                        <span className="font-label-md text-label-md">Add photo</span>
                        <span className="font-body-sm text-body-sm text-on-surface-variant">Up to 5 MB</span>
                    </FileButton>
                )}
            </div>
        </Panel>
    );
}
