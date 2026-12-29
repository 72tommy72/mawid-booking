/** Screens: notification_preferences, confirm_your_phone, your_data_and_account. */
import { useEffect, useState } from 'react';
import { api, session } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { t } from '../../lib/i18n.js';
import { dateTime } from '../../lib/format.js';
import { download } from '../../lib/browser.js';
import Load from '../../components/Load.jsx';
import { Banner, Button } from '../../components/ui.jsx';
import { Form, SubmitButton } from '../../components/form.jsx';
import { IconField } from '../../components/auth.jsx';
import { toast } from '../../components/overlays.jsx';
import { btn, card, Ms, Screen } from '../../components/kit.jsx';
import { CodeBoxes, Info, Pad, Pill } from '../../components/account.jsx';

/* ---- notification preferences -------------------------------------------------------------- */

const CHANNELS = [['email', 'mail', 'Email'], ['push', 'notifications', 'Push'], ['sms', 'sms', 'SMS'], ['whatsapp', 'chat', 'WhatsApp']];
const ABOUT = {
    BOOKING_UPDATES: 'Confirmations, new times and cancellations',
    REMINDERS: 'Before your appointment',
    ACTIVITY: 'Replies, waiting lists and reviews',
};

export const NotificationSettings = () => (
    <Screen title={t('Notification preferences')} back="/profile">
        <Pad>
            <Load load={() => Promise.all([api.get('/me/notification-preferences'), api.get('/me')])}>
                {([{ data: prefs }, { data: me }]) => <Preferences prefs={prefs} me={me} />}
            </Load>
        </Pad>
    </Screen>
);

function Preferences({ prefs, me }) {
    const channels = CHANNELS.filter(([c]) => prefs.available[c]);
    /** SMS and WhatsApp need a confirmed number. */
    const locked = (c) => (c === 'sms' || c === 'whatsapp') && !me.phoneVerified;
    const phoneChannels = prefs.available.sms || prefs.available.whatsapp;
    const columns = { gridTemplateColumns: `repeat(${channels.length || 1}, minmax(0, 1fr))` };
    return (
        <>
            {phoneChannels &&
                (me.phoneVerified ? (
                    <Banner kind="ok">
                        <bdi dir="ltr">{me.phone}</bdi> {t('Confirmed')}
                    </Banner>
                ) : (
                    <div className="flex gap-space-md rounded-xl bg-surface-container p-space-md">
                        <Ms name="lock" className="text-primary" />
                        <div className="flex flex-col items-start gap-space-xs">
                            <h2 className="font-title-md text-title-md">{t('Confirm your phone number to get SMS and WhatsApp messages')}</h2>
                            <Link to="/settings/phone" className={btn.small}>
                                {t('Confirm phone')}
                                <Ms name="arrow_forward" flip className="text-[16px]" />
                            </Link>
                        </div>
                    </div>
                ))}
            <Form
                className="flex flex-col gap-space-md"
                onSubmit={async (v) => {
                    const categories = prefs.categories.map((c) => ({
                        category: c.category,
                        ...Object.fromEntries(channels.filter(([key]) => !locked(key)).map(([key]) => [key, v[`${c.category}.${key}`]])),
                    }));
                    await api.put('/me/notification-preferences', { categories });
                    toast(t('Saved'));
                }}
            >
                <section className={`overflow-hidden ${card}`}>
                    <div className="bg-surface-container-low p-space-md">
                        <h2 className="pb-space-sm font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">{t('Channels')}</h2>
                        <div className="grid gap-space-sm text-center" style={columns}>
                            {channels.map(([key, icon, label]) => (
                                <span key={key} className={`flex flex-col items-center gap-1 font-label-sm text-label-sm ${locked(key) ? 'text-outline' : 'text-on-surface'}`}>
                                    <Ms name={icon} />
                                    {t(label)}
                                </span>
                            ))}
                        </div>
                    </div>
                    {prefs.categories.map((c) => (
                        <fieldset key={c.category} className="category border-t border-surface-container p-space-md">
                            <legend className="sr-only">{t(`category.${c.category}`)}</legend>
                            <h3 className="flex items-center gap-1.5 font-title-md text-title-md" aria-hidden="true">
                                {t(`category.${c.category}`)}
                                {c.category === 'BOOKING_UPDATES' && <Pill tone="green">{t('Recommended')}</Pill>}
                            </h3>
                            <p className="pb-space-sm font-body-sm text-body-sm text-on-surface-variant">{t(ABOUT[c.category] ?? '')}</p>
                            <div className="grid gap-space-sm" style={columns}>
                                {channels.map(([key, , label]) => (
                                    <label key={key} className="flex items-center justify-center gap-1">
                                        <input className="switch disabled:opacity-40" type="checkbox" role="switch" name={`${c.category}.${key}`} aria-label={t(label)} defaultChecked={!locked(key) && c[key]} disabled={locked(key)} />
                                        {locked(key) && <Ms name="lock" className="text-[14px] text-outline" />}
                                    </label>
                                ))}
                            </div>
                        </fieldset>
                    ))}
                </section>
                <Info>{t('Security emails are always sent. Everything also appears in your notifications.')}</Info>
                <SubmitButton>
                    <Ms name="check" className="text-[20px]" />
                    {t('Save preferences')}
                </SubmitButton>
            </Form>
        </>
    );
}

