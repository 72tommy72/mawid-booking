/** Screen: provider_team (the provider's public page), with its services, address and hours. */
import { api } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { t, pickField } from '../../lib/i18n.js';
import { date, weekdayName, WEEKDAYS, zoneNote } from '../../lib/format.js';
import { loginPath } from '../../lib/paths.js';
import Load from '../../components/Load.jsx';
import { Button } from '../../components/ui.jsx';
import { showDialog, toast } from '../../components/overlays.jsx';
import { btn, card, IconButton, MapPreview, Ms, Price, Score, Screen } from '../../components/kit.jsx';
import { ResultCard } from '../../components/discovery.jsx';
import Frame from '../../components/desktop/frame.jsx';
import DesktopProvider from '../desktop/Provider.jsx';
import { useLarge } from '../desktop/shared.jsx';

export default function ProviderPage({ params, user }) {
    const { id } = params;
    const large = useLarge();
    return (
        <Load
            load={() =>
                Promise.all([
                    api.get(`/providers/${id}`),
                    api.get(`/providers/${id}/working-hours`),
                    api.get('/services', { providerId: id, limit: 50 }),
                    api.get(`/providers/${id}/staff`),
                ])
            }
            frame={(state) =>
                large ? (
                    <Frame variant="A">
                        <main id="view" className="w-full pt-20 flex-1">{state}</main>
                    </Frame>
                ) : (
                    <Screen title={t('Provider')} back="/providers">
                        {state}
                    </Screen>
                )
            }
        >
            {([{ data: p }, { data: hours }, services, { data: team }], reload) => {
                const props = { provider: p, hours, services: services.data, team, user, reload };
                return large ? <DesktopProvider {...props} chooseService={chooseService} /> : <Provider {...props} />;
            }}
        </Load>
    );
}

/** Choose which of a team member's services to book with them. */
const chooseService = (member, services) =>
    showDialog((close) => (
        <div className="flex flex-col gap-space-sm p-space-lg">
            <h2 className="font-headline-sm text-headline-sm">{t('Book with {name}', { name: member.name })}</h2>
            {services.map((s) => (
                <button
                    type="button"
                    key={s.id}
                    className="flex items-center justify-between gap-space-sm rounded-xl bg-surface-container-low px-space-md py-3 text-start font-label-md text-label-md"
                    onClick={() => {
                        close();
                        navigate(`/services/${s.id}/book?staff=${member.id}`);
                    }}
                >
                    <span>{pickField(s, 'name')}</span>
                    <Ms name="chevron_right" flip />
                </button>
            ))}
            <button type="button" className={btn.text} onClick={() => close()}>
                {t('Cancel')}
            </button>
        </div>
    ));

