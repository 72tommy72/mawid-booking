/** Screens: discover_home, search_results, filters_and_sort, category_page, providers. */
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { Link, navigate, withQuery } from '../../router.jsx';
import { categoryName, t, pickField, pick } from '../../lib/i18n.js';
import { duration, money } from '../../lib/format.js';
import { categoryIcon } from '../../lib/categories.js';
import Load from '../../components/Load.jsx';
import { areaName, useArea } from '../../components/area.jsx';
import { FeatureCard, km, MoreList, ProviderRow, ProviderTile, ResultCard } from '../../components/discovery.jsx';
import { Button } from '../../components/ui.jsx';
import { btn, card, EmptyState, IconButton, Img, Ms, Price, Score, Screen } from '../../components/kit.jsx';
import { showDialog } from '../../components/overlays.jsx';
import DesktopHome from '../desktop/Home.jsx';
import { DesktopFilters, DesktopResults, DesktopSearch } from '../desktop/Search.jsx';
import DesktopCategory from '../desktop/Category.jsx';
import DesktopProviders from '../desktop/Providers.jsx';
import { useLarge } from '../desktop/shared.jsx';

const greeting = () => {
    const hour = new Date().getHours();
    return hour < 12 ? 'Good morning, {name}' : hour < 18 ? 'Good afternoon, {name}' : 'Good evening, {name}';
};

const SectionTitle = ({ title, subtitle, children }) => (
    <div className="flex items-center justify-between gap-space-sm">
        <div className="min-w-0">
            <h3 className="font-headline-sm text-headline-sm text-on-surface font-semibold tracking-tight">{title}</h3>
            {subtitle && <p className="font-body-sm text-body-sm text-on-surface-variant">{subtitle}</p>}
        </div>
        {children}
    </div>
);

