/** The frame and fields shared by the sign-in screens of the designs. */
import { useEffect, useState } from 'react';
import { api, session } from '../api/client.js';
import { Link } from '../router.jsx';
import { useMedia } from '../hooks.js';
import { setLocale, t } from '../lib/i18n.js';
import { Button } from './ui.jsx';
import { useFieldError } from './form.jsx';
import { areaName, useArea } from './area.jsx';
import { card, goBack, Ms, Screen } from './kit.jsx';

export const Brand = () => (
    <span className="flex items-center gap-1.5 text-primary font-headline-sm text-headline-sm">
        <Ms name="calendar_month" className="text-[22px]" />
        Mawid
        <span className="px-1.5 py-0.5 rounded-md bg-primary-fixed text-[11px] font-semibold">موعد</span>
    </span>
);

const LanguageButton = ({ className = 'btn language text-primary font-label-sm text-label-sm bg-surface-container px-2.5 py-1 rounded-full' }) => (
    <Button
        className={className}
        onClick={async () => {
            const next = document.documentElement.lang === 'ar' ? 'en' : 'ar';
            setLocale(next);
            // emails and notifications follow the account language
            if (session.user) session.setUser((await api.patch('/me', { locale: next })).data);
        }}
    >
        {document.documentElement.lang === 'ar' ? 'English' : 'العربية'}
    </Button>
);

/** `back={null}` is the sign-in layout: no back button, the chosen area instead, the logo below. */
export function AuthScreen({ back = '/', children }) {
    const [area, chooseArea] = useArea();
    const large = useMedia('(min-width: 1024px)');
    if (large) return <DesktopAuth back={back}>{children}</DesktopAuth>;
    return (
        <Screen bare>
            <div className="auth flex flex-1 flex-col">
                <div className="flex flex-1 flex-col">
                    <div className="flex items-center justify-between px-margin py-space-sm md:px-margin-md md:py-space-md">
                        {back === null ? (
                            <Button className="btn area-button flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-container-low font-label-sm text-label-sm text-on-surface-variant" onClick={chooseArea}>
                                <span className="w-1.5 h-1.5 rounded-full bg-tertiary" />
                                {areaName(area)}
                            </Button>
                        ) : (
                            <>
                                <button type="button" aria-label={t('Back')} className="w-10 h-10 rounded-xl bg-surface-container-low flex items-center justify-center text-on-surface" onClick={() => goBack(back)}>
                                    <Ms name="arrow_back" flip />
                                </button>
                                <Brand />
                            </>
                        )}
                        <LanguageButton />
                    </div>
                    <div className="flex flex-col md:flex-1 md:justify-center md:pb-space-xl">
                        {back === null && (
                            <Link to="/" className="self-center mt-space-lg md:mt-0">
                                <Brand />
                            </Link>
                        )}
                        <div className="mx-auto flex w-full flex-col gap-space-md px-margin pt-space-md pb-space-lg md:max-w-[460px]">
                            {children}
                        </div>
                    </div>
                </div>
            </div>
        </Screen>
    );
}

/**
 * Screen: sign_in_desktop. Its frame also holds the other signed-out pages, which the designs
 * only draw for phones.
 */
/**
 * The two lines under the picture: how much is on the platform, counted from the public API
 * rather than written into the page. Nothing is shown if the request fails.
 */
function usePlatformCounts() {
    const [counts, setCounts] = useState(null);
    useEffect(() => {
        let live = true;
        const total = (path) => api.get(path, { limit: 1 }).then((r) => r.meta?.total ?? r.data?.length ?? null, () => null);
        Promise.all([total('/providers'), total('/services'), total('/categories')]).then(([places, services, categories]) => {
            if (live && places) setCounts({ places, services, categories });
        });
        return () => {
            live = false;
        };
    }, []);
    return counts;
}

