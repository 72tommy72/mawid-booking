/**
 * The building blocks of the phone screens: the app frame (top bar, bottom tabs, bottom action
 * bar) and the pieces that repeat across the designs. Class names are the ones in the designs.
 */
import { createContext, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api/client.js';
import { Link, navigate, useLocation } from '../router.jsx';
import { useMedia, useUser } from '../hooks.js';
import { getLocale, t } from '../lib/i18n.js';
import TopNav from './TopNav.jsx';
import { AccountFooter, AccountHeader } from './desktop/frame.jsx';
import AccountNav, { isAccountPage } from './AccountNav.jsx';
import { onUnreadChange } from '../lib/unread.js';

export const Ms = ({ name, className = '', fill = false, flip = false }) => (
    <span className={`ms ${fill ? 'ms-fill' : ''} ${flip ? 'flip-rtl' : ''} ${className}`} aria-hidden="true">
        {name}
    </span>
);

export const btn = {
    primary:
        'btn flex items-center justify-center gap-space-xs h-12 px-space-md rounded-xl bg-primary text-on-primary font-label-md text-label-md font-semibold shadow-md hover:bg-primary-container active:scale-[0.99] transition-all',
    soft: 'btn flex items-center justify-center gap-space-xs h-11 px-space-md rounded-xl bg-surface-container text-primary font-label-md text-label-md font-semibold hover:bg-surface-container-high active:scale-[0.99] transition-all',
    danger:
        'btn flex items-center justify-center gap-space-xs h-12 px-space-md rounded-xl bg-error text-on-error font-label-md text-label-md font-semibold shadow-sm active:scale-[0.99] transition-all',
    dangerSoft:
        'btn flex items-center justify-center gap-space-xs h-11 px-space-md rounded-xl bg-error-container text-on-error-container font-label-md text-label-md font-semibold active:scale-[0.99] transition-all',
    text: 'btn flex items-center justify-center gap-space-xs h-10 px-space-md rounded-xl text-on-surface-variant font-label-md text-label-md font-semibold hover:bg-surface-container-low transition-colors',
    small: 'btn flex items-center justify-center gap-1 bg-primary text-on-primary font-label-sm text-label-sm px-4 py-2 rounded-lg font-medium shadow-sm hover:bg-primary-container transition-colors',
};

export const card = 'bg-surface-container-lowest rounded-xl shadow-sm';

/** An image from the API, or the design's tinted placeholder with an icon. */
export const Img = ({ src, icon = 'image', className = '', alt = '' }) =>
    src ? (
        <img className={`object-cover ${className}`} src={src} alt={alt} loading="lazy" />
    ) : (
        <span className={`flex items-center justify-center bg-surface-container text-primary ${className}`} aria-hidden="true">
            <Ms name={icon} className="opacity-60 text-[28px]" />
        </span>
    );

/**
 * The provider's map pin on an OpenStreetMap preview (no key needed). A link lies over it, so the
 * page keeps scrolling across it and a tap opens the pin in Google Maps.
 */
export function MapPreview({ location, className = 'h-36' }) {
    if (!location) return null;
    const { latitude: lat, longitude: lng } = location;
    const box = [lng - 0.008, lat - 0.004, lng + 0.008, lat + 0.004].map((n) => n.toFixed(5)).join(',');
    return (
        <div className={`map relative w-full shrink-0 overflow-hidden rounded-xl bg-surface-container ${className}`}>
            <iframe className="absolute inset-0 w-full h-full border-0" title={t('Map')} loading="lazy" tabIndex={-1} src={`https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(box)}&layer=mapnik&marker=${lat}%2C${lng}`} />
            <a className="absolute inset-0" target="_blank" rel="noreferrer" aria-label={t('Open in Maps')} href={`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`} />
        </div>
    );
}

/** "400 EGP" with the currency set small, as in the designs. */
export function Price({ amount, currency = 'EGP', className = 'font-title-md text-title-md text-primary font-bold' }) {
    const parts = new Intl.NumberFormat(getLocale() === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
        style: 'currency', currency, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    }).formatToParts(amount);
    const unit = parts.find((p) => p.type === 'currency')?.value;
    const number = parts.filter((p) => !['currency', 'literal'].includes(p.type)).map((p) => p.value).join('');
    return (
        <span className="whitespace-nowrap">
            <span className={className}>{number}</span>
            <span className="font-label-sm text-label-sm text-on-surface-variant font-medium"> {unit}</span>
        </span>
    );
}

export const Score = ({ rating, className = '' }) =>
    rating?.count ? (
        <span className={`flex items-center gap-0.5 ${className}`}>
            <Ms name="star" fill className="text-[16px] text-amber-500" />
            <span className="font-tabular-data text-tabular-data text-on-surface">{Number(rating.average).toFixed(1)}</span>
            <span className="text-[11px] text-on-surface-variant">({rating.count})</span>
        </span>
    ) : (
        <span className={`font-label-sm text-[11px] text-on-surface-variant ${className}`}>{t('New')}</span>
    );

