/** The service screen (_4 in the designs) with the review cards of reviews_replies. */
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { t, pickField } from '../../lib/i18n.js';
import { duration, money } from '../../lib/format.js';
import Load from '../../components/Load.jsx';
import { reportDialog } from '../../components/cards.jsx';
import { ReviewList } from '../../components/reviews.jsx';
import { Button } from '../../components/ui.jsx';
import { BottomBar, btn, card, IconButton, Img, Ms, Price, Screen, MapPreview } from '../../components/kit.jsx';
import { showDialog } from '../../components/overlays.jsx';
import { km } from '../../components/discovery.jsx';
import DesktopService from '../desktop/Service.jsx';
import { Loaded, useLarge } from '../desktop/shared.jsx';

export default function ServicePage({ params, query, user }) {
    const { id } = params;
    const page = Number(query.get('page')) || 1;
    const large = useLarge();
    const load = () => Promise.all([api.get(`/services/${id}`), api.get(`/services/${id}/reviews`, { page, limit: 5 })]);
    if (large)
        return (
            <Loaded load={load}>
                {([{ data: s }, reviews]) => (
                    <DesktopService service={s} reviews={reviews} user={user} day={query.get('date')} openPhoto={(n) => showDialog((close) => <PhotoViewer service={s} start={n} close={close} />, { className: 'photo' })} />
                )}
            </Loaded>
        );
    const share = async () => {
        if (navigator.share) await navigator.share({ url: location.href }).catch(() => {});
        else await navigator.clipboard?.writeText(location.href);
    };
    return (
        <Screen title={t('Service details')} back="/" width="split" actions={<IconButton icon="share" label={t('Share')} onClick={share} />}>
            <Load load={load}>
                {([{ data: s }, reviews]) => <Service service={s} reviews={reviews} user={user} day={query.get('date')} />}
            </Load>
        </Screen>
    );
}

function Gallery({ service: s }) {
    const [current, setCurrent] = useState(1);
    const strip = useRef(null);
    if (!s.images.length) return <Img icon="storefront" className="w-full aspect-[16/10] lg:max-h-[480px]" />;
    return (
        <section className="relative w-full overflow-hidden bg-surface-container-high">
            <div
                ref={strip}
                className="gallery flex w-full overflow-x-auto snap-x snap-mandatory scrollbar-none"
                onScroll={(e) => setCurrent(Math.round(Math.abs(e.currentTarget.scrollLeft) / e.currentTarget.clientWidth) + 1)}
            >
                {s.images.map((image, n) => (
                    <button
                        type="button"
                        key={image.id}
                        className="w-full shrink-0 snap-center relative aspect-[16/10] lg:max-h-[480px]"
                        aria-label={t('Photo {n}', { n: n + 1 })}
                        onClick={() => showDialog((close) => <PhotoViewer service={s} start={n} close={close} />, { className: 'photo' })}
                    >
                        <img className="w-full h-full object-cover" src={image.url} alt="" loading={n ? 'lazy' : undefined} />
                        <span className="absolute inset-0 bg-gradient-to-t from-inverse-surface/60 via-transparent to-transparent" />
                    </button>
                ))}
            </div>
            <div className="absolute bottom-3 end-margin flex items-center gap-space-xs bg-inverse-surface/75 backdrop-blur-md px-3 py-1 rounded-full text-inverse-on-surface pointer-events-none">
                <Ms name="photo_camera" className="text-[16px]" />
                <span className="font-label-sm text-label-sm tracking-wider" dir="ltr">
                    {current} / {s.images.length}
                </span>
            </div>
        </section>
    );
}

