/** Screen: discover_home_desktop. */
import { api } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { categoryName, t, pickField, pick } from '../../lib/i18n.js';
import { duration } from '../../lib/format.js';
import { categoryIcon } from '../../lib/categories.js';
import Load from '../../components/Load.jsx';
import { useArea } from '../../components/area.jsx';
import { km } from '../../components/discovery.jsx';
import { EmptyState, Ms } from '../../components/kit.jsx';
import Frame from '../../components/desktop/frame.jsx';
import { Amount, CATEGORY, initials, openToday, optional, photosOf, Picture, stars } from './shared.jsx';

const greeting = () => {
    const hour = new Date().getHours();
    return hour < 12 ? 'Good morning, {name}' : hour < 18 ? 'Good afternoon, {name}' : 'Good evening, {name}';
};

async function load(area) {
    const [categories, top, providers] = await Promise.all([
        api.get('/categories'),
        api.get('/services', { ...area, sort: 'rating', limit: 4 }),
        api.get('/providers', { ...area, sort: area.near ? 'distance' : 'name', limit: 4 }),
    ]);
    // each space shows two photos of its services and whether it works today
    const spaces = await Promise.all(
        providers.data.map(async (p) => {
            const [services, week] = await Promise.all([optional(api.get('/services', { providerId: p.id, limit: 8 })), optional(api.get(`/providers/${p.id}/working-hours`))]);
            return { ...p, services: services ?? [], photos: photosOf(services ?? []).slice(0, 2), open: openToday(week) };
        }),
    );
    return { categories: categories.data, top: top.data, spaces };
}

