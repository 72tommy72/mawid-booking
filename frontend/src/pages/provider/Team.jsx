/** Screens: team, staff_member, move_to_a_colleague_deactivate. */
import { useState } from 'react';
import { api } from '../../api/client.js';
import { Link, navigate, withQuery } from '../../router.jsx';
import { money, WEEKDAYS, weekdayName } from '../../lib/format.js';
import { myServices } from '../../lib/services.js';
import Load from '../../components/Load.jsx';
import { HoursEditor, TimeOffSection } from '../../components/availability.jsx';
import { Button } from '../../components/ui.jsx';
import { Field, Form, SubmitButton } from '../../components/form.jsx';
import { confirmDialog, formDialog, toast } from '../../components/overlays.jsx';
import { blockedDialog, upcomingOf } from '../../components/staffDialogs.jsx';
import { Ms } from '../../components/kit.jsx';
import { Crumbs, DataTable, Head, Note, panel, Panel, Person, Pill, sbtn, Segments, Tile, Tiles } from '../../components/studio.jsx';

const ServiceChecks = ({ services, selected, onToggle }) => (
    <fieldset className="flex flex-col gap-space-sm">
        <legend className="pb-space-xs font-label-md text-label-md font-semibold">Services they perform</legend>
        {services.map((s) => (
            <label className="check flex cursor-pointer items-center gap-space-sm rounded-xl bg-surface-container-low p-space-sm has-checked:bg-primary-fixed/60" key={s.id}>
                <input type="checkbox" className="h-5 w-5 accent-primary" defaultChecked={selected.includes(s.id)} onChange={(e) => onToggle(s.id, e.target.checked)} />
                <span className="flex-1">
                    <span className="block font-label-md text-label-md font-semibold">{s.name}</span>
                    <span className="block font-body-sm text-body-sm text-on-surface-variant">{s.durationMin} min</span>
                </span>
                <span className="font-label-md text-label-md">{money(s.price, s.currency)}</span>
            </label>
        ))}
        {!services.length && <p className="font-body-sm text-body-sm text-on-surface-variant">Create a service first.</p>}
    </fieldset>
);
const item = 'flex items-center gap-2 rounded-lg px-3 py-2 font-label-md text-label-md hover:bg-surface-container-low';
const toggled = (list, id, on) => (on ? [...list, id] : list.filter((x) => x !== id));

/** "Sun–Thu 11:00–17:00" and the weekly total. */
function summary(hours) {
    if (!hours?.length) return null;
    const days = [...new Set(hours.map((h) => h.weekday))].sort((a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b));
    const minutes = (x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3));
    const total = hours.reduce((n, h) => n + minutes(h.end) - minutes(h.start), 0) / 60;
    const starts = hours.map((h) => h.start).sort();
    const ends = hours.map((h) => h.end).sort();
    const short = (d) => weekdayName(d).slice(0, 3);
    return { days: days.length > 1 ? `${short(days[0])}–${short(days.at(-1))} (${days.length})` : short(days[0]), range: `${starts[0]}–${ends.at(-1)}`, total: `${Math.round(total * 10) / 10} h / week` };
}

function addMember(services) {
    let selected = [];
    let created;
    return formDialog({
        icon: 'person_add',
        title: 'Add a team member',
        confirm: 'Add person',
        fields: [
            { name: 'name', label: 'Name', required: true, minLength: 2, maxLength: 100 },
            { name: 'title', label: 'Title', maxLength: 100 },
            { name: 'bio', label: 'About', type: 'textarea', maxLength: 1000 },
        ],
        children: <ServiceChecks services={services} selected={[]} onToggle={(id, on) => (selected = toggled(selected, id, on))} />,
        submit: async (v) => {
            // the checkboxes have no name: they are collected in `selected`
            created = (await api.post('/providers/me/staff', { name: v.name, title: v.title || undefined, bio: v.bio || undefined, serviceIds: selected })).data;
        },
    }).then((done) => done && created);
}