export function Home({ user }) {
    const [area, chooseArea] = useArea();
    const large = useLarge();
    if (large) return <DesktopHome user={user} />;
    return (
        <Screen title={t('Discover')} icon="schedule" tab="discover" width="wide">
            <div className="px-margin pt-space-md pb-space-sm flex flex-col gap-space-md md:flex-row md:items-center md:justify-between md:gap-space-xl">
                <div className="flex items-center justify-between gap-space-sm md:justify-start md:gap-space-lg">
                    <div className="flex flex-col min-w-0">
                        <span className="font-body-sm text-body-sm text-on-surface-variant">{[area.area, area.city].filter(Boolean).map((v) => t(v)).join(', ') || t('All areas')}</span>
                        <h2 className="font-headline-sm text-headline-sm text-on-surface font-semibold tracking-tight">
                            {user ? t(greeting(), { name: user.name.split(' ')[0] }) : t('Book your next appointment')}
                        </h2>
                    </div>
                    <Button className="btn area-button shrink-0 inline-flex items-center gap-space-xs bg-surface-container-high text-primary px-space-md py-space-xs rounded-full shadow-sm active:scale-95 transition-transform" onClick={chooseArea}>
                        <Ms name="location_on" className="text-[18px]" />
                        <span className="font-label-sm text-label-sm text-on-surface">{areaName(area)}</span>
                        <Ms name="expand_more" className="text-[16px] text-on-surface-variant" />
                    </Button>
                </div>
                <form
                    role="search"
                    className="relative flex items-center w-full md:max-w-md"
                    onSubmit={(e) => {
                        e.preventDefault();
                        const q = e.currentTarget.q.value.trim();
                        navigate(q ? `/search?${new URLSearchParams({ q })}` : '/search');
                    }}
                >
                    <Ms name="search" className="absolute start-space-md text-on-surface-variant text-[22px] pointer-events-none" />
                    <input
                        className="w-full h-11 ps-11 pe-12 rounded-xl bg-surface-container-lowest text-on-surface placeholder:text-outline font-body-md text-body-md shadow-sm focus:bg-surface-container-low transition-colors"
                        type="search"
                        name="q"
                        maxLength={100}
                        placeholder={t('Search services or providers')}
                        aria-label={t('Search services or providers')}
                    />
                    <Link to="/search?filters=1" aria-label={t('Filters')} className="absolute end-space-xs w-9 h-9 rounded-lg bg-surface-container flex items-center justify-center text-primary active:bg-primary-fixed transition-colors">
                        <Ms name="tune" className="text-[20px]" />
                    </Link>
                </form>
            </div>
            <Load
                key={JSON.stringify(area)}
                load={() =>
                    Promise.all([
                        api.get('/categories'),
                        api.get('/services', { ...area, sort: 'rating', limit: 4 }),
                        api.get('/providers', { ...area, sort: area.near ? 'distance' : 'name', limit: 8 }),
                    ])
                }
            >
                {([categories, top, providers]) => (
                    <>
                        <div className="w-full pt-space-sm pb-space-md">
                            <div className="flex items-center justify-between px-margin mb-space-sm">
                                <span className="font-title-md text-title-md text-on-surface">{t('Explore categories')}</span>
                                <span className="font-label-sm text-label-sm text-primary">{t('{n} categories', { n: categories.data.length })}</span>
                            </div>
                            <div className="categories flex gap-space-md overflow-x-auto px-margin py-1 scrollbar-none snap-x md:flex-wrap md:justify-between md:overflow-visible md:px-space-xl">
                                {categories.data.map((c) => (
                                    <Link key={c.id} to={`/categories/${c.slug}`} className="category flex flex-col items-center gap-space-xs snap-start shrink-0 w-[72px] group">
                                        <span className="w-14 h-14 rounded-full bg-surface-container-lowest shadow-sm flex items-center justify-center text-primary group-hover:bg-primary group-hover:text-on-primary transition-all">
                                            <Ms name={categoryIcon(c.icon)} className="text-[26px]" />
                                        </span>
                                        <span className="font-label-sm text-label-sm text-on-surface text-center">{categoryName(c.name)}</span>
                                    </Link>
                                ))}
                            </div>
                        </div>
                        <section className="px-margin flex flex-col gap-space-md mb-space-lg">
                            <SectionTitle title={t('Top rated')} subtitle={t('The best reviewed appointments')}>
                                <Link to="/search?sort=rating" className="font-label-md text-label-md text-primary font-semibold hover:underline whitespace-nowrap">
                                    {t('See all')}
                                </Link>
                            </SectionTitle>
                            {top.data.length ? (
                                <div className="grid grid-cols-1 gap-space-md md:grid-cols-[repeat(auto-fit,minmax(280px,1fr))]">
                                    {top.data.map((s) => (
                                        <FeatureCard key={s.id} service={s} />
                                    ))}
                                </div>
                            ) : (
                                <EmptyState icon="search_off" title={t('No services here yet')} text={t('Try another area')} />
                            )}
                        </section>
                        {providers.data.length > 0 && (
                            <section className="flex flex-col gap-space-sm mb-space-md">
                                <div className="px-margin">
                                    <SectionTitle
                                        title={area.near ? t('Near you') : t('Providers')}
                                        subtitle={area.city ? t('Providers around {city}', { city: pick(area.city, area.cityAr) }) : t('Clinics, salons and studios')}
                                    >
                                        <Link to="/providers" aria-label={t('See all providers')} className="w-9 h-9 flex items-center justify-center text-primary">
                                            <Ms name="arrow_forward" flip />
                                        </Link>
                                    </SectionTitle>
                                </div>
                                <div className="flex gap-space-md overflow-x-auto px-margin pt-space-xs pb-space-sm scrollbar-none snap-x md:grid md:grid-cols-[repeat(auto-fit,minmax(280px,1fr))] md:overflow-visible">
                                    {providers.data.map((p) => (
                                        <ProviderTile key={p.id} provider={p} />
                                    ))}
                                </div>
                            </section>
                        )}
                    </>
                )}
            </Load>
        </Screen>
    );
}

/* ---------------------------------------------------------------- search */

const FILTERS = ['q', 'category', 'minPrice', 'maxPrice', 'minRating', 'maxDuration', 'instantConfirmation', 'prepaid', 'sort', 'radiusKm'];

const searchAddress = (values) => {
    const next = new URLSearchParams();
    for (const key of FILTERS) if (values[key]) next.set(key, values[key]);
    return `/search?${next}`;
};

