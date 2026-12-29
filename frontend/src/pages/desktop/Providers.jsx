/** Screen: providers_desktop. */
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { categoryName, t, pickField } from '../../lib/i18n.js';
import { categoryIcon } from '../../lib/categories.js';
import { currentPosition } from '../../lib/browser.js';
import { toastError } from '../../components/overlays.jsx';
import Load from '../../components/Load.jsx';
import { areaName } from '../../components/area.jsx';
import { km } from '../../components/discovery.jsx';
import { EmptyState, Ms } from '../../components/kit.jsx';
import Frame from '../../components/desktop/frame.jsx';
import { optional, photosOf, Picture, stars, useMore } from './shared.jsx';

export default function DesktopProviders({ area, chooseArea, setArea, q, sort }) {
    const filters = { ...area, q, sort: sort === 'distance' && !area.near ? 'name' : sort, limit: 12 };
    const address = (change) => {
        const next = new URLSearchParams();
        for (const [key, value] of Object.entries({ q, sort, ...change })) if (value) next.set(key, value);
        return `/providers?${next}`;
    };
    const sorts = [['name', t('Name')], ['distance', t('Distance: Nearest')]];
    // sorting by distance needs the visitor's location
    const choose = async (next) => {
        try {
            if (next === 'distance' && !area.near) {
                const position = await currentPosition();
                setArea({ near: `${position.latitude},${position.longitude}` });
            }
            navigate(address({ sort: next }), { replace: true });
        } catch (error) {
            toastError(error);
        }
    };
    return (
        <Frame variant="A">
            <main id="view" className="w-full pt-20 bg-surface flex-1">
                <div className="w-full max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin-lg py-space-xl">
                    <div className="flex flex-col gap-space-lg mb-space-xl">
                        <div className="flex items-end justify-between gap-space-md">
                            <div>
                                <div className="flex items-center gap-space-xs text-secondary font-label-sm text-label-sm mb-space-xs">
                                    <span>{t('Cairo Service Network')}</span>
                                    <Ms name="chevron_right" flip className="text-[14px]" />
                                    <span className="text-primary font-medium">{t('Directory')}</span>
                                </div>
                                <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight font-bold">{t('Discover Providers')}</h1>
                            </div>
                            <div className="inline-flex items-center gap-space-sm bg-surface-container-lowest px-4 py-2.5 rounded-xl shadow-sm">
                                <Ms name="location_on" className="text-primary text-[20px]" />
                                <div className="flex flex-col">
                                    <span className="font-label-sm text-label-sm text-secondary leading-none">{t('Current City & Region')}</span>
                                    <span className="font-label-md text-label-md font-semibold text-on-surface leading-tight mt-0.5">
                                        {area.near ? t('Near me') : [area.city, area.area ?? (area.city && t('All areas'))].filter(Boolean).map((v) => t(v)).join(' · ') || areaName(area)}
                                    </span>
                                </div>
                                <button type="button" className="area-button ms-space-md px-2.5 py-1 rounded-lg bg-surface-container font-label-sm text-label-sm text-primary font-semibold hover:bg-surface-container-high transition-colors" onClick={chooseArea}>
                                    {t('Change')}
                                </button>
                            </div>
                        </div>
                        <div className="bg-surface-container-lowest rounded-2xl p-space-md shadow-sm flex gap-space-md items-center justify-between">
                            <form
                                role="search"
                                className="relative w-96 flex items-center"
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    navigate(address({ q: e.currentTarget.q.value.trim() }));
                                }}
                            >
                                <Ms name="search" className="absolute start-3.5 text-secondary text-[20px] pointer-events-none" />
                                <input key={q} name="q" type="search" maxLength={100} defaultValue={q ?? ''} aria-label={t('Search providers')} className="w-full h-11 ps-11 pe-11 bg-surface-container-low rounded-xl font-body-md text-body-md text-on-surface placeholder-secondary focus:outline-none focus:ring-2 focus:ring-primary/20 focus:bg-surface-container-lowest transition-all" placeholder={t('Search providers')} />
                                <Link to="/search?filters=1" aria-label={t('Filters')} className="absolute end-2 p-1.5 rounded-lg text-secondary hover:text-on-surface hover:bg-surface-container transition-colors">
                                    <Ms name="tune" className="text-[20px]" />
                                </Link>
                            </form>
                            {area.city && <Areas area={area} choose={setArea} />}
                        </div>
                    </div>
                    <Load key={JSON.stringify(area)} load={() => api.get('/providers', filters)}>
                        {(result) => <Results result={result} filters={filters} sorts={sorts} sort={filters.sort} choose={choose} />}
                    </Load>
                </div>
            </main>
        </Frame>
    );
}

