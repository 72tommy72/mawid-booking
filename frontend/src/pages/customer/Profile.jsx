/** Screens: profile_and_settings, profile_photo, language, change_email. */
import { useRef, useState } from 'react';
import { api, session } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { errorMessage, getLocale, setLocale, t } from '../../lib/i18n.js';
import { timeZones } from '../../lib/format.js';
import { imageForm } from '../../lib/browser.js';
import Load from '../../components/Load.jsx';
import { Banner, Button } from '../../components/ui.jsx';
import { Form, SubmitButton } from '../../components/form.jsx';
import { IconField } from '../../components/auth.jsx';
import { formDialog, toast } from '../../components/overlays.jsx';
import { btn, card, Ms, Screen } from '../../components/kit.jsx';
import { Info, Pad, Pill, Row, Section } from '../../components/account.jsx';
import DesktopProfile from '../desktop/Profile.jsx';
import { Loaded, useLarge } from '../desktop/shared.jsx';

const LANGUAGES = [
    { id: 'en', name: 'English', note: 'English', badge: 'EN', dir: 'ltr', sample: ['Booking confirmed', 'General check-up · Monday 10:00'] },
    { id: 'ar', name: 'العربية', note: 'Arabic', badge: 'ع', dir: 'rtl', sample: ['تم تأكيد الحجز', 'كشف عام · الإثنين 10:00'] },
];

const save = async (changes) => {
    const { data } = await api.patch('/me', changes);
    setLocale(data.locale);
    session.setUser(data);
    toast(t('Saved'));
};

const signOut = async () => {
    await api.post('/auth/logout', {});
    // leave the protected page first, so signing out does not ask to sign in "back"
    navigate('/login');
    session.end();
};

const Photo = ({ user, className }) =>
    user.avatar ? (
        <img className={`rounded-full object-cover ${className}`} src={user.avatar.url ?? user.avatar.thumbUrl} alt="" />
    ) : (
        <span className={`flex items-center justify-center rounded-full bg-primary-fixed font-headline-md text-headline-md text-primary ${className}`} aria-hidden="true">
            {user.name.trim().charAt(0).toUpperCase()}
        </span>
    );

export function Profile() {
    const large = useLarge();
    // refresh the account on opening: the role or verification may have changed elsewhere
    const load = async () => session.setUser((await api.get('/me')).data);
    if (large)
        return (
            <Loaded variant="C" load={load}>
                {() => <DesktopProfile user={session.user} save={save} signOut={signOut} />}
            </Loaded>
        );
    return (
        <Screen title={t('Profile & settings')} tab="profile" icon="person" width="split">
            <Pad>
                <Load load={load}>{() => <Account user={session.user} />}</Load>
            </Pad>
        </Screen>
    );
}