/** Screen: photo_viewer. */
function PhotoViewer({ service: s, start, close }) {
    const { images } = s;
    const title = s.name;
    const [at, setAt] = useState(start);
    const move = (step) => setAt((i) => (i + step + images.length) % images.length);
    const round = 'w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-white';
    return (
        <div className="h-full flex flex-col">
            <div className="flex items-center justify-between p-space-md">
                <button type="button" className={`close ${round}`} aria-label={t('Close')} onClick={() => close()}>
                    <Ms name="close" />
                </button>
                <span className="font-label-md text-label-md" dir="ltr">
                    {at + 1} / {images.length}
                </span>
                <span className="w-10" />
            </div>
            <div className="flex-1 min-h-0 flex items-center justify-center">
                <img className="max-w-full max-h-full object-contain" src={images[at].url} alt={title} />
            </div>
            <div className="flex items-center justify-between gap-space-md px-space-md pt-space-sm">
                <button type="button" className={round} aria-label={t('Previous')} onClick={() => move(-1)} hidden={images.length < 2}>
                    <Ms name="chevron_left" flip />
                </button>
                <div className="min-w-0 flex-1 text-center">
                    <p className="font-title-md text-title-md">{title}</p>
                    <p className="font-body-sm text-body-sm text-white/70">{pickField(s.provider, 'businessName')}</p>
                </div>
                <button type="button" className={round} aria-label={t('Next')} onClick={() => move(1)} hidden={images.length < 2}>
                    <Ms name="chevron_right" flip />
                </button>
            </div>
            {images.length > 1 && (
                <div className="thumbs flex justify-start gap-space-sm overflow-x-auto p-space-md sm:justify-center">
                    {images.map((image, i) => (
                        <button key={image.id ?? i} type="button" aria-label={t('Photo {n}', { n: i + 1 })} aria-current={i === at} className={`h-16 w-16 shrink-0 overflow-hidden rounded-lg ${i === at ? 'ring-2 ring-primary-fixed' : 'opacity-60'}`} onClick={() => setAt(i)}>
                            <img className="h-full w-full object-cover" src={image.thumbUrl} alt="" />
                        </button>
                    ))}
                </div>
            )}
            <div className="mx-auto flex w-full max-w-lg flex-col gap-space-sm p-space-md">
                {s.isActive !== false && (
                    <button
                        type="button"
                        className={btn.primary}
                        onClick={() => {
                            close();
                            navigate(`/services/${s.id}/book`);
                        }}
                    >
                        <Ms name="event_available" className="text-[20px]" />
                        {t('Book this service')} · <bdi>{money(s.price, s.currency)}</bdi>
                    </button>
                )}
                <button type="button" className="h-11 rounded-xl bg-white/10 font-label-md text-label-md text-white" onClick={() => close()}>
                    {t('View service details')}
                </button>
            </div>
        </div>
    );
}

