/** Screen: category_page_desktop. */
import { useEffect, useState } from 'react';
import { Link, navigate } from '../../router.jsx';
import { categoryName, t, pickField, pick } from '../../lib/i18n.js';
import { duration } from '../../lib/format.js';
import { currentPosition } from '../../lib/browser.js';
import { categoryIcon } from '../../lib/categories.js';
import { km } from '../../components/discovery.jsx';
import { EmptyState, Ms } from '../../components/kit.jsx';
import { toastError } from '../../components/overlays.jsx';
import Frame from '../../components/desktop/frame.jsx';
import { Amount, nextSlot, Picture, stars, useMore } from './shared.jsx';

const toolbar = 'relative h-10 rounded-lg font-label-md text-label-md flex items-center gap-space-xs transition-colors';

/** A button of the design with an invisible list over it. */
function Choice({ icon, iconClass = '', className, label, value, name, options, onChange }) {
    return (
        <label className={`${toolbar} px-3.5 ${className}`}>
            <Ms name={icon} className={`text-[18px] ${iconClass}`} />
            <span>
                {label} <strong className="font-semibold">{value}</strong>
            </span>
            <Ms name="expand_more" className="text-[16px]" />
            <select name={name} aria-label={label} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" value="" onChange={(e) => onChange(e.target.value)}>
                <option value="" disabled>
                    {label}
                </option>
                {options.map(([id, text]) => (
                    <option key={id} value={id}>
                        {text}
                    </option>
                ))}
            </select>
        </label>
    );
}

