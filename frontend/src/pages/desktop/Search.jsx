/** Screens: search_results_desktop and filters_and_sort_desktop. */
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { categoryName, t, pickField, pick } from '../../lib/i18n.js';
import { duration } from '../../lib/format.js';
import { currentPosition } from '../../lib/browser.js';
import { categoryIcon } from '../../lib/categories.js';
import Load from '../../components/Load.jsx';
import { areaName, useArea } from '../../components/area.jsx';
import { km, MoreList } from '../../components/discovery.jsx';
import { MapPreview, Ms } from '../../components/kit.jsx';
import { toastError } from '../../components/overlays.jsx';
import Frame, { soon } from '../../components/desktop/frame.jsx';
import { Amount, amountText, nextSlot, optional, Picture, stars, useFavorites } from './shared.jsx';

/* ------------------------------------------------------------- results */

export function DesktopResults({ categories, result, query, values, area, searchAddress, filtersAddress }) {
    const [saved, toggle] = useFavorites();
    const category = categories.find((c) => c.slug === values.category);
    const total = result.meta.total;
    const chips = [
        category && ['category', categoryName(category.name)],
        area.near && values.radiusKm && ['radiusKm', t('Within {n} km', { n: values.radiusKm })],
        values.minPrice && ['minPrice', t('From {amount}', { amount: amountText(Number(values.minPrice)) })],
        values.maxPrice && ['maxPrice', t('Up to {amount}', { amount: amountText(Number(values.maxPrice)) })],
        values.minRating && ['minRating', `${values.minRating}+`],
        values.maxDuration && ['maxDuration', `≤ ${duration(Number(values.maxDuration))}`],
        values.instantConfirmation && ['instantConfirmation', t('Instant')],
        values.prepaid && ['prepaid', t('Pay when booking')],
    ].filter(Boolean);
    const without = (key) => searchAddress({ ...values, [key]: undefined });
    const place = area.near ? t('Near me') : area.area ? pick(area.area, area.areaAr) : pick(area.city, area.cityAr);
    const submit = (event) => {
        event.preventDefault();
        navigate(searchAddress({ ...values, q: event.currentTarget.q.value.trim() }));
    };

    return (
        <div className="w-full space-y-space-lg">
            <section className="w-full bg-surface-container-lowest rounded-xl shadow-sm p-space-lg space-y-space-md">
                <div className="flex items-center justify-between gap-space-md">
                    <form role="search" className="relative w-full flex-1" onSubmit={submit}>
                        <Ms name="search" className="absolute start-3.5 top-1/2 -translate-y-1/2 text-outline text-[22px] pointer-events-none" />
                        <input key={values.q} name="q" type="search" maxLength={100} defaultValue={values.q ?? ''} aria-label={t('Search services or providers')} className="w-full h-11 ps-11 pe-10 bg-surface rounded-xl font-body-md text-body-md text-on-surface focus:outline-none focus:bg-surface-container-low transition-colors" placeholder={t('Search doctors, salons, legal...')} />
                        {values.q && (
                            <Link to={without('q')} aria-label={t('Clear search')} className="absolute end-3 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-surface-container flex items-center justify-center text-on-surface-variant hover:text-on-surface transition-colors">
                                <Ms name="close" className="text-[16px]" />
                            </Link>
                        )}
                    </form>
                    <Link to={filtersAddress} className="filters-button h-11 px-space-md rounded-xl bg-surface-container-low text-on-surface font-label-md text-label-md hover:bg-surface-container flex items-center gap-space-xs transition-colors">
                        <Ms name="tune" className="text-[20px] text-primary" />
                        <span>{t('Filters')}</span>
                    </Link>
                </div>
                {chips.length > 0 && (
                    <div className="pills flex flex-wrap items-center gap-space-xs pt-space-xs">
                        <span className="font-label-sm text-label-sm text-secondary me-1">{t('Active:')}</span>
                        {chips.map(([key, label]) => (
                            <span key={key} className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-label-sm text-label-sm ${key === 'category' ? 'bg-primary-fixed text-on-primary-fixed' : key === 'instantConfirmation' ? 'bg-tertiary-fixed text-on-tertiary-fixed-variant' : 'bg-surface-container text-on-surface'}`}>
                                {key === 'minRating' && <span className="text-amber-500 font-bold">★</span>}
                                {key === 'instantConfirmation' && <span className="w-1.5 h-1.5 rounded-full bg-tertiary" />}
                                <span>{label}</span>
                                <Link to={without(key)} aria-label={t('Remove {name} filter', { name: label })} className="hover:text-primary transition-colors flex items-center">
                                    <Ms name="close" className="text-[14px]" />
                                </Link>
                            </span>
                        ))}
                    </div>
                )}
            </section>

            <div className="flex items-center justify-between px-space-xs">
                <div className="flex items-center gap-space-xs">
                    <Ms name="explore" className="text-primary text-[20px]" />
                    <span className="font-title-md text-title-md text-on-surface">
                        {t('{n} services', { n: total })} {place ? t('found in {place}', { place }) : t('found')}
                    </span>
                </div>
                <button type="button" className="h-10 px-space-md rounded-xl bg-surface-container-lowest text-on-surface font-label-md text-label-md hover:bg-surface-container shadow-sm flex items-center gap-space-xs transition-colors" onClick={soon}>
                    <Ms name="map" className="text-[18px] text-primary" />
                    <span>{t('Map view')}</span>
                </button>
            </div>

            {result.data.length ? (
                <div className="[&_.list]:grid-cols-3 [&_.list]:gap-gutter-lg">
                    <MoreList path="/services" query={query} first={result} noun={t('services')}>
                        {(s) => <ResultCard key={s.id} service={s} saved={saved.has(s.provider.id)} toggle={() => toggle(s.provider.id)} />}
                    </MoreList>
                </div>
            ) : (
                <div className="empty w-full bg-surface-container-lowest rounded-xl shadow-sm p-space-xl flex flex-col items-center justify-center text-center max-w-2xl mx-auto space-y-space-md">
                    <div className="w-16 h-16 rounded-full bg-surface-container flex items-center justify-center text-outline">
                        <Ms name="search_off" className="text-[36px]" />
                    </div>
                    <div className="space-y-space-xs max-w-md">
                        <h3 className="font-headline-sm text-headline-sm text-on-surface font-bold">{values.q ? t('No services match “{q}”', { q: values.q }) : t('No services match')}</h3>
                        <p className="font-body-md text-body-md text-secondary">{t('Try fewer filters or search for another service.')}</p>
                    </div>
                    <Link to="/search" className="h-11 px-space-lg inline-flex items-center rounded-xl bg-primary text-on-primary font-label-md text-label-md hover:bg-on-primary-fixed-variant transition-colors shadow-sm">{t('Clear filters')}</Link>
                </div>
            )}
        </div>
    );
}

const topRated = (rating) => rating?.count >= 3 && rating.average >= 4.5;

function ResultCard({ service: s, saved, toggle }) {
    const instant = s.autoConfirm && !s.requiresPrepayment;
    const to = `/services/${s.id}`;
    return (
        <article className="service bg-surface-container-lowest rounded-xl shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between overflow-hidden group">
            <div className="p-space-lg space-y-space-md">
                <div className="flex items-start justify-between gap-space-sm">
                    <div className="flex flex-wrap items-center gap-space-xs">
                        {topRated(s.rating) && <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-primary text-on-primary font-label-sm text-label-sm font-semibold tracking-wide uppercase">{t('Top Rated')}</span>}
                        {instant ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-tertiary-fixed text-on-tertiary-fixed-variant font-label-sm text-label-sm font-medium">
                                <span className="w-1.5 h-1.5 rounded-full bg-tertiary" />
                                {t('Instant')}
                            </span>
                        ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-secondary-container text-on-secondary-fixed font-label-sm text-label-sm font-medium">
                                <span className="w-1.5 h-1.5 rounded-full bg-secondary" />
                                {s.requiresPrepayment ? t('Pay when booking') : t('Needs approval')}
                            </span>
                        )}
                    </div>
                    <button type="button" aria-label={saved ? t('Saved') : t('Save')} aria-pressed={saved} className={`hover:text-primary transition-colors p-1 ${saved ? 'text-primary' : 'text-outline'}`} onClick={toggle}>
                        <Ms name={saved ? 'bookmark' : 'bookmark_border'} fill={saved} className="text-[22px]" />
                    </button>
                </div>
                <Link to={`/providers/${s.provider.id}`} className="flex items-center gap-1.5 text-secondary">
                    <span className="font-label-md text-label-md font-semibold text-on-surface">{pickField(s.provider, 'businessName')}</span>
                    <Ms name="verified" className="text-primary text-[18px]" />
                </Link>
                <h2 className="font-headline-sm text-headline-sm text-on-surface group-hover:text-primary transition-colors">
                    <Link to={to}>{pickField(s, 'name')}</Link>
                </h2>
                <div className="space-y-space-xs pt-space-xs">
                    <div className="flex items-center gap-space-xs font-body-sm text-body-sm text-secondary">
                        <Ms name="location_on" className="text-[16px] text-outline" />
                        <span>{[s.provider.area ?? s.provider.city, km(s.provider.distanceKm)].filter(Boolean).join(' • ')}</span>
                    </div>
                    <div className="flex items-center justify-between font-body-sm text-body-sm">
                        <div className="flex items-center gap-space-xs text-secondary">
                            <Ms name="schedule" className="text-[16px] text-outline" />
                            <span>{duration(s.durationMin)}</span>
                        </div>
                        <div className="flex items-center gap-1 font-label-sm text-label-sm text-on-surface font-semibold">
                            <span className="text-amber-500">★</span>
                            <span>{stars(s.rating) ?? t('New')}</span>
                            {s.rating?.count > 0 && <span className="text-secondary font-normal">({s.rating.count})</span>}
                        </div>
                    </div>
                </div>
            </div>
            <div className="px-space-lg py-space-md bg-surface-container-low flex items-center justify-between mt-space-sm">
                <div>
                    <span className="font-body-sm text-body-sm text-secondary block leading-none mb-1">{t('Starting from')}</span>
                    <Amount value={s.price} currency={s.currency} className="font-headline-md text-headline-md text-on-surface font-bold" />
                </div>
                <Link to={to} className={`h-10 px-space-md rounded-xl font-label-md text-label-md transition-colors flex items-center gap-1 ${s.autoConfirm ? 'bg-primary text-on-primary hover:bg-on-primary-fixed-variant shadow-sm' : 'bg-surface-container-highest text-on-surface hover:bg-secondary-container'}`}>
                    <span>{s.autoConfirm ? t('Book') : t('Request')}</span>
                    <Ms name="arrow_forward" flip className="text-[18px]" />
                </Link>
            </div>
        </article>
    );
}

/* ------------------------------------------------------------- filters */

const PRICE_LIMIT = 3000;
const BARS = 12;

const option = (on, extra = '') =>
    `rounded-xl transition-all flex items-center justify-center ${extra} ${on ? 'bg-primary text-on-primary shadow-sm font-semibold' : 'bg-surface-container text-on-surface hover:bg-surface-container-high'}`;

const Heading = ({ icon, children }) => (
    <div className="flex items-center gap-2">
        <Ms name={icon} className="text-primary text-[20px]" />
        <h2 className="font-title-md text-title-md text-on-surface font-semibold">{children}</h2>
    </div>
);

export function DesktopFilters({ values, searchAddress }) {
    const [area, chooseArea, setArea] = useArea();
    const [f, setF] = useState(values);
    const set = (change) => setF((old) => ({ ...old, ...change }));
    const [found, setFound] = useState({});
    const key = JSON.stringify([f, area]);
    useEffect(() => {
        let live = true;
        const timer = setTimeout(async () => {
            const sort = f.sort === 'distance' && !area.near ? 'rating' : (f.sort ?? (area.near ? 'distance' : 'rating'));
            const query = { ...f, ...area, sort, radiusKm: area.near ? f.radiusKm : undefined };
            try {
                const [matches, anyPrice, instant] = await Promise.all([
                    api.get('/services', { ...query, limit: 1 }),
                    // the chart shows how the prices are spread before the price filter
                    api.get('/services', { ...query, minPrice: undefined, maxPrice: undefined, limit: 100 }),
                    api.get('/services', { ...query, instantConfirmation: 'true', limit: 1 }),
                ]);
                const first = matches.data[0];
                const provider = first && (await optional(api.get(`/providers/${first.provider.id}`)));
                const next = first && (await nextSlot(first.id));
                if (live) setFound({ count: matches.meta.total, prices: anyPrice.data.map((s) => s.price), instant: instant.meta.total, first, provider, next });
            } catch (error) {
                if (live) setFound({});
                toastError(error);
            }
        }, 300);
        return () => {
            live = false;
            clearTimeout(timer);
        };
    }, [key]);

    const low = Math.min(Number(f.minPrice ?? 0), PRICE_LIMIT);
    const high = Math.min(Number(f.maxPrice ?? PRICE_LIMIT), PRICE_LIMIT);
    const radius = Number(f.radiusKm ?? 10);
    const chooseRadius = async (n) => {
        try {
            if (!area.near) {
                const p = await currentPosition();
                setArea({ near: `${p.latitude},${p.longitude}` });
            }
            set({ radiusKm: String(n) });
        } catch (error) {
            toastError(error);
        }
    };

    return (
        <Load load={() => api.get('/categories')}>
            {({ data: categories }) => {
                const category = categories.find((c) => c.slug === f.category);
                const summary = [
                    category && categoryName(category.name),
                    area.near && `≤ ${t('{n} km', { n: radius })}`,
                    (f.minPrice || f.maxPrice) && `${amountText(low)} – ${amountText(high)}`,
                    f.minRating && `≥ ${f.minRating}★`,
                    f.maxDuration && `≤ ${duration(Number(f.maxDuration))}`,
                    f.instantConfirmation && t('Instant'),
                    f.prepaid && t('Pay when booking'),
                ].filter(Boolean);
                const prices = found.prices ?? [];
                const top = Math.max(...prices, 1);
                const counts = Array.from({ length: BARS }, (_, i) => prices.filter((p) => Math.min(Math.floor((p / top) * BARS), BARS - 1) === i).length);
                const most = Math.max(...counts, 1);
                const first = found.first;
                const results = searchAddress(f);
                return (
                    <div className="flex flex-col w-full">
                        <div className="w-full flex items-end justify-between gap-space-md mb-space-xl">
                            <div>
                                <div className="flex items-center gap-space-xs text-secondary font-label-sm text-label-sm mb-1">
                                    <Link to="/" className="hover:text-primary transition-colors">{t('Cairo Hub')}</Link>
                                    <span>/</span>
                                    <Link to="/search" className="hover:text-primary transition-colors">{t('Explore')}</Link>
                                    <span>/</span>
                                    <span className="text-on-surface font-semibold">{t('Filters & sort')}</span>
                                </div>
                                <div className="flex items-center gap-space-sm">
                                    <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight">{t('Refine Cairo Appointments')}</h1>
                                    <span className="px-2.5 py-1 rounded-full bg-secondary-container text-on-secondary-container font-label-sm text-label-sm whitespace-nowrap">{t('{n} active parameters', { n: summary.length })}</span>
                                </div>
                            </div>
                            <div className="flex items-center gap-space-md">
                                <button type="button" className="area-button px-4 py-2 rounded-xl bg-surface-container-low shadow-sm flex items-center gap-3 text-start" onClick={chooseArea}>
                                    <Ms name="explore" className="text-primary text-[20px]" />
                                    <span className="flex flex-col">
                                        <span className="font-label-sm text-label-sm text-secondary">{t('Active Region')}</span>
                                        <span className="font-title-md text-title-md text-on-surface whitespace-nowrap">{areaName(area)}</span>
                                    </span>
                                </button>
                                <div className="px-4 py-2 rounded-xl bg-surface-container-low shadow-sm flex items-center gap-3">
                                    <Ms name="bolt" className="text-tertiary-container text-[20px]" />
                                    <div className="flex flex-col">
                                        <span className="font-label-sm text-label-sm text-secondary">{t('Instant Booking')}</span>
                                        <span className="font-title-md text-title-md text-on-surface whitespace-nowrap">{t('{n} services', { n: found.instant ?? '…' })}</span>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="filters grid grid-cols-12 gap-space-xl items-start">
                            <div className="col-span-8 flex flex-col gap-space-lg">
                                <div className="bg-surface-container-lowest rounded-xl shadow-sm p-6">
                                    <div className="flex flex-col gap-space-lg">
                                        <div className="space-y-space-sm">
                                            <div className="flex items-center justify-between">
                                                <Heading icon="category">{t('Category')}</Heading>
                                                {category && <span className="font-label-sm text-label-sm px-2.5 py-0.5 rounded-full bg-primary-fixed text-on-primary-fixed font-medium">{t('Selected: {name}', { name: categoryName(category.name) })}</span>}
                                            </div>
                                            <div className="grid grid-cols-4 gap-space-sm pt-1">
                                                <button type="button" aria-pressed={!f.category} className={option(!f.category, 'h-11 px-4 gap-2 font-label-md text-label-md')} onClick={() => set({ category: undefined })}>
                                                    <Ms name="apps" className="text-[18px]" />
                                                    <span>{t('All categories')}</span>
                                                </button>
                                                {categories.map((c) => (
                                                    <button type="button" key={c.id} aria-pressed={f.category === c.slug} className={option(f.category === c.slug, 'h-11 px-4 gap-2 font-label-md text-label-md')} onClick={() => set({ category: c.slug })}>
                                                        <Ms name={categoryIcon(c.icon)} className="text-[18px]" />
                                                        <span className="truncate">{categoryName(c.name)}</span>
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                        <div className="w-full h-px bg-surface-container" />
                                        <div className="space-y-space-sm">
                                            <div className="flex items-center justify-between">
                                                <Heading icon="near_me">{t('Distance')}</Heading>
                                                <span className="font-label-sm text-label-sm px-2.5 py-0.5 rounded-full bg-secondary-container text-on-secondary-container font-medium">
                                                    {area.near ? t('Within {n} km radius', { n: radius }) : t('Uses your current location')}
                                                </span>
                                            </div>
                                            <div className="grid grid-cols-5 gap-space-sm pt-1">
                                                {[2, 5, 10, 25, 50].map((n) => (
                                                    <button type="button" key={n} aria-pressed={Boolean(area.near) && radius === n} className={option(Boolean(area.near) && radius === n, 'h-11 font-tabular-data text-tabular-data')} onClick={() => chooseRadius(n)}>
                                                        {t('{n} km', { n })}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div className="bg-surface-container-lowest rounded-xl shadow-sm p-6">
                                    <div className="flex flex-col gap-space-md">
                                        <div className="flex items-center justify-between">
                                            <Heading icon="payments">{t('Price range (EGP)')}</Heading>
                                            <div className="flex items-baseline gap-1 px-3 py-1 rounded-xl bg-surface-container text-primary font-tabular-data text-headline-sm">
                                                <span>
                                                    {amountText(low)} – {high >= PRICE_LIMIT ? `${amountText(PRICE_LIMIT)}+` : amountText(high)}
                                                </span>
                                            </div>
                                        </div>
                                        <div className="py-4 px-2" dir="ltr">
                                            <div className="w-full h-12 flex items-end gap-1 mb-1 px-1" aria-hidden="true">
                                                {counts.map((n, i) => (
                                                    <div key={i} className="w-full bg-primary rounded-t transition-all" style={{ height: `${10 + (n / most) * 90}%`, opacity: 0.1 + (n / most) * 0.9 }} />
                                                ))}
                                            </div>
                                            <div className="relative w-full h-3 bg-surface-container rounded-full flex items-center">
                                                <div className="absolute h-full bg-primary rounded-full" style={{ left: `${(low / PRICE_LIMIT) * 100}%`, right: `${100 - (high / PRICE_LIMIT) * 100}%` }} />
                                                {[low, high].map((v, i) => (
                                                    <div key={i} className="absolute -ml-3 w-6 h-6 rounded-full bg-surface-container-lowest shadow-md flex items-center justify-center" style={{ left: `calc(${(v / PRICE_LIMIT) * 100}% + ${0.75 - (v / PRICE_LIMIT) * 1.5}rem)` }}>
                                                        <div className="w-2.5 h-2.5 rounded-full bg-primary" />
                                                    </div>
                                                ))}
                                                <input className="range ghost absolute inset-x-0 top-1/2 -translate-y-1/2 w-full" type="range" name="minPrice" aria-label={t('Min price')} min={0} max={PRICE_LIMIT} step={10} value={low} onChange={(e) => set({ minPrice: Number(e.target.value) ? String(Math.min(Number(e.target.value), high)) : undefined })} />
                                                <input
                                                    className="range ghost absolute inset-x-0 top-1/2 -translate-y-1/2 w-full"
                                                    type="range"
                                                    name="maxPrice"
                                                    aria-label={t('Max price')}
                                                    min={0}
                                                    max={PRICE_LIMIT}
                                                    step={10}
                                                    value={high}
                                                    onChange={(e) => {
                                                        const next = Math.max(Number(e.target.value), low);
                                                        set({ maxPrice: next >= PRICE_LIMIT ? undefined : String(next) });
                                                    }}
                                                />
                                            </div>
                                        </div>
                                        <div className="flex items-center justify-between text-secondary font-body-sm text-body-sm pt-1">
                                            {prices.length > 0 && (
                                                <>
                                                    <span className="flex items-center gap-1 font-medium">
                                                        <Ms name="check_circle" className="text-[16px] text-tertiary" />
                                                        {t('Starting {amount}', { amount: amountText(Math.min(...prices)) })}
                                                    </span>
                                                    <span className="flex items-center gap-1">
                                                        <Ms name="analytics" className="text-[16px] text-outline" />
                                                        {t('Average booking: ~{amount}', { amount: amountText(Math.round(prices.reduce((a, b) => a + b, 0) / prices.length)) })}
                                                    </span>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-space-lg">
                                    <div className="bg-surface-container-lowest rounded-xl shadow-sm p-6 flex flex-col justify-between">
                                        <div>
                                            <div className="mb-space-sm">
                                                <Heading icon="star_rate">{t('Minimum rating')}</Heading>
                                            </div>
                                            <p className="font-body-sm text-body-sm text-secondary mb-space-md">{t('Filter verified patient & client reviews across Greater Cairo')}</p>
                                        </div>
                                        <div className="grid grid-cols-4 gap-space-xs">
                                            {[undefined, '3', '4', '4.5'].map((n) => (
                                                <button type="button" key={n ?? 'any'} aria-pressed={f.minRating === n} className={option(f.minRating === n, 'h-10 px-2 font-label-md text-label-md')} onClick={() => set({ minRating: n })}>
                                                    {n ? `★ ${n}+` : t('Any')}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <div className="bg-surface-container-lowest rounded-xl shadow-sm p-6 flex flex-col justify-between">
                                        <div>
                                            <div className="mb-space-sm">
                                                <Heading icon="timelapse">{t('Maximum duration')}</Heading>
                                            </div>
                                            <p className="font-body-sm text-body-sm text-secondary mb-space-md">{t('Scheduled consultation and active chair treatment timeframe')}</p>
                                        </div>
                                        <div className="grid grid-cols-4 gap-space-xs">
                                            {[15, 30, 60, 90].map((n) => {
                                                const on = f.maxDuration === String(n);
                                                return (
                                                    <button type="button" key={n} aria-pressed={on} className={option(on, 'h-10 px-2 font-label-md text-label-md')} onClick={() => set({ maxDuration: on ? undefined : String(n) })}>
                                                        {duration(n)}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="col-span-4 flex flex-col gap-space-lg">
                                <div className="bg-surface-container-lowest rounded-xl shadow-sm p-6 flex flex-col gap-space-md">
                                    <div className="flex items-center justify-between pb-space-sm">
                                        <span className="font-label-md text-label-md text-on-surface font-bold uppercase tracking-wider">{t('Criteria Summary')}</span>
                                        <span className="px-2 py-0.5 rounded-full bg-tertiary-fixed text-on-tertiary-fixed font-label-sm text-label-sm font-semibold">{t('Real-time sync')}</span>
                                    </div>
                                    <div className="flex flex-wrap gap-1.5">
                                        {summary.map((label) => (
                                            <span key={label} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-container-low text-on-surface font-label-sm text-label-sm font-medium">
                                                <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                                                {label}
                                            </span>
                                        ))}
                                        {!summary.length && <span className="font-body-sm text-body-sm text-secondary">{t('No filters yet')}</span>}
                                    </div>
                                    <div className="h-px bg-surface-container my-1" />
                                    <div className="flex flex-col gap-space-sm">
                                        <Link to={results} className="apply w-full h-[52px] rounded-xl bg-primary text-on-primary font-title-md text-title-md font-bold shadow-md hover:bg-on-primary-fixed-variant active:scale-[0.99] transition-all flex items-center justify-center gap-2">
                                            <span>{found.count === undefined ? t('Show results') : t('Show {n} results', { n: found.count })}</span>
                                            <Ms name="arrow_forward" flip className="text-[20px]" />
                                        </Link>
                                        <button type="button" className="w-full h-11 rounded-xl hover:bg-surface-container text-secondary hover:text-on-surface font-label-md text-label-md font-medium transition-all flex items-center justify-center gap-2" onClick={() => setF({ q: values.q })}>
                                            <Ms name="restart_alt" className="text-[18px]" />
                                            <span>{t('Reset')}</span>
                                        </button>
                                    </div>
                                </div>
                                {first && (
                                    <div className="bg-surface-container-lowest rounded-xl shadow-sm p-5 flex flex-col gap-space-md">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="font-label-sm text-label-sm font-bold uppercase tracking-wider text-secondary">{t('Matching Provider Preview')}</span>
                                            {found.next?.today && (
                                                <span className="px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#065F46] font-label-sm text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-[#059669]" />
                                                    {t('Available Today')}
                                                </span>
                                            )}
                                        </div>
                                        <Link to={`/services/${first.id}`} className="flex gap-space-md">
                                            <span className="w-20 h-20 rounded-xl overflow-hidden shadow-sm shrink-0 bg-surface-container">
                                                <Picture src={first.images[0]?.thumbUrl} />
                                            </span>
                                            <span className="flex flex-col min-w-0">
                                                <span className="font-title-md text-title-md text-on-surface font-bold truncate">{pickField(first.provider, 'businessName')}</span>
                                                <span className="font-body-sm text-body-sm text-secondary truncate">{categoryName(first.category.name)}</span>
                                                <span className="flex items-center gap-space-sm mt-1 text-on-surface font-label-sm text-label-sm">
                                                    <span className="flex items-center text-primary font-semibold">
                                                        <Ms name="star" className="text-[16px] me-0.5" />
                                                        {stars(first.rating) ?? t('New')}
                                                    </span>
                                                    {first.rating?.count > 0 && <span className="text-secondary">({first.rating.count})</span>}
                                                    {km(first.provider.distanceKm) && <span className="text-secondary">• {km(first.provider.distanceKm)}</span>}
                                                </span>
                                            </span>
                                        </Link>
                                        <div className="rounded-xl bg-surface-container-low p-3.5 flex items-center justify-between gap-2">
                                            <div className="flex flex-col min-w-0">
                                                <span className="font-label-sm text-label-sm text-secondary truncate">{first.name}</span>
                                                <span className="font-tabular-data text-tabular-data text-on-surface">{duration(first.durationMin)}</span>
                                            </div>
                                            <div className="text-end">
                                                <span className="font-title-md text-title-md font-bold text-primary whitespace-nowrap">{amountText(first.price, first.currency)}</span>
                                                <span className="block font-label-sm text-[10px] text-secondary">{first.requiresPrepayment ? t('Pay when booking') : t('Pay at the visit')}</span>
                                            </div>
                                        </div>
                                        {found.provider?.location && (
                                            <div className="relative">
                                                <MapPreview location={found.provider.location} className="h-32 shadow-inner" />
                                                <div className="pointer-events-none absolute inset-x-3 bottom-3 px-3 py-1.5 rounded-lg bg-surface-container-lowest/90 backdrop-blur-sm flex items-center justify-between">
                                                    <span className="font-label-sm text-label-sm font-medium text-on-surface flex items-center gap-1 truncate">
                                                        <Ms name="location_on" className="text-primary text-[14px]" />
                                                        {[found.provider.area, found.provider.city].filter(Boolean).join(', ')}
                                                    </span>
                                                    {km(first.provider.distanceKm) && <span className="font-tabular-data text-[11px] text-primary font-semibold">{km(first.provider.distanceKm)}</span>}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                );
            }}
        </Load>
    );
}

/** The frame and main area of both screens. */
export const DesktopSearch = ({ children }) => (
    <Frame variant="A">
        <main id="view" className="w-full pt-20 bg-surface flex-1">
            <div className="max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin-lg py-space-lg">{children}</div>
        </main>
    </Frame>
);