function Account({ user }) {
    const zones = timeZones();
    if (!zones.includes(user.timezone)) zones.unshift(user.timezone);
    const edit = (title, field) => () => formDialog({ title, fields: [field], submit: (v) => save({ [field.name]: v[field.name] || (field.name === 'phone' ? null : v[field.name]) }) });
    const workspace = { PROVIDER: ['/provider', t('Open your workspace')], ADMIN: ['/admin', t('Open the admin console')] }[user.role];
    return (
        <div className="grid grid-cols-1 items-start gap-space-md md:grid-cols-2">
            <div className="flex flex-col gap-space-md">
                <section className={`account flex items-center gap-space-md p-space-md ${card}`}>
                    <Link to="/profile/photo" className="relative shrink-0" aria-label={t('Change photo')}>
                        <Photo user={user} className="h-20 w-20" />
                        <span className="absolute -bottom-1 -end-1 flex h-8 w-8 items-center justify-center rounded-full bg-primary text-on-primary shadow">
                            <Ms name="photo_camera" className="text-[18px]" />
                        </span>
                    </Link>
                    <div className="min-w-0 flex-1">
                        <h2 className="truncate font-headline-sm text-headline-sm">{user.name}</h2>
                        <p className="truncate font-body-sm text-body-sm text-on-surface-variant" dir="ltr">
                            {user.email}
                        </p>
                        <p className="flex flex-wrap gap-1.5 pt-1">
                            <Pill tone="blue">{t(`role.${user.role}`)}</Pill>
                            {user.emailVerified && <Pill tone="green">{t('Verified')}</Pill>}
                        </p>
                    </div>
                </section>
                <Section title={t('Account information')}>
                    <Row icon="person" label={t('Full name')} value={user.name} onClick={edit(t('Full name'), { name: 'name', label: t('Full name'), value: user.name, required: true, minLength: 2 })} />
                    <Row
                        icon="call"
                        label={t('Phone')}
                        value={user.phone ? <bdi dir="ltr">{user.phone}</bdi> : t('Not added')}
                        onClick={edit(t('Phone'), { name: 'phone', label: t('Phone'), type: 'tel', value: user.phone, dir: 'ltr', hint: user.phone && (user.phoneVerified ? t('Confirmed') : t('Not confirmed yet')) })}
                    />
                    <Row icon="schedule" label={t('Time zone')} value={<bdi dir="ltr">{user.timezone}</bdi>} onClick={edit(t('Time zone'), { name: 'timezone', label: t('Time zone'), type: 'select', value: user.timezone, options: zones.map((z) => [z, z]) })} />
                    <Row icon="language" label={t('Language')} value={LANGUAGES.find((l) => l.id === user.locale)?.name} to="/profile/language" />
                    <Row icon="mail" label={t('Email')} value={<bdi dir="ltr">{user.email}</bdi>} to="/settings/email" />
                </Section>
                {workspace && (
                    <Link to={workspace[0]} className={btn.primary}>
                        <Ms name="space_dashboard" className="text-[20px]" />
                        {workspace[1]}
                    </Link>
                )}
                {user.role === 'CUSTOMER' && (
                    <section className="flex items-center gap-space-md rounded-xl bg-surface-container p-space-md">
                        <div className="flex-1">
                            <Pill tone="blue">
                                <Ms name="storefront" className="text-[14px]" />
                                Mawid
                            </Pill>
                            <h2 className="pt-1 font-title-md text-title-md">{t('Offer your services on Mawid')}</h2>
                            <p className="font-body-sm text-body-sm text-on-surface-variant">{t('For clinics, salons, studios and independent professionals.')}</p>
                        </div>
                        <Link to="/become-a-provider" className={btn.small}>
                            {t('Apply now')}
                        </Link>
                    </section>
                )}
            </div>
            <div className="flex flex-col gap-space-md">
                <Section title={t('Your activity')}>
                    <Row icon="favorite" label={t('Favorites')} to="/favorites" />
                    <Row icon="hourglass_empty" label={t('Waiting list')} to="/waitlist" />
                    <Row icon="flag" label={t('My reports')} to="/reports" />
                    <Row icon="notifications" label={t('Notification settings')} to="/settings/notifications" />
                </Section>
                <Section title={t('Security')}>
                    <Row icon="lock" label={t('Change password')} to="/settings/password" />
                    <Row icon="devices" label={t('Security and sessions')} to="/settings/security" />
                </Section>
                <Section title={t('Privacy and data')}>
                    <Row icon="download" label={t('Download my data')} to="/settings/account" />
                    {user.role !== 'ADMIN' && <Row icon="delete" label={t('Delete account')} to="/settings/account" danger />}
                </Section>
                <Button
                    className={btn.soft}
                    onClick={signOut}
                >
                    <Ms name="logout" flip className="text-[20px]" />
                    {t('Sign out')}
                </Button>
            </div>
        </div>
    );
}

/* ---- profile photo ------------------------------------------------------------------------- */

const BOX = 240;

