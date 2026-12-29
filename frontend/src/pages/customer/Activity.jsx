/** Screens: notifications, favorites, waiting_list, report_status_outcomes, become_a_provider, application_status. */
import { useEffect, useState } from 'react';
import { api, session } from '../../api/client.js';
import { Link, navigate, Navigate, withQuery } from '../../router.jsx';
import { t, pickField } from '../../lib/i18n.js';
import { ago, calendarDate, date, timeZones, ymdIn, browserZone } from '../../lib/format.js';
import { unreadChanged } from '../../lib/unread.js';
import { kindOf, look, notificationTarget } from '../../lib/notifications.js';
import { DesktopInbox } from '../desktop/Account.jsx';
import { Loaded, useLarge } from '../desktop/shared.jsx';
import Load from '../../components/Load.jsx';
import { Button, Pager } from '../../components/ui.jsx';
import { Field, Form, SubmitButton } from '../../components/form.jsx';
import { btn, card, EmptyState, Img, Ms, Screen, Score } from '../../components/kit.jsx';

const Pad = ({ className = '', children }) => <div className={`flex flex-col gap-space-md px-margin pt-space-sm pb-space-lg ${className}`}>{children}</div>;

const Chips = ({ items, active, onPick }) => (
    <div className="chips flex gap-space-sm overflow-x-auto pb-1" role="group">
        {items.map(([id, text, count]) => (
            <button
                key={id}
                type="button"
                aria-pressed={active === id}
                className={`chip shrink-0 rounded-xl px-4 py-2 font-label-md text-label-md font-semibold ${active === id ? 'active bg-primary text-on-primary' : 'bg-surface-container text-on-surface'}`}
                onClick={() => onPick(id)}
            >
                {text}
                {count !== undefined && <span className="ms-1.5 opacity-70">({count})</span>}
            </button>
        ))}
    </div>
);

const Pill = ({ tone = 'grey', children }) => {
    const tones = { green: 'bg-tertiary-fixed text-on-tertiary-fixed-variant', blue: 'bg-primary-fixed text-on-primary-fixed-variant', amber: 'bg-amber-50 text-amber-800', red: 'bg-error-container text-on-error-container', grey: 'bg-surface-container text-on-surface-variant' };
    return <span className={`status inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 font-label-sm text-label-sm font-semibold ${tones[tone]}`}>{children}</span>;
};

/* ---- notifications ------------------------------------------------------------------------- */

