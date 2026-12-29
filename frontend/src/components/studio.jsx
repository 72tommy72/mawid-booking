/**
 * The provider studio and admin console: the frame with
 * its side navigation, and the pieces that repeat across them.
 */
import { useEffect, useState } from 'react';
import { api, session } from '../api/client.js';
import { Link, navigate, withQuery } from '../router.jsx';
import { useUser } from '../hooks.js';
import { browserZone, time } from '../lib/format.js';
import { t } from '../lib/i18n.js';
import { Button } from './ui.jsx';
import { Ms, useUnread } from './kit.jsx';

const NAV = {
    provider: [
        [
            'Workspace',
            [
                ['/provider', 'dashboard', 'Dashboard'],
                ['/provider/schedule', 'calendar_today', 'Schedule', ['/provider/bookings']],
                ['/provider/services', 'design_services', 'Services'],
                ['/provider/team', 'group', 'Team'],
            ],
        ],
        [
            'Operations',
            [
                ['/provider/hours', 'schedule', 'Working hours'],
                ['/provider/time-off', 'event_busy', 'Time off'],
                ['/provider/calendar', 'sync_alt', 'Calendar sync'],
            ],
        ],
        [
            'Marketing & admin',
            [
                ['/provider/promo-codes', 'sell', 'Promo codes'],
                ['/provider/reviews', 'star', 'Reviews'],
                ['/provider/profile', 'badge', 'Business profile', ['/provider/setup']],
                ['/notifications', 'notifications', 'Notifications'],
            ],
        ],
    ],
    admin: [
        [
            null,
            [
                ['/admin', 'grid_view', 'Overview'],
                ['/admin/users', 'group', 'Users'],
                ['/admin/applications', 'assignment_ind', 'Provider applications'],
                ['/admin/reports', 'monitoring', 'Reports'],
                ['/admin/categories', 'category', 'Categories'],
                ['/admin/bookings', 'event_available', 'Bookings'],
                ['/admin/refunds', 'currency_exchange', 'Refunds to settle'],
                ['/admin/audit', 'history', 'Audit log'],
            ],
        ],
    ],
};

const isOn = (href, extra, path) =>
    ['/provider', '/admin'].includes(href) ? path === href : [href, ...(extra ?? [])].some((p) => path === p || path.startsWith(`${p}/`));

/** A number shown beside a navigation entry; optional, so a failure shows nothing. */
function useCount(path, query) {
    const [count, setCount] = useState(0);
    useEffect(() => {
        if (!path) return undefined;
        let shown = true;
        api.get(path, query).then((r) => shown && setCount(r.meta?.total ?? r.data?.length ?? 0), () => {});
        return () => {
            shown = false;
        };
    }, [path]);
    return count;
}

