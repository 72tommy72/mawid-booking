/**
 * The header and footer of the desktop screens. There are three versions of them:
 * A (discover, search, provider and booking-time screens), B (checkout and my bookings) and
 * C (booking details, notifications, profile).
 */
import { useUser } from '../../hooks.js';
import { Link, navigate, useLocation } from '../../router.jsx';
import { getLocale, setLocale, t, pick, pickField } from '../../lib/i18n.js';
import { api, session } from '../../api/client.js';
import { loginPath } from '../../lib/paths.js';
import { useArea } from '../area.jsx';
import { Ms, useUnread } from '../kit.jsx';
import { toast } from '../overlays.jsx';

/** For the buttons of the design that the backend has nothing behind. */
export const soon = () => toast(t('Not available yet'));

const switchLanguage = async () => {
    const locale = getLocale() === 'ar' ? 'en' : 'ar';
    setLocale(locale);
    if (session.user) session.setUser((await api.patch('/me', { locale })).data);
};

function useHeader() {
    const user = useUser();
    const unread = useUnread(user);
    const [area, chooseArea] = useArea();
    const { path } = useLocation();
    const place = area.near
        ? t('Near me')
        : area.city
          ? `${pick(area.city, area.cityAr)}${area.area ? ` (${pick(area.area, area.areaAr)})` : ''}`
          : t('All areas');
    const search = (event) => {
        event.preventDefault();
        const q = event.currentTarget.q.value.trim();
        navigate(q ? `/search?${new URLSearchParams({ q })}` : '/search');
    };
    const links = [
        ['/', t('Discover'), path === '/' || /^\/(search|categories|providers|services)/.test(path)],
        ['/bookings', t('Bookings'), path.startsWith('/bookings')],
        ...(user?.role === 'PROVIDER' ? [['/provider', t('Workspace'), false]] : []),
        ...(user?.role === 'ADMIN' ? [['/admin', t('Admin'), false]] : []),
    ];
    return { user, unread, place, chooseArea, search, links, role: user && t(`role.${user.role}`) };
}

const SignIn = () => (
    <Link to={loginPath()} className="rounded-xl bg-primary px-4 py-2 font-label-md text-label-md font-semibold text-on-primary">
        {t('Sign in')}
    </Link>
);

const Count = ({ n, className }) => (n > 0 ? <span className={className}>{n > 9 ? '9+' : n}</span> : null);

const Avatar = () => (
    <span className="w-8 h-8 rounded-full bg-primary flex items-center justify-center">
        <Ms name="person" className="text-on-primary text-[18px]" />
    </span>
);

