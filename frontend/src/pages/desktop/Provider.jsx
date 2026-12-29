/** Screen: provider_team_desktop. The services, address and hours follow the design's sections. */
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { t, pickField } from '../../lib/i18n.js';
import { date, time, weekdayName, WEEKDAYS, zoneNote } from '../../lib/format.js';
import { loginPath } from '../../lib/paths.js';
import { MapPreview, Ms } from '../../components/kit.jsx';
import { toast, toastError } from '../../components/overlays.jsx';
import Frame from '../../components/desktop/frame.jsx';
import { amountText, nextSlot, openToday, Picture, photosOf, share, StaffFace, stars } from './shared.jsx';

const box = 'bg-surface-container-lowest rounded-2xl p-space-lg shadow-sm';
const phone = (n) => `tel:${n.replace(/[^+\d]/g, '')}`;

export default function DesktopProvider({ provider: p, hours, services, team, user, reload, chooseService }) {
    const place = [p.area, p.city].filter(Boolean).join(', ');
    const prices = new Map(services.map((s) => [s.id, s]));
    const canSave = user?.role !== 'ADMIN' && user?.id !== p.id;
    const cover = p.avatar?.url ?? photosOf(services)[0]?.url;
    const today = openToday(hours);
    const toServices = () => document.getElementById('services').scrollIntoView({ behavior: 'smooth' });
    const save = async () => {
        if (!user) return navigate(loginPath());
        try {
            await api[p.isFavorite ? 'del' : 'put'](`/me/favorites/providers/${p.id}`);
            toast(p.isFavorite ? t('Removed from favorites') : t('Added to favorites'));
            await reload();
        } catch (error) {
            toastError(error);
        }
    };
    const round = 'w-11 h-11 rounded-xl bg-surface/90 backdrop-blur-md text-on-surface hover:bg-surface transition-all flex items-center justify-center shadow-md';

    return (
        <Frame variant="A">
            <main id="view" className="w-full pt-20 bg-surface flex-1">
                <div className="w-full bg-surface-container-low pb-space-lg">
                    <div className="max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin-lg pt-space-lg">
                        <div className="hero relative w-full h-80 rounded-2xl overflow-hidden shadow-sm bg-inverse-surface">
                            {cover && <img className="absolute inset-0 w-full h-full object-cover" src={cover} alt="" />}
                            <div className="absolute inset-0 bg-gradient-to-t from-on-surface/90 via-on-surface/40 to-transparent" />
                            <div className="absolute top-space-md end-space-md flex items-center gap-space-sm z-10">
                                <button type="button" aria-label={t('Share')} className={`${round} hover:text-primary`} onClick={() => share(p.businessName)}>
                                    <Ms name="share" className="text-[20px]" />
                                </button>
                                {canSave && (
                                    <button type="button" aria-label={p.isFavorite ? t('Saved') : t('Save')} aria-pressed={Boolean(p.isFavorite)} className={`favorite-toggle ${round} ${p.isFavorite ? '!text-error' : ''}`} onClick={save}>
                                        <Ms name="favorite" fill={p.isFavorite} className="text-[20px]" />
                                    </button>
                                )}
                            </div>
                            <div className="absolute bottom-0 inset-x-0 p-space-lg">
                                <div className="space-y-space-xs text-on-primary">
                                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface/20 backdrop-blur-md font-label-sm text-label-sm tracking-wide uppercase">
                                        <Ms name="verified" className="text-[14px] text-tertiary-fixed" />
                                        <span>{t('Verified Provider')}</span>
                                    </div>
                                    <h1 className="font-display text-display font-bold tracking-tight text-on-primary">{pickField(p, 'businessName')}</h1>
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-body-md text-body-md text-on-primary/90">
                                        <div className="flex items-center gap-1">
                                            <Ms name="location_on" className="text-[18px]" />
                                            <bdi>{place}</bdi>
                                        </div>
                                        <span className="opacity-60">•</span>
                                        <div className="flex items-center gap-1.5 bg-surface/20 backdrop-blur-sm px-2.5 py-0.5 rounded-lg">
                                            <Ms name="star" className="text-[16px] text-amber-300" fill />
                                            <span className="font-tabular-data text-tabular-data font-bold">{stars(p.rating) ?? t('New')}</span>
                                            <span className="opacity-80 font-body-sm text-body-sm">({p.rating?.count ? t('{n} reviews', { n: p.rating.count }) : t('No reviews yet')})</span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="w-full max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin-lg py-space-xl space-y-space-xl">
                    {team.length > 0 && (
                        <>
                            <div className="flex items-end justify-between gap-space-md">
                                <div className="space-y-space-xs">
                                    <div className="flex items-center gap-space-sm">
                                        <h2 className="font-headline-lg text-headline-lg font-bold text-on-surface">{t('Our team')}</h2>
                                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-container-high text-primary font-label-sm text-label-sm font-semibold">
                                            <span className="w-2 h-2 rounded-full bg-tertiary-container animate-pulse" />
                                            {t('{n} people', { n: team.length })}
                                        </span>
                                    </div>
                                    <p className="font-body-lg text-body-lg text-secondary">{t('Select a specialist to view individual availability and book directly.')}</p>
                                </div>
                                <div className="flex items-center gap-space-xs text-secondary font-label-sm text-label-sm bg-surface-container px-3 py-1.5 rounded-xl">
                                    <Ms name="schedule" className="text-[16px] text-primary" />
                                    <span>{zoneNote(hours.timezone) || t('Cairo Standard Time (GMT+2)')}</span>
                                </div>
                            </div>
                            <div className="team grid grid-cols-3 gap-space-lg items-stretch">
                                {team.map((m) => (
                                    <Member key={m.id} member={m} business={pickField(p, 'businessName')} prices={prices} chooseService={chooseService} />
                                ))}
                            </div>
                            <div className="bg-surface-container rounded-2xl p-space-xl flex items-center justify-between gap-space-lg shadow-sm">
                                <div className="flex items-start gap-space-md max-w-2xl">
                                    <div className="w-12 h-12 rounded-xl bg-primary text-on-primary flex items-center justify-center shrink-0 shadow-sm">
                                        <Ms name="calendar_month" className="text-[26px]" />
                                    </div>
                                    <div className="space-y-1">
                                        <h3 className="font-title-md text-title-md font-bold text-on-surface">{t('Need the earliest slot?')}</h3>
                                        <p className="font-body-md text-body-md text-secondary">{t('Prefer the earliest opening? Choose "Anyone" on the booking calendar to see aggregated time slots.')}</p>
                                    </div>
                                </div>
                                <button type="button" className="h-12 px-space-xl rounded-xl bg-on-surface text-surface hover:bg-inverse-surface font-label-md text-label-md font-semibold flex items-center justify-center gap-space-xs transition-colors shadow-sm shrink-0" onClick={() => (services.length === 1 ? navigate(`/services/${services[0].id}/book`) : toServices())}>
                                    <span>{t('View full shop availability')}</span>
                                    <Ms name="open_in_new" className="text-[18px]" />
                                </button>
                            </div>
                        </>
                    )}

                    <section id="services" className="scroll-mt-24 space-y-space-lg">
                        <h2 className="font-headline-lg text-headline-lg font-bold text-on-surface">{t('Services')}</h2>
                        {services.length ? (
                            <div className="grid grid-cols-3 gap-space-lg">
                                {services.map((s) => (
                                    <Link key={s.id} to={`/services/${s.id}`} className="service bg-surface-container-lowest rounded-2xl shadow-sm hover:shadow-md transition-shadow overflow-hidden flex flex-col">
                                        <span className="block h-40 bg-surface-container">
                                            <Picture src={s.images[0]?.thumbUrl} />
                                        </span>
                                        <span className="p-space-md flex items-center justify-between gap-space-sm">
                                            <span className="font-title-md text-title-md text-on-surface">{pickField(s, 'name')}</span>
                                            <span className="font-tabular-data text-tabular-data text-primary whitespace-nowrap">{amountText(s.price, s.currency)}</span>
                                        </span>
                                    </Link>
                                ))}
                            </div>
                        ) : (
                            <p className={`font-body-md text-body-md ${box}`}>{t('No services here yet')}</p>
                        )}
                    </section>

                    <div className="grid grid-cols-3 gap-space-lg items-start">
                        <section className={`space-y-space-sm ${box}`}>
                            <h2 className="font-title-md text-title-md font-bold">{t('About')}</h2>
                            {p.bio && <p className="font-body-md text-body-md text-secondary" dir="auto">{pickField(p, 'bio')}</p>}
                            <p className="font-body-sm text-body-sm text-on-surface-variant">
                                {pickField(p, 'name')} · {t('member since {date}', { date: date(p.memberSince) })}
                            </p>
                        </section>
                        <section className={`address space-y-space-sm ${box}`}>
                            <h2 className="font-title-md text-title-md font-bold">{t('Address')}</h2>
                            <p dir="auto" className="font-body-md text-body-md">{[p.addressLine, p.area, p.city].filter(Boolean).join(' · ') || t('Not provided')}</p>
                            <MapPreview location={p.location} />
                            <div className="flex gap-space-sm">
                                {p.location && (
                                    <a className="flex-1 h-10 rounded-xl bg-surface-container text-primary font-label-md text-label-md flex items-center justify-center gap-1" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${p.location.latitude},${p.location.longitude}`}>
                                        <Ms name="directions" className="text-[20px]" />
                                        {t('Directions')}
                                    </a>
                                )}
                                {p.contactPhone && (
                                    <a className="flex-1 h-10 rounded-xl bg-surface-container text-primary font-label-md text-label-md flex items-center justify-center gap-1" href={phone(p.contactPhone)}>
                                        <Ms name="call" className="text-[20px]" />
                                        {t('Call')}
                                    </a>
                                )}
                            </div>
                        </section>
                        <section className={`hours space-y-space-sm ${box}`}>
                            <div className="flex items-center justify-between">
                                <h2 className="font-title-md text-title-md font-bold">{t('Opening hours')}</h2>
                                {today !== null && <span className={`px-2.5 py-0.5 rounded-full font-label-sm text-label-sm ${today ? 'bg-emerald-50 text-emerald-800' : 'bg-surface-container text-on-surface-variant'}`}>{today ? t('Open today') : t('Closed today')}</span>}
                            </div>
                            <ul className="flex flex-col gap-1">
                                {WEEKDAYS.map((day) => {
                                    const windows = hours.hours.filter((h) => h.weekday === day);
                                    return (
                                        <li key={day} className="flex justify-between gap-space-sm font-body-sm text-body-sm">
                                            <span>{weekdayName(day)}</span>
                                            <span className="text-on-surface-variant" dir="ltr">{windows.length ? windows.map((h) => `${h.start}–${h.end}`).join(', ') : t('Closed')}</span>
                                        </li>
                                    );
                                })}
                            </ul>
                        </section>
                    </div>
                </div>
            </main>
        </Frame>
    );
}

function Member({ member: m, business, prices, chooseService }) {
    // the first free time this week with this person, for their first service
    const [next, setNext] = useState(null);
    const first = m.services[0]?.id;
    useEffect(() => {
        let live = true;
        if (first) nextSlot(first, m.id).then((found) => live && setNext(found));
        return () => {
            live = false;
        };
    }, [first, m.id]);
    const choose = () => (m.services.length === 1 ? navigate(`/services/${first}/book?staff=${m.id}`) : chooseService(m, m.services));
    return (
        <article className="member bg-surface-container-lowest rounded-2xl p-space-lg flex flex-col justify-between shadow-sm hover:shadow-md transition-shadow">
            <div className="space-y-space-md">
                <div className="flex items-start gap-space-md">
                    <StaffFace provider={business} name={pickField(m, 'name')} className="w-16 h-16 rounded-2xl shadow-inner" />
                    <div className="min-w-0 flex-1">
                        <h3 className="font-headline-sm text-headline-sm font-bold text-on-surface truncate">{pickField(m, 'name')}</h3>
                        {m.title && <p className="font-label-md text-label-md text-secondary truncate">{pickField(m, 'title')}</p>}
                    </div>
                </div>
                {next && (
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-container-high text-primary font-label-sm text-label-sm font-semibold">
                        <Ms name="schedule" className="text-[14px]" />
                        <span>{next.today ? t('Available today from {time}', { time: time(next.startAt, next.timezone) }) : t('Next available: {time}', { time: next.label })}</span>
                    </div>
                )}
                {m.bio && <p dir="auto" className="font-body-md text-body-md text-secondary leading-relaxed">{pickField(m, 'bio')}</p>}
                {m.services.length > 0 && (
                    <div className="space-y-space-xs pt-space-xs">
                        <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary font-semibold">{t('Specialties')}</span>
                        <div className="flex flex-wrap gap-space-xs">
                            {m.services.map((s) => (
                                <Link key={s.id} to={`/services/${s.id}/book?staff=${m.id}`} className="inline-flex items-center px-2.5 py-1 rounded-lg bg-surface-container font-tabular-data text-body-sm text-on-surface font-medium hover:bg-primary-fixed">
                                    {pickField(s, 'name')}
                                    {prices.has(s.id) && <span className="text-primary font-bold ms-1">· {amountText(prices.get(s.id).price, prices.get(s.id).currency)}</span>}
                                </Link>
                            ))}
                        </div>
                    </div>
                )}
            </div>
            {m.services.length > 0 && (
                <div className="pt-space-lg mt-space-md">
                    <button type="button" className="w-full h-11 px-space-md rounded-xl bg-primary text-on-primary hover:bg-on-primary-fixed-variant font-label-md text-label-md font-semibold flex items-center justify-center gap-space-xs transition-colors shadow-sm" onClick={choose}>
                        <span>{t('Book with {name}', { name: m.name })}</span>
                        <Ms name="arrow_forward" flip className="text-[18px]" />
                    </button>
                </div>
            )}
        </article>
    );
}