export default function DesktopCategory({ categories, result, query, values, sort, area, chooseArea, setArea, searchAddress }) {
    const category = categories.find((c) => c.slug === values.category);
    const list = useMore('/services', query, result);
    const name = category ? categoryName(category.name) : t('Category');
    const radius = Number(values.radiusKm ?? 10);
    const place = area.near ? null : area.area ? pick(area.area, area.areaAr) : pick(area.city, area.cityAr);
    const sorts = [
        ...(area.near ? [['distance', t('Nearest first')]] : []),
        ['rating', t('Best rated')], ['newest', t('Newest')], ['price', t('Price: low to high')], ['-price', t('Price: high to low')], ['name', t('Name')],
    ];
    const filterCount = ['minPrice', 'maxPrice', 'minRating', 'maxDuration', 'instantConfirmation', 'prepaid'].filter((k) => values[k]).length;
    const go = (change) => navigate(`/categories/${values.category}?${new URLSearchParams(searchAddress({ ...values, category: undefined, ...change }).split('?')[1])}`, { replace: true });
    const setRadius = async (n) => {
        try {
            if (!area.near) await chooseNear();
            go({ radiusKm: n });
        } catch (error) {
            toastError(error);
        }
    };
    const chooseNear = async () => {
        const p = await currentPosition();
        setArea({ near: `${p.latitude},${p.longitude}` });
    };

    return (
        <Frame variant="A">
            <main id="view" className="w-full pt-20 bg-surface flex-1">
                <div className="w-full max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin-lg py-space-xl">
                    <div className="flex items-center justify-between mb-space-lg">
                        <Link className="inline-flex items-center gap-space-xs font-label-md text-label-md text-secondary hover:text-primary transition-colors group" to="/">
                            <Ms name="arrow_back" flip className="text-[18px] group-hover:-translate-x-0.5 transition-transform" />
                            <span>{t('Back to Categories')}</span>
                        </Link>
                        <div className="flex items-center gap-space-xs text-secondary font-body-sm text-body-sm bg-surface-container-low px-3 py-1 rounded-full">
                            <Ms name="verified" className="text-[16px] text-tertiary" />
                            <span>{t('Mawid Verified Providers Only')}</span>
                        </div>
                    </div>

                    <div className="relative overflow-hidden rounded-2xl bg-surface-container-lowest shadow-sm p-space-xl mb-space-xl">
                        <div className="absolute -end-16 -top-16 w-64 h-64 rounded-full bg-primary/5 pointer-events-none blur-2xl" />
                        <div className="relative z-10 flex items-center justify-between gap-space-md">
                            <div className="flex items-center gap-space-lg">
                                <div className="w-16 h-16 rounded-2xl bg-surface-container-high flex items-center justify-center text-primary shadow-sm shrink-0">
                                    <Ms name={categoryIcon(category?.icon)} className="text-[36px]" fill />
                                </div>
                                <div>
                                    <div className="flex items-center gap-space-sm mb-1 flex-wrap">
                                        <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight">{name}</h1>
                                        {area.city && (
                                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-label-sm text-label-sm font-semibold bg-surface-container text-on-surface-variant">
                                                <Ms name="location_on" className="text-[14px] text-primary" />
                                                {pick(area.city, area.cityAr)}
                                            </span>
                                        )}
                                    </div>
                                    <p className="font-body-md text-body-md text-secondary">
                                        {area.city ? t('{n} services available across {place}', { n: list.total, place: area.city }) : t('{n} services available', { n: list.total })}
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center gap-space-sm bg-surface-container-low px-4 py-2.5 rounded-xl">
                                <Ms name="calendar_clock" className="text-primary text-[20px]" />
                                <div className="flex flex-col">
                                    <span className="font-label-sm text-label-sm text-secondary">{t('Real-time schedule')}</span>
                                    <span className="font-tabular-data text-tabular-data text-on-surface">{t('Cairo (GMT+2)')}</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-md mb-space-lg flex items-center justify-between gap-space-md">
                        <div className="flex items-center gap-space-sm">
                            <Choice name="sort" icon="sort" label={t('Sort:')} value={sorts.find(([id]) => id === sort)?.[1]} options={sorts} onChange={(v) => go({ sort: v })} className="bg-surface-container-high text-primary hover:bg-surface-container-highest" />
                            <Choice
                                name="radius"
                                icon="explore"
                                iconClass="text-primary"
                                label={t('Radius:')}
                                value={area.near ? t('{n} km', { n: radius }) : t('Any')}
                                options={[2, 5, 10, 25, 50].map((n) => [n, t('{n} km', { n })])}
                                onChange={setRadius}
                                className="bg-surface-container-low hover:bg-surface-container text-on-surface"
                            />
                            <span className="w-px h-6 bg-surface-container-high mx-1" />
                            <button type="button" className="area-button text-secondary font-body-sm text-body-sm hover:text-primary text-start" onClick={chooseArea}>
                                {area.near ? t('Showing the closest providers to you') : place ? t('Showing providers in {place}', { place }) : t('Showing providers in all areas')}
                            </button>
                        </div>
                        <Link to={`${searchAddress(values)}&filters=1`} className={`filters-button ${toolbar} px-4 bg-surface-container-low hover:bg-surface-container text-on-surface`}>
                            <Ms name="tune" className="text-[18px] text-primary" />
                            <span>{t('Filters')}</span>
                            {filterCount > 0 && <span className="ms-1 w-5 h-5 rounded-full bg-primary text-on-primary text-[11px] font-bold flex items-center justify-center">{filterCount}</span>}
                        </Link>
                    </div>

                    {list.items.length ? (
                        <div className="list grid grid-cols-3 gap-space-lg mb-space-xl">
                            {list.items.map((s) => (
                                <Card key={s.id} service={s} />
                            ))}
                        </div>
                    ) : (
                        <div className="mb-space-xl">
                            <EmptyState icon="search_off" title={t('No services match')} text={t('Try fewer filters or search for another service.')} />
                        </div>
                    )}
                    {list.hasMore && (
                        <div className="flex justify-center mb-space-xl">
                            <button type="button" className="btn inline-flex items-center justify-center gap-2 h-11 px-6 rounded-xl bg-surface-container text-primary font-label-md text-label-md font-semibold hover:bg-surface-container-high transition-colors shadow-sm" onClick={list.more}>
                                <Ms name="refresh" className="text-[18px]" />
                                {t('Load more')}
                            </button>
                        </div>
                    )}

                    {((area.near && radius < 25) || (!area.near && area.area)) && (
                        <div className="relative overflow-hidden rounded-2xl bg-surface-container-low p-space-xl">
                            <div className="flex items-center justify-between gap-space-lg">
                                <div className="flex items-center gap-space-md">
                                    <div className="w-14 h-14 rounded-2xl bg-surface-container-lowest flex items-center justify-center text-primary shadow-sm shrink-0">
                                        <Ms name="radar" className="text-[32px]" />
                                    </div>
                                    <div>
                                        <h3 className="font-headline-sm text-headline-sm text-on-surface font-semibold mb-1">{t('Looking for more options?')}</h3>
                                        <p className="font-body-md text-body-md text-secondary">
                                            {area.near ? t('Showing services within {n} km of you.', { n: radius }) : t('Showing services in {place} only.', { place: t(area.area) })}
                                        </p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    className="h-12 px-6 rounded-xl bg-surface-container-lowest text-on-surface hover:text-primary hover:bg-surface-container transition-all font-label-md text-label-md font-semibold flex items-center gap-space-xs shadow-sm shrink-0"
                                    onClick={() => (area.near ? go({ radiusKm: 25 }) : setArea({ city: area.city }))}
                                >
                                    <Ms name="filter_alt" className="text-[20px] text-primary" />
                                    <span>{area.near ? t('Expand search to {n} km', { n: 25 }) : t('Search all of {city}', { city: area.city })}</span>
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </main>
        </Frame>
    );
}

function Card({ service: s }) {
    const instant = s.autoConfirm && !s.requiresPrepayment;
    const to = `/services/${s.id}`;
    const [next, setNext] = useState();
    useEffect(() => {
        let live = true;
        nextSlot(s.id).then((found) => live && setNext(found));
        return () => {
            live = false;
        };
    }, [s.id]);
    return (
        <article className="service flex flex-col bg-surface-container-lowest rounded-2xl shadow-sm hover:shadow-md transition-all duration-200 overflow-hidden group">
            <Link to={to} className="block relative h-48 w-full overflow-hidden bg-surface-container">
                <Picture src={s.images[0]?.thumbUrl} className="group-hover:scale-105 transition-transform duration-500" />
                {km(s.provider.distanceKm) && (
                    <span className="absolute top-3 end-3 inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-label-sm text-label-sm font-semibold bg-surface-container-lowest/90 backdrop-blur-sm text-on-surface shadow-sm">
                        <Ms name="near_me" className="text-[14px] text-primary" />
                        {km(s.provider.distanceKm)}
                    </span>
                )}
                <span className={`absolute bottom-3 start-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-label-sm text-label-sm font-semibold bg-surface-container-lowest/95 backdrop-blur-sm shadow-sm ${instant ? 'text-tertiary' : 'text-secondary'}`}>
                    <span className={`w-2 h-2 rounded-full ${instant ? 'bg-tertiary animate-pulse' : 'bg-secondary'}`} />
                    {instant ? t('Instant') : s.autoConfirm ? t('Pay when booking') : t('Manual review')}
                </span>
            </Link>
            <div className="p-space-lg flex flex-col flex-1">
                <div className="flex items-start justify-between gap-space-sm mb-1">
                    <h2 className="font-headline-sm text-headline-sm text-on-surface font-semibold group-hover:text-primary transition-colors">
                        <Link to={to}>{pickField(s, 'name')}</Link>
                    </h2>
                    <Amount value={s.price} currency={s.currency} className="shrink-0 font-headline-sm text-headline-sm font-bold text-primary" unitClass="font-label-sm text-label-sm font-normal text-secondary uppercase" />
                </div>
                <p className="font-body-md text-body-md text-secondary mb-space-sm">{[s.provider.businessName, s.provider.area].filter(Boolean).map((v) => t(v)).join(' · ')}</p>
                <div className="flex items-center gap-space-xs text-on-surface font-label-md text-label-md mb-space-md">
                    <Ms name="star" className="text-[18px] text-amber-500" fill />
                    <span className="font-bold">{stars(s.rating) ?? t('New')}</span>
                    {s.rating?.count > 0 && <span className="text-secondary">({s.rating.count})</span>}
                    <span className="text-secondary">·</span>
                    <span className="text-secondary truncate">{pickField(s.provider, 'name')}</span>
                </div>
                <div className="flex flex-wrap gap-1.5 mb-space-lg">
                    <span className={`px-2.5 py-1 rounded-full font-label-sm text-label-sm ${s.requiresPrepayment ? 'bg-surface-container-high text-on-surface font-medium' : 'bg-surface-container-low text-on-surface-variant'}`}>{s.requiresPrepayment ? t('Pay when booking') : t('Pay at the visit')}</span>
                    <span className="px-2.5 py-1 rounded-full bg-surface-container-low text-on-surface-variant font-label-sm text-label-sm flex items-center gap-1">
                        <Ms name="schedule" className="text-[14px]" />
                        {duration(s.durationMin)}
                    </span>
                </div>
                <div className="mt-auto pt-space-md flex items-center justify-between gap-space-sm">
                    <div className="flex flex-col min-w-0">
                        <span className="font-body-sm text-body-sm text-secondary">{t('Next availability')}</span>
                        <span className="font-tabular-data text-tabular-data text-on-surface truncate">{next === undefined ? '…' : (next?.label ?? t('Not this week'))}</span>
                    </div>
                    <Link
                        to={to}
                        className={`h-11 px-6 inline-flex items-center rounded-xl font-label-md text-label-md font-semibold shadow-sm active:scale-95 transition-all ${s.autoConfirm ? 'bg-primary text-on-primary hover:bg-on-primary-fixed-variant' : 'bg-surface-container-high text-primary hover:bg-primary hover:text-on-primary'}`}
                    >
                        {s.autoConfirm ? t('Book') : t('Select')}
                    </Link>
                </div>
            </div>
        </article>
    );
}