function HeaderA() {
    const h = useHeader();
    return (
        <header className="topnav fixed top-0 inset-x-0 z-50 bg-surface-container-lowest border-b border-[#E5E7EB] shadow-[0_1px_8px_rgba(0,0,0,0.04)]">
            <div className="h-20 max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin md:px-margin-md lg:px-margin-lg flex items-center justify-between gap-space-md">
                <div className="flex items-center gap-space-lg">
                    <div className="flex items-center gap-space-sm">
                        <Link to="/" aria-label="Mawid" className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center text-on-primary shadow-sm">
                            <Ms name="event_available" className="text-[24px]" />
                        </Link>
                        <div className="flex flex-col">
                            <Link to="/" className="font-headline-sm text-headline-sm tracking-tight text-on-surface font-bold leading-none">Mawid</Link>
                            <button className="area-button flex items-center gap-space-xs text-secondary hover:text-primary transition-colors text-start mt-0.5" type="button" onClick={h.chooseArea}>
                                <Ms name="location_on" className="text-[14px] text-primary" />
                                <span className="font-label-sm text-label-sm max-w-[200px] truncate">{h.place}</span>
                                <Ms name="expand_more" className="text-[14px]" />
                            </button>
                        </div>
                    </div>
                    <form role="search" className="flex items-center relative w-80 max-xl:w-60" onSubmit={h.search}>
                        <Ms name="search" className="absolute start-3 text-outline text-[20px] pointer-events-none" />
                        <input name="q" type="search" maxLength={100} aria-label={t('Search')} className="w-full h-11 ps-10 pe-20 bg-surface rounded-xl border border-[#E5E7EB] font-body-md text-body-md text-on-surface placeholder-secondary focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all" placeholder={t('Search doctors, salons, legal...')} />
                        <div className="absolute end-2 flex items-center gap-1">
                            <Link to="/search?filters=1" className="px-2 py-0.5 rounded bg-surface-container font-label-sm text-label-sm text-on-surface-variant hover:bg-surface-container-high transition-colors">{t('All')}</Link>
                        </div>
                    </form>
                </div>
                <div className="flex items-center gap-space-lg">
                    <nav className="flex items-center gap-space-sm">
                        {h.links.map(([to, label, on]) => (
                            <Link key={to} to={to} aria-current={on ? 'page' : undefined} className={on ? 'px-3.5 py-2 transition-all bg-secondary-container text-on-secondary-container font-bold rounded-xl' : 'px-3.5 py-2 rounded-xl font-label-md text-label-md text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-all'}>
                                {label}
                            </Link>
                        ))}
                    </nav>
                    <div className="flex items-center gap-space-sm border-s border-[#E5E7EB] ps-space-md">
                        {h.user ? (
                            <>
                                <Link aria-label={t('Notifications')} className="relative p-2 rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors" to="/notifications">
                                    <Ms name="notifications" className="text-[22px]" />
                                    <Count n={h.unread} className="badge absolute top-1.5 end-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-error px-1 font-label-sm text-[10px] font-bold text-on-error" />
                                </Link>
                                <Link to="/profile" className="flex items-center gap-space-sm ps-space-xs">
                                    <Avatar />
                                    <span className="flex flex-col text-start">
                                        <span className="font-label-md text-label-md font-semibold text-on-surface leading-tight max-w-[160px] truncate">{pickField(h.user, 'name')}</span>
                                        <span className="font-body-sm text-body-sm text-secondary leading-tight">{h.role}</span>
                                    </span>
                                    <Ms name="expand_more" className="text-outline text-[18px]" />
                                </Link>
                            </>
                        ) : (
                            <SignIn />
                        )}
                    </div>
                </div>
            </div>
        </header>
    );
}