export default function DesktopHome({ user }) {
    const [area, chooseArea] = useArea();
    const city = area.city ? pick(area.city, area.cityAr) : t('Cairo');
    return (
        <Frame variant="A">
            <main id="view" className="w-full pt-20 bg-surface flex-1">
                <div className="max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin-lg py-space-lg">
                    <div className="w-full flex flex-col gap-10">
                        <section className="bg-surface-container-lowest rounded-2xl p-8 shadow-sm relative overflow-hidden">
                            <div className="relative z-10 flex flex-col gap-6">
                                <div className="flex items-center justify-between gap-4">
                                    <div>
                                        <div className="flex items-center gap-2 text-secondary font-label-sm text-label-sm mb-1">
                                            <Ms name="location_on" className="text-[16px] text-primary" fill />
                                            <span>{area.city ? pick(area.city, area.cityAr) : t('All areas')}</span>
                                            <span className="text-outline">/</span>
                                            <button className="area-button inline-flex items-center gap-1 font-label-sm text-label-sm text-primary font-semibold hover:underline" type="button" onClick={chooseArea}>
                                                {area.near ? t('Near me') : area.area ? t('Near {area}', { area: pick(area.area, area.areaAr) }) : t('Choose your area')}
                                                <Ms name="expand_more" className="text-[16px]" />
                                            </button>
                                        </div>
                                        <h1 className="font-headline-lg text-headline-lg text-on-surface font-bold tracking-tight">
                                            {user ? t(greeting(), { name: user.name.split(' ')[0] }) : t('Book your next appointment')}
                                        </h1>
                                    </div>
                                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm">
                                        <span className="w-2 h-2 rounded-full bg-tertiary-container animate-pulse" />
                                        <span>{t('Cairo Hub (GMT+2)')}</span>
                                    </div>
                                </div>
                                <form
                                    role="search"
                                    className="flex items-center gap-3 bg-surface rounded-xl p-2 shadow-inner"
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        const q = e.currentTarget.q.value.trim();
                                        navigate(q ? `/search?${new URLSearchParams({ q })}` : '/search');
                                    }}
                                >
                                    <div className="flex items-center gap-3 flex-1 px-3">
                                        <Ms name="search" className="text-outline text-[22px]" />
                                        <input name="q" type="search" maxLength={100} aria-label={t('Search services or providers')} className="w-full bg-transparent font-body-lg text-body-lg text-on-surface placeholder:text-secondary focus:outline-none" placeholder={t('Search services or providers')} />
                                    </div>
                                    <Link to="/search?filters=1" className="flex items-center justify-center gap-2 px-5 h-11 rounded-xl bg-surface-container-high text-on-surface-variant hover:bg-surface-container-highest transition-colors font-label-md text-label-md">
                                        <Ms name="tune" className="text-[20px] text-primary" />
                                        <span className="font-semibold">{t('Filter')}</span>
                                    </Link>
                                </form>
                            </div>
                            <div className="absolute -end-16 -top-16 w-64 h-64 rounded-full bg-primary/5 blur-3xl pointer-events-none" />
                            <div className="absolute -start-16 -bottom-16 w-64 h-64 rounded-full bg-tertiary-fixed-dim/20 blur-3xl pointer-events-none" />
                        </section>

                        <section className="relative overflow-hidden rounded-2xl bg-gradient-to-r rtl:bg-gradient-to-l from-primary to-primary-container p-6 shadow-sm text-on-primary">
                            <div className="relative z-10 flex items-center justify-between gap-4">
                                <div className="flex items-center gap-4">
                                    <div className="w-12 h-12 rounded-xl bg-on-primary/15 flex items-center justify-center shrink-0">
                                        <Ms name="event_available" className="text-[28px] text-on-primary" />
                                    </div>
                                    <div>
                                        <div className="inline-block px-2.5 py-0.5 rounded-full bg-on-primary/20 font-label-sm text-label-sm font-semibold tracking-wide uppercase mb-1">{t('How it works')}</div>
                                        <p className="font-title-md text-title-md font-semibold text-on-primary leading-snug">
                                            {t('Pick a service, choose an open time, and the provider confirms.')}
                                        </p>
                                    </div>
                                </div>
                                <Link className="shrink-0 px-5 py-2.5 rounded-xl bg-surface-container-lowest text-primary font-label-md text-label-md font-bold hover:bg-surface-bright transition-colors shadow-sm" to="/search">
                                    {t('Browse services')}
                                </Link>
                            </div>
                            <div className="absolute end-0 top-0 bottom-0 w-1/3 bg-gradient-to-l rtl:bg-gradient-to-r from-on-primary/10 to-transparent pointer-events-none" />
                        </section>

                        <Load key={JSON.stringify(area)} load={() => load(area)}>
                            {({ categories, top, spaces }) => (
                                <div className="flex flex-col gap-10">
                                    <section className="flex flex-col gap-4">
                                        <div>
                                            <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">{t('Explore categories')}</h2>
                                            <p className="font-body-sm text-body-sm text-secondary">{t('Verified appointment domains across Greater Cairo')}</p>
                                        </div>
                                        <div className="categories grid grid-cols-6 gap-4">
                                            {categories.map((c) => (
                                                <Link key={c.id} to={`/categories/${c.slug}`} className="category group flex flex-col items-center justify-center p-5 rounded-xl bg-surface-container-lowest hover:bg-surface-container-low transition-all duration-200 shadow-sm text-center">
                                                    <div className="w-14 h-14 rounded-2xl bg-surface-container-low group-hover:bg-primary-fixed flex items-center justify-center mb-3 transition-colors">
                                                        <Ms name={CATEGORY[c.slug]?.[0] ?? categoryIcon(c.icon)} className="text-[28px] text-primary" />
                                                    </div>
                                                    <span className="font-label-md text-label-md font-semibold text-on-surface group-hover:text-primary transition-colors">{categoryName(c.name)}</span>
                                                    {CATEGORY[c.slug] && <span className="font-body-sm text-body-sm text-secondary mt-0.5">{t(CATEGORY[c.slug][1])}</span>}
                                                </Link>
                                            ))}
                                        </div>
                                    </section>

                                    <section className="flex flex-col gap-4">
                                        <div className="flex items-end justify-between">
                                            <div>
                                                <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">{t('Top rated')}</h2>
                                                <p className="font-body-sm text-body-sm text-secondary">{t('Curated high-precision appointments')}</p>
                                            </div>
                                            <Link className="inline-flex items-center gap-1 font-label-md text-label-md text-primary font-semibold hover:underline" to="/search?sort=rating">
                                                <span>{t('See all')}</span>
                                                <Ms name="arrow_forward" flip className="text-[18px]" />
                                            </Link>
                                        </div>
                                        {top.length ? (
                                            <div className="grid grid-cols-2 gap-6">
                                                {top.map((s) => (
                                                    <TopCard key={s.id} service={s} />
                                                ))}
                                            </div>
                                        ) : (
                                            <EmptyState icon="search_off" title={t('No services here yet')} text={t('Try another area')} />
                                        )}
                                    </section>

                                    {spaces.length > 0 && (
                                        <section className="flex flex-col gap-4">
                                            <div className="flex items-end justify-between">
                                                <div>
                                                    <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">{t('Near you')}</h2>
                                                    <p className="font-body-sm text-body-sm text-secondary">{t('Verified spaces around {city}', { city })}</p>
                                                </div>
                                                <Link aria-label={t('See all providers')} className="inline-flex items-center gap-1 font-label-md text-label-md text-primary font-semibold hover:underline" to="/providers">
                                                    <Ms name="arrow_forward" flip className="text-[20px]" />
                                                </Link>
                                            </div>
                                            <div className="grid grid-cols-2 gap-6">
                                                {spaces.map((p) => (
                                                    <Space key={p.id} provider={p} />
                                                ))}
                                            </div>
                                        </section>
                                    )}
                                </div>
                            )}
                        </Load>
                    </div>
                </div>
            </main>
        </Frame>
    );
}