function Side({ area, path, close }) {
    const user = useUser();
    const dark = area === 'admin';
    const unread = useUnread(user);
    const applications = useCount(dark ? '/admin/provider-applications' : null, { status: 'PENDING', limit: 1 });
    const [business, setBusiness] = useState(null);
    useEffect(() => {
        if (area !== 'provider') return;
        api.get(`/providers/${user.id}`).then(({ data }) => setBusiness(data), () => {});
    }, [area]);
    const counts = { '/admin/applications': applications, '/notifications': unread };
    return (
        <aside className={`side flex h-full w-72 flex-col ${dark ? 'bg-inverse-surface' : 'bg-surface-container-low'} shadow-[0_1px_8px_rgba(0,0,0,0.04)]`}>
            <div className="flex flex-col gap-space-sm p-space-lg pb-space-sm">
                <Link to="/" className="flex items-center gap-space-sm" onClick={close}>
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary-container font-headline-sm text-headline-sm font-bold text-on-primary">M</span>
                    <span className="flex flex-col">
                        <span className={`font-headline-sm text-headline-sm leading-tight tracking-tight ${dark ? 'text-white' : 'text-on-surface'}`}>Mawid</span>
                        <span className={`font-label-sm text-label-sm ${dark ? 'text-outline-variant' : 'text-on-surface-variant'}`}>{dark ? 'Admin Console' : 'Provider Studio'}</span>
                    </span>
                </Link>
                {!dark && (
                    <Link to="/provider/profile" onClick={close} className="mt-space-sm flex items-center gap-space-sm rounded-xl bg-surface-container-lowest p-space-sm shadow-sm hover:bg-surface-container">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-secondary-container">
                            {business?.avatar ? <img className="h-full w-full object-cover" src={business.avatar.thumbUrl} alt="" /> : <Ms name="storefront" className="text-[18px] text-on-secondary-container" />}
                        </span>
                        <span className="flex min-w-0 flex-col">
                            <span className="truncate font-label-md text-label-md text-on-surface">{business?.businessName ?? user.name}</span>
                            <span className="truncate font-body-sm text-body-sm text-on-surface-variant">{[business?.area, business?.city].filter(Boolean).map((v) => t(v)).join(' · ') || user.name}</span>
                        </span>
                    </Link>
                )}
            </div>
            <nav className="flex-1 space-y-1 overflow-y-auto px-space-md py-space-xs">
                {NAV[area].map(([group, links]) => (
                    <div key={group ?? 'all'} className="space-y-1">
                        {group && <div className="px-space-sm pb-space-xs pt-space-sm font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">{group}</div>}
                        {links.map(([href, icon, label, extra]) => {
                            const on = isOn(href, extra, path);
                            return (
                                <Link
                                    key={href}
                                    to={href}
                                    onClick={close}
                                    className={`flex items-center justify-between gap-space-sm rounded-xl px-space-md py-space-sm font-label-md text-label-md transition-all ${
                                        on ? 'active bg-primary-container font-semibold text-on-primary shadow-sm' : dark ? 'text-outline-variant hover:bg-white/10 hover:text-white' : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                                    }`}
                                >
                                    <span className="flex items-center gap-space-sm">
                                        <Ms name={icon} className="text-[20px]" />
                                        <span>{label}</span>
                                    </span>
                                    {counts[href] > 0 && <span className="badge rounded-full bg-error-container px-2 py-0.5 font-label-sm text-label-sm text-on-error-container">{counts[href] > 99 ? '99+' : counts[href]}</span>}
                                </Link>
                            );
                        })}
                    </div>
                ))}
            </nav>
            <div className="p-space-md">
                <div className={`flex items-center justify-between gap-space-sm rounded-xl p-space-sm ${dark ? 'bg-white/10' : 'bg-surface-container'}`}>
                    <Link to="/" onClick={close} className={`flex items-center gap-space-sm font-label-sm text-label-sm ${dark ? 'text-white' : 'text-on-surface'}`}>
                        <Ms name="explore" className="text-[20px]" />
                        Back to booking
                    </Link>
                    <Button
                        className={`btn rounded-lg px-2 py-1 font-label-sm text-label-sm ${dark ? 'text-outline-variant hover:text-white' : 'text-on-surface-variant hover:text-error'}`}
                        onClick={async () => {
                            await api.post('/auth/logout', {});
                            // leave the protected page first, so signing out does not ask to sign in "back"
                            navigate('/login');
                            session.end();
                        }}
                    >
                        Sign out
                    </Button>
                </div>
            </div>
        </aside>
    );
}

/** The provider's local time, as the designs show it in the top bar. */
function Clock() {
    const [now, setNow] = useState(() => new Date().toISOString());
    useEffect(() => {
        const timer = setInterval(() => setNow(new Date().toISOString()), 30_000);
        return () => clearInterval(timer);
    }, []);
    const user = useUser();
    const zone = user?.timezone ?? browserZone;
    return (
        <span className="hidden items-center gap-2 rounded-xl bg-surface-container-low px-space-md py-1.5 font-label-sm text-label-sm font-semibold text-on-surface-variant sm:flex">
            <Ms name="schedule" className="text-[18px] text-primary" />
            {time(now, zone)} · {zone.split('/').pop().replaceAll('_', ' ')}
        </span>
    );
}

