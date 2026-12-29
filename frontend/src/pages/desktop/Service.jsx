/** Screen: service_details_desktop. The reviews, which the design does not draw, follow it. */
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { Link } from '../../router.jsx';
import { categoryName, t, pickField } from '../../lib/i18n.js';
import { duration, time } from '../../lib/format.js';
import { km } from '../../components/discovery.jsx';
import { reportDialog } from '../../components/cards.jsx';
import { ReviewList } from '../../components/reviews.jsx';
import { MapPreview, Ms } from '../../components/kit.jsx';
import Frame from '../../components/desktop/frame.jsx';
import { Amount, nextSlot, optional, Picture, share, stars, useFavorites } from './shared.jsx';

const praise = (average) => (average >= 4.5 ? 'Excellent' : average >= 4 ? 'Very good' : null);
const box = 'bg-surface-container-lowest rounded-xl shadow-sm';

function Gallery({ service: s, open }) {
    const { images } = s;
    const frame = (image, n, extra, children) => (
        <button type="button" aria-label={t('Photo {n}', { n: n + 1 })} className={`relative rounded-xl overflow-hidden group ${extra}`} onClick={() => open(n)}>
            <img className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.02]" src={image.url} alt="" />
            {children}
        </button>
    );
    const count = (
        <span className="absolute bottom-3 end-3 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-on-surface/85 backdrop-blur-md text-surface font-tabular-data text-tabular-data shadow-md">
            <Ms name="photo_library" className="text-[16px]" />
            <span>{t('{n} photos', { n: images.length })}</span>
        </span>
    );
    return (
        <section className="gallery relative w-full rounded-2xl overflow-hidden bg-surface-container shadow-sm mb-space-xl">
            <div className="grid grid-cols-12 gap-2 h-[420px] p-2 bg-surface-container-lowest">
                {!images.length && (
                    <div className="col-span-12">
                        <Picture icon="storefront" />
                    </div>
                )}
                {images[0] &&
                    frame(images[0], 0, `h-full ${images.length > 1 ? 'col-span-8' : 'col-span-12'}`, (
                        <>
                            <span className="absolute inset-0 bg-gradient-to-t from-on-surface/60 via-transparent to-transparent pointer-events-none" />
                            {images.length === 1 && count}
                        </>
                    ))}
                {images.length > 1 && (
                    <div className={`col-span-4 grid gap-2 h-full min-h-0 ${images.length > 2 ? 'grid-rows-2' : 'grid-rows-1'}`}>
                        {images.slice(1, 3).map((image, i) => (
                            <div key={image.id} className="min-h-0">
                                {frame(image, i + 1, 'w-full h-full block', i === Math.min(images.length, 3) - 2 ? count : null)}
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </section>
    );
}

export default function DesktopService({ service: s, reviews, user, day, openPhoto }) {
    const own = user?.id === s.provider.id;
    const [saved, toggle] = useFavorites();
    const [provider, setProvider] = useState(null);
    const [next, setNext] = useState();
    useEffect(() => {
        let live = true;
        optional(api.get(`/providers/${s.provider.id}`)).then((p) => live && setProvider(p));
        nextSlot(s.id).then((found) => live && setNext(found));
        if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
        return () => {
            live = false;
        };
    }, [s.id]);

    const place = [s.provider.area, s.provider.city].filter(Boolean).join(', ');
    const address = [provider?.addressLine, s.provider.area, s.provider.city].filter(Boolean).join(', ');
    const category = categoryName(s.category.name);
    const target = provider?.location ? `${provider.location.latitude},${provider.location.longitude}` : `${pickField(s.provider, 'businessName')}, ${place}`;
    const book = `/services/${s.id}/book${day ? `?date=${encodeURIComponent(day)}` : ''}`;
    const bookable = s.isActive !== false && !own;
    const healthcare = ['clinics', 'dental'].includes(s.category.slug);
    const isSaved = saved.has(s.provider.id);
    const crumb = 'text-secondary hover:text-primary';
    const action = 'flex items-center gap-space-xs px-3.5 py-2 rounded-xl bg-surface-container-lowest shadow-sm text-on-surface font-label-md text-label-md hover:bg-surface-container transition-all';
    const facts = [
        ['event_repeat', t('Free cancellation up to {n} hrs', { n: s.cancellationCutoffHours }), s.requiresPrepayment ? t('The amount paid is refunded when you cancel in time') : t('No fees when you cancel in time'), 'bg-surface-container text-primary'],
        ['schedule', t('Expected duration: {time}', { time: duration(s.durationMin) }), t('The time set aside for your visit'), 'bg-surface-container text-primary'],
        s.autoConfirm
            ? ['bolt', t('Instant confirmation'), s.requiresPrepayment ? t('Confirmed as soon as you pay') : t('Your booking is confirmed at once'), 'bg-[#ECFDF5] text-[#065F46]']
            : ['verified_user', t('Provider Confirmation'), t("We'll notify you when the provider confirms"), 'bg-[#FFFBEB] text-[#92400E]'],
    ];

    return (
        <Frame variant="A">
            <main id="view" className="w-full pt-20 bg-surface flex-1">
                <div className="max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin-lg py-space-lg">
                    <div className="w-full flex items-center justify-between gap-space-md pb-space-md">
                        <nav aria-label={t('Breadcrumb')} className="flex items-center gap-space-xs font-body-sm text-body-sm text-secondary min-w-0">
                            <Link className="hover:text-primary transition-colors flex items-center gap-1" to="/providers">
                                <Ms name="arrow_back" flip className="text-[16px]" />
                                <span>{t('Back to Providers')}</span>
                            </Link>
                            <span className="text-outline-variant">/</span>
                            <Link to={`/categories/${s.category.slug}`} className={crumb}>{category}</Link>
                            {s.provider.area && (
                                <>
                                    <span className="text-outline-variant">/</span>
                                    <span className="font-medium">{t(s.provider.area)}</span>
                                </>
                            )}
                            <span className="text-outline-variant">/</span>
                            <span className="text-on-surface font-semibold truncate max-w-xs">{pickField(s, 'name')}</span>
                        </nav>
                        <div className="flex items-center gap-space-sm">
                            <button type="button" className={action} onClick={() => share(s.name)}>
                                <Ms name="share" className="text-[18px] text-primary" />
                                <span>{t('Share')}</span>
                            </button>
                            {!own && user?.role !== 'ADMIN' && (
                                <button type="button" className={`favorite-toggle ${action}`} aria-pressed={isSaved} onClick={() => toggle(s.provider.id)}>
                                    <Ms name="favorite" className="text-[18px] text-error" fill={isSaved} />
                                    <span>{isSaved ? t('Saved') : t('Save')}</span>
                                </button>
                            )}
                        </div>
                    </div>

                    <Gallery service={s} open={openPhoto} />

                    <div className="w-full grid grid-cols-12 gap-space-xl items-start">
                        <div className="col-span-8 flex flex-col gap-space-lg min-w-0">
                            <div className={`${box} p-space-lg flex flex-col gap-space-md`}>
                                <div className="flex items-center justify-between gap-space-sm">
                                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#ECFDF5] text-[#065F46] font-label-sm text-label-sm font-medium">
                                        <span className="w-2 h-2 rounded-full bg-[#059669]" />
                                        <Ms name="verified" className="text-[16px] text-[#059669]" fill />
                                        <span>{t('Verified Provider')} • {category}</span>
                                    </div>
                                    {s.provider.area && (
                                        <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm">
                                            <Ms name="pin_drop" className="text-[16px] text-primary" />
                                            <span>{t('{area} Hub', { area: s.provider.area })}</span>
                                        </div>
                                    )}
                                </div>
                                <h1 className="font-headline-lg text-headline-lg font-bold text-on-surface tracking-tight">{pickField(s, 'name')}</h1>
                                <div className="flex flex-wrap items-center gap-y-2 gap-x-space-lg pt-space-xs text-on-surface">
                                    <Link to={`/providers/${s.provider.id}`} className="provider flex items-center gap-1.5 font-label-md text-label-md hover:text-primary">
                                        <Ms name="domain" className="text-[20px] text-primary" />
                                        <span className="font-semibold">{pickField(s.provider, 'businessName')}</span>
                                    </Link>
                                    <div className="flex items-center gap-1 font-body-md text-body-md text-secondary">
                                        <Ms name="near_me" className="text-[18px] text-outline" />
                                        <span>{[km(s.provider.distanceKm), place].filter(Boolean).join(' • ')}</span>
                                    </div>
                                    <a href="#reviews" className="flex items-center gap-1.5 bg-[#FFFBEB] px-2.5 py-1 rounded-lg">
                                        <Ms name="star" className="text-[18px] text-[#D97706]" fill />
                                        <span className="font-label-md text-label-md font-bold text-[#92400E]">{stars(s.rating) ?? t('New')}</span>
                                        <span className="font-body-sm text-body-sm text-[#92400E] font-medium">
                                            {s.rating?.count ? [`(${t('{n} reviews', { n: s.rating.count })})`, praise(s.rating.average) && t(praise(s.rating.average))].filter(Boolean).join(' • ') : t('No reviews yet')}
                                        </span>
                                    </a>
                                </div>
                            </div>

                            <div className="grid grid-cols-3 gap-space-md">
                                {facts.map(([icon, title, text, tone]) => (
                                    <div key={icon} className={`${box} p-space-md flex items-start gap-space-sm`}>
                                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${tone}`}>
                                            <Ms name={icon} className="text-[22px]" />
                                        </div>
                                        <div className="flex flex-col">
                                            <span className="font-label-md text-label-md font-semibold text-on-surface">{title}</span>
                                            <span className="font-body-sm text-body-sm text-secondary">{text}</span>
                                        </div>
                                    </div>
                                ))}
                            </div>

                            {s.description && (
                                <div className={`${box} p-space-lg flex flex-col gap-space-md`}>
                                    <div className="flex items-center justify-between">
                                        <h2 className="font-headline-sm text-headline-sm font-bold text-on-surface">{t('About this service')}</h2>
                                        <span className="font-label-sm text-label-sm text-secondary font-medium">{category}</span>
                                    </div>
                                    <p dir="auto" className="font-body-lg text-body-lg text-on-surface-variant leading-relaxed whitespace-pre-line">{pickField(s, 'description')}</p>
                                </div>
                            )}

                            <div className={`${box} p-space-lg flex items-start gap-space-lg`}>
                                <div className="relative shrink-0">
                                    <div className="w-24 h-24 rounded-2xl overflow-hidden shadow-sm bg-surface-container">
                                        <Picture src={s.provider.avatar?.url} icon="person" />
                                    </div>
                                    <div className="absolute -bottom-2 -end-2 bg-primary text-on-primary rounded-full p-1 shadow-sm flex items-center justify-center">
                                        <Ms name={healthcare ? 'stethoscope' : 'check'} className="text-[16px]" />
                                    </div>
                                </div>
                                <div className="flex-1 min-w-0 flex flex-col gap-1">
                                    <div className="flex justify-between gap-2">
                                        <div>
                                            <h3 className="font-headline-sm text-headline-sm font-bold text-on-surface">{pickField(s.provider, 'name')}</h3>
                                            <p className="font-title-md text-title-md font-semibold text-primary">{pickField(s.provider, 'businessName')}</p>
                                        </div>
                                        {provider?.rating?.count > 0 && (
                                            <div className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#ECFDF5] text-[#065F46] font-tabular-data text-tabular-data self-start whitespace-nowrap">
                                                <Ms name="star" className="text-[16px] text-[#059669]" fill />
                                                <span>{t('{n} / 5.0 Provider Rating', { n: stars(provider.rating) })}</span>
                                            </div>
                                        )}
                                    </div>
                                    {provider?.bio && <p dir="auto" className="font-body-md text-body-md text-on-surface-variant mt-1">{pickField(provider, 'bio')}</p>}
                                    {provider && (
                                        <div className="flex items-center gap-space-sm pt-space-xs font-label-sm text-label-sm text-secondary">
                                            <span className="flex items-center gap-1">
                                                <Ms name="check_circle" className="text-[16px] text-tertiary" />
                                                {t('{n} services available', { n: provider.servicesCount })}
                                            </span>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className={`${box} p-space-lg flex flex-col gap-space-md`}>
                                <div className="flex items-center justify-between gap-space-md">
                                    <div>
                                        <h2 className="font-headline-sm text-headline-sm font-bold text-on-surface">{t('Location & Directions')}</h2>
                                        <p dir="auto" className="font-body-md text-body-md text-secondary">{address}</p>
                                    </div>
                                    <a className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-surface-container text-primary font-label-md text-label-md hover:bg-surface-container-high transition-colors shrink-0" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(target)}`}>
                                        <Ms name="directions" className="text-[18px]" />
                                        <span>{t('Get Directions')}</span>
                                    </a>
                                </div>
                                <div className="relative">
                                    <MapPreview location={provider?.location} className="h-72 shadow-inner" />
                                    {provider?.location && (
                                        <div className="pointer-events-none absolute bottom-4 start-4 bg-surface-container-lowest/95 backdrop-blur-md p-3.5 rounded-xl shadow-md max-w-md flex items-start gap-3">
                                            <div className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                                                <Ms name="location_on" className="text-[22px]" />
                                            </div>
                                            <div className="flex flex-col">
                                                <span className="font-label-md text-label-md font-bold text-on-surface">{[s.provider.businessName, s.provider.area].filter(Boolean).map((v) => t(v)).join(' - ')}</span>
                                                <span dir="auto" className="font-body-sm text-body-sm text-secondary">{address}</span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <section id="reviews" className="scroll-mt-24 flex flex-col gap-space-md">
                                <h2 className="font-headline-sm text-headline-sm font-bold text-on-surface">{t('Reviews')}</h2>
                                <ReviewList reviews={reviews} rating={s.rating} user={user} />
                                {user && !own && (
                                    <button type="button" className="self-center inline-flex items-center gap-1 font-label-md text-label-md text-secondary hover:text-primary" onClick={() => reportDialog('SERVICE', s.id)}>
                                        <Ms name="flag" className="text-[18px]" />
                                        {t('Report this service')}
                                    </button>
                                )}
                            </section>
                        </div>

                        <div className="col-span-4 sticky top-24 flex flex-col gap-space-md">
                            <div className="bg-surface-container-lowest rounded-2xl p-space-lg shadow-md flex flex-col gap-space-md">
                                <div className="flex flex-col pb-space-xs">
                                    <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary">{t('Total price')}</span>
                                    <Amount value={s.price} currency={s.currency} className="font-display text-display font-bold text-primary mt-0.5" unitClass="font-title-md text-title-md font-bold text-on-surface" />
                                </div>
                                <div className="h-px w-full bg-surface-container" />
                                <div className="flex flex-col gap-2.5 font-body-md text-body-md text-on-surface">
                                    <Spec icon="timelapse" label={t('Duration')} value={duration(s.durationMin)} />
                                    <Spec icon="calendar_today" label={t('Next available')} value={next === undefined ? '…' : (next?.label ?? t('Not this week'))} tone="text-[#006e4c]" />
                                    <Spec icon="credit_card" label={t('Payment Option')} value={s.requiresPrepayment ? t('Paid online') : t('Pay at the visit')} />
                                </div>
                                {bookable && next && (
                                    <div className="pt-space-xs flex flex-col gap-2">
                                        <div className="font-label-sm text-label-sm font-semibold text-on-surface flex items-center justify-between gap-2">
                                            <span>{t('Fast-track Available Slots ({day})', { day: next.day })}</span>
                                            <Link to={book} className="text-primary font-normal hover:underline whitespace-nowrap">{t('Full calendar →')}</Link>
                                        </div>
                                        <div className="grid grid-cols-3 gap-2">
                                            {next.slots.slice(0, 3).map((slot, i) => (
                                                <Link key={slot.startAt} to={`/services/${s.id}/confirm?startAt=${encodeURIComponent(slot.startAt)}`} className={`slot py-2.5 px-2 rounded-lg font-tabular-data text-tabular-data text-center transition-colors ${i === 0 ? 'bg-primary text-on-primary shadow-sm' : 'bg-surface-container-low text-on-surface hover:bg-surface-container'}`}>
                                                    {time(slot.startAt, next.timezone)}
                                                </Link>
                                            ))}
                                        </div>
                                    </div>
                                )}
                                <div className="pt-space-sm flex flex-col gap-2">
                                    {!s.isActive ? (
                                        <p className="text-center font-label-md text-label-md text-on-surface-variant">{t('Not available for booking')}</p>
                                    ) : own ? (
                                        <Link className="w-full h-[52px] rounded-xl bg-surface-container text-primary font-title-md text-title-md flex items-center justify-center" to={`/provider/services/${s.id}`}>{t('Edit service')}</Link>
                                    ) : (
                                        <>
                                            <Link className="book w-full h-[52px] rounded-xl bg-primary hover:bg-[#3730A3] active:bg-[#312E81] text-on-primary font-headline-sm text-headline-sm font-bold flex items-center justify-center gap-2 shadow-md transition-all" to={book}>
                                                <Ms name="calendar_month" className="text-[22px]" />
                                                <span>{t('Choose a time / Book now')}</span>
                                            </Link>
                                            <p className="font-body-sm text-body-sm text-center text-secondary">
                                                {[s.requiresPrepayment ? t('Payment is made online when you book') : t('No upfront charge required'), s.autoConfirm ? t('Instant confirmation') : t('The provider confirms your request')].join(' • ')}
                                            </p>
                                        </>
                                    )}
                                </div>
                                {provider?.contactPhone && (
                                    <div className="p-3.5 rounded-xl bg-surface-container-low flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <Ms name="support_agent" className="text-primary text-[20px]" />
                                            <div className="flex flex-col">
                                                <span className="font-label-sm text-label-sm font-semibold text-on-surface">{t('Direct Coordinator')}</span>
                                                <span className="font-body-sm text-body-sm text-secondary">{t('Questions before your visit?')}</span>
                                            </div>
                                        </div>
                                        <a className="px-2.5 py-1.5 rounded-lg bg-surface-container-lowest text-primary font-label-sm text-label-sm font-semibold hover:bg-surface-container transition-colors shadow-sm whitespace-nowrap" href={`tel:${provider.contactPhone.replace(/[^+\d]/g, '')}`}>{t('Call')}</a>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </main>
        </Frame>
    );
}

const Spec = ({ icon, label, value, tone = 'text-on-surface' }) => (
    <div className="flex items-center justify-between gap-2 text-secondary">
        <span className="flex items-center gap-1.5">
            <Ms name={icon} className="text-[18px]" />
            <span>{label}</span>
        </span>
        <span className={`font-semibold text-end ${tone}`}>{value}</span>
    </div>
);