function TopCard({ service: s }) {
    const [box, dot, label] = s.autoConfirm && !s.requiresPrepayment
        ? ['bg-emerald-50 text-emerald-800', 'bg-emerald-600', t('Instant confirmation')]
        : ['bg-amber-50 text-amber-800', 'bg-amber-500', s.requiresPrepayment ? t('Pay when booking') : t('Needs approval')];
    const place = [s.provider.businessName, s.provider.area ?? s.provider.city].filter(Boolean).map((v) => t(v)).join(', ');
    return (
        <div className="service group bg-surface-container-lowest rounded-2xl overflow-hidden shadow-sm hover:shadow-md transition-all duration-200 flex">
            <Link to={`/services/${s.id}`} className="w-56 shrink-0 relative overflow-hidden bg-surface-container">
                <span className="absolute inset-0">
                    <Picture src={s.images[0]?.thumbUrl} className="group-hover:scale-105 transition-transform duration-300" />
                </span>
                <span className="absolute top-3 start-3 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface-container-lowest/90 backdrop-blur-md font-label-sm text-label-sm font-semibold text-on-surface">
                    <Ms name="star" className="text-amber-500 text-[14px]" fill />
                    {stars(s.rating) ?? t('New')}
                    {s.rating?.count > 0 && <span className="text-secondary font-normal">({s.rating.count})</span>}
                </span>
            </Link>
            <div className="p-6 flex flex-col justify-between flex-1 min-w-0 gap-4">
                <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-label-sm text-label-sm font-medium ${box}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
                            {label}
                        </span>
                        <span className="font-body-sm text-body-sm text-secondary flex items-center gap-1">
                            <Ms name="schedule" className="text-[16px] text-outline" />
                            {duration(s.durationMin)}
                        </span>
                    </div>
                    <Link to={`/services/${s.id}`} className="block font-headline-sm text-headline-sm text-on-surface font-semibold group-hover:text-primary transition-colors">{pickField(s, 'name')}</Link>
                    <p className="font-body-md text-body-md text-secondary mt-1 flex items-center gap-1">
                        <Ms name="domain" className="text-[16px] text-primary" />
                        <span className="truncate">
                            {place}
                            {km(s.provider.distanceKm) && ` • ${km(s.provider.distanceKm)}`}
                        </span>
                    </p>
                </div>
                <div className="flex items-center justify-between bg-surface-container-low/40 rounded-xl px-4 py-3">
                    <div className="flex flex-col">
                        <span className="font-body-sm text-body-sm text-secondary">{t('Starting at')}</span>
                        <Amount value={s.price} currency={s.currency} className="font-headline-sm text-headline-sm font-bold text-on-surface" unitClass="font-label-sm text-label-sm font-semibold text-secondary" />
                    </div>
                    <Link to={`/services/${s.id}`} className="px-6 py-2.5 rounded-xl bg-primary text-on-primary font-label-md text-label-md font-semibold hover:bg-primary-container transition-colors">{t('Book')}</Link>
                </div>
            </div>
        </div>
    );
}

