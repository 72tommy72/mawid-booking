import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, withQuery } from '../router.jsx';
import { t, errorMessage } from '../lib/i18n.js';
import { toastError } from './overlays.jsx';

export const Icon = ({ name, className = '' }) => (
    <span className={`icon ms ${className}`} aria-hidden="true">
        {name}
    </span>
);

export const Stars = ({ value }) => (
    <span className="stars" role="img" aria-label={`${value}/5`}>
        {[1, 2, 3, 4, 5].map((i) => (
            <Icon key={i} name="star" className={i <= Math.round(value) ? 'ms-fill text-amber-500' : 'text-outline-variant'} />
        ))}
    </span>
);

const BANNER = {
    '': ['bg-surface-container-high text-on-surface', 'text-primary', 'info'],
    ok: ['bg-tertiary-fixed/40 text-on-surface', 'text-tertiary', 'check_circle'],
    warn: ['bg-amber-50 text-amber-900', 'text-amber-600', 'schedule'],
    error: ['bg-error-container text-on-error-container', 'text-error', 'error'],
};
export const Banner = ({ kind = '', icon, children }) => {
    const [box, tint, fallback] = BANNER[kind] ?? BANNER[''];
    return (
        <div className={`banner ${kind} flex items-start gap-space-sm p-3.5 rounded-xl shadow-sm ${box}`} role={kind === 'error' ? 'alert' : 'status'}>
            <Icon name={icon ?? fallback} className={`shrink-0 text-[20px] ${tint}`} />
            <div className="flex-1 min-w-0 font-body-md text-body-md">{children}</div>
        </div>
    );
};

/** Page links for offset-paginated lists; keeps the other query parameters. */
export function Pager({ meta }) {
    useLocation();
    if (!meta || meta.totalPages <= 1) return null;
    const link = 'btn outline sm inline-flex items-center justify-center h-10 px-space-md rounded-xl bg-surface-container-lowest shadow-sm text-primary font-label-md text-label-md font-semibold';
    return (
        <div className="row between flex items-center justify-between gap-space-sm">
            <Link className={link} disabled={meta.page <= 1} to={withQuery({ page: meta.page - 1 })}>
                {t('Previous')}
            </Link>
            <span className="muted small font-body-sm text-body-sm text-secondary">{t('Page {page} of {total}', { page: meta.page, total: meta.totalPages })}</span>
            <Link className={link} disabled={meta.page >= meta.totalPages} to={withQuery({ page: meta.page + 1 })}>
                {t('Next')}
            </Link>
        </div>
    );
}

/** A button that runs one async action: busy while it runs, errors become toasts. */
export function Button({ onClick, className = 'btn', children, ...props }) {
    const [busy, setBusy] = useState(false);
    const running = useRef(false);
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    return (
        <button
            type="button"
            {...props}
            className={busy ? `${className} busy` : className}
            onClick={async (event) => {
                if (running.current) return;
                running.current = true;
                setBusy(true);
                try {
                    await onClick?.(event);
                } catch (error) {
                    toastError(error);
                } finally {
                    running.current = false;
                    if (mounted.current) setBusy(false);
                }
            }}
        >
            {children}
        </button>
    );
}

/** A button that picks one image file and hands it to `onFile`. */
export function FileButton({ onFile, children, className = 'btn soft sm' }) {
    return (
        <label className={className}>
            {children}
            <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                hidden
                onChange={async (event) => {
                    const input = event.target;
                    if (!input.files[0]) return;
                    try {
                        await onFile(input.files[0]);
                    } catch (error) {
                        toastError(error);
                    }
                    input.value = '';
                }}
            />
        </label>
    );
}

export const Spinner = () => (
    <div className="boot flex-1 flex justify-center items-center py-16">
        <div className="spinner w-9 h-9 rounded-full border-[3px] border-surface-container-highest border-t-primary animate-spin" />
    </div>
);

const action = 'btn flex items-center justify-center gap-space-xs h-12 px-space-md rounded-xl font-label-md text-label-md font-semibold';

