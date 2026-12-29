/** Screens: sign_in, sign_in_2fa_challenge, create_account, check_your_inbox, session_expired. */
import { useEffect, useState } from 'react';
import { api, session } from '../../api/client.js';
import { Link, navigate, Navigate } from '../../router.jsx';
import { errorMessage, getLocale, setLocale, t } from '../../lib/i18n.js';
import { useMedia } from '../../hooks.js';
import { homeFor, safeNext } from '../../lib/paths.js';
import { soon } from '../../components/desktop/frame.jsx';
import { AuthCard, AuthScreen, BackToSignIn, IconField } from '../../components/auth.jsx';
import { Banner, Button } from '../../components/ui.jsx';
import { Form, SubmitButton } from '../../components/form.jsx';
import { btn, card, Ms } from '../../components/kit.jsx';
import { toast } from '../../components/overlays.jsx';

const submit = `w-full ${btn.primary} !font-title-md !text-title-md`;

function CodeExpiry({ until }) {
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, []);
    const left = Math.max(0, Math.round((until - now) / 1000));
    return (
        <p className="self-center inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-container text-secondary font-label-sm text-label-sm">
            <Ms name="schedule" className="text-[15px]" />
            {t('This sign-in expires in {time}', { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}
        </p>
    );
}

/* Demo access: one click signs a visitor in as one of the seeded roles. The accounts and the
 * data behind them are sample data, which the line under the buttons says. */
const DEMO_ROLES = [
    { key: 'Customer', email: 'customer1@booking.local' },
    { key: 'Provider', email: 'dr.salma@booking.local' },
    { key: 'Admin', email: 'admin@booking.local' },
];
const DEMO_PASSWORD = 'Password123';

function DemoAccess({ onStart, onFail }) {
    const [busy, setBusy] = useState('');
    return (
        <div className="flex flex-col gap-space-sm">
            <p className="font-label-sm text-label-sm text-secondary text-center">{t('Or open the demo as')}</p>
            <div className="flex gap-2">
                {DEMO_ROLES.map((role) => (
                    <button
                        key={role.email}
                        type="button"
                        disabled={Boolean(busy)}
                        className="btn flex-1 h-10 rounded-lg border border-outline-variant bg-surface-container text-on-surface font-label-md text-label-md hover:bg-surface-container-high disabled:opacity-60"
                        onClick={async () => {
                            setBusy(role.email);
                            try {
                                onStart((await api.post('/auth/login', { email: role.email, password: DEMO_PASSWORD })).data);
                            } catch (error) {
                                onFail(errorMessage(error));
                            } finally {
                                setBusy('');
                            }
                        }}
                    >
                        {busy === role.email ? '…' : t(role.key)}
                    </button>
                ))}
            </div>
            <p className="font-body-sm text-body-sm text-secondary text-center">
                {t('Demo accounts open sample data: the providers, bookings and reviews are seeded examples, not real customers.')}
            </p>
        </div>
    );
}

export function Login({ query, user }) {
    const [challenge, setChallenge] = useState(null);
    const [unverified, setUnverified] = useState(null);
    const [failed, setFailed] = useState(null);
    const large = useMedia('(min-width: 1024px)');
    if (user) return <Navigate to={safeNext(query.get('next')) ?? homeFor(user)} />;

    const start = (data) => {
        setLocale(data.user.locale);
        // signing in re-renders this page, which then redirects to `next` or the role's home
        session.start(data);
    };
    return (
        <AuthScreen back={null}>
            {!large && <p className="text-center text-on-surface-variant font-body-md text-body-md max-w-[280px] self-center mb-space-sm">{t('Book clinics, salons and studios in seconds.')}</p>}
            {failed && !challenge && (
                <div className="banner p-space-sm px-space-md rounded-xl bg-error-container text-on-error-container flex items-center justify-between gap-space-sm shadow-sm" role="alert">
                    <p className="flex items-center gap-2 min-w-0 font-label-md text-label-md">
                        <Ms name="warning" className="text-[18px]" />
                        <span>
                            <span className="font-semibold">{t('Authentication failed')}</span> – {failed}
                        </span>
                    </p>
                    <button type="button" aria-label={t('Close')} className="p-1 rounded-full hover:bg-black/5 flex items-center justify-center shrink-0" onClick={() => setFailed(null)}>
                        <Ms name="close" className="text-[18px]" />
                    </button>
                </div>
            )}
            {query.get('changed') && <Banner kind="ok">{t('Password updated. Please sign in.')}</Banner>}
            {challenge ? (
                <Form
                    key="2fa"
                    className={`p-5 flex flex-col gap-4 ${card} !shadow-md`}
                    onSubmit={async ({ code }) => start((await api.post('/auth/login/2fa', { challengeToken: challenge.token, code })).data)}
                >
                    <div className="flex items-start gap-3">
                        <span className="w-10 h-10 rounded-xl bg-primary-fixed flex items-center justify-center shrink-0 text-primary">
                            <Ms name="shield_person" />
                        </span>
                        <div>
                            <h2 className="font-headline-sm text-headline-sm text-on-surface">{t('Two-factor authentication')}</h2>
                            <p className="font-body-sm text-body-sm text-secondary mt-0.5">{t('Code from your authenticator app, or a recovery code')}</p>
                        </div>
                    </div>
                    <input className="input w-full h-14 px-3 text-center tracking-[0.4em] font-headline-md text-headline-md bg-surface-container-low rounded-lg" name="code" required autoComplete="one-time-code" dir="ltr" autoFocus aria-label={t('Code from your authenticator app, or a recovery code')} />
                    <CodeExpiry until={challenge.until} />
                    <SubmitButton className={submit}>
                        {t('Verify')}
                        <Ms name="arrow_forward" flip className="text-[18px]" />
                    </SubmitButton>
                    <button type="button" className={btn.text} onClick={() => setChallenge(null)}>
                        {t('Start again')}
                    </button>
                </Form>
            ) : (
                <Form
                    key="password"
                    className="flex flex-col gap-space-md"
                    onSubmit={async (values) => {
                        setUnverified(null);
                        setFailed(null);
                        try {
                            const { data } = await api.post('/auth/login', values);
                            if (data.twoFactorRequired) setChallenge({ token: data.challengeToken, until: Date.now() + data.expiresIn * 1000 });
                            else start(data);
                        } catch (e) {
                            if (e.code === 'EMAIL_NOT_VERIFIED') setUnverified(values.email);
                            // the wide design reports a refused sign-in above the form
                            if (large && e.code === 'INVALID_CREDENTIALS') return setFailed(errorMessage(e));
                            throw e;
                        }
                    }}
                >
                    <IconField icon="mail" name="email" label={t('Email address')} type="email" required autoComplete="email" placeholder="you@example.com" />
                    <IconField
                        icon="lock"
                        name="password"
                        label={t('Password')}
                        type="password"
                        required
                        autoComplete="current-password"
                        placeholder={t('Enter your password')}
                        aside={
                            <Link to="/forgot-password" className="font-label-md text-label-md text-primary">
                                {t('Forgot password?')}
                            </Link>
                        }
                    />
                    <SubmitButton className={`${submit} mt-1`}>
                        {t('Sign in')}
                        <Ms name="arrow_forward" flip className="text-[18px]" />
                    </SubmitButton>
                </Form>
            )}
            {!challenge && <DemoAccess onStart={start} onFail={setFailed} />}
            {unverified && !challenge && (
                <div className="unverified p-3.5 rounded-xl bg-surface-container-high shadow-sm flex flex-col gap-2">
                    <div className="flex items-start gap-space-sm">
                        <Ms name="mark_email_unread" fill className="text-secondary text-[20px] mt-0.5" />
                        <div className="flex-1">
                            <p className="font-label-md text-label-md text-on-surface font-semibold">{t('Verify your email before signing in')}</p>
                            <p className="font-body-sm text-body-sm text-on-surface-variant mt-0.5">{t("Check your spam folder if it doesn't arrive.")}</p>
                        </div>
                    </div>
                    <div className="flex justify-end pt-1">
                        <Button
                            className="btn resend h-8 px-3 rounded-lg bg-surface-container text-primary font-label-sm text-label-sm font-semibold flex items-center gap-1"
                            onClick={async () => {
                                await api.post('/auth/resend-verification', { email: unverified });
                                toast(t('If the account exists and is not verified, a new link was sent'));
                            }}
                        >
                            <Ms name="outgoing_mail" className="text-[16px]" />
                            {t('Resend link')}
                        </Button>
                    </div>
                </div>
            )}
            {large && !challenge && (
                <>
                    <div className="relative my-space-sm flex items-center justify-center">
                        <div className="w-full h-px bg-secondary-container" />
                        <span className="absolute bg-surface-container-lowest px-3 font-label-sm text-label-sm text-on-surface-variant font-medium">{t('or connect with')}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-space-md">
                        {['Google', 'Apple'].map((name) => (
                            <button key={name} type="button" className="h-11 px-space-md rounded-xl bg-surface-container-lowest hover:bg-surface-container text-on-surface shadow-sm border border-surface-container font-label-md text-label-md font-medium transition-all flex items-center justify-center gap-2.5" onClick={soon}>
                                {name === 'Google' && <span className="font-title-md text-title-md text-primary" aria-hidden="true">G</span>}
                                {name === 'Apple' && <Ms name="phone_iphone" className="text-[18px]" />}
                                <span>{name}</span>
                            </button>
                        ))}
                    </div>
                </>
            )}
            <p className="mt-space-md text-center font-body-md text-body-md text-on-surface-variant">
                {t('New here?')}{' '}
                <Link to="/register" className="text-primary font-semibold hover:underline">
                    {t('Create an account')}
                </Link>
            </p>
        </AuthScreen>
    );
}

export function Register() {
    return (
        <AuthScreen back="/login">
            <div>
                <h1 className="font-headline-lg-mobile text-headline-lg-mobile text-on-surface">{t('Create account')}</h1>
                <p className="font-body-md text-body-md text-on-surface-variant mt-1">{t('Join Mawid to book appointments near you')}</p>
            </div>
            <Form
                className="flex flex-col gap-space-md"
                onSubmit={async (values) => {
                    await api.post('/auth/register', { ...values, locale: getLocale() });
                    navigate(`/check-inbox?email=${encodeURIComponent(values.email)}`);
                }}
            >
                <IconField icon="person" name="name" label={t('Full name')} required minLength={2} maxLength={100} autoComplete="name" />
                <IconField icon="mail" name="email" label={t('Email address')} type="email" required autoComplete="email" />
                <IconField icon="lock" name="password" label={t('Password')} type="password" required minLength={8} autoComplete="new-password" strength />
                <SubmitButton className={`${submit} mt-space-sm`}>
                    {t('Create account')}
                    <Ms name="arrow_forward" flip className="text-[18px]" />
                </SubmitButton>
            </Form>
            <p className="text-center font-body-md text-body-md text-on-surface-variant">
                {t('Already have an account?')}{' '}
                <Link to="/login" className="text-primary font-semibold">
                    {t('Sign in')}
                </Link>
            </p>
        </AuthScreen>
    );
}

export function CheckInbox({ query }) {
    const email = query.get('email') ?? '';
    const [wait, setWait] = useState(60);
    useEffect(() => {
        if (wait <= 0) return undefined;
        const timer = setTimeout(() => setWait(wait - 1), 1000);
        return () => clearTimeout(timer);
    }, [wait]);
    return (
        <AuthScreen back="/register">
            <AuthCard icon="mark_email_unread" title={t('Check your inbox')} text={`${t('We sent a verification link to {email}.', { email })} ${t('It expires in 24 hours.')}`} />
            <Button
                className={`resend ${btn.soft} !h-12 disabled:opacity-60`}
                disabled={wait > 0}
                onClick={async () => {
                    await api.post('/auth/resend-verification', { email });
                    setWait(60);
                }}
            >
                <Ms name="schedule" className="text-[18px]" />
                {wait > 0 ? t('Resend in {s}s', { s: wait }) : t('Resend link')}
            </Button>
            <Link to="/register" className="flex items-center justify-center gap-1 text-primary font-title-md text-title-md py-space-sm">
                {t('Use a different email')}
                <Ms name="edit" className="text-[18px]" />
            </Link>
            <p className="text-center font-body-sm text-body-sm text-on-surface-variant">{t("Didn't receive it? Check your spam folder.")}</p>
            <BackToSignIn />
        </AuthScreen>
    );
}

export const SessionExpired = () => (
    <AuthScreen>
        <div className="flex flex-col items-center text-center gap-space-sm py-space-lg">
            <span className="w-24 h-24 rounded-full bg-surface-container flex items-center justify-center text-primary">
                <Ms name="lock_clock" className="text-[44px]" />
            </span>
            <h1 className="font-headline-lg-mobile text-headline-lg-mobile text-on-surface mt-space-sm">{t('Please sign in again')}</h1>
            <p className="font-body-md text-body-md text-on-surface-variant max-w-[280px]">{t('For your security, you were signed out on this device.')}</p>
        </div>
        <Link className={submit} to="/login">
            {t('Sign in')}
            <Ms name="arrow_forward" flip className="text-[18px]" />
        </Link>
        <Link className={btn.soft} to="/">
            {t('Back to home')}
        </Link>
    </AuthScreen>
);