function Space({ provider: p }) {
    const open = p.open;
    const instant = p.services.length > 0 && p.services.every((s) => s.autoConfirm);
    return (
        <div className="provider bg-surface-container-lowest rounded-2xl p-6 shadow-sm flex flex-col gap-5">
            <div className="flex items-start justify-between gap-4">
                <div className="flex gap-4 min-w-0">
                    <div className="w-14 h-14 rounded-2xl bg-surface-container flex items-center justify-center shrink-0 text-primary font-bold font-headline-sm text-headline-sm">{initials(p.businessName)}</div>
                    <div className="min-w-0">
                        <div className="flex items-center gap-2">
                            <h3 className="font-title-md text-title-md font-bold text-on-surface truncate">{pickField(p, 'businessName')}</h3>
                            <Ms name="verified" className="text-primary text-[18px]" fill />
                        </div>
                        <p className="font-body-sm text-body-sm text-secondary mt-0.5 truncate">{[p.area, p.city, km(p.distanceKm)].filter(Boolean).map((v) => t(v)).join(' · ')}</p>
                        <div className="flex items-center gap-3 mt-2">
                            <span className="inline-flex items-center gap-1 font-label-sm text-label-sm font-semibold text-on-surface">
                                <Ms name="star" className="text-amber-500 text-[14px]" fill />
                                {stars(p.rating) ?? t('New')}
                                {p.rating?.count > 0 && <span className="text-secondary font-normal">({t('{n} reviews', { n: p.rating.count })})</span>}
                            </span>
                            <span className="text-outline-variant">•</span>
                            <span className="font-label-sm text-label-sm text-secondary">{t('{n} services available', { n: p.servicesCount })}</span>
                        </div>
                    </div>
                </div>
                {open !== null && (
                    <span className={`px-3 py-1 rounded-full font-label-sm text-label-sm font-semibold shrink-0 ${open ? 'bg-emerald-50 text-emerald-800' : 'bg-surface-container text-on-surface-variant'}`}>{open ? t('Open today') : t('Closed today')}</span>
                )}
            </div>
            <div className="grid grid-cols-2 gap-3">
                {[0, 1].map((i) => (
                    <div key={i} className="h-36 rounded-xl overflow-hidden bg-surface-container">
                        <Picture src={p.photos[i]?.thumbUrl ?? (i === 0 ? p.avatar?.url : null)} icon="storefront" />
                    </div>
                ))}
            </div>
            <div className="flex items-center justify-between pt-2">
                <div className="flex items-center gap-2 text-secondary font-body-sm text-body-sm">
                    <Ms name={instant ? 'check_circle' : 'bolt'} className="text-[16px] text-tertiary" />
                    <span>{instant ? t('Online booking & Instant approval') : t('Online booking')}</span>
                </div>
                <Link to={`/providers/${p.id}`} className="px-4 py-2 rounded-xl bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-label-md text-label-md font-semibold transition-colors">{t('View provider')}</Link>
            </div>
        </div>
    );
}