const Fact = ({ icon, fill, tone, title, text }) => (
    <div className={`flex items-center gap-space-sm p-space-sm ${card}`}>
        <span className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${tone}`}>
            <Ms name={icon} fill={fill} className="text-[20px]" />
        </span>
        <span className="flex flex-col min-w-0">
            <span className="font-label-md text-label-md text-on-surface font-semibold">{title}</span>
            <span className="font-body-sm text-body-sm text-on-surface-variant">{text}</span>
        </span>
    </div>
);

function Service({ service: s, reviews, user, day }) {
    const own = user?.id === s.provider.id;
    // a link to one review (from a notification) scrolls to it
    useEffect(() => {
        if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    }, []);
    // isolated, so an English place name keeps its order inside Arabic text
    const city = [s.provider.area, s.provider.city].filter(Boolean).length ? `\u2068${[s.provider.area, s.provider.city].filter(Boolean).map((v) => t(v)).join(', ')}\u2069` : '';
    return (
        <div className="lg:grid lg:grid-cols-12 lg:items-start lg:pt-space-sm">
            <div className="min-w-0 lg:col-span-7">
            <div className="md:px-margin">
                <div className="md:rounded-2xl md:overflow-hidden">
                    <Gallery service={s} />
                </div>
            </div>
            <div className="px-margin pt-space-md flex flex-col gap-space-sm">
                <div className="flex flex-col gap-1">
                    <h2 className="font-headline-lg-mobile text-headline-lg-mobile text-on-surface tracking-tight">{pickField(s, 'name')}</h2>
                    <div className="flex items-center gap-space-sm flex-wrap text-on-surface-variant font-body-sm text-body-sm">
                        <Link to={`/providers/${s.provider.id}`} className="font-medium text-on-surface hover:underline">
                            {pickField(s.provider, 'businessName')}
                        </Link>
                        {(city || s.provider.distanceKm !== undefined) && (
                            <>
                                <span className="text-outline-variant">•</span>
                                <span className="flex items-center gap-1 text-on-surface">
                                    <Ms name="near_me" fill className="text-[15px] text-tertiary-container" />
                                    {[km(s.provider.distanceKm), city].filter(Boolean).join(' · ')}
                                </span>
                            </>
                        )}
                    </div>
                </div>
                <div className="flex items-center gap-space-sm py-1">
                    {s.rating?.count ? (
                        <>
                            <span className="flex items-center gap-1 bg-surface-container-high px-2 py-0.5 rounded-lg">
                                <Ms name="star" fill className="text-[16px] text-primary" />
                                <span className="font-tabular-data text-tabular-data text-on-surface font-bold">{Number(s.rating.average).toFixed(1)}</span>
                            </span>
                            <a href="#reviews" className="font-body-sm text-body-sm text-on-surface-variant font-medium">
                                ({t('{n} reviews', { n: s.rating.count })})
                            </a>
                        </>
                    ) : (
                        <span className="font-body-sm text-body-sm text-on-surface-variant">{t('No reviews yet')}</span>
                    )}
                </div>
            </div>
            <section className="px-margin mt-space-md flex flex-col gap-space-xs">
                <Fact
                    icon="verified_user"
                    fill
                    tone="bg-tertiary/10 text-tertiary"
                    title={t('Free cancellation until {n} h before', { n: s.cancellationCutoffHours })}
                    text={s.requiresPrepayment ? t('The amount paid is refunded when you cancel in time') : t('No fees when you cancel in time')}
                />
                <Fact icon="schedule" tone="bg-primary/10 text-primary" title={t('Duration: {time}', { time: duration(s.durationMin) })} text={t('The time set aside for your visit')} />
                <Fact
                    icon={s.autoConfirm ? 'bolt' : 'fact_check'}
                    tone="bg-surface-container-high text-on-surface-variant"
                    title={s.requiresPrepayment ? t('Pay when booking') : s.autoConfirm ? t('Instant confirmation') : t('Needs provider approval')}
                    text={s.requiresPrepayment ? t('Your time is held while you pay.') : s.autoConfirm ? t('Your booking is confirmed at once') : t("We'll notify you when the provider confirms")}
                />
            </section>
            {s.description && (
                <section className="px-margin mt-space-lg flex flex-col gap-space-sm">
                    <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">{t('About this service')}</h2>
                    <div className="bg-surface-container-lowest rounded-2xl p-space-md shadow-sm">
                        <p dir="auto" className="font-body-md text-body-md text-on-surface-variant leading-relaxed whitespace-pre-line">{pickField(s, 'description')}</p>
                    </div>
                </section>
            )}
            <section className="px-margin mt-space-lg flex flex-col gap-space-sm">
                <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">{t('Provider')}</h2>
                <Link to={`/providers/${s.provider.id}`} className={`provider flex items-center gap-space-md p-space-md ${card}`}>
                    <Img src={s.provider.avatar?.thumbUrl} icon="person" className="w-14 h-14 rounded-full shrink-0" />
                    <span className="flex-1 min-w-0">
                        <span className="block font-title-md text-title-md text-on-surface truncate">{pickField(s.provider, 'name')}</span>
                        <span className="block font-body-sm text-body-sm text-on-surface-variant truncate">{pickField(s.provider, 'businessName')}</span>
                    </span>
                    <Ms name="chevron_right" flip className="text-outline" />
                </Link>
            </section>
            </div>
            <div className="min-w-0 lg:col-span-5 lg:[&>*:first-child]:mt-0">
            {(city || s.provider.city) && <Where provider={s.provider} city={city} />}
            <section id="reviews" className="px-margin mt-space-lg flex flex-col gap-space-md scroll-mt-20">
                <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">{t('Reviews')}</h2>
                <ReviewList reviews={reviews} rating={s.rating} user={user} />
            </section>
            {user && !own && (
                <div className="px-margin mt-space-md flex justify-center">
                    <Button className={btn.text} onClick={() => reportDialog('SERVICE', s.id)}>
                        <Ms name="flag" className="text-[18px]" />
                        {t('Report this service')}
                    </Button>
                </div>
            )}
            <BottomBar>
                <div className="flex items-center justify-between gap-space-md">
                    <div className="flex flex-col">
                        <span className="font-label-sm text-label-sm text-on-surface-variant">{t('Total price')}</span>
                        <Price amount={s.price} currency={s.currency} className="font-headline-lg-mobile text-headline-lg-mobile text-on-surface" />
                        {s.requiresPrepayment && <span className="font-body-sm text-[11px] text-tertiary font-medium">{t('Paid online')}</span>}
                    </div>
                    {!s.isActive ? (
                        <span className="flex-1 text-center font-label-md text-label-md text-on-surface-variant">{t('Not available for booking')}</span>
                    ) : own ? (
                        <Link className={`flex-1 ${btn.soft}`} to={`/provider/services/${s.id}`}>
                            {t('Edit service')}
                        </Link>
                    ) : (
                        <Link className={`book flex-1 ${btn.primary} !font-title-md !text-title-md`} to={`/services/${s.id}/book${day ? `?date=${encodeURIComponent(day)}` : ''}`}>
                            {t('Choose a time')}
                            <Ms name="calendar_month" className="text-[20px]" />
                        </Link>
                    )}
                </div>
            </BottomBar>
            </div>
        </div>
    );
}

/** The map and the directions link; the pin comes with the provider's public profile. */
function Where({ provider, city }) {
    const [location, setLocation] = useState(null);
    useEffect(() => {
        let shown = true;
        // without it the section still shows the area, and Directions searches by name
        api.get(`/providers/${provider.id}`).then(({ data }) => shown && setLocation(data.location), () => {});
        return () => {
            shown = false;
        };
    }, [provider.id]);
    const target = location ? `${location.latitude},${location.longitude}` : `${provider.businessName}, ${city}`;
    return (
        <section className="px-margin mt-space-lg flex flex-col gap-space-sm">
            <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">{t('Location')}</h2>
            <MapPreview location={location} />
            <div className={`flex items-center justify-between gap-space-md p-space-md ${card}`}>
                <span className="font-title-md text-title-md text-on-surface">{city}</span>
                <a className={btn.soft} target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(target)}`}>
                    <Ms name="directions" className="text-[18px]" />
                    {t('Directions')}
                </a>
            </div>
        </section>
    );
}