/* ---- confirming the phone ------------------------------------------------------------------ */

export function ConfirmPhone({ user }) {
    const [sent, setSent] = useState(null); // { phone, until }
    const [done, setDone] = useState(false);
    const [now, setNow] = useState(Date.now());
    useEffect(() => {
        if (!sent) return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [sent]);
    const wait = sent ? Math.max(0, Math.ceil((sent.until - now) / 1000)) : 0;
    const send = async (phone) => {
        const { data } = await api.post('/me/phone/verification', { phone });
        setNow(Date.now());
        setSent({ phone: data.phone, until: Date.now() + data.resendAfter * 1000 });
        setDone(false);
    };
    const confirmed = done || (user.phoneVerified && !sent);
    return (
        <Screen title={t('Phone verification')} back="/settings/notifications">
            <Pad>
                {confirmed && (
                    <div className="flex items-center gap-space-md rounded-xl bg-tertiary-fixed p-space-md text-on-tertiary-fixed-variant" role="status">
                        <Ms name="check_circle" />
                        <div>
                            <h2 className="font-title-md text-title-md">{t('Phone number confirmed')}</h2>
                            <p className="font-body-sm text-body-sm" dir="ltr">
                                {user.phone}
                            </p>
                        </div>
                    </div>
                )}
                <section className={`flex flex-col gap-space-md p-space-md ${card}`}>
                    <h3 className="font-title-md text-title-md">{t('Step 1: your mobile number')}</h3>
                    <Form className="flex flex-col gap-space-sm" onSubmit={({ phone }) => send(phone)}>
                        <IconField icon="call" name="phone" type="tel" label={t('Mobile phone')} value={user.phone} required dir="ltr" placeholder="+20 100 000 0000" autoComplete="tel" filled />
                        <p className="font-body-sm text-body-sm text-on-surface-variant">{t("We'll send you a 6-digit code.")}</p>
                        <SubmitButton>
                            {t('Send code')}
                            <Ms name="send" flip className="text-[18px]" />
                        </SubmitButton>
                    </Form>
                </section>
                {sent && !done && (
                    <section className={`flex flex-col gap-space-md p-space-md ${card}`}>
                        <h3 className="font-title-md text-title-md">{t('Step 2: enter the code')}</h3>
                        <p className="font-body-sm text-body-sm">
                            {t('Code sent to')}{' '}
                            <strong>
                                <bdi dir="ltr">{sent.phone}</bdi>
                            </strong>
                        </p>
                        <Form
                            className="flex flex-col gap-space-md"
                            onSubmit={async (v) => {
                                session.setUser((await api.post('/me/phone/verify', v)).data);
                                setDone(true);
                                setSent(null);
                            }}
                        >
                            <CodeBoxes autoFocus />
                            <Button className={`${btn.text} self-center disabled:opacity-60`} disabled={wait > 0} onClick={() => send(sent.phone)}>
                                <Ms name="schedule" className="text-[18px]" />
                                {wait > 0 ? t('Resend code in {time}', { time: `${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, '0')}` }) : t('Resend code')}
                            </Button>
                            <SubmitButton>
                                <Ms name="verified_user" className="text-[20px]" />
                                {t('Confirm number')}
                            </SubmitButton>
                        </Form>
                    </section>
                )}
                <Info icon="lock" title={t('Your privacy')}>
                    {t('Your number is used for the messages you choose about your bookings.')}
                </Info>
            </Pad>
        </Screen>
    );
}

/* ---- data and account ---------------------------------------------------------------------- */

function Deletion({ user }) {
    const [password, setPassword] = useState('');
    const [blocked, setBlocked] = useState(null);
    return (
        <>
            {blocked && (
                <div className="blocked flex gap-space-md rounded-xl bg-error-container/60 p-space-md text-on-error-container" role="alert">
                    <Ms name="lock_clock" />
                    <div className="font-body-md text-body-md">
                        {blocked.code === 'PROVIDER_HAS_UPCOMING_BOOKINGS' ? (
                            <>
                                <p>{t('Cancel or complete your {n} upcoming appointments first.', { n: blocked.details?.upcomingBookings ?? '' })}</p>
                                <Link to="/provider/schedule" className="font-label-md text-label-md font-semibold underline">
                                    {t('View schedule')}
                                </Link>
                            </>
                        ) : (
                            <>
                                <p>{t('Some upcoming bookings can no longer be cancelled. You can delete your account after them.')}</p>
                                {blocked.details?.bookings?.map((b) => (
                                    <Link key={b.id} to={`/bookings/${b.id}`} className="block font-label-md text-label-md font-semibold underline">
                                        {dateTime(b.startAt, user.timezone)}
                                    </Link>
                                ))}
                            </>
                        )}
                    </div>
                </div>
            )}
            <h2 className="flex items-center gap-1.5 font-title-md text-title-md text-error">
                <Ms name="warning" />
                {t('Danger zone')}
            </h2>
            <Form
                className={`danger-zone flex flex-col gap-space-md border-t-4 border-error p-space-md ${card}`}
                onSubmit={async (v) => {
                    setBlocked(null);
                    try {
                        await api.post('/me/delete', v);
                    } catch (e) {
                        if (['PROVIDER_HAS_UPCOMING_BOOKINGS', 'BOOKINGS_CANNOT_BE_CANCELLED'].includes(e.code)) return setBlocked(e);
                        throw e;
                    }
                    navigate('/');
                    session.end();
                }}
            >
                <div>
                    <h3 className="font-headline-sm text-headline-sm">{t('Delete account')}</h3>
                    <p className="font-body-sm text-body-sm text-on-surface-variant">{t('This cannot be undone. Before you continue:')}</p>
                </div>
                <ul className="list-disc ps-5 font-body-sm text-body-sm marker:text-error">
                    <li>{t('Upcoming bookings are cancelled and paid ones refunded')}</li>
                    <li>{t('Your name, email, phone and photos are erased')}</li>
                    <li>{t('Past bookings stay with providers as “Deleted user”')}</li>
                </ul>
                <IconField icon="lock" name="password" type="password" label={t('Password')} required autoComplete="current-password" onInput={(e) => setPassword(e.target.value)} filled />
                <SubmitButton className={`${btn.danger} ${password ? '' : 'opacity-50'}`}>
                    <Ms name="delete_forever" className="text-[20px]" />
                    {t('Delete my account')}
                </SubmitButton>
            </Form>
        </>
    );
}

export const DataAndAccount = ({ user }) => (
    <Screen title={t('Your data and account')} back="/profile">
        <Pad>
            <h2 className="flex items-center gap-1.5 font-title-md text-title-md">
                <Ms name="inventory_2" className="text-primary" />
                {t('Your data')}
            </h2>
            <section className={`flex flex-col gap-space-md p-space-md ${card}`}>
                <div className="flex gap-space-md">
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-surface-container text-primary">
                        <Ms name="download_for_offline" />
                    </span>
                    <div>
                        <h3 className="font-title-md text-title-md">{t('Download my data')}</h3>
                        <p className="font-body-sm text-body-sm text-on-surface-variant">{t('A JSON file with everything stored about your account.')}</p>
                    </div>
                </div>
                <Button
                    className={btn.soft}
                    onClick={async () => {
                        const { data } = await api.get('/me/export');
                        download('my-booking-data.json', JSON.stringify(data, null, 2), 'application/json');
                    }}
                >
                    <Ms name="download" className="text-[20px]" />
                    {t('Download')}
                </Button>
            </section>
            {user.role === 'ADMIN' ? <Info icon="admin_panel_settings">{t('Another administrator removes administrator accounts.')}</Info> : <Deletion user={user} />}
        </Pad>
    </Screen>
);