/** One tap between the neighbourhoods of the chosen city. */
function Areas({ area, choose }) {
    return (
        <Load load={() => api.get('/providers/cities')} quiet>
            {({ data }) => {
                const areas = data.find((c) => c.city === area.city)?.areas ?? [];
                return (
                    <div className="area-chips flex items-center gap-space-xs overflow-x-auto scrollbar-none py-0.5">
                        {[undefined, ...areas.map((a) => a.area)].map((name) => {
                            const on = area.area === name;
                            return (
                                <button type="button" key={name ?? ''} aria-pressed={on} onClick={() => choose(name ? { city: area.city, area: name } : { city: area.city })} className={`shrink-0 px-4 py-2 rounded-full font-label-md text-label-md transition-all ${on ? 'font-semibold shadow-sm bg-primary text-on-primary' : 'font-medium bg-surface-container-low text-secondary hover:text-on-surface hover:bg-surface-container'}`}>
                                    {name ?? t('All')}
                                </button>
                            );
                        })}
                    </div>
                );
            }}
        </Load>
    );
}

function Results({ result, filters, sorts, sort, choose }) {
    const list = useMore('/providers', filters, result);
    return (
        <>
            <div className="flex items-center justify-between mb-space-lg px-space-xs">
                <div className="flex items-center gap-2">
                    <span className="inline-block w-2.5 h-2.5 rounded-full bg-tertiary-container animate-pulse" />
                    <span className="font-label-md text-label-md font-semibold text-on-surface">{t('{n} verified providers', { n: list.total })}</span>
                </div>
                <label className="flex items-center gap-space-xs">
                    <span className="font-label-sm text-label-sm text-secondary me-1">{t('Sorting by:')}</span>
                    <span className="relative inline-flex items-center">
                        <select name="sort" className="appearance-none bg-surface-container-lowest font-label-md text-label-md font-semibold text-on-surface py-2 ps-3 pe-8 rounded-xl shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/20 cursor-pointer" value={sort} onChange={(e) => choose(e.target.value)}>
                            {sorts.map(([id, label]) => (
                                <option key={id} value={id}>
                                    {label}
                                </option>
                            ))}
                        </select>
                        <Ms name="expand_more" className="absolute end-2 text-secondary text-[18px] pointer-events-none" />
                    </span>
                </label>
            </div>
            {list.items.length ? (
                <div className="list grid grid-cols-2 gap-space-lg mb-space-xl">
                    {list.items.map((p) => (
                        <Card key={p.id} provider={p} />
                    ))}
                </div>
            ) : (
                <EmptyState icon="search_off" title={t('No providers found')} />
            )}
            <div className="flex flex-col items-center justify-center gap-space-md pt-space-md">
                {list.total > 0 && <span className="font-body-md text-body-md text-secondary font-medium">{t('Showing {shown} of {total} {noun}', { shown: list.items.length, total: list.total, noun: t('providers') })}</span>}
                {list.hasMore && (
                    <button type="button" className="btn inline-flex items-center justify-center gap-2 h-11 px-6 rounded-xl bg-surface-container text-primary font-label-md text-label-md font-semibold hover:bg-surface-container-high transition-colors shadow-sm" onClick={list.more}>
                        <Ms name="refresh" className="text-[18px]" />
                        <span>{t('Load more')}</span>
                    </button>
                )}
                <div className="inline-flex items-center gap-2 mt-space-xs px-4 py-2 rounded-full bg-surface-container-low text-secondary font-label-sm text-label-sm">
                    <Ms name="info" className="text-[16px] text-primary" />
                    <span>{t('Mawid guarantees real-time calendar accuracy')}</span>
                </div>
            </div>
        </>
    );
}

