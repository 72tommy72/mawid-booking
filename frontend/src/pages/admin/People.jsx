/** Screens: users, user_detail, two_factor_required_admin_gate_and_reset (the reset), provider_applications. */
import { useState } from 'react';
import { api } from '../../api/client.js';
import { Link, navigate, withQuery } from '../../router.jsx';
import { ago, date, dateTime } from '../../lib/format.js';
import { label, page, reasonField } from '../../lib/admin.js';
import Load from '../../components/Load.jsx';
import { Button } from '../../components/ui.jsx';
import { Field, Form, SubmitButton } from '../../components/form.jsx';
import { formDialog, showDialog, toast } from '../../components/overlays.jsx';
import { Ms } from '../../components/kit.jsx';
import { Crumbs, DataTable, Head, Note, Nothing, PageFooter, panel, Panel, Person, Pill, sbtn, Segments, Tile, Tiles } from '../../components/studio.jsx';

const state = (u) => (u.deletedAt ? ['grey', 'Deleted'] : u.isActive ? ['green', 'Active'] : ['red', 'Deactivated']);
const UserState = ({ user }) => <Pill tone={state(user)[0]}>{state(user)[1]}</Pill>;
const RolePill = ({ role }) => (
    <Pill tone={role === 'ADMIN' ? 'amber' : role === 'PROVIDER' ? 'blue' : 'grey'} dot={false}>
        {label(role)}
    </Pill>
);

export function Users({ query }) {
    const filter = Object.fromEntries(['q', 'role', 'isActive'].map((k) => [k, query.get(k) || undefined]));
    return (
        <>
            <Head crumbs={['Admin', 'Users']} title="Users" subtitle="Accounts, roles and access." />
            <Load quiet load={() => api.get('/admin/stats')}>
                {({ data: s }) => (
                    <Tiles>
                        <Tile icon="group" label="Total users" value={`${s.users.total}`} hint={`${s.users.byRole.CUSTOMER ?? 0} customers`} />
                        <Tile icon="badge" tone="green" label="Providers" value={`${s.users.byRole.PROVIDER ?? 0}`} hint={`${s.users.byRole.ADMIN ?? 0} admins`} />
                        <Tile icon="how_to_reg" tone="grey" label="Applications" value={`${s.pendingProviderApplications}`} hint="Waiting for review" to="/admin/applications" />
                        <Tile icon="person_off" tone="red" label="Inactive" value={`${s.users.inactive}`} hint="Deactivated or closed" />
                    </Tiles>
                )}
            </Load>
            <div className="flex flex-wrap items-center gap-space-sm">
                <form
                    className="flex h-11 w-full max-w-sm items-center gap-space-sm rounded-xl bg-surface-container-lowest px-space-md shadow-sm"
                    role="search"
                    onSubmit={(e) => {
                        e.preventDefault();
                        navigate(withQuery({ q: e.currentTarget.elements.q.value.trim(), page: null }));
                    }}
                >
                    <Ms name="search" className="text-[20px] text-outline" />
                    <input className="w-full bg-transparent font-body-md text-body-md" type="search" name="q" aria-label="Search name or email" placeholder="Search name or email…" defaultValue={filter.q ?? ''} maxLength={100} />
                </form>
                <Segments
                    active={filter.role ?? ''}
                    items={[['', 'All'], ['CUSTOMER', 'Customers'], ['PROVIDER', 'Providers'], ['ADMIN', 'Admins']].map(([v, text]) => [v, text, withQuery({ role: v || null, page: null })])}
                />
                <select className="h-11 rounded-xl bg-surface-container-lowest px-3 font-label-md text-label-md shadow-sm" aria-label="State" value={filter.isActive ?? ''} onChange={(e) => navigate(withQuery({ isActive: e.target.value, page: null }))}>
                    <option value="">All states</option>
                    <option value="true">Active</option>
                    <option value="false">Inactive</option>
                </select>
            </div>
            <Load load={() => api.get('/admin/users', { ...filter, page: page(query), limit: 20 })}>
                {(result) => (
                    <DataTable
                        head={['User', 'Email', 'Role', 'Status', 'Verification', 'Joined', ['Actions', 'text-right']]}
                        rows={result.data.length}
                        empty="No users found"
                        emptyIcon="person_search"
                        footer={<PageFooter meta={result.meta} noun="users" />}
                    >
                        {result.data.map((u) => (
                            <tr key={u.id} className={u.deletedAt ? 'opacity-60' : ''}>
                                <td>
                                    <Person name={u.name} image={u.avatar} to={`/admin/users/${u.id}`} />
                                </td>
                                <td className="whitespace-nowrap md:whitespace-normal md:break-all">{u.email}</td>
                                <td>
                                    <RolePill role={u.role} />
                                </td>
                                <td>
                                    <UserState user={u} />
                                </td>
                                <td className="whitespace-nowrap font-body-sm text-body-sm">
                                    <span className="block">{u.emailVerified ? 'Email verified' : 'Email not verified'}</span>
                                    {u.twoFactorEnabled && <span className="block text-primary">Two-factor on</span>}
                                </td>
                                <td className="whitespace-nowrap font-body-sm text-body-sm">{date(u.createdAt)}</td>
                                <td className="text-right">
                                    <Link className={sbtn.icon} to={`/admin/users/${u.id}`} aria-label={`Open ${u.name}`} title="Open">
                                        <Ms name="chevron_right" className="text-[20px]" />
                                    </Link>
                                </td>
                            </tr>
                        ))}
                    </DataTable>
                )}
            </Load>
        </>
    );
}