export function Search({ query, params }) {
    const [area, chooseArea, setArea] = useArea();
    const values = Object.fromEntries(FILTERS.map((k) => [k, query.get(k) || undefined]));
    const slug = params.slug;
    if (slug) values.category = slug;
    let sort = values.sort ?? (area.near ? 'distance' : 'rating');
    if (sort === 'distance' && !area.near) sort = 'rating';
    const listQuery = { ...values, ...area, sort, radiusKm: area.near ? values.radiusKm : undefined, limit: 12 };

    const large = useLarge();
    // on wide screens the filters are a page of their own, and categories have their own design
    if (large) {
        const filtersAddress = `${searchAddress(values)}&filters=1`;
        if (query.get('filters') === '1' && !slug)
            return (
                <DesktopSearch>
                    <DesktopFilters values={{ ...values, sort: values.sort }} searchAddress={searchAddress} />
                </DesktopSearch>
            );
        const load = () => Promise.all([api.get('/categories'), api.get('/services', listQuery)]);
        if (slug)
            return (
                <Load key={JSON.stringify(area)} load={load} frame={(state) => <DesktopSearch>{state}</DesktopSearch>}>
                    {([categories, result]) => (
                        <DesktopCategory categories={categories.data} result={result} query={listQuery} values={values} sort={sort} area={area} chooseArea={chooseArea} setArea={setArea} searchAddress={searchAddress} />
                    )}
                </Load>
            );
        return (
            <DesktopSearch>
                <Load key={JSON.stringify(area)} load={load}>
                    {([categories, result]) => (
                        <DesktopResults categories={categories.data} result={result} query={listQuery} values={values} area={area} searchAddress={searchAddress} filtersAddress={filtersAddress} />
                    )}
                </Load>
            </DesktopSearch>
        );
    }

    const openFilters = async (categories) => {
        const next = await showDialog((close) => <Filters values={{ ...values, sort }} area={area} categories={categories} close={close} />);
        if (next) navigate(searchAddress(next), { replace: Boolean(query.get('filters')) });
        else if (query.get('filters')) navigate(withQuery({ filters: null }), { replace: true });
    };

    return (
        <Screen
            title={slug ? t('Category') : t('Discover')}
            icon={slug ? undefined : 'schedule'}
            back={slug ? '/' : undefined}
            tab={slug ? undefined : 'discover'}
            width="wide"
        >
            <Load key={JSON.stringify(area)} load={() => Promise.all([api.get('/categories'), api.get('/services', listQuery)])}>
                {([categories, result]) => (
                    <Results
                        categories={categories.data}
                        result={result}
                        query={listQuery}
                        values={values}
                        sort={sort}
                        area={area}
                        chooseArea={chooseArea}
                        openFilters={() => openFilters(categories.data)}
                        autoOpen={query.get('filters') === '1'}
                        slug={slug}
                    />
                )}
            </Load>
        </Screen>
    );
}