function Notification({ notification: n, user, onRead }) {
    const [icon, tint] = look(n.type);
    const target = notificationTarget(n, user);
    return (
        <button
            type="button"
            className={`notice card flex w-full items-start gap-space-md rounded-xl p-space-md text-start shadow-sm ${n.read ? 'bg-surface-container-low' : 'unread bg-surface-container-lowest'}`}
            onClick={async () => {
                if (!n.read) {
                    await api.post(`/me/notifications/${n.id}/read`);
                    onRead(n.id);
                    unreadChanged();
                }
                if (target) navigate(target);
            }}
        >
            <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${tint}`}>
                <Ms name={icon} />
            </span>
            <span className="min-w-0 flex-1">
                <span className="flex items-start justify-between gap-space-sm">
                    <span dir="auto" className={`font-title-md text-title-md text-on-surface ${n.read ? 'font-normal' : 'font-bold'}`}>{n.title}</span>
                    {!n.read && <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-primary" role="img" aria-label={t('Unread')} />}
                </span>
                <span dir="auto" className="block font-body-md text-body-md text-on-surface-variant">{n.body}</span>
                <span className="flex items-center justify-between pt-space-sm font-body-sm text-body-sm text-on-surface-variant">
                    {ago(n.createdAt)}
                    {target && <Ms name="chevron_right" flip className="text-[20px]" />}
                </span>
            </span>
        </button>
    );
}

export function Notifications({ user }) {
    const [kind, setKind] = useState('all');
    const [list, setList] = useState(null);
    const large = useLarge();
    if (large)
        return (
            <Loaded variant="C" load={() => api.get('/me/notifications', { limit: 20 })}>
                {(first, reload) => <DesktopInbox first={first} user={user} reload={reload} />}
            </Loaded>
        );
    return (
        <Screen
            title={t('Notifications')}
            tab="notifications"
            icon="notifications"
            actions={
                <Link aria-label={t('Settings')} title={t('Settings')} className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-surface-container-high" to="/settings/notifications">
                    <Ms name="settings" />
                </Link>
            }
        >
            <Pad>
                <Load load={() => api.get('/me/notifications', { limit: 20 })}>
                    {(first, reload) => (
                        <Inbox
                            first={first}
                            list={list}
                            setList={setList}
                            kind={kind}
                            setKind={setKind}
                            user={user}
                            reload={async () => {
                                setList(null);
                                await reload();
                            }}
                        />
                    )}
                </Load>
            </Pad>
        </Screen>
    );
}

function Inbox({ first, list, setList, kind, setKind, user, reload }) {
    useEffect(() => setList({ items: first.data, cursor: first.meta.nextCursor, unread: first.meta.unreadCount ?? first.data.filter((n) => !n.read).length }), [first]);
    if (!list) return null;
    const visible = list.items.filter((n) => kind === 'all' || kindOf(n.type) === kind);
    const today = ymdIn(Date.now(), browserZone);
    const groups = [
        [t('Today'), visible.filter((n) => ymdIn(n.createdAt, browserZone) >= today)],
        [t('Earlier'), visible.filter((n) => ymdIn(n.createdAt, browserZone) < today)],
    ];
    const markRead = (id) => setList((l) => ({ ...l, unread: Math.max(0, l.unread - 1), items: l.items.map((n) => (n.id === id ? { ...n, read: true } : n)) }));
    return (
        <>
            <div className="flex items-center justify-between gap-space-sm">
                <div className="flex items-center gap-space-sm">
                    <h2 className="font-headline-sm text-headline-sm">{t('Inbox')}</h2>
                    {list.unread > 0 && <Pill tone="blue">{t('{n} unread', { n: list.unread })}</Pill>}
                </div>
                <div className="flex items-center gap-space-md">
                    <Button
                        className="btn flex items-center gap-1 font-label-md text-label-md font-semibold text-primary"
                        onClick={async () => {
                            await api.post('/me/notifications/read-all');
                            unreadChanged();
                            await reload();
                        }}
                    >
                        <Ms name="done_all" className="text-[20px]" />
                        {t('Mark all as read')}
                    </Button>
                    {/* the phone has this in its top bar */}
                    <Link aria-label={t('Settings')} title={t('Settings')} className="hidden md:flex" to="/settings/notifications">
                        <Ms name="settings" />
                    </Link>
                </div>
            </div>
            <Chips active={kind} onPick={setKind} items={[['all', t('All')], ['bookings', t('Bookings')], ['payments', t('Payments')], ['system', t('System')]]} />
            {groups.map(
                ([title, items]) =>
                    items.length > 0 && (
                        <section key={title} className="flex flex-col gap-space-sm">
                            <h3 className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">{title}</h3>
                            <div className="list grid grid-cols-1 gap-space-sm">
                                {items.map((n) => (
                                    <Notification key={n.id} notification={n} user={user} onRead={markRead} />
                                ))}
                            </div>
                        </section>
                    ),
            )}
            {!visible.length && (
                <EmptyState icon="notifications" title={t("You're all caught up")} text={t("We'll tell you about your appointments and any changes to them.")}>
                    <Link className={btn.soft} to="/bookings">
                        <Ms name="calendar_today" className="text-[20px]" />
                        {t('View my bookings')}
                    </Link>
                </EmptyState>
            )}
            {list.cursor && (
                <Button
                    className={btn.soft}
                    onClick={async () => {
                        const next = await api.get('/me/notifications', { limit: 20, cursor: list.cursor });
                        setList((l) => ({ ...l, items: [...l.items, ...next.data], cursor: next.meta.nextCursor }));
                    }}
                >
                    {t('Load more')}
                </Button>
            )}
        </>
    );
}

/* ---- favorites and the waiting list -------------------------------------------------------- */

export const Favorites = ({ query }) => (
    <Screen title={t('Favorites')} back="/profile" width="wide">
        <Pad>
            <Load load={() => api.get('/me/favorites', { page: query.get('page') || 1, limit: 20 })}>
                {(result, reload) => (
                    <>
                        <h2 className="font-headline-sm text-headline-sm">
                            {t('Favorites')} <span className="font-body-sm text-body-sm text-on-surface-variant">({t('{n} saved providers', { n: result.meta.total ?? result.data.length })})</span>
                        </h2>
                        <div className="list grid grid-cols-1 gap-space-md md:grid-cols-[repeat(auto-fit,minmax(320px,1fr))]">
                            {result.data.map((p) => (
                                <article key={p.id} className={`favorite flex flex-col gap-space-md p-space-md ${card}`}>
                                    <div className="flex items-start gap-space-md">
                                        <Img src={p.avatar?.thumbUrl} icon="storefront" className="h-16 w-16 shrink-0 rounded-xl" />
                                        <Link to={`/providers/${p.id}`} className="min-w-0 flex-1">
                                            <span className="block truncate font-title-md text-title-md">{pickField(p, 'businessName')}</span>
                                            <span className="flex flex-wrap items-center gap-1.5 font-body-sm text-body-sm text-on-surface-variant">
                                                {[p.area, p.city].filter(Boolean).map((v) => t(v)).join(' · ')}
                                                <Score rating={p.rating} />
                                            </span>
                                            <span className="flex items-center gap-1 font-body-sm text-body-sm text-on-surface-variant">
                                                <Ms name="schedule" className="text-[14px]" />
                                                {t('Saved {date}', { date: date(p.favoritedAt) })}
                                            </span>
                                        </Link>
                                        <Button
                                            className="btn flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-error-container/50 text-error"
                                            aria-label={t('Remove')}
                                            onClick={async () => {
                                                await api.del(`/me/favorites/providers/${p.id}`);
                                                await reload();
                                            }}
                                        >
                                            <Ms name="favorite" fill />
                                        </Button>
                                    </div>
                                    <div className="flex items-center justify-between gap-space-sm">
                                        <span className="font-body-sm text-body-sm text-on-surface-variant">{t('{n} services', { n: p.servicesCount })}</span>
                                        <Link className={btn.small} to={`/providers/${p.id}`}>
                                            {t('Book appointment')}
                                            <Ms name="calendar_today" className="text-[16px]" />
                                        </Link>
                                    </div>
                                </article>
                            ))}
                        </div>
                        <Pager meta={result.meta} />
                        <EmptyState icon="favorite" title={result.data.length ? t('Save providers you like to book them again quickly.') : t('No favorites yet')} text={t('Tap the heart on any provider page.')}>
                            <Link className={btn.soft} to="/providers">
                                {t('Browse providers')}
                                <Ms name="arrow_forward" flip className="text-[18px]" />
                            </Link>
                        </EmptyState>
                    </>
                )}
            </Load>
        </Pad>
    </Screen>
);

export const Waitlist = () => (
    <Screen title={t('Waiting list')} back="/profile">
        <Pad>
            <Load load={() => api.get('/me/waitlist')}>
                {({ data }, reload) => (
                    <>
                        <div>
                            <div className="flex items-center justify-between gap-space-sm">
                                <h2 className="font-headline-md text-headline-md">{t('Waiting for a time')}</h2>
                                {data.length > 0 && <Pill tone="blue">{t('{n} active', { n: data.length })}</Pill>}
                            </div>
                            <p className="font-body-md text-body-md text-on-surface-variant">{t('We tell you when a time opens on these days')}</p>
                        </div>
                        {data.map((w) => {
                            const book = `/services/${w.service.id}/book?date=${w.date}`;
                            const remove = async () => {
                                await api.del(`/services/${w.service.id}/waitlist`, undefined, { date: w.date });
                                await reload();
                            };
                            return (
                                <article key={w.id} className={`waiting flex flex-col gap-space-md rounded-xl p-space-md shadow-sm ${w.notifiedAt ? 'border-s-4 border-tertiary bg-tertiary-fixed/30' : 'bg-surface-container-lowest'}`}>
                                    <div className="flex items-center justify-between gap-space-sm">
                                        <Pill tone={w.notifiedAt ? 'green' : 'grey'}>{w.notifiedAt ? t('A time opened') : t('Waiting')}</Pill>
                                        {!w.notifiedAt && (
                                            <Button className="btn flex items-center gap-1 font-label-md text-label-md" onClick={remove}>
                                                <Ms name="delete" className="text-[18px]" />
                                                {t('Remove')}
                                            </Button>
                                        )}
                                    </div>
                                    <Link to={book}>
                                        <span className="block font-title-md text-title-md">{pickField(w.service, 'name')}</span>
                                        <span className="block font-body-sm text-body-sm text-on-surface-variant">{pickField(w.service.provider, 'name')}</span>
                                    </Link>
                                    <p className="flex items-center gap-space-sm rounded-xl bg-surface-container-low p-space-sm font-label-md text-label-md">
                                        <Ms name="event" className="text-primary" />
                                        {calendarDate(w.date)}
                                    </p>
                                    {w.notifiedAt && (
                                        <div className="flex gap-space-sm">
                                            <Link className={`flex-1 ${btn.primary}`} to={book}>
                                                {t('See times and book')}
                                                <Ms name="arrow_forward" flip className="text-[18px]" />
                                            </Link>
                                            <Button className="btn flex h-12 w-12 items-center justify-center rounded-xl bg-surface-container text-error" aria-label={t('Remove')} onClick={remove}>
                                                <Ms name="close" />
                                            </Button>
                                        </div>
                                    )}
                                </article>
                            );
                        })}
                        {!data.length && <EmptyState icon="hourglass_empty" title={t('You are not waiting for anything')} text={t('When a day is full, you can ask to be told if a time opens.')} />}
                        <div className={`flex gap-space-sm p-space-md ${card}`}>
                            <Ms name="info" className="text-primary" />
                            <p className="font-body-sm text-body-sm">
                                <strong className="block font-label-md text-label-md">{t('How waiting list alerts work')}</strong>
                                {t('An alert does not hold the time. Book it before someone else does.')}
                            </p>
                        </div>
                    </>
                )}
            </Load>
        </Pad>
    </Screen>
);

/* ---- reports ------------------------------------------------------------------------------- */

const OUTCOME = {
    OPEN: ['blue', 'hourglass_empty', 'Waiting for a moderator.'],
    ACTIONED: ['green', 'check_circle', 'We acted on this content.'],
    DISMISSED: ['grey', 'cancel', 'It did not break the rules.'],
};

export function MyReports({ query }) {
    const [show, setShow] = useState('all');
    return (
        <Screen title={t('My reports')} back="/profile">
            <Pad>
                <Load load={() => api.get('/me/reports', { page: query.get('page') || 1, limit: 20 })}>
                    {(result) => {
                        const open = result.data.filter((r) => r.status === 'OPEN');
                        const visible = show === 'all' ? result.data : show === 'open' ? open : result.data.filter((r) => r.status !== 'OPEN');
                        return (
                            <>
                                <Chips active={show} onPick={setShow} items={[['all', t('All'), result.data.length], ['open', t('Open'), open.length], ['resolved', t('Resolved'), result.data.length - open.length]]} />
                                {visible.map((r) => {
                                    const [tone, icon, outcome] = OUTCOME[r.status];
                                    return (
                                        <article key={r.id} className={`report card flex flex-col gap-space-sm p-space-md ${card}`}>
                                            <div className="flex items-start justify-between gap-space-sm">
                                                <div>
                                                    <p className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">{t('Reported content')}</p>
                                                    <h3 className="font-title-md text-title-md">{t(`target.${r.targetType}`)}</h3>
                                                </div>
                                                <Pill tone={tone}>{t(`status.${r.status}`)}</Pill>
                                            </div>
                                            <dl className="grid grid-cols-2 gap-space-sm rounded-xl bg-surface-container-low p-space-sm">
                                                <div>
                                                    <dt className="font-body-sm text-body-sm text-on-surface-variant">{t('Reason')}</dt>
                                                    <dd className="font-label-md text-label-md">{t(`reason.${r.reason}`)}</dd>
                                                </div>
                                                <div>
                                                    <dt className="font-body-sm text-body-sm text-on-surface-variant">{t('Reported on')}</dt>
                                                    <dd className="font-label-md text-label-md">{date(r.createdAt)}</dd>
                                                </div>
                                            </dl>
                                            {r.details && <p dir="auto" className="font-body-sm text-body-sm">“{r.details}”</p>}
                                            <p className="flex items-center gap-1.5 font-body-sm text-body-sm">
                                                <Ms name={icon} className="text-[18px]" />
                                                {t(outcome)}
                                            </p>
                                        </article>
                                    );
                                })}
                                {!visible.length && <EmptyState icon="flag" title={t('No reports')} />}
                                <Pager meta={result.meta} />
                            </>
                        );
                    }}
                </Load>
            </Pad>
        </Screen>
    );
}

/* ---- becoming a provider ------------------------------------------------------------------- */

export function BecomeProvider({ user }) {
    return (
        <Screen title={t('Become a provider')} back="/profile">
            <Pad>
                <Load
                    load={async () => {
                        const application = await api.get('/me/provider-application').then(
                            (r) => r.data,
                            (e) => {
                                if (e.status === 404) return null;
                                throw e;
                            },
                        );
                        // an approval changes the role: reload the account so the workspace appears
                        if (application?.status === 'APPROVED' && session.user.role === 'CUSTOMER') session.setUser((await api.get('/me')).data);
                        return application;
                    }}
                >
                    {(application, reload) => <Application application={application} reload={reload} user={user} />}
                </Load>
            </Pad>
        </Screen>
    );
}

const Milestone = ({ state, title, text }) => (
    <li className="flex items-start gap-space-sm">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${state === 'done' ? 'bg-tertiary text-on-tertiary' : state === 'now' ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-on-surface-variant'}`}>
            <Ms name={state === 'done' ? 'check' : state === 'now' ? 'sync' : 'lock'} className="text-[18px]" />
        </span>
        <span>
            <span className="block font-label-md text-label-md font-semibold">{title}</span>
            <span className="block font-body-sm text-body-sm text-on-surface-variant">{text}</span>
        </span>
    </li>
);