async function loadTeam() {
    const now = new Date();
    const week = new Date(now.getTime() + 7 * 86400000);
    const [{ data: staff }, services, upcoming] = await Promise.all([
        api.get('/providers/me/staff'),
        myServices(),
        api.get('/bookings', { as: 'provider', from: now.toISOString(), to: week.toISOString(), limit: 100, order: 'asc' }).then((r) => r.data, () => []),
    ]);
    const hours = Object.fromEntries(await Promise.all(staff.map((m) => api.get(`/providers/me/staff/${m.id}/working-hours`).then((r) => [m.id, r.data.hours], () => [m.id, null]))));
    return { staff, services, hours, upcoming: upcoming.filter((b) => ['AWAITING_PAYMENT', 'PENDING', 'CONFIRMED'].includes(b.status)) };
}

export function Team({ query, user }) {
    const show = query.get('show') || 'all';
    const [search, setSearch] = useState('');
    return (
        <Load load={loadTeam}>
            {({ staff, services, hours, upcoming }, reload) => {
                const active = staff.filter((m) => m.isActive);
                const visible = staff
                    .filter((m) => (show === 'active' ? m.isActive : show === 'inactive' ? !m.isActive : true))
                    .filter((m) => `${m.name} ${m.title ?? ''} ${m.services.map((s) => s.name).join(' ')}`.toLowerCase().includes(search.trim().toLowerCase()));
                return (
                    <>
                        <Head crumbs={['Workspace', 'Team']} title="Team" subtitle="Customers can choose a person or take whoever is free.">
                            <Button
                                className={`${sbtn.primary} !h-12`}
                                onClick={async () => {
                                    const created = await addMember(services);
                                    if (created) navigate(`/provider/team/${created.id}`);
                                }}
                            >
                                <Ms name="person_add" className="text-[20px]" />
                                Add staff member
                            </Button>
                        </Head>
                        <Note icon="info" title="How bookings are assigned">
                            Services with staff are booked with one of them. Services without staff stay on your own calendar.
                        </Note>
                        <Tiles>
                            <Tile icon="group" label="Total staff" value={`${staff.length}`} hint="In your team" />
                            <Tile icon="badge" tone="green" label="Active" value={`${active.length}`} hint={active.map((m) => m.name.split(' ')[0]).join(', ') || 'Nobody'} />
                            <Tile icon="medical_services" tone="grey" label="Assigned services" value={`${new Set(active.flatMap((m) => m.services.map((s) => s.id))).size}`} hint="Covered by the team" />
                            <Tile icon="calendar_month" label="Next 7 days" value={`${upcoming.filter((b) => b.staff).length}`} hint="Bookings with staff" />
                        </Tiles>
                        <div className="flex flex-wrap items-center gap-space-sm">
                            <label className="flex h-11 w-full max-w-sm items-center gap-space-sm rounded-xl bg-surface-container-lowest px-space-md shadow-sm">
                                <Ms name="search" className="text-[20px] text-outline" />
                                <input className="w-full bg-transparent font-body-md text-body-md" type="search" placeholder="Search by name, title or service…" aria-label="Search staff" value={search} onChange={(e) => setSearch(e.target.value)} />
                            </label>
                            <Segments
                                active={show}
                                items={[
                                    ['all', 'All', withQuery({ show: null }), staff.length],
                                    ['active', 'Active', withQuery({ show: 'active' }), active.length],
                                    ['inactive', 'Inactive', withQuery({ show: 'inactive' }), staff.length - active.length],
                                ]}
                            />
                        </div>
                        <DataTable
                            head={['Staff member', 'Title', 'Assigned services', 'Hours', 'Next 7 days', 'Status', ['Actions', 'text-right']]}
                            rows={visible.length}
                            empty={staff.length ? 'Nobody matches' : 'No team yet'}
                            emptyIcon="group"
                            footer={<span>Showing {visible.length} of {staff.length} staff members</span>}
                        >
                            {visible.map((m) => {
                                const h = summary(hours[m.id]);
                                const here = `/provider/team/${m.id}`;
                                return (
                                    <tr key={m.id} className={m.isActive ? '' : 'opacity-60'}>
                                        <td>
                                            <Person name={m.name} to={here} />
                                        </td>
                                        <td>{m.title || '—'}</td>
                                        <td>
                                            <div className="flex max-w-[220px] flex-wrap gap-1">
                                                {m.services.map((s) => (
                                                    <span key={s.id} className="rounded-md bg-surface-container px-2 py-0.5 font-body-sm text-body-sm">{s.name}</span>
                                                ))}
                                                {!m.services.length && <span className="text-outline">None</span>}
                                            </div>
                                        </td>
                                        <td className="whitespace-nowrap">
                                            {h ? (
                                                <>
                                                    <span className="block">{h.days} · {h.range}</span>
                                                    <span className="block font-body-sm text-body-sm text-on-surface-variant">{h.total}</span>
                                                </>
                                            ) : (
                                                <span className="text-outline">Not set</span>
                                            )}
                                        </td>
                                        <td>
                                            <Pill tone="blue" dot={false}>{upcoming.filter((b) => b.staff?.id === m.id).length} upcoming</Pill>
                                        </td>
                                        <td>
                                            <Pill tone={m.isActive ? 'green' : 'grey'}>{m.isActive ? 'Active' : 'Inactive'}</Pill>
                                        </td>
                                        <td>
                                            <details className="row-menu flex flex-col items-end" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && (e.currentTarget.open = false)}>
                                                <summary className={`${sbtn.icon} cursor-pointer list-none [&::-webkit-details-marker]:hidden`} aria-label={`Actions for ${m.name}`}>
                                                    <Ms name="more_vert" className="text-[20px]" />
                                                </summary>
                                                {/* in the flow, so the scrolling table never clips it */}
                                                <div className="mt-1 flex w-44 flex-col rounded-xl bg-surface-container-lowest p-1 text-start shadow-lg ring-1 ring-surface-container-high">
                                                    {[
                                                        ['edit', 'Edit profile', here],
                                                        ['schedule', 'Manage hours', `${here}?tab=hours`],
                                                        ['event_busy', 'Book time off', `${here}?tab=time-off`],
                                                    ].map(([icon, label, href]) => (
                                                        <Link key={label} className={item} to={href}>
                                                            <Ms name={icon} className="text-[18px]" />
                                                            {label}
                                                        </Link>
                                                    ))}
                                                    <ActiveButton member={m} staff={staff} user={user} reload={reload} />
                                                </div>
                                            </details>
                                        </td>
                                    </tr>
                                );
                            })}
                        </DataTable>
                    </>
                );
            }}
        </Load>
    );
}