export function ProfilePhoto({ user }) {
    const [picked, setPicked] = useState(null); // { url, width, height }
    const [zoom, setZoom] = useState(1);
    const [offset, setOffset] = useState({ x: 0, y: 0 });
    const [error, setError] = useState(null);
    const image = useRef(null);
    const drag = useRef(null);
    const scale = picked ? (BOX / Math.min(picked.width, picked.height)) * zoom : 1;
    const clamp = (o, s = scale) => {
        if (!picked) return o;
        const x = Math.max(0, (picked.width * s - BOX) / 2);
        const y = Math.max(0, (picked.height * s - BOX) / 2);
        return { x: Math.min(x, Math.max(-x, o.x)), y: Math.min(y, Math.max(-y, o.y)) };
    };
    function choose(event) {
        const file = event.target.files[0];
        event.target.value = '';
        if (!file) return;
        setError(null);
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return setError({ code: 'UNSUPPORTED_IMAGE_TYPE' });
        const url = URL.createObjectURL(file);
        const probe = new Image();
        probe.onload = () => {
            if (Math.min(probe.naturalWidth, probe.naturalHeight) < 64) return setError({ code: 'IMAGE_TOO_SMALL' });
            setZoom(1);
            setOffset({ x: 0, y: 0 });
            setPicked({ url, width: probe.naturalWidth, height: probe.naturalHeight });
        };
        probe.onerror = () => setError({ code: 'INVALID_IMAGE' });
        probe.src = url;
    }
    /** Uploads the square inside the frame. */
    async function upload() {
        const side = BOX / scale;
        const left = (picked.width - side) / 2 - offset.x / scale;
        const top = (picked.height - side) / 2 - offset.y / scale;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = Math.min(800, Math.max(64, Math.round(side)));
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image.current, left, top, side, side, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
        setError(null);
        try {
            const { data } = await api.put('/me/avatar', imageForm(new File([blob], 'photo.jpg', { type: 'image/jpeg' })));
            session.setUser(data);
            setPicked(null);
            toast(t('Saved'));
        } catch (e) {
            setError(e);
        }
    }
    const picker = (icon, label, capture) => (
        <label className="flex cursor-pointer items-center gap-space-md rounded-xl bg-surface-container-low px-space-md py-3 font-label-md text-label-md focus-within:ring-2 focus-within:ring-primary">
            <Ms name={icon} className="text-primary" />
            <span className="flex-1">{label}</span>
            <Ms name="chevron_right" flip className="text-[20px] text-on-surface-variant" />
            <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" capture={capture} onChange={choose} />
        </label>
    );
    return (
        <Screen title={t('Profile photo')} back="/profile">
            <Pad>
                <Info icon="verified_user">{t('Choose a friendly photo so providers recognize you when you arrive.')}</Info>
                <section className={`flex flex-col items-center gap-space-md p-space-md ${card}`}>
                    {picked ? (
                        <>
                            <div
                                className="cropper relative cursor-move touch-none select-none overflow-hidden rounded-2xl bg-surface-container-high"
                                style={{ width: BOX, height: BOX }}
                                dir="ltr"
                                onPointerDown={(e) => {
                                    e.currentTarget.setPointerCapture(e.pointerId);
                                    drag.current = { x: e.clientX - offset.x, y: e.clientY - offset.y };
                                }}
                                onPointerMove={(e) => drag.current && setOffset(clamp({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y }))}
                                onPointerUp={() => (drag.current = null)}
                                onPointerCancel={() => (drag.current = null)}
                            >
                                <img
                                    ref={image}
                                    src={picked.url}
                                    alt=""
                                    draggable="false"
                                    className="absolute max-w-none"
                                    style={{ width: picked.width * scale, height: picked.height * scale, left: (BOX - picked.width * scale) / 2 + offset.x, top: (BOX - picked.height * scale) / 2 + offset.y }}
                                />
                                <span className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_999px_rgba(20,27,43,0.45)] ring-2 ring-white" />
                                <span className="pointer-events-none absolute inset-x-0 bottom-2 mx-auto flex w-max items-center gap-1 rounded-full bg-black/60 px-3 py-1 font-label-sm text-label-sm text-white">
                                    <Ms name="open_with" className="text-[14px]" />
                                    {t('Drag to re-center')}
                                </span>
                            </div>
                            <label className="flex w-full items-center gap-space-sm" dir="ltr">
                                <Ms name="zoom_out" className="text-on-surface-variant" />
                                <input
                                    type="range"
                                    min="1"
                                    max="3"
                                    step="0.1"
                                    value={zoom}
                                    aria-label={t('Zoom')}
                                    className="flex-1 accent-primary"
                                    onChange={(e) => {
                                        const next = Number(e.target.value);
                                        setZoom(next);
                                        setOffset((o) => clamp(o, (scale / zoom) * next));
                                    }}
                                />
                                <Ms name="zoom_in" className="text-on-surface-variant" />
                                <span className="w-10 font-label-md text-label-md text-primary">{zoom.toFixed(1)}×</span>
                            </label>
                        </>
                    ) : (
                        <Photo user={user} className="h-48 w-48" />
                    )}
                </section>
                <section className={`flex flex-col gap-space-sm p-space-sm ${card}`}>
                    {picker('photo_library', t('Choose from library'))}
                    {picker('photo_camera', t('Take photo'), 'user')}
                    <p className="px-space-sm font-body-sm text-body-sm text-on-surface-variant">{t('JPEG, PNG or WebP, at least 64 × 64 pixels')}</p>
                </section>
                {error && <Banner kind="error">{errorMessage(error)}</Banner>}
                <Info icon="lock" title={t('Your privacy is protected')}>
                    {t('Location and camera details are removed from your photo before it is saved.')}
                </Info>
                {picked && (
                    <Button className={btn.primary} onClick={upload}>
                        <Ms name="check" className="text-[20px]" />
                        {t('Save photo')}
                    </Button>
                )}
                {user.avatar && !picked && (
                    <Button
                        className={`${btn.text} text-error`}
                        onClick={async () => {
                            await api.del('/me/avatar');
                            session.setUser((await api.get('/me')).data);
                        }}
                    >
                        <Ms name="delete" className="text-[20px]" />
                        {t('Remove photo')}
                    </Button>
                )}
            </Pad>
        </Screen>
    );
}

/* ---- language ------------------------------------------------------------------------------ */