const PILL = {
    CONFIRMED: ['bg-tertiary-fixed text-on-tertiary-fixed-variant', 'bg-tertiary'],
    AWAITING_PAYMENT: ['bg-error-container text-on-error-container', 'bg-error'],
    PENDING: ['bg-surface-container-high text-on-surface-variant', 'bg-secondary'],
    COMPLETED: ['bg-primary-fixed text-on-primary-fixed', 'bg-primary'],
    CANCELLED: ['bg-surface-container-high text-on-surface-variant', 'bg-outline'],
    REJECTED: ['bg-surface-container-high text-on-surface-variant', 'bg-error'],
    EXPIRED: ['bg-surface-container text-secondary', 'bg-outline-variant'],
    NO_SHOW: ['bg-error-container text-on-error-container', 'bg-error'],
};
export function StatusPill({ status }) {
    const [box, dot] = PILL[status] ?? PILL.PENDING;
    return (
        <span className={`status inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-label-sm text-label-sm font-semibold whitespace-nowrap ${box}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
            {t(`status.${status}`)}
        </span>
    );
}

export const EmptyState = ({ icon, title, text, tone = 'primary', children }) => (
    <div className={`empty flex flex-col items-center justify-center p-6 text-center ${card}`}>
        <span className={`w-16 h-16 rounded-full flex items-center justify-center mb-3 ${tone === 'error' ? 'bg-error-container/60 text-error' : 'bg-primary-fixed text-primary'}`}>
            <Ms name={icon} className="text-[32px]" />
        </span>
        <h3 className="font-headline-sm text-headline-sm text-on-surface font-semibold mb-1">{title}</h3>
        {text && <p className="font-body-sm text-body-sm text-secondary max-w-[260px]">{text}</p>}
        {children && <div className="flex flex-col items-stretch gap-space-sm mt-5">{children}</div>}
    </div>
);

/** The notification badge: refreshed every 90 seconds while the tab is visible. */
export function useUnread(user) {
    const [count, setCount] = useState(0);
    useEffect(() => {
        if (!user?.id) return setCount(0);
        let live = true;
        const refresh = () => {
            if (document.hidden) return;
            api.get('/me/notifications/unread-count').then(
                ({ data }) => live && setCount(data.count),
                () => {}, // the badge is optional
            );
        };
        refresh();
        const timer = setInterval(refresh, 90_000);
        const stop = onUnreadChange(refresh);
        return () => {
            live = false;
            clearInterval(timer);
            stop();
        };
    }, [user?.id]);
    return count;
}

const TABS = [
    ['/', 'explore', 'Discover', 'discover'],
    ['/bookings', 'calendar_month', 'Bookings', 'bookings'],
    ['/notifications', 'notifications', 'Notifications', 'notifications'],
    ['/profile', 'person', 'Profile', 'profile'],
];

function BottomTabs({ active, user }) {
    const unread = useUnread(user);
    return (
        <nav className="tabbar bg-surface/90 backdrop-blur-xl shadow-[0_-2px_12px_rgba(0,0,0,0.05)] pb-safe">
            <div className="flex justify-around items-center h-16 px-space-xs">
                {TABS.map(([href, icon, label, id]) => (
                    <Link
                        key={id}
                        to={href}
                        className={`flex flex-col items-center justify-center min-w-[64px] min-h-[44px] gap-space-xs transition-colors ${active === id ? 'active text-primary' : 'text-on-surface-variant'}`}
                    >
                        <span className="relative flex items-center justify-center">
                            <Ms name={icon} className="text-[24px]" fill={active === id} />
                            {id === 'notifications' && unread > 0 && (
                                <span className="badge absolute -top-1 -end-2 min-w-[18px] h-[18px] px-1 bg-primary text-on-primary text-[10px] leading-tight rounded-full flex items-center justify-center font-bold">
                                    {unread > 99 ? '99+' : unread}
                                </span>
                            )}
                        </span>
                        <span className="font-label-sm text-label-sm">{t(label)}</span>
                    </Link>
                ))}
            </div>
        </nav>
    );
}

export const UserButton = () => {
    const user = useUser();
    return (
        <Link to={user ? '/profile' : '/login'} aria-label={user ? user.name : t('Sign in')} title={user ? user.name : t('Sign in')} className="w-8 h-8 rounded-full overflow-hidden bg-primary flex items-center justify-center shrink-0">
            {user?.avatar ? <img className="w-full h-full object-cover" src={user.avatar.thumbUrl} alt="" /> : <Ms name="person" className="text-on-primary text-[18px]" />}
        </Link>
    );
};

export const IconButton = ({ icon, label, flip, className = '', ...props }) => (
    <button type="button" aria-label={label} title={label} className={`w-10 h-10 flex items-center justify-center rounded-full text-on-surface hover:bg-surface-container-high transition-colors shrink-0 ${className}`} {...props}>
        <Ms name={icon} flip={flip} className="text-[24px]" />
    </button>
);

/** Back to the previous screen of this app, or to `fallback` when the page was opened directly. */
export const goBack = (fallback) => (history.state?.inApp ? history.back() : navigate(fallback));

const BottomSlot = createContext(null);

/** Puts its children in the screen's fixed action bar. */
export function BottomBar({ children }) {
    const slot = useContext(BottomSlot);
    if (!slot) return null;
    return createPortal(
        <div className="actionbar bg-surface-container-lowest/90 backdrop-blur-xl shadow-[0_-4px_16px_rgba(0,0,0,0.06)] px-space-md pt-space-md pb-[calc(env(safe-area-inset-bottom,0px)+16px)]">{children}</div>,
        slot,
    );
}

/** Content fills the window on tablets and computers; only single-column screens stay narrow. */
const WIDTHS = { narrow: 'max-w-[640px]', split: 'max-w-7xl xl:px-space-md', wide: 'max-w-7xl xl:px-space-md' };

/**
 * One screen. On a phone it is the designed screen: `icon` makes it a root screen (icon + title),
 * `back` (the fallback address) a sub screen with a back arrow, `tab` shows the bottom tabs with
 * that one selected. From 768px up the designs' navigation moves to a bar at the top and the
 * content spreads to `width`; from 1024px the bar and a footer are the account design's, and
 * account pages also get the account menu beside them.
 * `bare` has no top bar: a centred column on a phone, the whole window on larger screens, where
 * the page lays itself out.
 */
export function Screen({ title, icon, boxedIcon = false, back, tab, bare = false, width = 'narrow', actions, children }) {
    const user = useUser();
    const [slot, setSlot] = useState(null);
    const { path } = useLocation();
    const roomy = useMedia('(min-width: 768px)');
    const large = useMedia('(min-width: 1024px)');
    const desktop = roomy && !bare;
    const side = desktop && large && Boolean(user) && isAccountPage(path);
    const column = side ? 'w-full' : `mx-auto w-full ${WIDTHS[width]}`;
    const backButton = back !== undefined && <IconButton icon="arrow_back" flip label={t('Back')} className="-ms-2" onClick={() => goBack(back)} />;
    return (
        <div className={`min-h-dvh ${roomy ? 'bg-surface' : 'bg-surface-container-low'}`}>
            <div className={`relative mx-auto w-full min-h-dvh flex flex-col bg-surface ${roomy ? '' : 'max-w-[480px] sm:shadow-[0_0_32px_rgba(20,27,43,0.08)]'}`}>
                {desktop && (large ? <AccountHeader /> : <TopNav />)}
                {!bare && !desktop && (
                    <header className="topbar sticky top-0 z-40 pt-safe bg-surface/85 backdrop-blur-xl shadow-[0_1px_8px_rgba(0,0,0,0.04)]">
                        <div className="h-16 px-margin flex items-center justify-between gap-space-sm">
                            <div className="flex items-center gap-space-xs min-w-0">
                                {backButton}
                                {icon &&
                                    (boxedIcon ? (
                                        <span className="w-9 h-9 rounded-lg bg-surface-container flex items-center justify-center me-1.5">
                                            <Ms name={icon} className="text-primary text-[22px]" />
                                        </span>
                                    ) : (
                                        <Ms name={icon} className="text-primary text-[28px] me-1" />
                                    ))}
                                <h1 className="font-headline-sm text-headline-sm text-on-surface tracking-tight truncate">{title}</h1>
                            </div>
                            <div className="flex items-center gap-space-xs shrink-0">
                                {actions}
                                <UserButton />
                            </div>
                        </div>
                    </header>
                )}
                {/* the same elements at every size, so resizing keeps what a page holds */}
                <div className={side ? 'mx-auto grid w-full max-w-7xl flex-1 grid-cols-[288px_minmax(0,1fr)] items-start xl:px-space-md' : 'contents'}>
                    {side && <AccountNav />}
                    <div className={side ? 'flex min-w-0 flex-col pb-space-md' : 'contents'}>
                        {desktop &&
                            (back !== undefined ? (
                                <div className={`heading flex items-center justify-between gap-space-sm px-margin pt-space-lg ${column}`}>
                                    <div className="flex items-center gap-space-sm min-w-0">
                                        {backButton}
                                        <h1 className="font-headline-md text-headline-md text-on-surface tracking-tight truncate">{title}</h1>
                                    </div>
                                    <div className="flex items-center gap-space-xs shrink-0">{actions}</div>
                                </div>
                            ) : (
                                <h1 className="sr-only">{title}</h1>
                            ))}
                        <BottomSlot.Provider value={slot}>
                            <main id="view" className={`flex-1 flex flex-col ${bare && roomy ? '' : 'pb-space-lg'} ${desktop ? `${column} ${side && back === undefined ? 'pt-space-md' : 'pt-space-sm'}` : 'w-full'}`}>
                                {children}
                            </main>
                        </BottomSlot.Provider>
                        <div className="sticky bottom-0 z-40">
                            <div ref={setSlot} className={desktop ? `${column} overflow-hidden rounded-t-2xl` : ''} />
                            {tab && !desktop && <BottomTabs active={tab} user={user} />}
                        </div>
                    </div>
                </div>
                {desktop && large && <AccountFooter />}
            </div>
        </div>
    );
}
