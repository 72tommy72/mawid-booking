/** Pieces shared by the discovery screens: discover_home, search_results, category_page, providers. */
import { useState } from 'react';
import { api } from '../api/client.js';
import { Link } from '../router.jsx';
import { t, pickField } from '../lib/i18n.js';
import { duration, placeName, placeText } from '../lib/format.js';
import { Button } from './ui.jsx';
import { btn, card, Img, Ms, Price, Score } from './kit.jsx';

/** Wrapped in a Unicode isolate, so number and unit stay together next to other text. */
export const km = (distance) => (distance === undefined || distance === null ? null : `\u2068${t('{n} km', { n: distance })}\u2069`);

/** Instant, needs approval or pay when booking. */
export function BookingKind({ service: s, className = '' }) {
    const [box, dot, label] = s.requiresPrepayment
        ? ['bg-amber-50 text-amber-800', 'bg-amber-500', t('Pay when booking')]
        : s.autoConfirm
            ? ['bg-tertiary-fixed text-on-tertiary-fixed', 'bg-tertiary', t('Instant')]
            : ['bg-surface-container-high text-on-surface-variant', 'bg-secondary', t('Needs approval')];
    return (
        <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-label-sm text-label-sm whitespace-nowrap ${box} ${className}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
            {label}
        </span>
    );
}

