/** Screens: security_sessions, turn_on_2fa, save_recovery_codes, change_password. */
import { useState } from 'react';
import { api, session } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { t } from '../../lib/i18n.js';
import { ago, date } from '../../lib/format.js';
import { download } from '../../lib/browser.js';
import { qrMatrix } from '../../lib/qr.js';
import Load from '../../components/Load.jsx';
import { Banner, Button } from '../../components/ui.jsx';
import { Form, SubmitButton } from '../../components/form.jsx';
import { IconField } from '../../components/auth.jsx';
import { confirmDialog, formDialog, toast } from '../../components/overlays.jsx';
import { btn, card, Ms, Screen } from '../../components/kit.jsx';
import { CodeBoxes, Info, Pad, Pill } from '../../components/account.jsx';

const passwordField = () => ({ name: 'password', label: t('Password'), type: 'password', required: true, autoComplete: 'current-password' });
const codeField = () => ({ name: 'code', label: t('Code from your authenticator app, or a recovery code'), required: true, dir: 'ltr', autoComplete: 'one-time-code' });

/** An admin who still has to set up two-factor cannot list sessions yet. */
const sessionList = () =>
    api.get('/me/sessions').then(
        (r) => r.data,
        (e) => {
            if (e.code === 'TWO_FACTOR_SETUP_REQUIRED') return null;
            throw e;
        },
    );