function Member({ member: m, prices }) {
    const choose = () => (m.services.length === 1 ? navigate(`/services/${m.services[0].id}/book?staff=${m.id}`) : chooseService(m, m.services));
    return (
        <article className={`member flex flex-col gap-space-sm p-space-md ${card}`}>
            <div className="flex items-center gap-space-md">
                <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-primary-fixed font-headline-md text-headline-md text-primary" aria-hidden="true">
                    {m.name.trim().charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0">
                    <h3 className="font-title-md text-title-md">{pickField(m, 'name')}</h3>
                    {m.title && <p className="font-label-md text-label-md text-primary">{pickField(m, 'title')}</p>}
                </div>
            </div>
            {m.bio && <p dir="auto" className="font-body-md text-body-md text-on-surface-variant">{pickField(m, 'bio')}</p>}
            {m.services.length > 0 && (
                <>
                    <h4 className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">{t('Services')}</h4>
                    <ul className="flex flex-wrap gap-1.5">
                        {m.services.map((s) => (
                            <li key={s.id}>
                                <Link to={`/services/${s.id}/book?staff=${m.id}`} className="flex items-center gap-1 rounded-lg bg-surface-container-low px-2.5 py-1.5 font-label-sm text-label-sm hover:bg-primary-fixed">
                                    {pickField(s, 'name')}
                                    {prices.has(s.id) && (
                                        <>
                                            <span className="text-outline">·</span>
                                            <Price {...prices.get(s.id)} className="font-label-sm text-label-sm" />
                                        </>
                                    )}
                                </Link>
                            </li>
                        ))}
                    </ul>
                    <button type="button" className={`mt-auto ${btn.primary}`} onClick={choose}>
                        {t('Book with {name}', { name: m.name })}
                        <Ms name="arrow_forward" flip className="text-[20px]" />
                    </button>
                </>
            )}
        </article>
    );
}

const Heading = ({ id, title, children }) => (
    <div className="flex items-center justify-between gap-space-sm">
        <h2 id={id} className="scroll-mt-20 font-headline-sm text-headline-sm">
            {title}
        </h2>
        {children}
    </div>
);

function Provider({ provider: p, hours, services, team, user, reload }) {
    const place = [p.area, p.city].filter(Boolean).map((v) => t(v)).join(', ');
    const prices = new Map(services.map((s) => [s.id, { amount: s.price, currency: s.currency }]));
    const canSave = user?.role !== 'ADMIN' && user?.id !== p.id;
    return (
        <Screen
            title={pickField(p, 'businessName')}
            back="/providers"
            width="split"
            actions={
                <>
                    {navigator.share && <IconButton icon="share" label={t('Share')} onClick={() => navigator.share({ title: p.businessName, url: location.href }).catch(() => {})} />}
                    {canSave && (
                        <Button
                            className="btn favorite-toggle flex h-10 w-10 items-center justify-center rounded-full text-primary hover:bg-surface-container-high"
                            aria-pressed={Boolean(p.isFavorite)}
                            aria-label={p.isFavorite ? t('Saved') : t('Save')}
                            title={p.isFavorite ? t('Saved') : t('Save')}
                            onClick={async () => {
                                if (!user) return navigate(loginPath());
                                await api[p.isFavorite ? 'del' : 'put'](`/me/favorites/providers/${p.id}`);
                                toast(p.isFavorite ? t('Removed from favorites') : t('Added to favorites'));
                                await reload();
                            }}
                        >
                            <Ms name="favorite" fill={p.isFavorite} />
                        </Button>
                    )}
                </>
            }
        >
            <div className="flex flex-col gap-space-md pb-space-lg md:px-margin">
                <section className="hero relative flex min-h-44 flex-col justify-end overflow-hidden bg-inverse-surface text-white md:min-h-64 md:rounded-2xl 2xl:min-h-96">
                    {p.avatar ? (
                        <img className="absolute inset-0 h-full w-full object-cover" src={p.avatar.url} alt="" />
                    ) : (
                        <span className="absolute inset-0 flex items-center justify-center opacity-20" aria-hidden="true">
                            <Ms name="storefront" className="text-[96px]" />
                        </span>
                    )}
                    <div className="relative bg-gradient-to-t from-black/80 to-transparent p-space-md pt-space-xl">
                        <h2 className="font-headline-md text-headline-md">{pickField(p, 'businessName')}</h2>
                        <p className="flex flex-wrap items-center gap-x-space-sm font-body-sm text-body-sm">
                            {place && (
                                <span className="flex items-center gap-1">
                                    <Ms name="location_on" className="text-[16px]" />
                                    <bdi>{place}</bdi>
                                </span>
                            )}
                            {p.rating?.count > 0 && (
                                <span className="flex items-center gap-1">
                                    <Ms name="star" fill className="text-[16px] text-amber-400" />
                                    <strong>{Number(p.rating.average).toFixed(1)}</strong>
                                    <span>({t('{n} reviews', { n: p.rating.count })})</span>
                                </span>
                            )}
                        </p>
                    </div>
                </section>
                <div className="grid grid-cols-1 items-start gap-space-lg px-margin md:px-0 lg:grid-cols-12">
                    <div className="flex min-w-0 flex-col gap-space-md lg:col-span-8">
                        {team.length > 0 && (
                            <>
                                <div>
                                    <Heading title={t('Our team')}>
                                        <span className="rounded-full bg-surface-container px-2.5 py-1 font-label-sm text-label-sm">{t('{n} people', { n: team.length })}</span>
                                    </Heading>
                                    <p className="font-body-md text-body-md text-on-surface-variant">{t('Choose who you would like to book with.')}</p>
                                </div>
                                <div className="team grid grid-cols-1 gap-space-md md:grid-cols-2">
                                    {team.map((m) => (
                                        <Member key={m.id} member={m} prices={prices} />
                                    ))}
                                </div>
                                <section className="flex flex-col gap-space-sm rounded-xl bg-surface-container p-space-md">
                                    <div className="flex gap-space-sm">
                                        <Ms name="calendar_month" className="text-primary" />
                                        <div>
                                            <h3 className="font-title-md text-title-md">{t('Need the earliest time?')}</h3>
                                            <p className="font-body-sm text-body-sm text-on-surface-variant">{t('Pick a service and leave the choice of person open to see every free time.')}</p>
                                        </div>
                                    </div>
                                    <a
                                        className={btn.soft}
                                        href="#services"
                                        onClick={(e) => {
                                            e.preventDefault();
                                            document.getElementById('services').scrollIntoView({ behavior: 'smooth' });
                                        }}
                                    >
                                        <Ms name="manage_search" className="text-[20px]" />
                                        {t('See all services')}
                                    </a>
                                </section>
                            </>
                        )}
                        <Heading id="services" title={t('Services')} />
                        {services.length ? (
                            <div className="grid grid-cols-1 gap-space-md md:grid-cols-2">
                                {services.map((s) => (
                                    <ResultCard key={s.id} service={s} />
                                ))}
                            </div>
                        ) : (
                            <p className={`p-space-md font-body-md text-body-md ${card}`}>{t('No services here yet')}</p>
                        )}
                    </div>
                    <aside className="flex min-w-0 flex-col gap-space-md lg:col-span-4">
                        <section className={`flex flex-col gap-space-xs p-space-md ${card}`}>
                            <h2 className="font-title-md text-title-md">{t('About')}</h2>
                            {p.bio && <p className="font-body-md text-body-md" dir="auto">{pickField(p, 'bio')}</p>}
                            <p className="font-body-sm text-body-sm text-on-surface-variant">
                                {pickField(p, 'name')} · {t('member since {date}', { date: date(p.memberSince) })}
                                {!p.rating?.count && (
                                    <>
                                        {' · '}
                                        <Score rating={p.rating} className="inline-flex" />
                                    </>
                                )}
                            </p>
                        </section>
                        <section className={`address flex flex-col gap-space-sm p-space-md ${card}`}>
                            <h2 className="font-title-md text-title-md">{t('Address')}</h2>
                            <p dir="auto" className="font-body-md text-body-md">{[p.addressLine, p.area, p.city].filter(Boolean).map((v) => t(v)).join(' · ') || t('Not provided')}</p>
                            <MapPreview location={p.location} />
                            <div className="flex gap-space-sm">
                                {p.location && (
                                    <a className={`flex-1 ${btn.soft}`} target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${p.location.latitude},${p.location.longitude}`}>
                                        <Ms name="directions" className="text-[20px]" />
                                        {t('Directions')}
                                    </a>
                                )}
                                {p.contactPhone && (
                                    <a className={`flex-1 ${btn.soft}`} href={`tel:${p.contactPhone.replace(/[^+\d]/g, '')}`}>
                                        <Ms name="call" className="text-[20px]" />
                                        {t('Call')}
                                    </a>
                                )}
                            </div>
                        </section>
                        <section className={`hours flex flex-col gap-space-sm p-space-md ${card}`}>
                            <h2 className="font-title-md text-title-md">{t('Opening hours')}</h2>
                            {zoneNote(hours.timezone) && <p className="font-body-sm text-body-sm text-on-surface-variant">{zoneNote(hours.timezone)}</p>}
                            <dl className="flex flex-col gap-1">
                                {[6, 0, 1, 2, 3, 4, 5].map((i) => {
                                    const day = WEEKDAYS[i];
                                    const windows = hours.hours.filter((h) => h.weekday === day);
                                    return (
                                        <div key={day} className="flex justify-between gap-space-sm font-body-sm text-body-sm">
                                            <dt>{weekdayName(day)}</dt>
                                            <dd dir="ltr" className={windows.length ? 'font-semibold' : 'text-on-surface-variant'}>
                                                {windows.length ? windows.map((w) => `${w.start}–${w.end}`).join(', ') : t('Closed')}
                                            </dd>
                                        </div>
                                    );
                                })}
                            </dl>
                        </section>
                    </aside>
                </div>
            </div>
        </Screen>
    );
}