/** Turns someone on or off; refused changes open the list of bookings in the way. */
async function setActive(member, isActive, staff, user) {
    try {
        await api.patch(`/providers/me/staff/${member.id}`, { isActive });
        toast('Saved');
        return true;
    } catch (e) {
        if (e.code !== 'STAFF_HAS_UPCOMING_BOOKINGS') throw e;
        await blockedDialog(member, staff, user);
        return false;
    }
}

const ActiveButton = ({ member, staff, user, reload }) => (
    <Button
        className={`${item} ${member.isActive ? '!text-error' : '!text-tertiary'}`}
        onClick={async () => {
            await setActive(member, !member.isActive, staff, user);
            await reload();
        }}
    >
        <Ms name={member.isActive ? 'person_off' : 'person_check'} className="text-[18px]" />
        {member.isActive ? 'Deactivate' : 'Activate'}
    </Button>
);

export function StaffMember({ params, query, user }) {
    const { id } = params;
    const base = `/providers/me/staff/${id}`;
    const tab = ['hours', 'time-off'].includes(query.get('tab')) ? query.get('tab') : 'profile';
    return (
        <Load
            load={async () => {
                const [{ data: staff }, services, { data: hours }, { data: timeOff }, upcoming] = await Promise.all([
                    api.get('/providers/me/staff'), myServices(), api.get(`${base}/working-hours`), api.get(`${base}/time-off`), upcomingOf(id).catch(() => []),
                ]);
                const member = staff.find((m) => m.id === id);
                if (!member) throw { status: 404, code: 'NOT_FOUND' };
                return { staff, member, services, hours, timeOff, upcoming };
            }}
        >
            {({ staff, member, services, hours, timeOff, upcoming }, reload) => {
                const here = `/provider/team/${id}`;
                const weekly = summary(hours.hours);
                return (
                    <>
                        <Crumbs items={[['Team', '/provider/team'], member.name]} />
                        <div className={`flex flex-wrap items-center justify-between gap-space-md p-space-md ${panel}`}>
                            <div className="flex items-center gap-space-md">
                                <span className="flex h-14 w-14 items-center justify-center rounded-xl bg-primary-fixed font-headline-sm text-headline-sm font-bold text-primary">{member.name.slice(0, 1)}</span>
                                <div>
                                    <h1 className="flex flex-wrap items-center gap-space-sm font-headline-md text-headline-md">
                                        {member.name}
                                        <Pill tone={member.isActive ? 'green' : 'grey'}>{member.isActive ? 'Active' : 'Inactive'}</Pill>
                                    </h1>
                                    <p className="font-body-sm text-body-sm text-on-surface-variant">{[member.title, `${upcoming.length} upcoming bookings`].filter(Boolean).join(' • ')}</p>
                                </div>
                            </div>
                            <label className="flex cursor-pointer items-center gap-space-sm rounded-xl bg-surface-container-low px-space-md py-space-sm font-label-md text-label-md">
                                Takes bookings
                                <input
                                    className="switch"
                                    type="checkbox"
                                    role="switch"
                                    aria-label="Takes bookings"
                                    checked={member.isActive}
                                    onChange={async (e) => {
                                        try {
                                            await setActive(member, e.target.checked, staff, user);
                                        } finally {
                                            await reload();
                                        }
                                    }}
                                />
                            </label>
                        </div>
                        <Segments
                            active={tab}
                            items={[
                                ['profile', 'Profile and services', here, member.services.length],
                                ['hours', 'Working hours', `${here}?tab=hours`, weekly?.total.split(' /')[0]],
                                ['time-off', 'Time off', `${here}?tab=time-off`, timeOff.length],
                            ]}
                        />
                        {tab === 'profile' && <MemberProfile key={member.id} member={member} staff={staff} services={services} base={base} reload={reload} user={user} />}
                        {tab === 'hours' && <HoursEditor hours={hours.hours} onSave={(list) => api.put(`${base}/working-hours`, { hours: list })} />}
                        {tab === 'time-off' && <TimeOffSection items={timeOff} base={`${base}/time-off`} timezone={user.timezone} reload={reload} />}
                    </>
                );
            }}
        </Load>
    );
}