function DesktopAuth({ back, children }) {
    const counts = usePlatformCounts();
    return (
        <div className="desk desk-auth h-[100dvh] overflow-hidden flex flex-col justify-between bg-surface text-on-surface">
            <header className="w-full py-space-md px-margin-md flex items-center justify-between">
                <Link className="flex items-center gap-space-xs" to="/">
                    <span className="font-headline-sm text-headline-sm font-bold text-primary">Mawid</span>
                    <span className="px-space-xs py-0.5 rounded-full bg-primary-container text-on-primary-container font-label-sm text-label-sm">Appt</span>
                </Link>
                <div className="flex items-center gap-space-sm font-label-md text-label-md text-on-surface-variant">
                    <span className="flex items-center gap-1">
                        <Ms name="location_on" className="text-[16px] text-primary" />
                        <bdi>{t('Cairo • EG')}</bdi>
                    </span>
                    <span className="text-outline-variant">•</span>
                    <LanguageButton className="btn language hover:text-primary transition-colors font-medium" />
                </div>
            </header>
            <main id="view" className="flex-1 min-h-0 flex items-center justify-center p-margin-md">
                <div className="w-full max-w-[1440px] mx-auto h-full min-h-0 flex flex-col justify-center py-space-md px-margin-md">
                    <div className="auth w-full h-full min-h-0 grid grid-cols-12 gap-gutter-lg items-stretch shadow-xl rounded-xl overflow-hidden bg-surface-container-lowest">
                        <aside className="showcase col-span-5 relative min-h-0 flex flex-col justify-between p-space-xl [@media(max-height:820px)]:p-space-md bg-surface-container overflow-hidden">
                            <div className="absolute -top-24 -left-24 w-96 h-96 rounded-full bg-primary-container/15 blur-3xl pointer-events-none" />
                            <div className="absolute -bottom-20 -right-20 w-80 h-80 rounded-full bg-tertiary-fixed-dim/20 blur-3xl pointer-events-none" />
                            <div className="relative z-10 flex items-center justify-between">
                                <div className="flex items-center gap-space-xs px-3 py-1.5 rounded-full bg-surface-container-lowest shadow-sm">
                                    <span className="inline-block w-2 h-2 rounded-full bg-tertiary" />
                                    <span className="font-label-sm text-label-sm text-on-surface">{t('Cairo • EG')}</span>
                                </div>
                                <LanguageButton className="btn font-label-sm text-label-sm text-primary hover:text-on-primary-fixed-variant transition-colors font-medium" />
                            </div>
                            <div className="relative z-10 my-space-lg flex min-h-0 flex-1 flex-col">
                                <div className="relative min-h-0 flex-1 rounded-xl overflow-hidden shadow-md bg-surface-variant">
                                    <img className="w-full h-full object-cover" src="/images/auth-hero.jpg" alt="" />
                                    <div className="absolute inset-0 bg-gradient-to-t from-on-surface/80 via-transparent to-transparent" />
                                    <div className="absolute bottom-space-md inset-x-space-md">
                                        <p className="font-title-md text-title-md font-semibold text-white">{t('Book a real opening')}</p>
                                        <p className="font-body-sm text-body-sm text-surface-container-high opacity-90">{t('Every time you see comes from the provider’s own calendar.')}</p>
                                    </div>
                                </div>
                                {counts?.places ? (
                                    <div className="mt-space-md p-space-md rounded-xl bg-surface-container-lowest shadow-sm flex items-center justify-between">
                                        <div className="flex items-center gap-space-sm">
                                            <div className="w-10 h-10 rounded-full bg-surface-container-high flex items-center justify-center text-primary">
                                                <Ms name="calendar_month" className="text-[20px]" />
                                            </div>
                                            <div>
                                                <p className="font-label-md text-label-md text-on-surface font-semibold">
                                                    {t('{n} places to book', { n: counts.places })}
                                                </p>
                                                <p className="font-body-sm text-body-sm text-on-surface-variant">
                                                    {t('{n} services in {c} categories', { n: counts.services, c: counts.categories })}
                                                </p>
                                            </div>
                                        </div>
                                    </div>
                                ) : null}
                            </div>
                            <div className="relative z-10 pt-space-sm [@media(max-height:760px)]:hidden">
                                <p className="font-body-sm text-body-sm text-on-surface-variant">{t('Clinics, salons and studios in Cairo, booked in a few taps.')}</p>
                            </div>
                        </aside>
                        <div className="col-span-7 min-h-0 overflow-y-auto p-space-xl flex flex-col justify-center bg-surface-container-lowest">
                            <div className="max-w-[480px] w-full mx-auto my-auto flex flex-col gap-space-md">
                                {back !== null && (
                                    <button type="button" className="self-start flex items-center gap-1 font-label-md text-label-md text-on-surface-variant hover:text-primary" onClick={() => goBack(back)}>
                                        <Ms name="arrow_back" flip className="text-[18px]" />
                                        {t('Back')}
                                    </button>
                                )}
                                <div className="mb-space-sm">
                                    <div className="flex items-center gap-space-xs mb-space-xs">
                                        <span className="font-headline-lg text-headline-lg font-bold text-primary">Mawid</span>
                                        <span className="px-2 py-0.5 rounded-full bg-primary-container text-on-primary-container font-label-sm text-label-sm font-medium">Appt</span>
                                    </div>
                                    <p className="font-body-lg text-body-lg text-on-surface-variant">{t('Book clinics, salons and studios in seconds.')}</p>
                                </div>
                                {children}
                            </div>
                        </div>
                    </div>
                </div>
            </main>
            <footer className="w-full py-space-sm px-margin-md text-center font-body-sm text-body-sm text-on-surface-variant">© {new Date().getFullYear()} Mawid</footer>
        </div>
    );
}