function HeaderB() {
    const h = useHeader();
    return (
        <header className="topnav fixed top-0 inset-x-0 z-50 bg-surface-container-lowest/90 backdrop-blur-xl shadow-[0_1px_8px_rgba(0,0,0,0.04)]">
            <div className="h-20 max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-gutter-lg flex items-center justify-between gap-space-lg">
                <div className="flex items-center gap-space-lg flex-shrink-0">
                    <Link to="/" className="flex items-center gap-space-sm">
                        <span className="w-10 h-10 rounded-xl bg-primary-container flex items-center justify-center text-on-primary shadow-sm">
                            <Ms name="calendar_month" className="text-[24px]" />
                        </span>
                        <span className="font-headline-sm text-headline-sm tracking-tight text-on-surface">Mawid</span>
                    </Link>
                    <div className="h-6 w-px bg-surface-container-high" />
                    <button className="area-button flex items-center gap-space-xs text-on-surface-variant hover:text-on-surface py-space-xs px-space-sm rounded-lg hover:bg-surface-container-low transition-colors" type="button" onClick={h.chooseArea}>
                        <Ms name="location_on" className="text-primary text-[18px]" />
                        <span className="font-label-md text-label-md truncate max-w-[180px] xl:max-w-[220px]">{h.place}</span>
                        <Ms name="expand_more" className="text-outline text-[18px]" />
                    </button>
                </div>
                <div className="flex flex-1 max-w-xl mx-space-md min-w-0">
                    <form role="search" className="w-full flex items-center bg-surface-container-low rounded-xl px-space-md py-space-xs" onSubmit={h.search}>
                        <Link to="/search?filters=1" className="flex items-center gap-space-xs text-on-surface-variant hover:text-on-surface font-label-md text-label-md pe-space-md border-e border-outline-variant/30 flex-shrink-0">
                            <span>{t('All')}</span>
                            <Ms name="arrow_drop_down" className="text-outline text-[18px]" />
                        </Link>
                        <div className="flex items-center flex-1 ps-space-md gap-space-sm min-w-0">
                            <Ms name="search" className="text-outline text-[20px]" />
                            <input name="q" type="search" maxLength={100} aria-label={t('Search')} className="w-full min-w-0 bg-transparent border-0 font-body-md text-body-md text-on-surface placeholder:text-outline focus:outline-none" placeholder={t('Search doctors, salons, legal...')} />
                        </div>
                    </form>
                </div>
                <div className="flex items-center gap-space-md flex-shrink-0">
                    <nav className="flex items-center gap-space-lg">
                        {h.links.map(([to, label, on]) => (
                            <Link key={to} to={to} aria-current={on ? 'page' : undefined} className={`transition-colors py-space-xs ${on ? 'text-primary font-title-md text-title-md' : 'font-label-md text-label-md text-on-surface-variant hover:text-on-surface'}`}>
                                {label}
                            </Link>
                        ))}
                    </nav>
                    <div className="h-6 w-px bg-surface-container-high" />
                    {h.user ? (
                        <>
                            <Link to="/notifications" aria-label={t('Notifications')} className="relative p-space-sm rounded-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low transition-colors">
                                <Ms name="notifications" className="text-[24px]" />
                                <Count n={h.unread} className="badge absolute top-1 end-1 w-4 h-4 bg-error text-on-error font-label-sm text-[10px] leading-tight font-bold rounded-full flex items-center justify-center ring-2 ring-surface-container-lowest" />
                            </Link>
                            <Link to="/profile" className="flex items-center gap-space-sm ps-space-xs">
                                <span className="text-end max-xl:hidden">
                                    <span className="block font-label-md text-label-md text-on-surface leading-tight">{pickField(h.user, 'name')}</span>
                                    <span className="block font-label-sm text-label-sm text-outline leading-tight">{h.role}</span>
                                </span>
                                <Avatar />
                            </Link>
                        </>
                    ) : (
                        <SignIn />
                    )}
                </div>
            </div>
        </header>
    );
}

export const Wordmark = ({ size = 'font-headline-md text-headline-md' }) => (
    <Link to="/" className="flex items-center gap-space-xs">
        <span className={`${size} font-bold tracking-tight text-primary`}>Mawid</span>
        <span className="px-space-xs py-0.5 rounded-full bg-primary-container text-on-primary-container font-label-sm text-label-sm">Appt</span>
    </Link>
);