/** "Chrome · Windows" from a user agent. */
function device(agent) {
    if (!agent) return { name: t('Unknown device'), icon: 'devices' };
    const first = (list) => list.find(([pattern]) => pattern.test(agent))?.[1];
    const system = first([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS/, 'Mac'], [/Linux/, 'Linux']]);
    const browser = first([[/Edg\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox\//, 'Firefox'], [/Chrome\//, 'Chrome'], [/Safari\//, 'Safari']]);
    return {
        name: [browser, system].filter(Boolean).join(' · ') || agent,
        icon: /iPhone|Android.*Mobile/.test(agent) ? 'smartphone' : /iPad|Android/.test(agent) ? 'tablet' : 'laptop_windows',
    };
}

const signOutOthers = async (sessions) => {
    for (const s of sessions.filter((x) => !x.current)) await api.del(`/me/sessions/${s.id}`);
};

export default function Security() {
    const [codes, setCodes] = useState(null);
    return (
        <Screen title={codes ? t('Save recovery codes') : t('Security and sessions')} back="/profile" width={codes ? 'narrow' : 'split'}>
            <Pad>
                {codes ? (
                    <RecoveryCodes codes={codes} title={t('Your new recovery codes')} onDone={() => setCodes(null)} />
                ) : (
                    <Load load={() => Promise.all([api.get('/me/2fa').then((r) => r.data), sessionList(), api.get('/me').then((r) => r.data)])}>
                        {([tfa, sessions, me], reload) => (
                            <div className="grid grid-cols-1 items-start gap-space-md md:grid-cols-2">
                                <div className="flex flex-col gap-space-md">
                                    <TwoFactor tfa={tfa} reload={reload} onCodes={setCodes} />
                                    {me.googleLinked && <Google reload={reload} />}
                                    <section className={`flex items-center gap-space-md p-space-md ${card}`}>
                                        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface-container text-primary">
                                            <Ms name="password" />
                                        </span>
                                        <h2 className="flex-1 font-title-md text-title-md">{t('Password')}</h2>
                                        <Link to="/settings/password" className="flex items-center font-label-md text-label-md font-semibold text-primary">
                                            {t('Change')}
                                            <Ms name="chevron_right" flip className="text-[20px]" />
                                        </Link>
                                    </section>
                                </div>
                                {sessions && <Sessions sessions={sessions} reload={reload} />}
                            </div>
                        )}
                    </Load>
                )}
            </Pad>
        </Screen>
    );
}

function TwoFactor({ tfa, reload, onCodes }) {
    return (
        <section className={`two-factor flex flex-col gap-space-sm p-space-md ${card}`}>
            <div className="flex items-start gap-space-md">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-fixed text-primary">
                    <Ms name="shield" />
                </span>
                <div>
                    <h2 className="font-title-md text-title-md">{t('Two-factor authentication')}</h2>
                    <p className="font-body-sm text-body-sm text-on-surface-variant">{t('Authenticator app')}</p>
                </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
                <Pill tone={tfa.enabled ? 'green' : 'grey'}>{tfa.enabled ? t('On') : t('Off')}</Pill>
                {tfa.enabled && (
                    <Pill>
                        <Ms name="key" className="text-[14px]" />
                        {t('{n} recovery codes left', { n: tfa.recoveryCodesLeft })}
                    </Pill>
                )}
            </div>
            {tfa.required && !tfa.enabled && <Banner kind="warn">{t('Your account must turn it on to continue.')}</Banner>}
            <p className="font-body-sm text-body-sm text-on-surface-variant">{t('Protect your account with a code from an authenticator app.')}</p>
            {tfa.enabled ? (
                <div className="flex gap-space-sm">
                    <Button
                        className={`flex-1 ${btn.soft}`}
                        onClick={async () => {
                            let codes;
                            const done = await formDialog({
                                title: t('New recovery codes'),
                                icon: 'key',
                                fields: [passwordField(), codeField()],
                                confirm: t('Continue'),
                                submit: async (v) => {
                                    codes = (await api.post('/me/2fa/recovery-codes', v)).data.recoveryCodes;
                                },
                            });
                            if (done) onCodes(codes);
                        }}
                    >
                        <Ms name="sync" className="text-[20px]" />
                        {t('New codes')}
                    </Button>
                    <Button
                        className={`flex-1 ${btn.dangerSoft}`}
                        onClick={async () => {
                            const done = await formDialog({
                                title: t('Turn off two-factor authentication'),
                                icon: 'lock_open',
                                danger: true,
                                confirm: t('Turn off'),
                                fields: [passwordField(), codeField()],
                                submit: (v) => api.post('/me/2fa/disable', v),
                            });
                            if (done) await reload();
                        }}
                    >
                        <Ms name="lock_open" className="text-[20px]" />
                        {t('Turn off')}
                    </Button>
                </div>
            ) : (
                <Link to="/settings/security/2fa" className={btn.primary}>
                    <Ms name="lock" className="text-[20px]" />
                    {t('Turn on')}
                </Link>
            )}
        </section>
    );
}

const Google = ({ reload }) => (
    <section className={`flex items-center gap-space-md p-space-md ${card}`}>
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface-container font-headline-sm text-headline-sm text-primary" aria-hidden="true">
            G
        </span>
        <div className="flex-1">
            <h2 className="font-title-md text-title-md">{t('Sign in with Google')}</h2>
            <p className="font-body-sm text-body-sm text-on-surface-variant">{t('Linked')}</p>
        </div>
        <Button
            className="btn font-label-md text-label-md font-semibold text-error"
            onClick={async () => {
                const done = await formDialog({
                    title: t('Unlink Google'),
                    danger: true,
                    confirm: t('Unlink'),
                    fields: [passwordField()],
                    submit: (v) => api.del('/me/google', v),
                });
                if (done) await reload();
            }}
        >
            {t('Unlink')}
        </Button>
    </section>
);

function Sessions({ sessions, reload }) {
    const others = sessions.filter((s) => !s.current);
    return (
        <section className="sessions flex flex-col gap-space-sm">
            <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-1.5 font-title-md text-title-md">
                    <Ms name="devices" className="text-primary" />
                    {t("Where you're signed in")}
                </h2>
                <Pill>{t('{n} active', { n: sessions.length })}</Pill>
            </div>
            {sessions.map((s) => {
                const { name, icon } = device(s.userAgent);
                return (
                    <article key={s.id} className={`session flex items-center gap-space-md p-space-md ${card}`}>
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-surface-container text-primary">
                            <Ms name={icon} />
                        </span>
                        <div className="min-w-0 flex-1">
                            <h3 className="truncate font-label-md text-label-md font-semibold" title={s.userAgent}>
                                <bdi>{name}</bdi>
                            </h3>
                            <p className="font-body-sm text-body-sm text-on-surface-variant">
                                {t('Signed in {date}', { date: date(s.signedInAt) })}
                                <br />
                                {t('Last active')} {ago(s.lastActiveAt)}
                            </p>
                        </div>
                        {s.current ? (
                            <Pill tone="blue">{t('This device')}</Pill>
                        ) : (
                            <Button
                                className="btn font-label-md text-label-md font-semibold text-error"
                                onClick={async () => {
                                    await api.del(`/me/sessions/${s.id}`);
                                    await reload();
                                }}
                            >
                                {t('Sign out')}
                            </Button>
                        )}
                    </article>
                );
            })}
            {others.length > 0 && (
                <Button
                    className={btn.dangerSoft}
                    onClick={async () => {
                        await signOutOthers(sessions);
                        await reload();
                    }}
                >
                    <Ms name="logout" flip className="text-[20px]" />
                    {t('Sign out everywhere else')}
                </Button>
            )}
            <Button
                className={btn.text}
                onClick={async () => {
                    if (await confirmDialog({ title: t('Sign out of all devices'), submit: () => api.post('/auth/logout-all') })) {
                        navigate('/login');
                        session.end();
                    }
                }}
            >
                {t('Sign out of all devices')}
            </Button>
        </section>
    );
}

/* ---- turning two-factor on ----------------------------------------------------------------- */

function Qr({ text }) {
    const grid = qrMatrix(text);
    if (!grid) return null;
    const size = grid.length + 8;
    const path = grid.flatMap((row, y) => row.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('');
    return (
        <svg className="qr mx-auto h-48 w-48 rounded-xl bg-white" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={t('QR code for your authenticator app')} shapeRendering="crispEdges">
            <path d={path} fill="#000" />
        </svg>
    );
}

const Step = ({ n, title, children }) => (
    <section className={`flex flex-col gap-space-md p-space-md ${card}`}>
        <h3 className="flex items-center gap-space-sm font-title-md text-title-md">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-fixed font-label-md text-label-md text-primary">{n}</span>
            {title}
        </h3>
        {children}
    </section>
);

export function TwoFactorSetup() {
    const [setup, setSetup] = useState(null);
    const [codes, setCodes] = useState(null);
    return (
        <Screen title={codes ? t('Save recovery codes') : t('Turn on two-factor authentication')} back="/settings/security">
            <Pad>
                {codes ? (
                    <RecoveryCodes
                        codes={codes}
                        title={t('Two-factor authentication is on')}
                        onDone={async () => {
                            session.setUser((await api.get('/me')).data);
                            navigate('/settings/security', { replace: true });
                        }}
                    />
                ) : (
                    <>
                        <div className="flex justify-end">
                            <Pill tone="blue">{t('Step {n} of {total}', { n: setup ? 2 : 1, total: 2 })}</Pill>
                        </div>
                        <div>
                            <h2 className="font-headline-md text-headline-md">{t('Protect your account')}</h2>
                            <p className="font-body-md text-body-md text-on-surface-variant">{t('Use an authenticator app to get a one-time code each time you sign in.')}</p>
                        </div>
                        {!setup ? (
                            <Form className={`flex flex-col gap-space-md p-space-md ${card}`} onSubmit={async (v) => setSetup((await api.post('/me/2fa/setup', v)).data)}>
                                <IconField icon="lock" name="password" type="password" label={t('Password')} required autoComplete="current-password" filled />
                                <SubmitButton>
                                    {t('Continue')}
                                    <Ms name="arrow_forward" flip className="text-[20px]" />
                                </SubmitButton>
                            </Form>
                        ) : (
                            <>
                                <Step n="1" title={t('Scan with your authenticator app')}>
                                    <Qr text={setup.otpauthUrl} />
                                    <p className="text-center font-body-sm text-body-sm text-on-surface-variant">{t("Can't scan? Enter this key")}</p>
                                    <div className="flex items-center gap-space-sm rounded-xl bg-surface-container-low p-space-sm">
                                        <code className="code min-w-0 flex-1 break-all font-tabular-data text-tabular-data tracking-widest" dir="ltr">
                                            {setup.secret.match(/.{1,4}/g).join(' ')}
                                        </code>
                                        <Button
                                            className="btn flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-container-lowest text-primary"
                                            aria-label={t('Copy')}
                                            onClick={async () => {
                                                await navigator.clipboard.writeText(setup.secret);
                                                toast(t('Copied'));
                                            }}
                                        >
                                            <Ms name="content_copy" className="text-[20px]" />
                                        </Button>
                                    </div>
                                    {setup.otpauthUrl.startsWith('otpauth:') && (
                                        <a className={btn.soft} href={setup.otpauthUrl}>
                                            {t('Open in authenticator app')}
                                        </a>
                                    )}
                                </Step>
                                <Step n="2" title={t('Enter the 6-digit code')}>
                                    <Form className="flex flex-col gap-space-md" onSubmit={async (v) => setCodes((await api.post('/me/2fa/enable', v)).data.recoveryCodes)}>
                                        <CodeBoxes />
                                        <SubmitButton>
                                            {t('Turn on')}
                                            <Ms name="lock" className="text-[20px]" />
                                        </SubmitButton>
                                    </Form>
                                </Step>
                            </>
                        )}
                        <Info icon="verified">{t("You'll stay signed in here; other devices will be signed out.")}</Info>
                    </>
                )}
            </Pad>
        </Screen>
    );
}

/** Shown once: leaving takes the "I saved my codes" box. */
function RecoveryCodes({ codes, title, onDone }) {
    const [saved, setSaved] = useState(false);
    const text = codes.join('\n');
    const tool = (icon, label, onClick) => (
        <Button className={`flex-1 ${btn.soft}`} onClick={onClick}>
            <Ms name={icon} className="text-[18px]" />
            {label}
        </Button>
    );
    return (
        <div className="recovery flex flex-col gap-space-md">
            <div className="flex flex-col items-center gap-space-xs text-center">
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-tertiary-fixed text-tertiary">
                    <Ms name="check_circle" className="text-[32px]" />
                </span>
                <h2 className="font-headline-md text-headline-md">{title}</h2>
                <p className="font-body-md text-body-md text-on-surface-variant">{t('These recovery codes get you in if you lose your phone.')}</p>
            </div>
            <section className={`flex flex-col gap-space-md p-space-md ${card}`}>
                <h3 className="flex items-center justify-between font-title-md text-title-md">
                    {t('Recovery codes')}
                    <Pill>{t('{n} one-time codes', { n: codes.length })}</Pill>
                </h3>
                <ol className="codes grid grid-cols-2 gap-space-xs rounded-xl bg-surface-container-low p-space-sm" dir="ltr">
                    {codes.map((code, i) => (
                        <li key={code} className="flex items-center gap-2 rounded-lg bg-surface-container-lowest px-2 py-2">
                            <span className="text-[10px] text-on-surface-variant">{String(i + 1).padStart(2, '0')}</span>
                            <code className="font-mono text-[13px] font-semibold">{code}</code>
                        </li>
                    ))}
                </ol>
                <div className="flex gap-space-xs">
                    {tool('content_copy', t('Copy'), async () => {
                        await navigator.clipboard.writeText(text);
                        toast(t('Copied'));
                    })}
                    {tool('download', t('Download'), () => download('mawid-recovery-codes.txt', text, 'text/plain'))}
                    {tool('print', t('Print'), () => window.print())}
                </div>
            </section>
            <Info icon="warning" title={t('Keep them safe')} tone="bg-amber-50">
                {t('Each code works once. They are shown only now.')}
            </Info>
            <label className="flex items-center gap-space-sm font-label-md text-label-md">
                <input type="checkbox" className="h-5 w-5 accent-primary" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
                {t('I saved my codes')}
            </label>
            <Button className={`${btn.primary} disabled:opacity-50`} disabled={!saved} onClick={onDone}>
                {t('Done')}
                <Ms name="arrow_forward" flip className="text-[20px]" />
            </Button>
        </div>
    );
}

/* ---- change password ----------------------------------------------------------------------- */

export function ChangePassword() {
    return (
        <Screen title={t('Change password')} back="/profile">
            <Pad>
                <div>
                    <h2 className="font-headline-md text-headline-md">{t('Change your password')}</h2>
                    <p className="font-body-md text-body-md text-on-surface-variant">{t('Choose a strong password with at least 8 characters.')}</p>
                </div>
                <Form
                    className={`flex flex-col gap-space-md p-space-md ${card}`}
                    onSubmit={async ({ currentPassword, newPassword, confirm }) => {
                        if (newPassword !== confirm) throw { code: 'PASSWORD_MISMATCH' };
                        await api.post('/auth/password/change', { currentPassword, newPassword });
                        navigate('/login?changed=1', { replace: true });
                        session.end();
                    }}
                >
                    <IconField icon="lock" name="currentPassword" type="password" label={t('Current password')} required autoComplete="current-password" filled />
                    <Link to="/forgot-password" className="-mt-2 self-end font-label-sm text-label-sm font-semibold text-primary">
                        {t('Forgot your password?')}
                    </Link>
                    <IconField icon="lock_reset" name="newPassword" type="password" label={t('New password')} required minLength={8} autoComplete="new-password" strength filled />
                    <IconField icon="check_circle" name="confirm" type="password" label={t('Confirm new password')} required autoComplete="new-password" filled />
                    <Info>{t('You will be signed out everywhere and must sign in again.')}</Info>
                    <SubmitButton>
                        {t('Save password')}
                        <Ms name="lock_reset" className="text-[20px]" />
                    </SubmitButton>
                    <Link to="/profile" className={btn.text}>
                        {t('Cancel')}
                    </Link>
                </Form>
            </Pad>
        </Screen>
    );
}