export function Studio({ area, path, children }) {
    const user = useUser();
    const [open, setOpen] = useState(false);
    useEffect(() => setOpen(false), [path]);
    return (
        <div className="studio min-h-dvh bg-surface" dir="ltr">
            <div className="fixed inset-y-0 left-0 z-50 hidden lg:block">
                <Side area={area} path={path} />
            </div>
            {open && (
                <div className="fixed inset-0 z-50 lg:hidden">
                    <button type="button" aria-label="Close menu" className="absolute inset-0 bg-inverse-surface/40" onClick={() => setOpen(false)} />
                    <div className="absolute inset-y-0 left-0">
                        <Side area={area} path={path} close={() => setOpen(false)} />
                    </div>
                </div>
            )}
            <div className="flex min-h-dvh flex-col lg:pl-72">
                <header className="topbar sticky top-0 z-40 flex h-16 items-center justify-between gap-space-md bg-surface/80 px-space-md shadow-[0_1px_8px_rgba(0,0,0,0.04)] backdrop-blur-xl lg:px-space-lg">
                    <div className="flex items-center gap-space-md">
                        <button type="button" aria-label="Menu" className="menu flex h-10 w-10 items-center justify-center rounded-xl hover:bg-surface-container lg:hidden" onClick={() => setOpen(true)}>
                            <Ms name="menu" />
                        </button>
                        <Clock />
                    </div>
                    <div className="flex items-center gap-space-md">
                        {area === 'provider' && (
                            <Link to="/provider/time-off" className={`${sbtn.soft} hidden md:inline-flex`}>
                                <Ms name="block" className="text-[18px]" />
                                Block time
                            </Link>
                        )}
                        <Link to="/notifications" aria-label="Notifications" className="flex h-10 w-10 items-center justify-center rounded-xl text-on-surface-variant hover:bg-surface-container">
                            <Ms name="notifications" className="text-[22px]" />
                        </Link>
                        <Link to="/profile" className="flex items-center gap-3" title={user.name}>
                            <span className="hidden flex-col text-right md:flex">
                                <span className="font-title-md text-title-md leading-tight text-on-surface">{user.name}</span>
                                <span className="font-body-sm text-body-sm leading-tight text-on-surface-variant">{user.email}</span>
                            </span>
                            <span className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-primary">
                                {user.avatar ? <img className="h-full w-full object-cover" src={user.avatar.thumbUrl} alt="" /> : <Ms name="person" className="text-[18px] text-on-primary" />}
                            </span>
                        </Link>
                    </div>
                </header>
                <main id="view" className="flex w-full flex-1 flex-col gap-space-lg p-space-md lg:p-space-lg">
                    {children}
                </main>
            </div>
        </div>
    );
}

/* ---------------------------------------------------------------- pieces */

const base = 'btn inline-flex shrink-0 whitespace-nowrap items-center justify-center gap-space-xs rounded-xl font-label-md text-label-md font-semibold transition-colors disabled:opacity-45 disabled:pointer-events-none';
export const sbtn = {
    primary: `${base} h-10 px-space-md bg-primary-container text-on-primary shadow-sm hover:bg-primary`,
    soft: `${base} h-10 px-space-md bg-surface-container-low text-on-surface hover:bg-surface-container-high`,
    tint: `${base} h-10 px-space-md bg-surface-container text-primary hover:bg-surface-container-high`,
    danger: `${base} h-10 px-space-md bg-error text-on-error shadow-sm hover:bg-on-error-container`,
    dangerSoft: `${base} h-10 px-space-md bg-error-container text-on-error-container hover:brightness-95`,
    small: `${base} h-8 px-3 !rounded-lg !text-[12px] bg-surface-container text-primary hover:bg-surface-container-high`,
    smallPrimary: `${base} h-8 px-3 !rounded-lg !text-[12px] bg-primary-container text-on-primary hover:bg-primary`,
    smallDanger: `${base} h-8 px-3 !rounded-lg !text-[12px] text-error hover:bg-error-container`,
    icon: `${base} h-9 w-9 !rounded-lg text-on-surface-variant hover:bg-surface-container`,
};