function HeaderC() {
    const h = useHeader();
    return (
        <header className="topnav fixed top-0 inset-x-0 z-50 bg-surface/90 backdrop-blur-md shadow-[0_1px_8px_rgba(0,0,0,0.04)]">
            <div className="h-20 max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin-md flex items-center justify-between gap-space-md">
                <div className="flex items-center gap-space-lg">
                    <Wordmark />
                    <button type="button" className="area-button max-xl:hidden flex items-center gap-space-xs px-space-sm py-1.5 rounded-xl bg-surface-container-low text-on-surface-variant font-label-md text-label-md hover:bg-surface-container transition-colors" onClick={h.chooseArea}>
                        <Ms name="location_on" className="text-[18px] text-primary" />
                        <span className="max-w-[200px] truncate">{h.place}</span>
                        <Ms name="arrow_drop_down" className="text-[18px]" />
                    </button>
                </div>
                <form role="search" className="flex-1 max-w-md min-w-0 flex items-center rounded-xl bg-surface-container-low px-space-sm py-1.5 focus-within:bg-surface-container-lowest focus-within:ring-2 focus-within:ring-primary transition-all" onSubmit={h.search}>
                    <Link to="/search?filters=1" className="flex items-center gap-1 px-space-xs py-1 rounded-lg text-on-surface-variant font-label-md text-label-md hover:text-on-surface">
                        <Ms name="category" className="text-[18px]" />
                        <span>{t('All')}</span>
                        <Ms name="arrow_drop_down" className="text-[16px]" />
                    </Link>
                    <div className="h-4 w-px bg-outline-variant mx-space-xs" />
                    <Ms name="search" className="text-outline text-[20px] me-space-xs" />
                    <input name="q" type="search" maxLength={100} aria-label={t('Search')} className="w-full min-w-0 bg-transparent font-body-md text-body-md text-on-surface placeholder-on-surface-variant focus:outline-none" placeholder={t('Search doctors, salons, legal...')} />
                </form>
                <div className="flex items-center gap-space-md">
                    <nav className="flex items-center gap-space-sm">
                        {h.links.map(([to, label, on]) => (
                            <Link key={to} to={to} aria-current={on ? 'page' : undefined} className={on ? 'transition-colors bg-primary-container text-on-primary-container font-label-md text-label-md rounded-xl px-3 py-2' : 'px-3 py-2 rounded-xl font-label-md text-label-md text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low transition-colors'}>
                                {label}
                            </Link>
                        ))}
                    </nav>
                    {h.user ? (
                        <>
                            <Link to="/notifications" aria-label={t('Notifications')} className="relative w-10 h-10 rounded-xl flex items-center justify-center text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors">
                                <Ms name="notifications" className="text-[22px]" />
                                <Count n={h.unread} className="badge absolute top-1.5 end-1.5 w-4 h-4 rounded-full bg-error text-on-error font-label-sm flex items-center justify-center text-[10px]" />
                            </Link>
                            <div className="h-6 w-px bg-outline-variant" />
                            <Link to="/profile" className="flex items-center gap-space-sm py-1.5 px-2 rounded-xl hover:bg-surface-container-low transition-colors">
                                <Avatar />
                                <span className="flex flex-col text-start">
                                    <span className="font-label-md text-label-md text-on-surface leading-tight max-w-[140px] truncate">{pickField(h.user, 'name')}</span>
                                    <span className="font-body-sm text-body-sm text-on-surface-variant leading-tight">{h.role}</span>
                                </span>
                                <Ms name="expand_more" className="text-on-surface-variant text-[18px]" />
                            </Link>
                        </>
                    ) : (
                        <SignIn />
                    )}
                </div>
            </div>
        </header>
    );
}

/** A footer entry: a link where the app has the page, otherwise the design's text. */
const Entry = ({ to, children, className = 'hover:text-primary transition-colors text-start' }) =>
    to ? (
        <Link to={to} className={className}>{t(children)}</Link>
    ) : (
        <button type="button" className={className} onClick={soon}>{t(children)}</button>
    );

const Language = ({ label, className }) => (
    <button type="button" className={`language ${className}`} onClick={switchLanguage}>
        <Ms name="language" className="text-[18px] text-primary" />
        <span>{label}</span>
    </button>
);

function useProviderPortal() {
    const user = useUser();
    return user?.role === 'PROVIDER' ? '/provider' : '/become-a-provider';
}