export function LanguagePage() {
    const [chosen, setChosen] = useState(getLocale());
    const preview = LANGUAGES.find((l) => l.id === chosen);
    return (
        <Screen title={t('Language')} back="/profile">
            <Pad>
                <div>
                    <p className="flex items-center gap-1.5 font-label-sm text-label-sm uppercase tracking-wider text-primary">
                        <Ms name="translate" className="text-[18px]" />
                        {t('Language')}
                    </p>
                    <h2 className="font-headline-md text-headline-md">{t('Preferred language')}</h2>
                    <p className="font-body-md text-body-md text-on-surface-variant">{t('Used for the app, booking confirmations and reminders.')}</p>
                </div>
                <fieldset className="flex flex-col gap-space-sm">
                    <legend className="sr-only">{t('Preferred language')}</legend>
                    {LANGUAGES.map((l) => (
                        <label key={l.id} className={`language flex cursor-pointer items-center gap-space-md rounded-xl bg-surface-container-lowest p-space-md shadow-sm ${chosen === l.id ? 'active ring-2 ring-primary' : ''}`}>
                            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-container font-title-md text-title-md text-primary">{l.badge}</span>
                            <span className="flex-1">
                                <span className="flex items-center gap-1.5 font-title-md text-title-md">
                                    {l.name}
                                    <span className="rounded bg-surface-container px-1.5 text-[10px] font-semibold text-on-surface-variant">{l.dir.toUpperCase()}</span>
                                </span>
                                <span className="block font-body-sm text-body-sm text-on-surface-variant">{t(l.note)}</span>
                            </span>
                            <input type="radio" name="locale" value={l.id} checked={chosen === l.id} onChange={() => setChosen(l.id)} className="h-5 w-5 accent-primary" />
                        </label>
                    ))}
                </fieldset>
                <Info icon="notifications_active" title={chosen === 'ar' ? t('Emails and notifications will be sent in Arabic.') : t('Emails and notifications will be sent in English.')} />
                <section className="rounded-xl bg-surface-container-low p-space-md">
                    <h3 className="pb-space-sm font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">{t('Preview')}</h3>
                    <div className="flex items-start gap-space-sm rounded-xl bg-surface-container-lowest p-space-md shadow-sm" dir={preview.dir} lang={preview.id}>
                        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary text-on-primary">
                            <Ms name="calendar_month" />
                        </span>
                        <span>
                            <span className="block font-title-md text-title-md">{preview.sample[0]}</span>
                            <span className="block font-body-sm text-body-sm text-on-surface-variant">{preview.sample[1]}</span>
                        </span>
                    </div>
                </section>
                <Button className={btn.primary} onClick={() => save({ locale: chosen })}>
                    <Ms name="check_circle" className="text-[20px]" />
                    {t('Save preference')}
                </Button>
            </Pad>
        </Screen>
    );
}

/* ---- change email -------------------------------------------------------------------------- */

export function ChangeEmail({ user }) {
    const [pending, setPending] = useState(null);
    return (
        <Screen title={t('Change email')} back="/profile">
            <Pad>
                <section className={`flex items-center gap-space-md p-space-md ${card}`}>
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-container text-primary">
                        <Ms name="alternate_email" />
                    </span>
                    <div className="min-w-0 flex-1">
                        <p className="font-body-sm text-body-sm text-on-surface-variant">{t('Current email')}</p>
                        <p className="truncate font-title-md text-title-md" dir="ltr">
                            {user.email}
                        </p>
                    </div>
                    {user.emailVerified && <Pill tone="green">{t('Verified')}</Pill>}
                </section>
                {pending ? (
                    <section className={`flex flex-col items-center gap-space-sm p-space-lg text-center ${card}`} role="status">
                        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary-fixed text-primary">
                            <Ms name="mark_email_unread" className="text-[32px]" />
                        </span>
                        <p className="font-body-md text-body-md">{t('Check {email} and open the link to confirm.', { email: pending })}</p>
                        <Link to="/profile" className={btn.soft}>
                            {t('Back to profile')}
                        </Link>
                    </section>
                ) : (
                    <Form className={`flex flex-col gap-space-md p-space-md ${card}`} onSubmit={async (v) => setPending((await api.post('/me/email', v)).data.pendingEmail)}>
                        <div>
                            <h2 className="font-title-md text-title-md">{t('Your new email')}</h2>
                            <p className="font-body-sm text-body-sm text-on-surface-variant">{t('We will send a confirmation link to the new address.')}</p>
                        </div>
                        <IconField icon="mail" name="newEmail" type="email" label={t('New email')} required dir="ltr" autoComplete="email" filled />
                        <IconField icon="lock" name="password" type="password" label={t('Password')} required autoComplete="current-password" filled />
                        <SubmitButton>
                            {t('Send confirmation link')}
                            <Ms name="arrow_forward" flip className="text-[20px]" />
                        </SubmitButton>
                    </Form>
                )}
                <Info icon="shield" title={t('For your security')}>
                    {t('We also tell your current email about this change.')}
                </Info>
            </Pad>
        </Screen>
    );
}