export const Crumbs = ({ items }) => (
    <div className="mb-1 flex flex-wrap items-center gap-space-xs font-label-sm text-label-sm text-on-surface-variant">
        {items.map((item, i) => {
            const [text, to] = Array.isArray(item) ? item : [item];
            const last = i === items.length - 1;
            return (
                <span key={text} className="flex items-center gap-space-xs">
                    {i > 0 && <Ms name="chevron_right" className="text-[14px]" />}
                    {to ? (
                        <Link to={to} className="hover:text-primary">
                            {text}
                        </Link>
                    ) : (
                        <span className={last ? 'font-semibold text-primary' : ''}>{text}</span>
                    )}
                </span>
            );
        })}
    </div>
);

/** The page's heading row: breadcrumbs, title, one line about it, and the actions on the right. */
export const Head = ({ crumbs, title, badge, subtitle, children }) => (
    <div className="pagehead flex flex-col justify-between gap-space-md md:flex-row md:items-end">
        <div className="min-w-0">
            {crumbs && <Crumbs items={crumbs} />}
            <div className="flex flex-wrap items-center gap-space-sm">
                <h1 className="font-headline-lg text-headline-lg tracking-tight text-on-surface">{title}</h1>
                {badge}
            </div>
            {subtitle && <p className="mt-0.5 font-body-md text-body-md text-on-surface-variant">{subtitle}</p>}
        </div>
        {children && <div className="flex flex-wrap items-center gap-space-sm">{children}</div>}
    </div>
);

export const panel = 'rounded-xl bg-surface-container-lowest shadow-sm';

export const Panel = ({ title, icon, subtitle, action, className = '', bodyClass = 'p-space-md', children }) => (
    <section className={`card flex min-w-0 flex-col ${panel} ${className}`}>
        {title && (
            <div className="flex items-start justify-between gap-space-sm px-space-md pt-space-md">
                <div className="flex min-w-0 items-center gap-space-sm">
                    {icon && (
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-container text-primary">
                            <Ms name={icon} className="text-[20px]" />
                        </span>
                    )}
                    <div className="min-w-0">
                        <h2 className="font-title-md text-title-md font-semibold text-on-surface">{title}</h2>
                        {subtitle && <p className="font-body-sm text-body-sm text-on-surface-variant">{subtitle}</p>}
                    </div>
                </div>
                {action}
            </div>
        )}
        <div className={`flex min-w-0 flex-col gap-space-sm ${bodyClass}`}>{children}</div>
    </section>
);

const TONES = {
    primary: ['bg-primary-fixed text-primary', 'text-on-surface'],
    green: ['bg-tertiary-fixed text-on-tertiary-fixed-variant', 'text-on-surface'],
    amber: ['bg-amber-100 text-amber-700', 'text-on-surface'],
    red: ['bg-error-container text-error', 'text-error'],
    grey: ['bg-surface-container-high text-secondary', 'text-on-surface'],
};