function FooterA() {
    const portal = useProviderPortal();
    const heading = 'font-label-md text-label-md font-semibold text-on-surface mb-space-sm uppercase tracking-wider';
    const list = (items) => (
        <ul className="space-y-space-xs font-body-sm text-body-sm text-secondary">
            {items.map(([label, to]) => (
                <li key={label}><Entry to={to}>{label}</Entry></li>
            ))}
        </ul>
    );
    return (
        <footer className="w-full bg-surface-container-lowest border-t border-[#E5E7EB] mt-auto">
            <div className="max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin md:px-margin-md lg:px-margin-lg py-space-xl">
                <div className="grid grid-cols-4 gap-space-lg mb-space-xl">
                    <div className="space-y-space-sm">
                        <div className="flex items-center gap-space-xs">
                            <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center text-on-primary">
                                <Ms name="event_available" className="text-[18px]" />
                            </div>
                            <span className="font-headline-sm text-headline-sm font-bold text-on-surface">Mawid</span>
                        </div>
                        <p className="font-body-sm text-body-sm text-secondary">{t('The premier scheduling and service platform across Cairo and regional hubs in Egypt.')}</p>
                    </div>
                    <div>
                        <h4 className={heading}>{t('Services')}</h4>
                        {list([['Healthcare & Clinics', '/categories/clinics'], ['Salons & Lifestyle', '/categories/beauty'], ['Legal & Financial'], ['Automotive Centers']])}
                    </div>
                    <div>
                        <h4 className={heading}>{t('Support')}</h4>
                        {list([['Help Center'], ['Booking Policies'], ['Provider Portal', portal], ['Contact Cairo Hub']])}
                    </div>
                    <div>
                        <h4 className={heading}>{t('Region & Language')}</h4>
                        <div className="space-y-space-sm">
                            <Language label="English (US) / العربية" className="flex items-center gap-space-xs text-secondary font-body-sm text-body-sm" />
                            <div className="flex items-center gap-space-xs text-secondary font-body-sm text-body-sm">
                                <Ms name="schedule" className="text-[18px]" />
                                <span>{t('Cairo Standard Time (GMT+2)')}</span>
                            </div>
                        </div>
                    </div>
                </div>
                <div className="pt-space-md border-t border-[#E5E7EB] flex items-center justify-between gap-space-sm font-body-sm text-body-sm text-secondary">
                    <span>{t('© {year} Mawid. All rights reserved.', { year: new Date().getFullYear() })}</span>
                    <div className="flex gap-space-md">
                        <Entry>Privacy Policy</Entry>
                        <Entry>Terms of Service</Entry>
                        <Entry to="/settings/security">Security</Entry>
                    </div>
                </div>
            </div>
        </footer>
    );
}

function FooterB() {
    const column = (title, items) => (
        <div className="space-y-space-sm">
            <div className="font-title-md text-title-md text-on-surface">{t(title)}</div>
            <ul className="space-y-space-xs font-body-md text-body-md text-on-surface-variant">
                {items.map(([label, to]) => (
                    <li key={label}><Entry to={to}>{label}</Entry></li>
                ))}
            </ul>
        </div>
    );
    return (
        <footer className="w-full bg-surface-container-lowest mt-space-xl">
            <div className="max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-gutter-lg pt-space-xl pb-space-lg">
                <div className="grid grid-cols-5 gap-space-xl pb-space-xl border-b border-surface-container-high">
                    <div className="col-span-2 space-y-space-md pe-space-lg">
                        <div className="flex items-center gap-space-sm">
                            <div className="w-8 h-8 rounded-lg bg-primary-container flex items-center justify-center text-on-primary">
                                <Ms name="calendar_month" className="text-[20px]" />
                            </div>
                            <span className="font-headline-sm text-headline-sm text-on-surface tracking-tight">Mawid</span>
                        </div>
                        <p className="font-body-md text-body-md text-on-surface-variant max-w-sm">{t('High-velocity appointment scheduling and trusted service management for individuals and enterprises across Cairo and regional hubs.')}</p>
                        <div className="flex items-center gap-space-md text-outline">
                            <span className="flex items-center gap-space-xs font-label-sm text-label-sm">
                                <Ms name="verified" className="text-[16px] text-tertiary" />
                                {t('Verified Network')}
                            </span>
                            <span className="flex items-center gap-space-xs font-label-sm text-label-sm">
                                <Ms name="lock" className="text-[16px] text-primary" />
                                {t('Encrypted Security')}
                            </span>
                        </div>
                    </div>
                    {column('Services', [['Healthcare & Clinics', '/categories/clinics'], ['Salons & Aesthetics', '/categories/beauty'], ['Legal & Advisory'], ['Automotive Care']])}
                    {column('Support', [['Help Center'], ['Booking Guarantee'], ['Cancellation Policy'], ['Contact Concierge']])}
                    <div className="space-y-space-sm">
                        <div className="font-title-md text-title-md text-on-surface">{t('Region & Language')}</div>
                        <div className="space-y-space-sm">
                            <Language label="English / العربية" className="w-full flex items-center gap-space-xs text-on-surface font-label-md text-label-md bg-surface-container-low px-space-sm py-space-xs rounded-lg" />
                            <div className="flex items-center gap-space-xs text-on-surface-variant font-body-sm text-body-sm">
                                <Ms name="schedule" className="text-[16px] text-outline" />
                                <span>{t('Cairo Standard Time (GMT+2)')}</span>
                            </div>
                        </div>
                    </div>
                </div>
                <div className="pt-space-lg flex items-center justify-between gap-space-md font-body-sm text-body-sm text-outline">
                    <div>{t('© {year} Mawid. All rights reserved.', { year: new Date().getFullYear() })}</div>
                    <div className="flex items-center gap-space-lg">
                        <Entry>Privacy Policy</Entry>
                        <Entry>Terms of Service</Entry>
                        <Entry>Provider Agreement</Entry>
                    </div>
                </div>
            </div>
        </footer>
    );
}