/** The large card of the home screen. */
export function FeatureCard({ service: s }) {
    const [box, dot, label] = s.requiresPrepayment
        ? ['bg-surface-container-lowest/90 text-on-surface', 'bg-amber-500', t('Pay when booking')]
        : s.autoConfirm
            ? ['bg-tertiary-container/90 text-on-tertiary', 'bg-on-tertiary-container', t('Instant confirmation')]
            : ['bg-surface-container-lowest/90 text-on-surface', 'bg-secondary', t('Needs approval')];
    const place = placeName(s.provider);
    return (
        <Link to={`/services/${s.id}`} className={`service ${card} p-4 flex flex-col gap-space-sm active:scale-[0.99] transition-transform`}>
            <div className="relative w-full h-40 rounded-lg overflow-hidden bg-surface-container md:h-auto md:aspect-video md:max-h-64">
                <Img src={s.images[0]?.thumbUrl} className="w-full h-full" />
                <div className={`absolute top-2 start-2 px-2.5 py-1 rounded-full backdrop-blur-sm shadow-sm flex items-center gap-1 ${box}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
                    <span className="text-[11px] font-semibold">{label}</span>
                </div>
                <div className="absolute top-2 end-2 px-2 py-1 rounded-full bg-surface-container-lowest/90 backdrop-blur-sm shadow-sm">
                    <Score rating={s.rating} />
                </div>
            </div>
            <div className="flex flex-col gap-space-xs mt-1">
                <div className="flex items-start justify-between gap-space-sm">
                    <div className="min-w-0">
                        <h4 className="font-title-md text-title-md text-on-surface leading-tight">{pickField(s, 'name')}</h4>
                        <p className="font-body-sm text-body-sm text-on-surface-variant">{pickField(s.provider, 'businessName')}</p>
                    </div>
                    <div className="shrink-0 text-end">
                        <Price amount={s.price} currency={s.currency} />
                    </div>
                </div>
                <div className="flex items-center justify-between pt-space-xs mt-space-xs gap-space-sm">
                    <div className="flex items-center gap-space-md text-on-surface-variant font-body-sm text-body-sm min-w-0">
                        {place && (
                            <span className="flex items-center gap-1 min-w-0">
                                <Ms name="location_on" className="text-[16px]" />
                                <span className="truncate">
                                    {place}
                                    {s.provider.distanceKm !== undefined && ` · ${km(s.provider.distanceKm)}`}
                                </span>
                            </span>
                        )}
                        <span className="flex items-center gap-1 whitespace-nowrap">
                            <Ms name="schedule" className="text-[16px]" />
                            {duration(s.durationMin)}
                        </span>
                    </div>
                    <span className={btn.small}>{t('Book')}</span>
                </div>
            </div>
        </Link>
    );
}

/** The search term in bold where it appears. */
function Highlight({ text, term, className }) {
    const at = term ? text.toLocaleLowerCase().indexOf(term.toLocaleLowerCase()) : -1;
    if (at < 0) return text;
    return (
        <>
            {text.slice(0, at)}
            <strong className={className}>{text.slice(at, at + term.length)}</strong>
            {text.slice(at + term.length)}
        </>
    );
}

/** One search result. */
export function ResultCard({ service: s, term }) {
    return (
        <Link to={`/services/${s.id}`} className={`service ${card} p-4 hover:shadow-md transition-shadow flex flex-col gap-3`}>
            <div className="flex items-start gap-3">
                <Img src={s.images[0]?.thumbUrl} className="w-20 h-20 rounded-lg shrink-0" />
                <div className="flex-1 min-w-0 flex flex-col justify-between min-h-20">
                    <div>
                        <span className="block font-label-sm text-label-sm text-on-surface-variant truncate">
                            <Highlight text={pickField(s.provider, 'businessName')} term={term} className="text-on-surface font-semibold" />
                        </span>
                        <h2 className="font-title-md text-title-md text-on-surface leading-tight mt-0.5 truncate">
                            <Highlight text={pickField(s, 'name')} term={term} className="text-primary font-bold" />
                        </h2>
                    </div>
                    <div className="flex items-center gap-2 text-on-surface-variant font-body-sm text-body-sm">
                        <span className="truncate">{placeName(s.provider)}</span>
                        {s.provider.distanceKm !== undefined && (
                            <>
                                <span>•</span>
                                <span className="shrink-0 text-primary font-medium">{km(s.provider.distanceKm)}</span>
                            </>
                        )}
                    </div>
                </div>
            </div>
            <div className="h-px w-full bg-surface-container" />
            <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-3">
                    <span className="flex items-center gap-1 text-on-surface-variant font-body-sm text-body-sm">
                        <Ms name="schedule" className="text-[16px]" />
                        {duration(s.durationMin)}
                    </span>
                    <Score rating={s.rating} />
                </div>
                <div className="flex items-center gap-2">
                    <Price amount={s.price} currency={s.currency} className="font-tabular-data text-tabular-data text-on-surface" />
                    <BookingKind service={s} />
                </div>
            </div>
        </Link>
    );
}

/** A provider in the horizontal "Near you" strip. */
export function ProviderTile({ provider: p }) {
    return (
        <Link to={`/providers/${p.id}`} className={`provider w-64 md:w-auto ${card} overflow-hidden shrink-0 snap-start flex flex-col`}>
            <div className="h-32 w-full relative bg-surface-container md:h-auto md:aspect-[12/5] md:max-h-60">
                <Img src={p.avatar?.url} icon="storefront" className="w-full h-full" />
                {p.distanceKm !== undefined && (
                    <div className="absolute bottom-2 start-2 px-2 py-0.5 rounded-full bg-surface-container-lowest/90 backdrop-blur-sm flex items-center gap-1">
                        <Ms name={p.distanceKm < 2 ? 'directions_walk' : 'directions_car'} className="text-[14px] text-primary" />
                        <span className="text-[11px] font-semibold text-on-surface">{km(p.distanceKm)}</span>
                    </div>
                )}
            </div>
            <div className="p-space-md flex flex-col gap-space-xs">
                <div className="flex items-center justify-between gap-space-sm">
                    <h5 className="font-title-md text-title-md text-on-surface truncate">{pickField(p, 'businessName')}</h5>
                    {p.rating?.count > 0 && (
                        <span className="flex items-center gap-0.5">
                            <Ms name="star" fill className="text-[15px] text-amber-500" />
                            <span className="font-tabular-data text-tabular-data text-on-surface">{Number(p.rating.average).toFixed(1)}</span>
                        </span>
                    )}
                </div>
                <p className="font-body-sm text-body-sm text-on-surface-variant truncate">{[p.area, p.city].filter(Boolean).map((v) => t(v)).join(' · ')}</p>
                <div className="mt-space-xs pt-space-xs flex items-center justify-between">
                    <span className="font-label-sm text-label-sm text-primary bg-surface-container-low px-2 py-0.5 rounded-md font-medium">{t('{n} services', { n: p.servicesCount })}</span>
                    <span className="font-label-sm text-label-sm text-on-surface-variant">{p.rating?.count ? t('{n} reviews', { n: p.rating.count }) : t('No reviews yet')}</span>
                </div>
            </div>
        </Link>
    );
}

/** A provider row of the providers screen. */
export function ProviderRow({ provider: p }) {
    return (
        <Link to={`/providers/${p.id}`} className={`provider ${card} p-4 hover:shadow-md active:scale-[0.99] transition-all flex flex-col gap-3`}>
            <div className="flex items-start gap-3.5">
                <Img src={p.avatar?.thumbUrl} icon="storefront" className="w-16 h-16 rounded-xl shrink-0" />
                <div className="flex-1 min-w-0">
                    <div className="flex justify-end mb-1">
                        <Score rating={p.rating} />
                    </div>
                    <h2 className="font-title-md text-title-md text-on-surface font-semibold truncate leading-snug">{pickField(p, 'businessName')}</h2>
                    <div className="flex items-center gap-1 text-secondary font-body-sm text-body-sm mt-0.5">
                        <Ms name="location_on" className="text-[15px] text-outline" />
                        <span className="truncate">{placeText(p)}</span>
                    </div>
                </div>
            </div>
            <div className="flex items-center justify-between pt-2.5">
                <span className="inline-flex items-center gap-1 text-secondary font-label-sm text-label-sm">
                    <Ms name="medical_services" className="text-[16px] text-primary" />
                    {t('{n} services available', { n: p.servicesCount })}
                </span>
                <Ms name="chevron_right" flip className="text-outline text-[20px]" />
            </div>
        </Link>
    );
}

/** The first page of a list, with "Load more" appending the following pages. */
export function MoreList({ path, query, first, noun, children }) {
    const [list, setList] = useState({ items: first.data, page: first.meta.page ?? 1 });
    const total = first.meta.total ?? list.items.length;
    return (
        <>
            <div className="list grid grid-cols-1 gap-space-md md:grid-cols-[repeat(auto-fit,minmax(280px,1fr))]">{list.items.map(children)}</div>
            {list.items.length < total && (
                <div className="flex flex-col items-center gap-space-sm mt-space-lg">
                    <p className="font-label-md text-label-md text-secondary">{t('Showing {shown} of {total} {noun}', { shown: list.items.length, total, noun })}</p>
                    <Button
                        className="btn w-full md:max-w-sm h-11 flex items-center justify-center gap-2 bg-surface-container-lowest text-on-surface font-label-md text-label-md rounded-xl shadow-sm hover:bg-surface-container-low transition-all"
                        onClick={async () => {
                            const next = await api.get(path, { ...query, page: list.page + 1 });
                            setList((l) => ({ items: [...l.items, ...next.data], page: l.page + 1 }));
                        }}
                    >
                        <Ms name="sync" className="text-[18px] text-secondary" />
                        {t('Load more')}
                    </Button>
                </div>
            )}
        </>
    );
}