export function UserDetail({ params, user: me }) {
    const { id } = params;
    return (
        <Load load={() => Promise.all([api.get(`/admin/users/${id}`), api.get('/admin/audit-log', { targetType: 'User', targetId: id, limit: 5 }).then((r) => r.data, () => [])])}>
            {([{ data: u }, trail], reload) => <User key={`${u.role}${u.isActive}${u.twoFactorEnabled}`} user={u} trail={trail} me={me} reload={reload} />}
        </Load>
    );
}

function User({ user: u, trail, me, reload }) {
    const self = u.id === me.id;
    const locked = self || Boolean(u.deletedAt);
    const [role, setRole] = useState(u.role);
    const run = async (dialog) => {
        if (await formDialog(dialog)) {
            toast('Saved');
            await reload();
        }
    };
    return (
        <>
            <Crumbs items={[['Users', '/admin/users'], u.name]} />
            <div className={`user-head card flex flex-wrap items-center justify-between gap-space-md p-space-md ${panel}`}>
                <div>
                    <Person name={u.name} image={u.avatar} sub={u.email} />
                    <div className="flex flex-wrap items-center gap-space-sm pt-space-sm">
                        <RolePill role={u.role} />
                        <UserState user={u} />
                        <Pill tone={u.emailVerified ? 'green' : 'amber'} dot={false}>{u.emailVerified ? 'Email verified' : 'Email not verified'}</Pill>
                    </div>
                </div>
                <dl className="grid grid-cols-[auto_auto] gap-x-space-md gap-y-1 font-body-sm text-body-sm">
                    <dt className="text-on-surface-variant">Phone</dt>
                    <dd dir="ltr">{u.phone ?? '—'}</dd>
                    <dt className="text-on-surface-variant">Time zone</dt>
                    <dd>{u.timezone}</dd>
                    <dt className="text-on-surface-variant">Joined</dt>
                    <dd>{date(u.createdAt)}</dd>
                    <dt className="text-on-surface-variant">Two-factor</dt>
                    <dd>{u.twoFactorEnabled ? 'On' : 'Off'}</dd>
                </dl>
            </div>
            <Tiles>
                <Tile icon="medical_services" label="Active services" value={`${u.stats.activeServices}`} />
                <Tile icon="event" label="Upcoming as provider" value={`${u.stats.upcomingBookingsAsProvider}`} hint="Open bookings" to={`/admin/bookings?providerId=${u.id}`} />
                <Tile icon="person" tone="grey" label="Upcoming as customer" value={`${u.stats.upcomingBookingsAsCustomer}`} hint="Open bookings" to={`/admin/bookings?customerId=${u.id}`} />
                <Tile icon="devices" tone="grey" label="Active sessions" value={`${u.stats.activeSessions}`} />
            </Tiles>
            <div className="grid grid-cols-1 items-start gap-space-lg xl:grid-cols-[minmax(0,1fr)_360px]">
                <div className="flex min-w-0 flex-col gap-space-lg">
                    {self && <Note tone="amber" icon="lock" title="This is your account">You can't change your own role or deactivate yourself. Another administrator has to.</Note>}
                    {u.deletedAt && <Note tone="red" icon="delete_forever" title="Deleted account">Deleted by its owner on {date(u.deletedAt)}. It can't be reactivated.</Note>}
                    {!locked && (
                        <>
                            <Panel title="Role" icon="admin_panel_settings" subtitle={`Current role: ${label(u.role).toLowerCase()}`}>
                                <Form
                                    className="role flex flex-col gap-space-md"
                                    onSubmit={async (v) => {
                                        await api.patch(`/admin/users/${u.id}`, { role: v.role, reason: v.reason || undefined });
                                        toast('Saved');
                                        await reload();
                                    }}
                                >
                                    <Field name="role" label="New role" type="select" value={u.role} options={['CUSTOMER', 'PROVIDER', 'ADMIN'].map((r) => [r, label(r)])} onChange={(e) => setRole(e.target.value)} />
                                    <Field name="reason" label="Reason (optional, kept in the audit log)" type="textarea" minLength={3} maxLength={500} />
                                    <div className="flex justify-end">
                                        <SubmitButton className={`${sbtn.primary} ${role === u.role ? 'pointer-events-none opacity-50' : ''}`}>Change role</SubmitButton>
                                    </div>
                                </Form>
                            </Panel>
                            <Panel title="Account access" icon={u.isActive ? 'person_off' : 'person_check'}>
                                <div className="flex flex-wrap items-center justify-between gap-space-md rounded-xl bg-surface-container-low p-space-md">
                                    <div>
                                        <p className="font-label-md text-label-md font-bold">{u.isActive ? `Deactivate ${u.name}` : `Activate ${u.name}`}</p>
                                        <p className="font-body-sm text-body-sm text-on-surface-variant">{u.isActive ? 'Signs them out everywhere and blocks sign-in.' : 'Lets them sign in again.'}</p>
                                    </div>
                                    <Button
                                        className={u.isActive ? sbtn.danger : sbtn.primary}
                                        onClick={() =>
                                            run({
                                                icon: u.isActive ? 'person_off' : 'person_check',
                                                title: u.isActive ? `Deactivate ${u.name}?` : `Activate ${u.name}?`,
                                                text: u.isActive ? 'They are signed out everywhere.' : '',
                                                danger: u.isActive,
                                                confirm: 'Confirm',
                                                fields: [reasonField('reason', 'Reason (optional)', false)],
                                                submit: (v) => api.patch(`/admin/users/${u.id}`, { isActive: !u.isActive, reason: v.reason || undefined }),
                                            })
                                        }
                                    >
                                        {u.isActive ? 'Deactivate' : 'Activate'}
                                    </Button>
                                </div>
                            </Panel>
                            {u.twoFactorEnabled && (
                                <Panel title="Security" icon="verified_user">
                                    <div className="flex flex-wrap items-center justify-between gap-space-md rounded-xl bg-surface-container-low p-space-md">
                                        <p className="font-body-sm text-body-sm">Use this only when they lost their phone and their recovery codes.</p>
                                        <Button
                                            className={sbtn.dangerSoft}
                                            onClick={() =>
                                                run({
                                                    icon: 'gpp_maybe',
                                                    title: 'Reset two-factor authentication?',
                                                    text: u.email,
                                                    danger: true,
                                                    confirm: 'Reset',
                                                    cancel: 'Cancel',
                                                    note: 'Only after verifying their identity. They will be signed out everywhere.',
                                                    fields: [reasonField('reason', 'Reason'), { name: 'checked', label: "I have verified this person's identity", type: 'checkbox', required: true }],
                                                    submit: (v) => api.post(`/admin/users/${u.id}/reset-2fa`, { reason: v.reason }),
                                                })
                                            }
                                        >
                                            Reset two-factor
                                        </Button>
                                    </div>
                                </Panel>
                            )}
                        </>
                    )}
                </div>
                <Panel title="Recent audit trail" icon="history" action={<Link className="font-label-md text-label-md text-primary" to={`/admin/audit?targetType=User&targetId=${u.id}`}>Full log</Link>}>
                    {trail.length ? (
                        <ul className="flex flex-col gap-space-sm">
                            {trail.map((e) => (
                                <li key={e.id} className="rounded-lg bg-surface-container-low p-space-sm">
                                    <p className="font-label-md text-label-md font-semibold">{e.action}</p>
                                    <p className="font-body-sm text-body-sm text-on-surface-variant">
                                        {e.actor?.name ?? 'System'} · {dateTime(e.createdAt)}
                                    </p>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <Nothing icon="history" title="No admin actions yet" />
                    )}
                </Panel>
            </div>
        </>
    );
}

const APPLICATIONS = '/admin/provider-applications';
const TONE = { PENDING: 'amber', APPROVED: 'green', REJECTED: 'red' };

export function Applications({ query }) {
    const status = ['APPROVED', 'REJECTED'].includes(query.get('status')) ? query.get('status') : 'PENDING';
    return (
        <>
            <Head crumbs={['Admin', 'Provider applications']} title="Provider applications" subtitle="Review people who asked to offer services." />
            <Load load={() => Promise.all([api.get(APPLICATIONS, { status, page: page(query), limit: 20 }), ...['PENDING', 'APPROVED', 'REJECTED'].map((s) => api.get(APPLICATIONS, { status: s, limit: 1 }).then((r) => r.meta.total, () => undefined))])}>
                {([result, ...totals], reload) => {
                    const review = async (a) => {
                        if (await showDialog((close) => <Review application={a} close={close} />, { className: 'drawer' })) await reload();
                    };
                    return (
                        <>
                            <Segments active={status} items={['PENDING', 'APPROVED', 'REJECTED'].map((s, i) => [s, label(s), `/admin/applications?status=${s}`, totals[i]])} />
                            <DataTable
                                head={['Applicant', 'Business name', 'Time zone', 'Applied', 'Status', ['', 'text-right']]}
                                rows={result.data.length}
                                empty={`No ${label(status).toLowerCase()} applications`}
                                emptyIcon="how_to_reg"
                                footer={<PageFooter meta={result.meta} noun="applications" />}
                            >
                                {result.data.map((a) => (
                                    <tr key={a.id}>
                                        <td>
                                            <Person name={a.applicant.name} sub={a.applicant.email} to={`/admin/users/${a.applicant.id}`} />
                                        </td>
                                        <td className="font-semibold">{a.businessName}</td>
                                        <td className="font-body-sm text-body-sm">{a.timezone}</td>
                                        <td className="whitespace-nowrap font-body-sm text-body-sm">{ago(a.createdAt)}</td>
                                        <td>
                                            <Pill tone={TONE[a.status]}>{label(a.status)}</Pill>
                                        </td>
                                        <td className="text-right">
                                            <button type="button" className={`review ${a.status === 'PENDING' ? sbtn.smallPrimary : sbtn.small}`} onClick={() => review(a)}>
                                                {a.status === 'PENDING' ? 'Review' : 'View'}
                                            </button>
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

function Review({ application: a, close }) {
    const decide = (approve) => async () => {
        const done = await formDialog(
            approve
                ? { icon: 'how_to_reg', title: 'Approve application', text: `${a.applicant.name} becomes a provider.`, confirm: 'Approve', cancel: 'Back', fields: [reasonField('note', 'Note (optional)', false)], submit: (v) => api.post(`${APPLICATIONS}/${a.id}/approve`, { note: v.note || undefined }) }
                : { icon: 'person_cancel', title: 'Reject application', confirm: 'Reject', cancel: 'Back', danger: true, note: 'The applicant sees your reason and can apply again.', fields: [reasonField()], submit: (v) => api.post(`${APPLICATIONS}/${a.id}/reject`, v) },
        );
        if (done) {
            toast('Saved');
            close(true);
        }
    };
    const Detail = ({ name, children }) => (
        <div className="rounded-lg bg-surface-container-low p-space-sm">
            <dt className="font-body-sm text-body-sm text-on-surface-variant">{name}</dt>
            <dd className="break-words font-label-md text-label-md font-semibold">{children}</dd>
        </div>
    );
    return (
        <div className="application flex min-h-full flex-col">
            <div className="flex items-start justify-between gap-space-sm bg-surface-container-low p-space-md">
                <div>
                    <h2 className="flex flex-wrap items-center gap-space-sm font-title-md text-title-md">
                        Review application <Pill tone={TONE[a.status]}>{label(a.status)}</Pill>
                    </h2>
                    <p className="font-body-sm text-body-sm text-on-surface-variant">Submitted {dateTime(a.createdAt)}</p>
                </div>
                <button type="button" aria-label="Close" className={`${sbtn.icon} bg-surface-container`} onClick={() => close()}>
                    <Ms name="close" className="text-[20px]" />
                </button>
            </div>
            <div className="flex flex-1 flex-col gap-space-md p-space-md">
                <Person name={a.applicant.name} sub={a.applicant.email} />
                <dl className="grid grid-cols-2 gap-space-sm">
                    <Detail name="Business name">{a.businessName}</Detail>
                    <Detail name="Time zone">{a.timezone}</Detail>
                    <Detail name="Phone">{a.applicant.phone ?? '—'}</Detail>
                    <Detail name="Member since">{date(a.applicant.memberSince)}</Detail>
                    <Detail name="Account">{a.applicant.isActive ? 'Active' : 'Inactive'}</Detail>
                    {a.reviewedBy && <Detail name="Decided by">{a.reviewedBy.name}</Detail>}
                </dl>
                {a.message && (
                    <Note icon="format_quote" title="About their work">
                        <p dir="auto">{a.message}</p>
                    </Note>
                )}
                {a.decisionReason && (
                    <Note tone={a.status === 'REJECTED' ? 'red' : 'green'} icon="gavel" title="Decision note">
                        {a.decisionReason}
                    </Note>
                )}
            </div>
            {a.status === 'PENDING' && (
                <div className="sticky bottom-0 grid grid-cols-2 gap-space-sm bg-surface-container-lowest p-space-md">
                    <button type="button" className={`${sbtn.dangerSoft} !h-11`} onClick={decide(false)}>
                        Reject
                    </button>
                    <button type="button" className={`${sbtn.primary} !h-11`} onClick={decide(true)}>
                        Approve
                    </button>
                </div>
            )}
        </div>
    );
}