function Application({ application: a, reload, user }) {
    const [again, setAgain] = useState(false);
    if (a?.status === 'APPROVED' && user.role === 'PROVIDER') return <Navigate to="/provider/setup" />;
    if (user.role === 'PROVIDER') {
        return (
            <EmptyState icon="storefront" title={t('You are already a provider')}>
                <Link className={btn.primary} to="/provider">
                    {t('Open your workspace')}
                </Link>
            </EmptyState>
        );
    }
    if (a?.status === 'PENDING') {
        return (
            <section className={`application card flex flex-col gap-space-md p-space-md ${card}`}>
                <Pill tone="blue">{t('Under review')}</Pill>
                <div>
                    <h2 className="font-headline-md text-headline-md">{t('Application under review')}</h2>
                    <p className="font-title-md text-title-md text-primary">{a.businessName}</p>
                </div>
                <div className="rounded-xl bg-surface-container-low p-space-md">
                    <h3 className="pb-space-sm font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">{t('Steps')}</h3>
                    <ol className="flex flex-col gap-space-md">
                        <Milestone state="done" title={t('Application sent')} text={date(a.createdAt)} />
                        <Milestone state="now" title={t('Admin review in progress')} text={t('An administrator checks your details.')} />
                        <Milestone state="next" title={t('Account activation')} text={t('Your calendar and public page open.')} />
                    </ol>
                </div>
                <p className="flex gap-space-sm rounded-xl bg-surface-container p-space-sm font-body-sm text-body-sm">
                    <Ms name="info" className="text-primary" />
                    {t("We'll notify you when there is a decision.")}
                </p>
                <Button className={btn.soft} onClick={reload}>
                    <Ms name="refresh" className="text-[20px]" />
                    {t('Check again')}
                </Button>
            </section>
        );
    }
    if (a?.status === 'APPROVED') {
        return (
            <EmptyState icon="celebration" title={t("You're a provider now!")} text={a.businessName}>
                <Button className={btn.primary} onClick={async () => session.setUser((await api.get('/me')).data)}>
                    {t('Set up your schedule')}
                </Button>
            </EmptyState>
        );
    }
    if (a?.status === 'REJECTED' && !again) {
        return (
            <section className={`application card flex flex-col gap-space-md p-space-md ${card}`}>
                <Pill tone="red">{t('Action needed')}</Pill>
                <div>
                    <h2 className="font-headline-md text-headline-md">{t('Application needs changes')}</h2>
                    <p className="font-body-md text-body-md text-on-surface-variant">{t('We could not approve your application this time.')}</p>
                </div>
                {a.decisionReason && (
                    <div className="rounded-xl bg-error-container/50 p-space-md text-on-error-container">
                        <p className="font-label-md text-label-md font-semibold">{t('Reason')}</p>
                        <p className="font-body-md text-body-md">{a.decisionReason}</p>
                    </div>
                )}
                <button type="button" className={btn.primary} onClick={() => setAgain(true)}>
                    <Ms name="edit" className="text-[20px]" />
                    {t('Update and send again')}
                </button>
            </section>
        );
    }
    const reasons = [
        ['groups', t('Reach new customers'), t('Customers find you by area, category and rating.')],
        ['calendar_month', t('Manage your schedule with ease'), t('Set working hours, and approve bookings yourself or automatically.')],
        ['payments', t('Choose how you get paid'), t('Customers pay at the visit, or when booking where online payment is on.')],
    ];
    return (
        <>
            <div className="rounded-2xl bg-surface-container p-space-lg">
                <h2 className="font-headline-lg-mobile text-headline-lg-mobile">{t('Offer your services on Mawid')}</h2>
                <p className="font-body-md text-body-md text-on-surface-variant">{t('For clinics, salons, studios and independent professionals.')}</p>
            </div>
            {reasons.map(([icon, title, text]) => (
                <div key={title} className={`flex gap-space-md p-space-md ${card}`}>
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-fixed text-primary">
                        <Ms name={icon} />
                    </span>
                    <span>
                        <span className="block font-title-md text-title-md">{title}</span>
                        <span className="block font-body-sm text-body-sm text-on-surface-variant">{text}</span>
                    </span>
                </div>
            ))}
            <Form
                className={`flex flex-col gap-space-md p-space-md ${card}`}
                onSubmit={async (v) => {
                    await api.post('/me/provider-application', { ...v, message: v.message || undefined });
                    await reload();
                }}
            >
                <h2 className="font-headline-sm text-headline-sm">{t('Tell us about your business')}</h2>
                <Field name="businessName" label={t('Business name')} value={a?.businessName} required minLength={2} maxLength={120} />
                <Field name="message" label={t('Tell us about your work (optional)')} type="textarea" value={a?.message} maxLength={1000} />
                <Field name="timezone" label={t('Time zone')} type="select" value={a?.timezone ?? user.timezone} options={timeZones().map((z) => [z, z])} />
                <SubmitButton>
                    {t('Send application')}
                    <Ms name="arrow_forward" flip className="text-[20px]" />
                </SubmitButton>
            </Form>
        </>
    );
}