function FooterC() {
    const column = (title, items) => (
        <div className="flex flex-col gap-space-xs">
            <span className="font-title-md text-title-md text-on-surface">{t(title)}</span>
            <div className="flex flex-col items-start gap-1 font-body-md text-body-md text-on-surface-variant">
                {items.map(([label, to]) => (
                    <Entry key={label} to={to}>{label}</Entry>
                ))}
            </div>
        </div>
    );
    return (
        <footer className="w-full bg-surface-container-low py-space-xl mt-auto">
            <div className="max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin-md flex flex-col gap-space-lg">
                <div className="grid grid-cols-4 gap-space-lg pb-space-lg">
                    <div className="flex flex-col gap-space-xs items-start">
                        <Wordmark size="font-headline-sm text-headline-sm" />
                        <p className="font-body-md text-body-md text-on-surface-variant">{t('The unified scheduling platform for high-velocity services across the MENA region with temporal precision and verified bookings.')}</p>
                    </div>
                    {column('Services', [['Medical & Clinics', '/categories/clinics'], ['Salons & Wellness', '/categories/beauty'], ['Legal & Advisory'], ['Automotive Care']])}
                    {column('Support', [['Help Center'], ['Booking Policies'], ['Provider Terms'], ['Contact Support']])}
                    <div className="flex flex-col gap-space-xs">
                        <span className="font-title-md text-title-md text-on-surface">{t('Region & Language')}</span>
                        <div className="flex flex-col items-start gap-space-xs font-body-md text-body-md text-on-surface-variant">
                            <Language label="English / العربية" className="flex items-center gap-space-xs" />
                            <div className="flex items-center gap-space-xs">
                                <Ms name="schedule" className="text-[18px] text-primary" />
                                <span>{t('Cairo Standard Time (GMT+2)')}</span>
                            </div>
                        </div>
                    </div>
                </div>
                <div className="flex items-center justify-between gap-space-md pt-space-md">
                    <span className="font-body-sm text-body-sm text-on-surface-variant">{t('© {year} Mawid. All rights reserved.', { year: new Date().getFullYear() })}</span>
                    <div className="flex items-center gap-space-md font-body-sm text-body-sm text-on-surface-variant">
                        <Entry>Privacy Policy</Entry>
                        <Entry>Terms of Service</Entry>
                        <Entry to="/settings/security">Security</Entry>
                    </div>
                </div>
            </div>
        </footer>
    );
}

const FRAMES = { A: [HeaderA, FooterA], B: [HeaderB, FooterB], C: [HeaderC, FooterC] };

/** The account header and footer, for the computer pages that have no layout of their own. */
export const AccountHeader = () => (
    <>
        <HeaderC />
        <div className="h-20 shrink-0" />
    </>
);
export const AccountFooter = FooterC;

/** A desktop screen: the design's header, the page's own <main>, the design's footer. */
export default function Frame({ variant = 'A', children }) {
    const [Header, Footer] = FRAMES[variant];
    return (
        <div className="desk min-h-screen flex flex-col bg-surface font-body-md text-body-md text-on-surface antialiased">
            <Header />
            {children}
            <Footer />
        </div>
    );
}
