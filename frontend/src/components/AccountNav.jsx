/** The account menu of the profile design, kept beside the account pages on computers. */
import { Link, useLocation } from '../router.jsx';
import { useUser } from '../hooks.js';
import { t } from '../lib/i18n.js';
import { card, Ms } from './kit.jsx';

/** The pages that get the menu beside them (the profile page is the menu itself). */
export const isAccountPage = (path) => /^\/(notifications|favorites|waitlist|reports|become-a-provider|profile\/|settings\/)/.test(path);

export default function AccountNav() {
    const user = useUser();
    const { path } = useLocation();
    if (!user) return null;
    // each entry: address, icon, label, and further pages that belong to it
    const groups = [
        ['Account information', [['/profile', 'person', 'Profile & settings', ['/profile/photo']], ['/profile/language', 'language', 'Language'], ['/settings/email', 'mail', 'Email']]],
        [
            'Your activity',
            [
                ['/notifications', 'notifications', 'Notifications'],
                ['/favorites', 'favorite', 'Favorites'],
                ['/waitlist', 'hourglass_empty', 'Waiting list'],
                ['/reports', 'flag', 'My reports'],
                ['/settings/notifications', 'tune', 'Notification settings', ['/settings/phone']],
                ...(user.role === 'CUSTOMER' ? [['/become-a-provider', 'storefront', 'Become a provider']] : []),
            ],
        ],
        ['Security', [['/settings/password', 'lock', 'Change password'], ['/settings/security', 'devices', 'Security and sessions', ['/settings/security/2fa']]]],
        ['Privacy and data', [['/settings/account', 'download', 'Your data and account']]],
    ];
    return (
        <aside className="account-nav sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto ps-margin pt-space-lg pb-space-md">
            <nav className={`flex flex-col gap-space-sm p-space-sm ${card}`}>
                {groups.map(([title, items]) => (
                    <div key={title} className="flex flex-col gap-0.5">
                        <p className="px-3 pt-1 font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">{t(title)}</p>
                        {items.map(([href, icon, label, also = []]) => {
                            const on = path === href || also.includes(path);
                            return (
                                <Link key={href} to={href} aria-current={on ? 'page' : undefined} className={`flex items-center gap-space-sm rounded-lg px-3 py-2 font-label-md text-label-md transition-colors ${on ? 'bg-primary-fixed text-on-primary-fixed font-semibold' : 'text-on-surface hover:bg-surface-container-low'}`}>
                                    <Ms name={icon} fill={on} className="text-[20px]" />
                                    {t(label)}
                                </Link>
                            );
                        })}
                    </div>
                ))}
            </nav>
        </aside>
    );
}
