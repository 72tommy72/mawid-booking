/** Screen: profile_and_settings_desktop. */
import { useEffect, useState } from 'react';
import { api, session } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { t } from '../../lib/i18n.js';
import { calendarDate, timeZones, ymdIn } from '../../lib/format.js';
import { formDialog, confirmDialog } from '../../components/overlays.jsx';
import { Ms, useUnread } from '../../components/kit.jsx';
import Frame, { soon } from '../../components/desktop/frame.jsx';
import { initials, optional } from './shared.jsx';

const panel = 'rounded-2xl bg-surface-container-lowest p-space-lg shadow-sm flex flex-col';
const round = 'relative w-9 h-9 rounded-xl flex items-center justify-center bg-surface-container text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-all';

const Panel = ({ title, note, children }) => (
    <section className={panel}>
        <div className="flex flex-col pb-space-md mb-space-sm">
            <h2 className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant font-bold">{title}</h2>
            <span className="font-body-sm text-body-sm text-on-surface-variant">{note}</span>
        </div>
        <div className="flex flex-col">{children}</div>
    </section>
);

/** One setting. `label` over `value`, or a title over a note. */
function Item({ icon, label, value, title, note, to, onClick, danger = false, action }) {
    const body = (
        <>
            <span className="flex items-center gap-space-md min-w-0">
                <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors ${danger ? 'bg-error-container text-error group-hover:bg-error group-hover:text-on-error' : 'bg-surface-container-low text-primary group-hover:bg-primary-container group-hover:text-on-primary-container'}`}>
                    <Ms name={icon} className="text-[20px]" />
                </span>
                <span className="flex flex-col min-w-0 text-start">
                    {label ? (
                        <>
                            <span className="font-label-md text-label-md text-on-surface-variant">{label}</span>
                            <span className="font-title-md text-title-md text-on-surface font-medium truncate">{value}</span>
                        </>
                    ) : (
                        <>
                            <span className={`font-title-md text-title-md font-medium ${danger ? 'text-error' : 'text-on-surface'}`}>{title}</span>
                            {note && <span className="font-body-sm text-body-sm text-on-surface-variant">{note}</span>}
                        </>
                    )}
                </span>
            </span>
            {action ? (
                <span className="px-space-md py-1.5 rounded-xl bg-surface-container text-primary font-label-md text-label-md group-hover:bg-primary group-hover:text-on-primary transition-all">{action}</span>
            ) : (
                <Ms name="chevron_right" flip className={`text-[20px] shrink-0 ${danger ? 'text-error' : 'text-on-surface-variant group-hover:text-primary'}`} />
            )}
        </>
    );
    const className = `setting flex w-full items-center justify-between gap-space-md py-space-md px-space-sm rounded-xl transition-colors group ${danger ? 'hover:bg-error-container/20' : 'hover:bg-surface-container-low'}`;
    return to ? (
        <Link to={to} className={className}>{body}</Link>
    ) : (
        <button type="button" className={className} onClick={onClick}>{body}</button>
    );
}

export default function DesktopProfile({ user, save, signOut }) {
    const unread = useUnread();
    const zones = timeZones();
    if (!zones.includes(user.timezone)) zones.unshift(user.timezone);
    const edit = (title, field) => () => formDialog({ title, fields: [field], submit: (v) => save({ [field.name]: v[field.name] || (field.name === 'phone' ? null : v[field.name]) }) });
    const workspace = { PROVIDER: ['/provider', t('Open your workspace')], ADMIN: ['/admin', t('Open the admin console')] }[user.role];
    const [sessions, setSessions] = useState(null);
    useEffect(() => {
        let live = true;
        optional(api.get('/me/sessions')).then((list) => live && setSessions(list));
        return () => {
            live = false;
        };
    }, []);
    const offset = new Intl.DateTimeFormat('en-US', { timeZone: user.timezone, timeZoneName: 'shortOffset' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName').value;

    return (
        <Frame variant="C">
            <main id="view" className="w-full pt-20 bg-surface flex-1">
                <div className="max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin-md py-margin-lg flex flex-col">
                    <div className="flex items-center justify-between gap-space-sm pb-space-lg">
                        <div className="flex items-center gap-space-xs text-on-surface-variant font-body-sm text-body-sm">
                            <Link to="/" className="hover:text-primary transition-colors">{t('Home')}</Link>
                            <Ms name="chevron_right" flip className="text-[14px]" />
                            <span className="font-label-md text-label-md text-on-surface font-semibold">{t('Profile & settings')}</span>
                        </div>
                        <div className="flex items-center gap-space-xs">
                            <button type="button" aria-label={t('Help and Support')} title={t('Help and Support')} className={round} onClick={soon}>
                                <Ms name="help_outline" className="text-[20px]" />
                            </button>
                            <Link aria-label={t('Notifications')} title={t('Notifications')} to="/notifications" className={round}>
                                <Ms name="notifications" className="text-[20px]" />
                                {unread > 0 && <span className="absolute top-1.5 end-1.5 w-2 h-2 rounded-full bg-error" />}
                            </Link>
                        </div>
                    </div>

                    <div className="account relative w-full rounded-2xl bg-surface-container-lowest p-space-xl shadow-sm overflow-hidden mb-space-xl">
                        <div className="absolute -end-16 -top-16 w-64 h-64 rounded-full bg-primary/5 blur-3xl pointer-events-none" />
                        <div className="relative flex items-center justify-between gap-space-lg">
                            <div className="flex items-center gap-space-lg min-w-0">
                                <div className="relative group shrink-0">
                                    <div className="w-24 h-24 rounded-full overflow-hidden bg-surface-container-high ring-4 ring-surface-container flex items-center justify-center">
                                        {user.avatar ? <img className="w-full h-full object-cover" src={user.avatar.url ?? user.avatar.thumbUrl} alt="" /> : <span className="font-headline-md text-headline-md text-primary">{initials(user.name)}</span>}
                                    </div>
                                    <Link aria-label={t('Change photo')} title={t('Change photo')} to="/profile/photo" className="absolute bottom-0 end-0 w-8 h-8 rounded-full bg-primary text-on-primary flex items-center justify-center shadow-md hover:bg-primary-container transition-all group-hover:scale-105">
                                        <Ms name="photo_camera" className="text-[16px]" />
                                    </Link>
                                </div>
                                <div className="flex flex-col gap-1 min-w-0">
                                    <div className="flex flex-wrap items-center gap-space-xs">
                                        <h1 className="font-headline-md text-headline-md font-bold text-on-surface">{user.name}</h1>
                                        <span className="px-2.5 py-0.5 rounded-full bg-surface-container-high text-on-surface font-label-sm text-label-sm">{t(`role.${user.role}`)}</span>
                                        {user.emailVerified && (
                                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-tertiary-fixed text-on-tertiary-fixed font-label-sm text-label-sm font-semibold">
                                                <span className="w-1.5 h-1.5 rounded-full bg-tertiary" />
                                                {t('Verified')}
                                            </span>
                                        )}
                                    </div>
                                    <p className="font-body-md text-body-md text-on-surface-variant" dir="ltr">{user.email}</p>
                                    <div className="flex items-center gap-1 pt-1 text-on-surface-variant font-body-sm text-body-sm">
                                        <Ms name="schedule" className="text-[16px] text-primary" />
                                        {t('member since {date}', { date: calendarDate(ymdIn(user.createdAt, user.timezone), { month: 'long', year: 'numeric' }) })}
                                    </div>
                                </div>
                            </div>
                            {user.emailVerified && (
                                <div className="hidden xl:flex items-center gap-space-md p-space-md rounded-xl bg-surface-container-low max-w-xs">
                                    <div className="w-10 h-10 rounded-lg bg-surface-container flex items-center justify-center text-primary shrink-0">
                                        <Ms name="verified_user" className="text-[22px]" />
                                    </div>
                                    <div className="flex flex-col">
                                        <span className="font-label-md text-label-md text-on-surface font-semibold">{t('Email verified')}</span>
                                        <span className="font-body-sm text-body-sm text-on-surface-variant">{user.phoneVerified ? t('Phone number confirmed') : t('Phone number not confirmed yet')}</span>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="grid grid-cols-12 gap-space-lg items-start">
                        <div className="col-span-8 flex flex-col gap-space-lg">
                            <Panel title={t('Account information')} note={t('Manage your personal credentials and regional preferences')}>
                                <Item icon="person" label={t('Full name')} value={user.name} onClick={edit(t('Full name'), { name: 'name', label: t('Full name'), value: user.name, required: true, minLength: 2 })} />
                                <Item icon="phone" label={t('Phone')} value={user.phone ? <bdi dir="ltr">{user.phone}</bdi> : t('Not added')} onClick={edit(t('Phone'), { name: 'phone', label: t('Phone'), type: 'tel', value: user.phone, dir: 'ltr', hint: user.phone && (user.phoneVerified ? t('Confirmed') : t('Not confirmed yet')) })} />
                                <Item icon="schedule" label={t('Time zone')} value={<bdi dir="ltr">{user.timezone} ({offset})</bdi>} onClick={edit(t('Time zone'), { name: 'timezone', label: t('Time zone'), type: 'select', value: user.timezone, options: zones.map((z) => [z, z]) })} />
                                <Item icon="language" label={t('Language')} value={user.locale === 'ar' ? 'العربية (English)' : 'English (العربية)'} to="/profile/language" />
                                <Item icon="mail" label={t('Primary email')} value={<bdi dir="ltr">{user.email}</bdi>} to="/settings/email" action={t('Change')} />
                            </Panel>
                            <Panel title={t('Security')} note={t('Authentication protocols and connected sessions')}>
                                <Item icon="lock" title={t('Change password')} note={t('Use a password you use nowhere else')} to="/settings/password" />
                                <Item
                                    icon="devices"
                                    title={t('Sign out of all devices')}
                                    note={sessions ? t('Currently active on {n} sessions', { n: sessions.length }) : undefined}
                                    onClick={async () => {
                                        if (await confirmDialog({ title: t('Sign out of all devices'), submit: () => api.post('/auth/logout-all') })) {
                                            navigate('/login');
                                            session.end();
                                        }
                                    }}
                                />
                                <Item icon="verified_user" title={t('Security and sessions')} note={t('Two-factor sign-in and your devices')} to="/settings/security" />
                            </Panel>
                            <Panel title={t('Privacy and data')} note={t('Export archives or manage account retention rights')}>
                                <Item icon="download" title={t('Download my data')} note={t('Receive a copy of your booking history')} to="/settings/account" />
                                {user.role !== 'ADMIN' && <Item icon="delete" title={t('Delete account')} note={t('Permanently erase your identity and preferences')} to="/settings/account" danger />}
                            </Panel>
                        </div>
                        <div className="col-span-4 flex flex-col gap-space-lg">
                            {workspace && (
                                <Link to={workspace[0]} className="w-full h-12 rounded-xl bg-primary-container text-on-primary font-label-md text-label-md font-semibold hover:bg-primary transition-all flex items-center justify-center gap-2 shadow-sm">
                                    <Ms name="space_dashboard" className="text-[20px]" />
                                    {workspace[1]}
                                </Link>
                            )}
                            {user.role === 'CUSTOMER' && (
                                <section className="relative rounded-2xl bg-surface-container-lowest p-space-lg shadow-sm overflow-hidden flex flex-col">
                                    <div className="absolute -end-8 -bottom-8 w-44 h-44 rounded-full bg-primary/10 blur-2xl pointer-events-none" />
                                    <div className="flex flex-col gap-space-md relative">
                                        <div className="flex items-center justify-between">
                                            <div className="w-12 h-12 rounded-xl bg-primary-container text-on-primary-container flex items-center justify-center shadow-sm">
                                                <Ms name="storefront" className="text-[26px]" />
                                            </div>
                                            <span className="px-2.5 py-0.5 rounded-full bg-primary-fixed text-on-primary-fixed font-label-sm text-label-sm font-semibold">Mawid Business</span>
                                        </div>
                                        <div className="flex flex-col gap-space-xs pt-space-xs">
                                            <h2 className="font-headline-sm text-headline-sm font-bold text-on-surface leading-snug">{t('Offer your services on Mawid')}</h2>
                                            <p className="font-body-md text-body-md text-on-surface-variant">{t('Are you a clinic, barber, or salon owner in Cairo?')}</p>
                                        </div>
                                        <ul className="rounded-xl bg-surface-container-low p-space-md flex flex-col gap-space-xs my-space-xs">
                                            {[t('Sync calendar across team members'), t('Accept verified client deposits in EGP')].map((line) => (
                                                <li key={line} className="flex items-center gap-2 font-label-md text-label-md text-on-surface">
                                                    <Ms name="verified" className="text-primary text-[18px]" />
                                                    <span>{line}</span>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                    <Link to="/become-a-provider" className="relative mt-space-md w-full h-12 rounded-xl bg-primary-container text-on-primary font-label-md text-label-md font-semibold hover:bg-primary transition-all flex items-center justify-center gap-2 shadow-sm">
                                        <span>{t('Apply now')}</span>
                                        <Ms name="arrow_forward" flip className="text-[18px]" />
                                    </Link>
                                </section>
                            )}
                            {/* pages the design does not link to */}
                            <Panel title={t('Your activity')} note={t('What you saved and what you sent')}>
                                <Item icon="favorite" title={t('Favorites')} to="/favorites" />
                                <Item icon="hourglass_empty" title={t('Waiting list')} to="/waitlist" />
                                <Item icon="flag" title={t('My reports')} to="/reports" />
                                <Item icon="notifications" title={t('Notification settings')} to="/settings/notifications" />
                            </Panel>
                        </div>
                    </div>

                    <div className="mt-space-xl pt-space-lg flex items-center justify-between gap-space-md">
                        <button type="button" className="sign-out px-space-lg py-3 rounded-xl bg-surface-container text-error font-label-md text-label-md font-semibold hover:bg-error-container hover:text-on-error-container transition-all flex items-center gap-space-xs" onClick={signOut}>
                            <Ms name="logout" flip className="text-[20px]" />
                            <span>{t('Sign out')}</span>
                        </button>
                        <div className="flex items-center gap-1.5 font-body-sm text-body-sm text-on-surface-variant">
                            <span>Mawid App v1.2.0 • Cairo Hub</span>
                            <span>·</span>
                            <button type="button" className="hover:text-primary" onClick={soon}>{t('Terms of Service')}</button>
                            <span>·</span>
                            <button type="button" className="hover:text-primary" onClick={soon}>{t('Privacy Policy')}</button>
                        </div>
                    </div>
                </div>
            </main>
        </Frame>
    );
}
