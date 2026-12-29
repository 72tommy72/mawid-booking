/** Pages reached from the links in the backend's emails: forgot_password, choose_a_new_password, email_verified. */
import { useState } from 'react';
import { api, session } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { t } from '../../lib/i18n.js';
import { AuthCard, AuthScreen, BackToSignIn, IconField } from '../../components/auth.jsx';
import { Banner } from '../../components/ui.jsx';
import { Form, SubmitButton } from '../../components/form.jsx';
import { btn, card, Ms } from '../../components/kit.jsx';

const submit = `w-full ${btn.primary} !font-title-md !text-title-md`;

/** Confirm on click, so link scanners in mail clients do not use up the one-time token. */
function TokenPage({ title, button, run }) {
    const [done, setDone] = useState(null);
    return (
        <AuthScreen back="/login">
            {done ? (
                <AuthCard icon="check" tone="bg-tertiary text-on-tertiary" title={done}>
                    <Link className={submit} to="/login">
                        {t('Sign in')}
                        <Ms name="arrow_forward" flip className="text-[18px]" />
                    </Link>
                </AuthCard>
            ) : (
                <AuthCard icon="mark_email_read" title={title}>
                    <Form className="flex flex-col gap-space-md" onSubmit={async () => setDone(await run())}>
                        <SubmitButton className={submit}>{button}</SubmitButton>
                    </Form>
                    <BackToSignIn />
                </AuthCard>
            )}
        </AuthScreen>
    );
}

export const VerifyEmail = ({ query }) => (
    <TokenPage
        title={t('Verify your email')}
        button={t('Verify email')}
        run={async () => {
            await api.post('/auth/verify-email', { token: query.get('token') ?? '' });
            return t('Email verified');
        }}
    />
);

export const ConfirmEmailChange = ({ query }) => (
    <TokenPage
        title={t('Confirm your new email')}
        button={t('Confirm')}
        run={async () => {
            const { data } = await api.post('/auth/email-change/confirm', { token: query.get('token') ?? '' });
            // the old sign-in may have ended with the change: the confirmation still succeeded
            if (session.user) await api.get('/me').then((r) => session.setUser(r.data)).catch(() => session.end());
            return t('Your email is now {email}', { email: data.email });
        }}
    />
);

export function ForgotPassword({ user }) {
    const [sentTo, setSentTo] = useState(null);
    return (
        <AuthScreen back="/login">
            <AuthCard icon="password" title={t('Reset your password')} text={`${t("Enter your email and we'll send you a link.")} ${t('It expires in 30 minutes.')}`}>
                {sentTo ? (
                    <>
                        <Banner kind="ok">{t('If an account exists for {email}, a link is on its way.', { email: sentTo })}</Banner>
                        <Link className={btn.soft} to="/login">
                            {t('Back to sign in')}
                        </Link>
                    </>
                ) : (
                    <>
                        <Form
                            className="flex flex-col gap-space-md text-start"
                            onSubmit={async ({ email }) => {
                                await api.post('/auth/password/forgot', { email });
                                setSentTo(email);
                            }}
                        >
                            <IconField icon="mail" filled name="email" label={t('Email address')} type="email" required value={user?.email} />
                            <SubmitButton className={submit}>
                                {t('Send reset link')}
                                <Ms name="send" flip className="text-[18px]" />
                            </SubmitButton>
                        </Form>
                        <BackToSignIn />
                    </>
                )}
            </AuthCard>
        </AuthScreen>
    );
}

export function ResetPassword({ query }) {
    return (
        <AuthScreen back="/login">
            <div className="flex flex-col items-center text-center gap-space-sm">
                <span className="w-16 h-16 rounded-full bg-surface-container flex items-center justify-center text-primary">
                    <Ms name="lock_reset" className="text-[32px]" />
                </span>
                <h1 className="font-headline-lg-mobile text-headline-lg-mobile text-on-surface">{t('Choose a new password')}</h1>
            </div>
            <Form
                className={`p-space-md flex flex-col gap-space-md ${card}`}
                onSubmit={async ({ password, confirm }) => {
                    if (password !== confirm) throw { code: 'PASSWORD_MISMATCH' };
                    await api.post('/auth/password/reset', { token: query.get('token') ?? '', password });
                    session.end();
                    navigate('/login?changed=1', { replace: true });
                }}
            >
                <IconField filled icon="lock" name="password" label={t('New password')} type="password" required minLength={8} autoComplete="new-password" strength />
                <IconField filled icon="lock_clock" name="confirm" label={t('Confirm new password')} type="password" required autoComplete="new-password" />
                <Banner>{t("You'll be signed out on all devices.")}</Banner>
                <SubmitButton className={submit}>
                    {t('Update password')}
                    <Ms name="key" className="text-[18px]" />
                </SubmitButton>
            </Form>
            <Link className="text-center font-label-md text-label-md text-primary" to="/forgot-password">
                {t('Request a new link')}
            </Link>
        </AuthScreen>
    );
}