function Card({ provider: p }) {
    const [services, setServices] = useState([]);
    useEffect(() => {
        let live = true;
        optional(api.get('/services', { providerId: p.id, limit: 8 })).then((list) => live && list && setServices(list));
        return () => {
            live = false;
        };
    }, [p.id]);
    const category = services[0]?.category;
    const instant = services.length > 0 && services.every((s) => s.autoConfirm && !s.requiresPrepayment);
    const to = `/providers/${p.id}`;
    return (
        <article className="provider bg-surface-container-lowest rounded-2xl p-space-md shadow-sm hover:shadow-md transition-all duration-200 flex gap-space-md group">
            <Link to={to} className="relative w-44 min-h-44 rounded-xl overflow-hidden shrink-0 bg-surface-container">
                <span className="absolute inset-0">
                    <Picture src={p.avatar?.thumbUrl ?? photosOf(services)[0]?.thumbUrl} icon="storefront" className="group-hover:scale-105 transition-transform duration-300" />
                </span>
                {category && <span className="absolute top-2.5 start-2.5 px-2.5 py-1 rounded-full bg-surface-container-lowest/90 backdrop-blur-sm text-primary font-label-sm text-[11px] font-bold">{categoryName(category.name)}</span>}
            </Link>
            <div className="flex flex-col justify-between flex-1 min-w-0 py-1">
                <div>
                    <div className="flex items-start justify-between gap-space-xs mb-1 min-h-5">
                        {category ? <span className="px-2.5 py-0.5 rounded-full bg-surface-container-high font-label-sm text-[11px] font-semibold text-primary">{categoryName(category.name)}</span> : <span />}
                        {instant && (
                            <span className="px-2.5 py-0.5 rounded-full bg-tertiary-fixed font-label-sm text-[11px] font-bold text-on-tertiary-fixed flex items-center gap-1">
                                <Ms name="bolt" className="text-[12px]" />
                                {t('Instant Book')}
                            </span>
                        )}
                    </div>
                    <div className="flex items-center gap-1.5 mt-1.5">
                        <h2 className="font-title-md text-title-md font-bold text-on-surface group-hover:text-primary transition-colors truncate">
                            <Link to={to}>{pickField(p, 'businessName')}</Link>
                        </h2>
                        <Ms name="verified" className="text-primary text-[18px]" />
                    </div>
                    <div className="flex items-center gap-space-sm mt-1.5">
                        <div className="flex items-center gap-1 text-on-surface">
                            <Ms name="star" className="text-[16px] text-amber-500" fill />
                            <span className="font-tabular-data text-tabular-data font-bold">{stars(p.rating) ?? t('New')}</span>
                            {p.rating?.count > 0 && <span className="font-body-sm text-body-sm text-secondary">({p.rating.count})</span>}
                        </div>
                        <span className="text-outline-variant">•</span>
                        <div className="flex items-center gap-1 text-secondary font-body-sm text-body-sm min-w-0">
                            <Ms name="location_on" className="text-[15px]" />
                            <span className="truncate">{[p.area ?? p.city, km(p.distanceKm)].filter(Boolean).join(' · ')}</span>
                        </div>
                    </div>
                </div>
                <div className="mt-space-sm bg-surface-container-low/50 -mx-space-md -mb-1 px-space-md py-2.5 rounded-b-xl flex items-center justify-between">
                    <span className="font-body-sm text-body-sm text-on-surface-variant font-medium flex items-center gap-1.5">
                        <Ms name={categoryIcon(category?.icon)} className="text-secondary text-[16px]" />
                        {t('{n} services available', { n: p.servicesCount })}
                    </span>
                    <Link to={to} className="inline-flex items-center gap-1 font-label-md text-label-md font-bold text-primary hover:text-primary-container transition-colors">
                        <span>{t('View Provider')}</span>
                        <Ms name="arrow_forward" flip className="text-[16px] group-hover:translate-x-0.5 transition-transform" />
                    </Link>
                </div>
            </div>
        </article>
    );
}