/** A number with its label; `to` makes the tile a link. */
export function Tile({ icon, label, value, hint, tone = 'primary', to }) {
    const [box, ink] = TONES[tone];
    const body = (
        <>
            <div className="flex items-center justify-between gap-space-sm">
                <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">{label}</span>
                {icon && (
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${box}`}>
                        <Ms name={icon} className="text-[20px]" />
                    </span>
                )}
            </div>
            <span className={`font-headline-md text-headline-md font-bold ${ink}`}>{value}</span>
            {hint && <span className="font-body-sm text-body-sm text-on-surface-variant">{hint}</span>}
        </>
    );
    const cls = `tile flex min-w-0 flex-col gap-1 p-space-md ${panel}`;
    return to ? (
        <Link to={to} className={`${cls} hover:bg-surface-container-low`}>
            {body}
        </Link>
    ) : (
        <div className={cls}>{body}</div>
    );
}
export const Tiles = ({ children }) => <div className="grid grid-cols-2 gap-space-md md:grid-cols-3 xl:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">{children}</div>;

const PILLS = {
    green: ['bg-tertiary-fixed text-on-tertiary-fixed-variant', 'bg-tertiary'],
    red: ['bg-error-container text-on-error-container', 'bg-error'],
    amber: ['bg-amber-50 text-amber-800', 'bg-amber-500'],
    blue: ['bg-primary-fixed text-on-primary-fixed-variant', 'bg-primary'],
    grey: ['bg-surface-container-high text-on-surface-variant', 'bg-outline'],
};
export const Pill = ({ tone = 'grey', dot = true, className = '', children }) => (
    <span className={`pill inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 font-label-sm text-label-sm font-semibold ${PILLS[tone][0]} ${className}`}>
        {dot && <span className={`h-1.5 w-1.5 rounded-full ${PILLS[tone][1]}`} />}
        {children}
    </span>
);
const STATUS_TONE = {
    CONFIRMED: 'green', APPROVED: 'green', SUCCEEDED: 'green', PENDING: 'amber', AWAITING_PAYMENT: 'amber', OPEN: 'amber', UNKNOWN: 'amber', REQUIRES_PAYMENT: 'amber',
    COMPLETED: 'blue', ACTIONED: 'blue', REJECTED: 'red', NO_SHOW: 'red', FAILED: 'red',
};
export const State = ({ status }) => <Pill tone={STATUS_TONE[status] ?? 'grey'}>{t(`status.${status}`)}</Pill>;

/** Filter links as rounded chips. items: [key, label, href, count?] */
export const Segments = ({ items, active }) => (
    <nav className="chips flex flex-wrap items-center gap-space-sm">
        {items.map(([id, text, href, count]) => (
            <Link key={id} to={href} className={`chip inline-flex items-center gap-2 rounded-full px-4 py-2 font-label-md text-label-md ${id === active ? 'active bg-primary-container text-on-primary shadow-sm' : 'bg-surface-container-lowest text-on-surface shadow-sm hover:bg-surface-container-low'}`}>
                {text}
                {count !== undefined && <span className={`rounded-full px-2 font-label-sm text-label-sm ${id === active ? 'bg-white/25' : 'bg-surface-container'}`}>{count}</span>}
            </Link>
        ))}
    </nav>
);

export const Nothing = ({ icon = 'inbox', title, text, children }) => (
    <div className="empty flex flex-col items-center gap-space-sm px-space-md py-space-xl text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-primary-fixed text-primary">
            <Ms name={icon} className="text-[28px]" />
        </span>
        <h3 className="font-title-md text-title-md text-on-surface">{title}</h3>
        {text && <p className="max-w-sm font-body-sm text-body-sm text-on-surface-variant">{text}</p>}
        {children}
    </div>
);

/** A table in a card, with the designs' tinted header row. head: strings or [text, className]. */
export function DataTable({ head, rows, empty = 'Nothing here yet', emptyIcon, toolbar, footer, children }) {
    return (
        <section className={`card min-w-0 overflow-hidden ${panel}`}>
            {toolbar && <div className="flex flex-wrap items-center gap-space-sm p-space-md">{toolbar}</div>}
            {rows ? (
                <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left">
                        <thead>
                            <tr className="bg-surface-container-low">
                                {head.map((h, i) => {
                                    const [text, cls = ''] = Array.isArray(h) ? h : [h];
                                    return (
                                        <th key={i} className={`whitespace-nowrap px-3 py-3 first:ps-space-md last:pe-space-md font-label-sm text-label-sm font-semibold uppercase tracking-wider text-on-surface-variant ${cls}`}>
                                            {text}
                                        </th>
                                    );
                                })}
                            </tr>
                        </thead>
                        <tbody className="[&>tr>td]:px-3 [&>tr>td:first-child]:ps-space-md [&>tr>td:last-child]:pe-space-md [&>tr>td]:py-3 [&>tr>td]:align-middle [&>tr+tr]:border-t [&>tr+tr]:border-surface-container [&>tr:hover]:bg-surface-container-low/60">{children}</tbody>
                    </table>
                </div>
            ) : (
                <Nothing icon={emptyIcon} title={empty} />
            )}
            {footer && <div className="flex flex-wrap items-center justify-between gap-space-sm bg-surface-container-low px-space-md py-3 font-label-md text-label-md text-on-surface-variant">{footer}</div>}
        </section>
    );
}

/** The footer of an offset-paginated table: how many, and the page arrows. */
export function PageFooter({ meta, noun }) {
    if (!meta) return null;
    const first = (meta.page - 1) * meta.limit + 1;
    const last = Math.min(meta.total, meta.page * meta.limit);
    const arrow = (page, icon, label, off) => (
        <Link aria-label={label} title={label} disabled={off} to={withQuery({ page })} className={`${sbtn.icon} bg-surface-container-lowest ${off ? 'disabled' : ''}`}>
            <Ms name={icon} className="text-[18px]" />
        </Link>
    );
    return (
        <>
            <span>
                <strong className="text-on-surface">{meta.total ? `Showing ${first}–${last} of ${meta.total}` : 'Showing 0'}</strong> {noun}
            </span>
            {meta.totalPages > 1 && (
                <span className="flex items-center gap-space-sm">
                    {arrow(meta.page - 1, 'chevron_left', 'Previous', meta.page <= 1)}
                    <span className="font-tabular-data text-tabular-data text-on-surface">
                        {meta.page} / {meta.totalPages}
                    </span>
                    {arrow(meta.page + 1, 'chevron_right', 'Next', meta.page >= meta.totalPages)}
                </span>
            )}
        </>
    );
}

export const Person = ({ name, sub, image, to, className = '' }) => {
    const body = (
        <>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-fixed font-label-md text-label-md font-bold text-on-primary-fixed-variant">
                {image ? <img className="h-full w-full object-cover" src={image.thumbUrl} alt="" /> : (name ?? '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
            </span>
            <span className="min-w-0">
                <span className="block truncate font-label-md text-label-md font-semibold text-on-surface">{name}</span>
                {sub && <span className="block truncate font-body-sm text-body-sm text-on-surface-variant">{sub}</span>}
            </span>
        </>
    );
    return to ? (
        <Link to={to} className={`flex min-w-0 items-center gap-space-sm hover:text-primary ${className}`}>
            {body}
        </Link>
    ) : (
        <span className={`flex min-w-0 items-center gap-space-sm ${className}`}>{body}</span>
    );
};

export const Note = ({ tone = 'blue', icon = 'info', title, children }) => {
    const box = { blue: 'bg-surface-container text-on-surface', amber: 'bg-amber-50 text-amber-900', red: 'bg-error-container/60 text-on-error-container', green: 'bg-tertiary-fixed/40 text-on-surface' }[tone];
    const ink = { blue: 'text-primary', amber: 'text-amber-600', red: 'text-error', green: 'text-tertiary' }[tone];
    return (
        <div className={`banner flex items-start gap-space-sm rounded-xl p-space-md ${box}`} role={tone === 'red' ? 'alert' : 'status'}>
            <Ms name={icon} className={`shrink-0 text-[20px] ${ink}`} />
            <div className="min-w-0 flex-1 font-body-md text-body-md">
                {title && <p className="font-label-md text-label-md font-semibold">{title}</p>}
                {children}
            </div>
        </div>
    );
};