/** A centred icon, title and text, as on the confirmation screens. */
export const AuthCard = ({ icon, title, text, tone = 'bg-primary-fixed text-primary', children }) => (
    <div className={`p-space-lg flex flex-col items-center text-center gap-space-md ${card}`}>
        <span className={`w-16 h-16 rounded-full flex items-center justify-center ${tone}`}>
            <Ms name={icon} className="text-[32px]" />
        </span>
        {title && <h1 className="font-headline-lg-mobile text-headline-lg-mobile text-on-surface">{title}</h1>}
        {text && <p className="font-body-md text-body-md text-on-surface-variant">{text}</p>}
        {children && <div className="w-full flex flex-col gap-space-md">{children}</div>}
    </div>
);

/** An input with a leading icon; passwords get a show button and, optionally, a strength bar. */
export function IconField({ icon, name, label, type = 'text', value, aside, strength = false, filled = false, ...props }) {
    const error = useFieldError(name);
    const [shown, setShown] = useState(false);
    const [typed, setTyped] = useState('');
    const password = type === 'password';
    const score = [typed.length >= 8, /\d/.test(typed), /[^A-Za-z0-9]/.test(typed), /[a-z]/.test(typed) && /[A-Z]/.test(typed)].filter(Boolean).length;
    return (
        <div className="field flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
                <label className="font-label-md text-label-md text-on-surface font-semibold" htmlFor={`f-${name}`}>
                    {label}
                </label>
                {aside}
            </div>
            <div className="relative flex items-center">
                <Ms name={icon} className={`absolute start-3.5 text-[20px] pointer-events-none ${error ? 'text-error' : 'text-outline'}`} />
                <input
                    id={`f-${name}`}
                    name={name}
                    type={password && shown ? 'text' : type}
                    defaultValue={value ?? ''}
                    aria-invalid={error ? true : undefined}
                    className={`input w-full h-11 ps-11 ${password ? 'pe-11' : 'pe-4'} ${filled ? 'bg-surface-container-low' : 'bg-surface-container-lowest'} text-on-surface rounded-xl font-body-md text-body-md placeholder:text-outline shadow-sm focus:bg-surface-container-low transition-all ${error ? 'ring-1 ring-error' : ''}`}
                    onInput={strength ? (e) => setTyped(e.target.value) : undefined}
                    {...props}
                />
                {password && (
                    <button type="button" className="reveal absolute end-1 w-9 h-9 flex items-center justify-center text-on-surface-variant" aria-label={shown ? t('Hide password') : t('Show password')} aria-pressed={shown} onClick={() => setShown(!shown)}>
                        <Ms name={shown ? 'visibility_off' : 'visibility'} className="text-[20px]" />
                    </button>
                )}
            </div>
            {strength && (
                <div className="flex flex-col gap-1">
                    <div className="grid grid-cols-4 gap-1">
                        {[1, 2, 3, 4].map((i) => (
                            <span key={i} className={`h-1 rounded-full ${i <= score ? (score < 2 ? 'bg-error' : score < 3 ? 'bg-amber-500' : 'bg-tertiary') : 'bg-surface-container-high'}`} />
                        ))}
                    </div>
                    <span className="self-end font-body-sm text-body-sm text-on-surface-variant">{t('At least 8 characters')}</span>
                </div>
            )}
            {error && <span className="error-text font-body-sm text-body-sm text-error">{error}</span>}
        </div>
    );
}

export const BackToSignIn = () => (
    <Link to="/login" className="flex items-center justify-center gap-1 font-label-md text-label-md text-on-surface-variant py-1">
        <Ms name="arrow_back" flip className="text-[18px]" />
        {t('Back to sign in')}
    </Link>
);