function Results({ categories, result, query, values, sort, area, chooseArea, openFilters, autoOpen, slug }) {
    // the filter button of the home screen comes here with the sheet open
    useEffect(() => {
        if (autoOpen) openFilters();
    }, []);
    const category = categories.find((c) => c.slug === values.category);
    const total = result.meta.total;
    const pills = [
        !slug && category && ['category', categoryName(category.name)],
        area.near && values.radiusKm && ['radiusKm', t('Within {n} km', { n: values.radiusKm })],
        values.minPrice && ['minPrice', t('From {amount}', { amount: money(Number(values.minPrice)) })],
        values.maxPrice && ['maxPrice', t('Up to {amount}', { amount: money(Number(values.maxPrice)) })],
        values.minRating && ['minRating', `★ ${values.minRating}+`],
        values.maxDuration && ['maxDuration', `≤ ${duration(Number(values.maxDuration))}`],
        values.instantConfirmation && ['instantConfirmation', t('Instant')],
        values.prepaid && ['prepaid', t('Pay when booking')],
    ].filter(Boolean);
    const without = (key) => searchAddress({ ...values, [key]: undefined });
    const place = area.near ? t('Near me') : area.area ? pick(area.area, area.areaAr) : pick(area.city, area.cityAr);
    const sortNames = { rating: t('Best rated'), newest: t('Newest'), price: t('Price: low to high'), '-price': t('Price: high to low'), name: t('Name'), distance: t('Nearest') };

    return (
        <>
            {slug && category && (
                <div className="flex items-center gap-space-md px-margin pt-space-md">
                    <span className="w-12 h-12 rounded-full bg-primary-container/10 flex items-center justify-center shrink-0">
                        <Ms name={categoryIcon(category.icon)} fill className="text-primary text-[28px]" />
                    </span>
                    <div className="flex flex-col min-w-0">
                        <div className="flex items-center gap-space-xs">
                            <h2 className="font-headline-md text-headline-md text-on-surface truncate">{categoryName(category.name)}</h2>
                            {area.city && <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-tertiary-fixed text-on-tertiary-fixed font-label-sm text-label-sm">{pick(area.city, area.cityAr)}</span>}
                        </div>
                        <p className="font-body-sm text-body-sm text-secondary truncate">{t('{n} services available', { n: total })}</p>
                    </div>
                </div>
            )}
            <section className="px-margin pt-space-md pb-space-md flex flex-col gap-space-sm">
                {slug ? (
                    <div className="flex items-center gap-space-sm overflow-x-auto scrollbar-none py-0.5">
                        <button type="button" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-primary-container text-on-primary font-label-sm text-label-sm shrink-0 shadow-sm" onClick={openFilters}>
                            {sortNames[sort]}
                            <Ms name="keyboard_arrow_down" className="text-[16px]" />
                        </button>
                        <Button className="btn area-button inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-surface-container-high text-on-surface-variant font-label-sm text-label-sm shrink-0" onClick={chooseArea}>
                            <Ms name="near_me" className="text-[15px] text-secondary" />
                            {areaName(area)}
                        </Button>
                        <button type="button" className="filters-button inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-surface-container-high text-on-surface-variant font-label-sm text-label-sm shrink-0" onClick={openFilters}>
                            <Ms name="tune" className="text-[15px] text-secondary" />
                            {t('Filters')}
                            {pills.length > 0 && <span className="min-w-4 h-4 px-1 rounded-full bg-primary text-on-primary text-[10px] flex items-center justify-center">{pills.length}</span>}
                        </button>
                    </div>
                ) : (
                    <form
                        role="search"
                        className="flex items-center gap-space-xs"
                        onSubmit={(e) => {
                            e.preventDefault();
                            navigate(searchAddress({ ...values, q: e.currentTarget.q.value.trim() }));
                        }}
                    >
                        <div className="relative flex-1 flex items-center bg-surface-container-lowest rounded-xl shadow-sm">
                            <Ms name="search" className="text-outline ms-3 me-2 text-[20px]" />
                            <input
                                className="w-full h-11 bg-transparent pe-10 rounded-xl text-on-surface font-label-md text-label-md placeholder:text-outline"
                                type="search"
                                name="q"
                                maxLength={100}
                                defaultValue={values.q ?? ''}
                                placeholder={t('Search services or providers')}
                                aria-label={t('Search services or providers')}
                            />
                            {values.q && (
                                <Link to={without('q')} aria-label={t('Clear search')} className="absolute end-2.5 w-6 h-6 rounded-full bg-surface-container flex items-center justify-center text-on-surface-variant">
                                    <Ms name="close" className="text-[15px]" />
                                </Link>
                            )}
                        </div>
                        <button type="button" aria-label={t('Filters')} className="filters-button relative w-11 h-11 rounded-xl bg-surface-container-lowest shadow-sm flex items-center justify-center text-on-surface shrink-0" onClick={openFilters}>
                            <Ms name="tune" className="text-[20px]" />
                            {pills.length > 0 && <span className="absolute top-2 end-2 w-2 h-2 rounded-full bg-primary ring-2 ring-surface-container-lowest" />}
                        </button>
                    </form>
                )}
                {pills.length > 0 && (
                    <div className="pills flex items-center gap-space-xs overflow-x-auto scrollbar-none py-0.5">
                        {pills.map(([key, label]) => (
                            <Link key={key} to={without(key)} className="group shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-primary-fixed text-on-primary-fixed font-label-sm text-label-sm">
                                <span className="font-semibold">{label}</span>
                                <Ms name="close" className="text-[13px] opacity-70 group-hover:opacity-100" />
                            </Link>
                        ))}
                    </div>
                )}
                {!slug && (
                    <div className="flex items-center justify-between gap-space-sm pt-1">
                        <p className="flex items-center gap-1.5 font-label-sm text-label-sm text-on-surface-variant">
                            <Ms name="location_on" className="text-primary text-[18px]" />
                            <span>
                                <strong className="font-semibold text-on-surface">{t('{n} services', { n: total })}</strong> {place ? t('found in {place}', { place }) : t('found')}
                            </span>
                        </p>
                        <Button className="btn area-button text-primary font-label-sm text-label-sm hover:underline" onClick={chooseArea}>
                            {t('Change area')}
                        </Button>
                    </div>
                )}
            </section>
            <section className="px-margin flex flex-col gap-space-sm">
                {result.data.length ? (
                    <MoreList path="/services" query={query} first={result} noun={t('services')}>
                        {(s) => (slug ? <CategoryCard key={s.id} service={s} /> : <ResultCard key={s.id} service={s} term={values.q} />)}
                    </MoreList>
                ) : (
                    <EmptyState
                        icon="search_off"
                        title={values.q ? t('No services match “{q}”', { q: values.q }) : t('No services match')}
                        text={t('Try fewer filters or search for another service.')}
                    >
                        <Link to="/search" className={btn.soft}>
                            <Ms name="restart_alt" className="text-[18px]" />
                            {t('Clear filters')}
                        </Link>
                    </EmptyState>
                )}
                {slug && area.near && Number(values.radiusKm ?? 10) < 25 && (
                    <div className="mt-space-lg rounded-xl bg-surface-container p-space-md flex flex-col items-center text-center gap-space-sm">
                        <span className="w-10 h-10 rounded-full bg-surface-container-highest flex items-center justify-center text-primary">
                            <Ms name="radar" />
                        </span>
                        <h4 className="font-title-md text-title-md text-on-surface">{t('Looking for more options?')}</h4>
                        <Link to={withQuery({ radiusKm: 25 })} className={`w-full ${btn.primary}`}>
                            <Ms name="social_distance" className="text-[20px]" />
                            {t('Expand search to {n} km', { n: 25 })}
                        </Link>
                    </div>
                )}
            </section>
        </>
    );
}

/** The service card of the category screen. */
function CategoryCard({ service: s }) {
    const chip = 'inline-flex items-center px-2 py-0.5 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm';
    return (
        <Link to={`/services/${s.id}`} className={`service ${card} p-4 hover:shadow-md transition-shadow flex flex-col gap-space-sm`}>
            <div className="flex gap-space-md">
                <div className="relative w-20 h-20 rounded-lg overflow-hidden shrink-0">
                    <Img src={s.images[0]?.thumbUrl} className="w-full h-full" />
                    {s.provider.distanceKm !== undefined && <span className="absolute bottom-1 start-1 px-1.5 py-0.5 rounded bg-surface/90 backdrop-blur text-[10px] font-medium text-on-surface">{km(s.provider.distanceKm)}</span>}
                </div>
                <div className="flex flex-col min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-1">
                        <h3 className="font-title-md text-title-md text-on-surface truncate leading-tight">{pickField(s, 'name')}</h3>
                        <span className="shrink-0">
                            <Price amount={s.price} currency={s.currency} className="font-tabular-data text-tabular-data text-primary" />
                        </span>
                    </div>
                    <p className="font-body-sm text-body-sm text-secondary truncate mt-0.5">{[s.provider.businessName, s.provider.area].filter(Boolean).map((v) => t(v)).join(' · ')}</p>
                    <Score rating={s.rating} className="mt-1.5" />
                </div>
            </div>
            <div className="flex items-center justify-between gap-1.5 pt-1">
                <div className="flex items-center flex-wrap gap-1.5">
                    {s.autoConfirm && !s.requiresPrepayment && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFDF5] text-[#065F46] font-label-sm text-label-sm">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#059669]" />
                            {t('Instant')}
                        </span>
                    )}
                    <span className={chip}>{s.requiresPrepayment ? t('Pay when booking') : t('Pay at the visit')}</span>
                    {!s.autoConfirm && <span className={chip}>{t('Needs approval')}</span>}
                    <span className={chip}>{duration(s.durationMin)}</span>
                </div>
                <span className="px-3.5 py-1.5 rounded-lg bg-primary-container text-on-primary font-label-sm text-label-sm font-semibold shadow-sm shrink-0">{t('Book')}</span>
            </div>
        </Link>
    );
}