function MemberProfile({ member: m, staff, services, base, reload, user }) {
    const [selected, setSelected] = useState(() => m.services.map((s) => s.id));
    /** The person still has bookings: list them so they can be moved to a colleague. */
    const explain = async (e) => {
        if (e.code !== 'STAFF_HAS_UPCOMING_BOOKINGS') throw e;
        await blockedDialog(m, staff, user);
        return false;
    };
    return (
        <div className="grid grid-cols-1 items-start gap-space-lg xl:grid-cols-[minmax(0,1fr)_380px]">
            <Panel title="Profile" icon="badge">
                <Form
                    className="profile flex flex-col gap-space-md"
                    onSubmit={async (v) => {
                        await api.patch(base, { name: v.name, title: v.title || null, bio: v.bio || null });
                        toast('Saved');
                        await reload();
                    }}
                >
                    <Field name="name" label="Name" value={m.name} required minLength={2} />
                    <Field name="title" label="Title" value={m.title} maxLength={100} />
                    <Field name="bio" label="About" type="textarea" value={m.bio} maxLength={1000} />
                    <div className="flex flex-wrap items-center justify-between gap-space-sm">
                        <Button
                            className={sbtn.dangerSoft}
                            onClick={async () => {
                                if (!(await confirmDialog({ icon: 'person_remove', title: `Remove ${m.name}?`, confirm: 'Remove', danger: true }))) return;
                                const removed = await api.del(base).then(() => true, explain);
                                if (removed) navigate('/provider/team');
                            }}
                        >
                            Remove from the team
                        </Button>
                        <SubmitButton className={sbtn.primary}>Save changes</SubmitButton>
                    </div>
                </Form>
            </Panel>
            <Panel title="Assigned services" icon="medical_services" subtitle={`${selected.length} of ${services.length} selected`}>
                <Form
                    className="services flex flex-col gap-space-md"
                    onSubmit={async () => {
                        const saved = await api.put(`${base}/services`, { serviceIds: selected }).then(() => true, explain);
                        if (saved) toast('Saved');
                        await reload();
                    }}
                >
                    <ServiceChecks services={services} selected={selected} onToggle={(id, on) => setSelected((list) => toggled(list, id, on))} />
                    <SubmitButton className={sbtn.primary}>Save services</SubmitButton>
                </Form>
            </Panel>
        </div>
    );
}