/** Screen: two_factor_required_admin_gate_and_reset (the gate). */
function TwoFactorGate() {
    const steps = [
        [t('Scan the QR code'), t('Use an authenticator app on your phone.')],
        [t('Enter the 6-digit code'), t('This confirms the app is set up.')],
        [t('Save your recovery codes'), t('They let you in if you lose your phone.')],
    ];
    return (
        <div className="empty gate mx-auto flex w-full max-w-lg flex-col gap-space-md rounded-2xl bg-surface-container-lowest p-space-lg shadow-sm">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary-fixed">
                <Icon name="shield_lock" className="text-primary" />
            </span>
            <h2 className="font-headline-md text-headline-md text-on-surface">{t('Turn on two-factor authentication to use the admin console')}</h2>
            <p className="font-body-md text-body-md text-on-surface-variant">{errorMessage({ code: 'TWO_FACTOR_SETUP_REQUIRED' })}</p>
            <ol className="flex flex-col gap-space-sm rounded-xl bg-surface-container-low p-space-md">
                {steps.map(([title, text], i) => (
                    <li key={title} className="flex gap-space-sm">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary font-label-sm text-label-sm text-on-primary">{i + 1}</span>
                        <span>
                            <span className="block font-label-md text-label-md font-semibold">{title}</span>
                            <span className="block font-body-sm text-body-sm text-on-surface-variant">{text}</span>
                        </span>
                    </li>
                ))}
            </ol>
            <Link className={`${action} bg-primary-container text-on-primary shadow-md`} to="/settings/security">
                {t('Set it up')}
            </Link>
        </div>
    );
}

/** Screens: not_found_no_access and something_went_wrong_busy. */
export function ErrorState({ error, onRetry }) {
    if (error.code === 'TWO_FACTOR_SETUP_REQUIRED') return <TwoFactorGate />;
    const notFound = error.status === 404 || error.status === 403;
    const offline = !error.status && error.code === 'NETWORK_ERROR';
    const busy = error.status === 503 || error.status === 429;
    const [icon, title] = notFound
        ? ['search_off', t("We couldn't find that")]
        : offline
          ? ['wifi_off', t("You're offline")]
          : busy
            ? ['hourglass_top', t("We're busy right now")]
            : ['cloud_off', t('Something went wrong')];
    const area = /^\/(provider|admin)(\/|$)/.exec(location.pathname)?.[1];
    const primary = `${action} bg-primary-container text-on-primary shadow-md`;
    const secondary = `${action} bg-surface-container-lowest text-on-surface shadow-sm`;
    return (
        <div className="empty error-state mx-auto flex w-full max-w-md flex-col items-center px-margin py-space-xl text-center">
            <span className="mb-space-lg flex h-28 w-28 items-center justify-center rounded-full bg-surface-container">
                <Icon name={icon} className="text-primary text-[48px]" />
            </span>
            {error.status > 0 && (
                <span className={`mb-space-sm rounded-full px-3 py-1 font-label-sm text-label-sm ${notFound ? 'bg-surface-container text-on-surface-variant' : 'bg-error-container text-on-error-container'}`}>
                    {t('Error {status}', { status: error.status })}
                </span>
            )}
            <h2 className="mb-space-sm font-headline-lg-mobile text-headline-lg-mobile text-on-surface">{title}</h2>
            <p className="mb-space-lg max-w-[300px] font-body-md text-body-md text-on-surface-variant">{error.status === 404 ? t("It may have been removed, or it isn't yours to view.") : errorMessage(error)}</p>
            {error.requestId && !notFound && (
                <div className="mb-space-lg flex w-full items-center gap-space-sm rounded-xl bg-surface-container-low p-space-md text-start">
                    <span className="min-w-0 flex-1">
                        <span className="block font-body-sm text-body-sm text-on-surface-variant">{t('Reference')}</span>
                        <span className="block truncate font-label-md text-label-md font-semibold" dir="ltr">
                            {error.requestId}
                        </span>
                    </span>
                    <Button className="btn flex h-10 w-10 items-center justify-center rounded-lg bg-surface-container-lowest text-primary" aria-label={t('Copy')} onClick={() => navigator.clipboard.writeText(error.requestId)}>
                        <Icon name="content_copy" className="text-[20px]" />
                    </Button>
                </div>
            )}
            {notFound && !area && (
                <div className="mb-space-md flex w-full gap-space-sm rounded-xl bg-surface-container-lowest p-space-md text-start shadow-sm">
                    <Icon name="info" className="shrink-0 text-primary" />
                    <p className="font-body-sm text-body-sm">
                        <strong className="block font-label-md text-label-md">{t('Opening a link someone sent you?')}</strong>
                        {t('Make sure you are signed in with the account the booking belongs to.')}
                    </p>
                </div>
            )}
            <div className="flex w-full flex-col gap-space-sm">
                {!notFound && onRetry && (
                    <button type="button" className={primary} onClick={onRetry}>
                        <Icon name="refresh" />
                        {t('Try again')}
                    </button>
                )}
                {area ? (
                    <Link className={notFound ? primary : secondary} to={`/${area}`}>
                        <Icon name="space_dashboard" />
                        {t('Back to the dashboard')}
                    </Link>
                ) : (
                    <>
                        {notFound && (
                            <Link className={primary} to="/bookings">
                                <Icon name="calendar_month" />
                                {t('Go to my bookings')}
                            </Link>
                        )}
                        <Link className={secondary} to="/">
                            <Icon name="explore" />
                            {t('Back to home')}
                        </Link>
                    </>
                )}
            </div>
        </div>
    );
}
