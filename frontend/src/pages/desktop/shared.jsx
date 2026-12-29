/** Small helpers of the desktop screens. */
import { useEffect, useState } from 'react';
import { api, session } from '../../api/client.js';
import { useMedia } from '../../hooks.js';
import { navigate } from '../../router.jsx';
import { getLocale, t } from '../../lib/i18n.js';
import { calendarDate, time, WEEKDAYS, ymdIn, addDays } from '../../lib/format.js';
import { loginPath } from '../../lib/paths.js';
import { Ms } from '../../components/kit.jsx';
import Frame from '../../components/desktop/frame.jsx';
import Load from '../../components/Load.jsx';
import { toast, toastError } from '../../components/overlays.jsx';

/** The desktop designs apply from this width; below it the phone designs are used. */
export const useLarge = () => useMedia('(min-width: 1024px)');

/** The icon and the second line of each category card. */
export const CATEGORY = {
    clinics: ['local_hospital', 'Medical care'],
    dental: ['dentistry', 'Oral wellness'],
    barber: ['content_cut', "Men's styling"],
    beauty: ['spa', 'Hair & beauty'],
    fitness: ['fitness_center', 'Personal training'],
    photography: ['photo_camera', 'Photo sessions'],
};

export const initials = (name = '') =>
    name
        .replace(/^(dr\.?|د\.?)\s+/i, '')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0])
        .join('')
        .toUpperCase();

/** The designs write the currency after the number: "400 EGP". */
function amountParts(amount, currency = 'EGP') {
    const parts = new Intl.NumberFormat(getLocale() === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { style: 'currency', currency, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2 }).formatToParts(amount);
    const unit = parts.find((p) => p.type === 'currency')?.value;
    return [parts.filter((p) => !['currency', 'literal'].includes(p.type)).map((p) => p.value).join(''), unit];
}

export const amountText = (amount, currency) => `\u2068${amountParts(amount, currency).join(' ')}\u2069`;

export function Amount({ value, currency, className = '', unitClass = 'font-label-sm text-label-sm font-normal text-secondary' }) {
    const [number, unit] = amountParts(value, currency);
    return (
        <span className={`whitespace-nowrap ${className}`}>
            {number} <span className={unitClass}>{unit}</span>
        </span>
    );
}

export const stars = (rating) => (rating?.count ? Number(rating.average).toFixed(1) : null);

export const Picture = ({ src, icon = 'image', className = '', alt = '' }) =>
    src ? (
        <img className={`w-full h-full object-cover ${className}`} src={src} alt={alt} loading="lazy" />
    ) : (
        <span className="w-full h-full flex items-center justify-center text-primary" aria-hidden="true">
            <Ms name={icon} className="text-[32px] opacity-60" />
        </span>
    );

/** The data of a request for an extra that the page can do without. */
export const optional = (request) => request.then((r) => r.data, () => null);

/** The photos of a provider's services: the first of each service, then the rest. */
export const photosOf = (services) => [...services.flatMap((s) => s.images.slice(0, 1)), ...services.flatMap((s) => s.images.slice(1))];

/** Whether the weekly hours include today; null when they are unknown. */
export function openToday(week) {
    if (!week?.hours?.length) return null;
    const today = WEEKDAYS[new Date(`${ymdIn(Date.now(), week.timezone)}T12:00:00Z`).getUTCDay()];
    return week.hours.some((h) => h.weekday === today);
}

/** "Today, 16:30" for the first free time of the coming week; null when there is none. */
export async function nextSlot(serviceId, staffId) {
    const data = await optional(api.get(`/services/${serviceId}/slots`, { days: 7, staffId }));
    const day = data?.days.find((d) => d.slots.length);
    if (!day) return null;
    const today = ymdIn(Date.now(), data.timezone);
    const name = day.date === today ? t('Today') : day.date === addDays(today, 1) ? t('Tomorrow') : calendarDate(day.date);
    return { date: day.date, startAt: day.slots[0].startAt, slots: day.slots, timezone: data.timezone, day: name, today: day.date === today, label: `${name}, ${time(day.slots[0].startAt, data.timezone)}` };
}

/** The visitor's saved providers, with a switch that asks visitors to sign in first. */
export function useFavorites() {
    const [saved, setSaved] = useState(() => new Set());
    useEffect(() => {
        let live = true;
        if (session.user) optional(api.get('/me/favorites', { limit: 100 })).then((list) => live && list && setSaved(new Set(list.map((p) => p.id))));
        return () => {
            live = false;
        };
    }, []);
    const toggle = async (id) => {
        if (!session.user) return navigate(loginPath());
        const on = saved.has(id);
        try {
            await api[on ? 'del' : 'put'](`/me/favorites/providers/${id}`);
            setSaved((old) => {
                const next = new Set(old);
                next[on ? 'delete' : 'add'](id);
                return next;
            });
            toast(on ? t('Removed from favorites') : t('Added to favorites'));
        } catch (error) {
            toastError(error);
        }
    };
    return [saved, toggle];
}

/** Share through the system sheet where there is one, otherwise copy the address. */
export async function share(title) {
    try {
        if (navigator.share) return await navigator.share({ title, url: location.href });
        await navigator.clipboard.writeText(location.href);
        toast(t('Link copied'));
    } catch (error) {
        if (error?.name !== 'AbortError') toast(location.href);
    }
}

/** The first page of a list, and the following pages added by `more()`. */
export function useMore(path, query, first) {
    const [list, setList] = useState({ items: first.data, page: first.meta.page ?? 1 });
    const total = first.meta.total ?? list.items.length;
    const more = async () => {
        try {
            const next = await api.get(path, { ...query, page: list.page + 1 });
            setList((l) => ({ items: [...l.items, ...next.data], page: l.page + 1 }));
        } catch (error) {
            toastError(error);
        }
    };
    return { items: list.items, total, hasMore: list.items.length < total, more };
}

/** A team member's avatar: their initials. `className` gives the size and shape. */
export function StaffFace({ name = '', className = '', text = 'font-title-md text-title-md' }) {
    return (
        <span title={name} className={`flex items-center justify-center shrink-0 bg-surface-container text-primary font-bold ${text} ${className}`} aria-hidden="true">
            {initials(name)}
        </span>
    );
}

/** A desktop screen whose data is loaded first: the frame is there while it loads. */
export const Loaded = ({ variant = 'A', load, children }) => (
    <Load
        load={load}
        frame={(state) => (
            <Frame variant={variant}>
                <main id="view" className="w-full pt-20 flex-1">{state}</main>
            </Frame>
        )}
    >
        {children}
    </Load>
);