/* ---------------------------------------------------------------- filters_and_sort */

const Section = ({ title, aside, children }) => (
    <section className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-space-sm">
            <h3 className="font-title-md text-title-md text-on-surface">{title}</h3>
            {aside}
        </div>
        {children}
    </section>
);

const choice = (on) =>
    `px-3.5 py-2 rounded-xl font-label-md text-label-md flex items-center justify-center gap-1.5 transition-colors ${on ? 'bg-primary text-on-primary shadow-sm' : 'bg-surface-container text-on-surface-variant hover:text-on-surface'}`;

const PRICE_LIMIT = 3000;

function Filters({ values, area, categories, close }) {
    const [f, setF] = useState(values);
    const set = (change) => setF((old) => ({ ...old, ...change }));
    const toggle = (key, value) => set({ [key]: String(f[key] ?? '') === String(value) ? undefined : String(value) });
    const low = Math.min(Number(f.minPrice ?? 0), PRICE_LIMIT);
    const high = Math.min(Number(f.maxPrice ?? PRICE_LIMIT), PRICE_LIMIT);
    const sorts = [
        ...(area.near ? [['distance', t('Nearest')]] : []),
        ['rating', t('Best rated')], ['newest', t('Newest')], ['price', t('Price: low to high')], ['-price', t('Price: high to low')], ['name', t('Name')],
    ];
    // how many services the chosen filters would show
    const [count, setCount] = useState(null);
    const key = JSON.stringify(f);
    useEffect(() => {
        let live = true;
        const timer = setTimeout(() => {
            const sort = f.sort === 'distance' && !area.near ? 'rating' : f.sort;
            api.get('/services', { ...f, ...area, sort, radiusKm: area.near ? f.radiusKm : undefined, limit: 1 }).then(
                ({ meta }) => live && setCount(meta.total),
                () => live && setCount(null),
            );
        }, 350);
        return () => {
            live = false;
            clearTimeout(timer);
        };
    }, [key]);

    const range = 'range absolute inset-x-0 top-1/2 -translate-y-1/2 w-full';
    return (
        <div className="filters flex flex-col">
            <div className="sticky top-0 z-20 bg-surface-container-lowest pt-3 pb-space-sm px-margin flex flex-col items-center">
                <span className="w-10 h-1 rounded-full bg-secondary-fixed mb-3" />
                <div className="w-full flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <h2 className="font-headline-sm text-headline-sm text-on-surface">{t('Filters & sort')}</h2>
                        {area.city && <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary font-label-sm text-label-sm font-semibold">{pick(area.city, area.cityAr)}</span>}
                    </div>
                    <IconButton icon="close" label={t('Close')} className="bg-surface-container !w-8 !h-8" onClick={() => close()} />
                </div>
            </div>
            <div className="px-margin pt-space-sm pb-space-lg flex flex-col gap-6">
                <Section title={t('Sort by')}>
                    <div className="flex flex-wrap gap-2">
                        {sorts.map(([id, label]) => (
                            <button type="button" key={id} aria-pressed={f.sort === id} className={choice(f.sort === id)} onClick={() => set({ sort: id })}>
                                {id === 'distance' && <Ms name="near_me" className="text-[18px]" />}
                                {label}
                            </button>
                        ))}
                    </div>
                </Section>
                {area.near && (
                    <Section title={t('Distance')} aside={<span className="font-label-sm text-label-sm text-primary">{t('Within {n} km', { n: f.radiusKm ?? 10 })}</span>}>
                        <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-surface-container">
                            {[2, 5, 10, 25, 50].map((n) => {
                                const on = Number(f.radiusKm ?? 10) === n;
                                return (
                                    <button type="button" key={n} aria-pressed={on} className={`py-1.5 rounded-lg font-label-sm text-label-sm ${on ? 'bg-surface-container-lowest text-primary font-semibold shadow-sm' : 'text-on-surface-variant'}`} onClick={() => set({ radiusKm: String(n) })}>
                                        {t('{n} km', { n })}
                                    </button>
                                );
                            })}
                        </div>
                    </Section>
                )}
                <Section title={t('Category')}>
                    <div className="flex gap-2 overflow-x-auto scrollbar-none">
                        <button type="button" aria-pressed={!f.category} className={`shrink-0 ${choice(!f.category)}`} onClick={() => set({ category: undefined })}>
                            {t('All categories')}
                        </button>
                        {categories.map((c) => (
                            <button type="button" key={c.id} aria-pressed={f.category === c.slug} className={`shrink-0 ${choice(f.category === c.slug)}`} onClick={() => set({ category: c.slug })}>
                                {categoryName(c.name)}
                            </button>
                        ))}
                    </div>
                </Section>
                <Section
                    title={t('Price range')}
                    aside={
                        <span className="font-title-md text-title-md text-primary">
                            {money(low)} – {high >= PRICE_LIMIT ? `${money(PRICE_LIMIT)}+` : money(high)}
                        </span>
                    }
                >
                    <div className="relative h-8" dir="ltr">
                        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-2 rounded-full bg-surface-container">
                            <div className="absolute h-full bg-primary rounded-full" style={{ left: `${(low / PRICE_LIMIT) * 100}%`, right: `${100 - (high / PRICE_LIMIT) * 100}%` }} />
                        </div>
                        <input
                            className={range}
                            type="range"
                            name="minPrice"
                            aria-label={t('Min price')}
                            min={0}
                            max={PRICE_LIMIT}
                            step={10}
                            value={low}
                            onChange={(e) => set({ minPrice: Number(e.target.value) ? String(Math.min(Number(e.target.value), high)) : undefined })}
                        />
                        <input
                            className={range}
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
                </Section>
                <Section title={t('Minimum rating')}>
                    <div className="grid grid-cols-4 gap-2">
                        {[undefined, '3', '4', '4.5'].map((n) => (
                            <button type="button" key={n ?? 'any'} aria-pressed={f.minRating === n} className={choice(f.minRating === n)} onClick={() => set({ minRating: n })}>
                                {n ? (
                                    <>
                                        <Ms name="star" className="text-[16px]" />
                                        {n}+
                                    </>
                                ) : (
                                    t('Any')
                                )}
                            </button>
                        ))}
                    </div>
                </Section>
                <Section title={t('Maximum duration')}>
                    <div className="flex flex-wrap gap-2">
                        {[15, 30, 60, 90, 120].map((n) => (
                            <button type="button" key={n} aria-pressed={f.maxDuration === String(n)} className={choice(f.maxDuration === String(n))} onClick={() => toggle('maxDuration', n)}>
                                {duration(n)}
                            </button>
                        ))}
                    </div>
                </Section>
                <Section title={t('Booking options')}>
                    {[
                        ['instantConfirmation', 'bolt', t('Instant confirmation only'), t('Skip waiting for the provider to approve')],
                        ['prepaid', 'credit_card', t('Pay when booking'), t('Services paid online when you book')],
                    ].map(([name, icon, label, hint]) => (
                        <label key={name} className="flex items-center justify-between gap-space-sm p-space-md rounded-xl bg-surface-container-low cursor-pointer">
                            <span className="flex items-center gap-space-sm">
                                <span className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary">
                                    <Ms name={icon} className="text-[20px]" />
                                </span>
                                <span>
                                    <span className="block font-label-md text-label-md text-on-surface font-semibold">{label}</span>
                                    <span className="block font-body-sm text-body-sm text-on-surface-variant">{hint}</span>
                                </span>
                            </span>
                            <input className="switch" type="checkbox" role="switch" name={name} checked={f[name] === 'true'} onChange={(e) => set({ [name]: e.target.checked ? 'true' : undefined })} />
                        </label>
                    ))}
                </Section>
            </div>
            <div className="sticky bottom-0 z-30 p-margin bg-surface-container-lowest/95 backdrop-blur-md shadow-[0_-4px_16px_rgba(0,0,0,0.06)] flex items-center gap-3">
                <button type="button" className="h-12 px-5 rounded-xl bg-surface-container text-on-surface font-label-md text-label-md font-semibold" onClick={() => close({ q: values.q, category: undefined })}>
                    {t('Reset')}
                </button>
                <button type="button" className={`apply flex-1 ${btn.primary}`} onClick={() => close(f)}>
                    {count === null ? t('Show results') : t('Show {n} results', { n: count })}
                    <Ms name="arrow_forward" flip className="text-[20px]" />
                </button>
            </div>
        </div>
    );
}

/* ---------------------------------------------------------------- providers */

/** One tap between the neighbourhoods of the chosen city. */
function AreaChips({ area, choose }) {
    return (
        <Load load={() => api.get('/providers/cities')} quiet>
            {({ data }) => {
                const areas = data.find((c) => c.city === area.city)?.areas ?? [];
                return (
                    <div className="area-chips flex gap-space-xs overflow-x-auto scrollbar-none">
                        {[undefined, ...areas.map((a) => a.area)].map((name) => {
                            const on = area.area === name;
                            return (
                                <button type="button" key={name ?? ''} aria-pressed={on} onClick={() => choose(name ? { city: area.city, cityAr: area.cityAr, area: name } : { city: area.city, cityAr: area.cityAr })} className={`shrink-0 px-space-md py-1.5 rounded-full font-label-md text-label-md ${on ? 'bg-primary text-on-primary' : 'bg-surface-container-lowest text-on-surface shadow-sm'}`}>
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

export function Providers({ query }) {
    const [area, chooseArea, setArea] = useArea();
    const q = query.get('q') || undefined;
    const filters = { ...area, q, sort: area.near ? 'distance' : 'name', limit: 12 };
    const large = useLarge();
    if (large) return <DesktopProviders area={area} chooseArea={chooseArea} setArea={setArea} q={q} sort={['name', 'distance'].includes(query.get('sort')) ? query.get('sort') : filters.sort} />;
    return (
        <Screen title={t('Discover')} icon="schedule" tab="discover" width="wide">
            <div className="flex flex-col gap-space-md px-margin py-space-sm">
                <div className="flex flex-col gap-space-xs bg-surface-container-lowest rounded-xl p-space-xs shadow-sm md:flex-row md:items-center">
                    <form
                        role="search"
                        className="flex items-center px-space-sm h-11 gap-space-sm md:flex-1"
                        onSubmit={(e) => {
                            e.preventDefault();
                            const value = e.currentTarget.q.value.trim();
                            navigate(value ? `/providers?${new URLSearchParams({ q: value })}` : '/providers');
                        }}
                    >
                        <Ms name="search" className="text-outline text-[22px]" />
                        <input className="flex-1 min-w-0 bg-transparent rounded-lg font-body-md text-body-md text-on-surface placeholder:text-outline" type="search" name="q" maxLength={100} defaultValue={q ?? ''} placeholder={t('Search providers')} aria-label={t('Search providers')} />
                    </form>
                    <div className="flex items-center justify-between gap-space-md px-space-sm py-1.5 bg-surface-container-low rounded-lg md:h-11 md:min-w-64">
                        <span className="flex items-center gap-1.5 min-w-0">
                            <Ms name="location_on" className="text-primary text-[18px]" />
                            <span className="font-label-md text-label-md text-on-surface truncate">{areaName(area)}</span>
                        </span>
                        <Button className="btn area-button flex items-center gap-0.5 text-primary font-label-sm text-label-sm hover:underline" onClick={chooseArea}>
                            {t('Change')}
                            <Ms name="expand_more" className="text-[16px]" />
                        </Button>
                    </div>
                </div>
                {area.city && <AreaChips area={area} choose={setArea} />}
            </div>
            <Load key={JSON.stringify(area)} load={() => api.get('/providers', filters)}>
                {(result) => (
                    <div className="flex flex-col px-margin">
                        <div className="flex items-center justify-between pt-space-xs pb-space-sm font-label-sm text-label-sm text-secondary">
                            <span className="flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full bg-tertiary-container" />
                                {t('{n} providers', { n: result.meta.total })}
                            </span>
                            <span>
                                {t('Sorted by:')} <span className="font-medium text-on-surface">{area.near ? t('Nearest') : t('Name')}</span>
                            </span>
                        </div>
                        {result.data.length ? (
                            <MoreList path="/providers" query={filters} first={result} noun={t('providers')}>
                                {(p) => <ProviderRow key={p.id} provider={p} />}
                            </MoreList>
                        ) : (
                            <EmptyState icon="search_off" title={t('No providers found')} />
                        )}
                    </div>
                )}
            </Load>
        </Screen>
    );
}
