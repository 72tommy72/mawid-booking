/** The navigation of the phone designs' bottom tabs, as a top bar for tablets and computers. */
import { Link, useLocation } from '../router.jsx';
import { useUser } from '../hooks.js';
import { t } from '../lib/i18n.js';
import { Brand, LanguageButton } from './brand.jsx';
import { Ms, UserButton, useUnread } from './kit.jsx';

export default function TopNav() {
    const user = useUser();
    const unread = useUnread(user);
    const { path } = useLocation();
    const links = [
        ['/', 'explore', 'Discover'],
        ['/providers', 'storefront', 'Providers'],
        ...(user ? [['/bookings', 'calendar_month', 'Bookings'], ['/notifications', 'notifications', 'Notifications'], ['/profile', 'person', 'Profile']] : []),
        ...(user?.role === 'PROVIDER' ? [['/provider', 'work', 'Workspace']] : []),
        ...(user?.role === 'ADMIN' ? [['/admin', 'shield_person', 'Admin']] : []),
    ];
    return (
        <header className="topnav sticky top-0 z-40 bg-surface-container-lowest/90 backdrop-blur-xl shadow-[0_1px_8px_rgba(0,0,0,0.05)]">
            <div className="flex h-16 w-full items-center justify-between gap-space-md px-margin xl:px-8">
                <Brand />
                <nav className="flex items-center gap-1">
                    {links.map(([href, icon, label]) => {
                        const on = href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);
                        return (
                            <Link key={href} to={href} title={t(label)} className={`relative flex items-center gap-1.5 rounded-full px-3 py-2 font-label-md text-label-md transition-colors ${on ? 'active bg-primary-fixed text-on-primary-fixed' : 'text-on-surface-variant hover:bg-surface-container-low'}`}>
                                <Ms name={icon} fill={on} className="text-[20px]" />
                                <span className="hidden lg:inline">{t(label)}</span>
                                {href === '/notifications' && unread > 0 && (
                                    <span className="badge absolute -top-0.5 -end-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold leading-tight text-on-primary">{unread > 99 ? '99+' : unread}</span>
                                )}
                            </Link>
                        );
                    })}
                </nav>
                <div className="flex shrink-0 items-center gap-space-sm">
                    <LanguageButton />
                    {user ? <UserButton /> : <Link to="/login" className="rounded-xl bg-primary px-4 py-2 font-label-md text-label-md font-semibold text-on-primary">{t('Sign in')}</Link>}
                </div>
            </div>
        </header>
    );
}
