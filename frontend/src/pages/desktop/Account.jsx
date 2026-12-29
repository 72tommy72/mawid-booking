/** Screen: notifications_desktop. */
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { Link, navigate } from '../../router.jsx';
import { t } from '../../lib/i18n.js';
import { ago, browserZone, ymdIn } from '../../lib/format.js';
import { unreadChanged } from '../../lib/unread.js';
import { kindOf, look, notificationTarget } from '../../lib/notifications.js';
import { Button } from '../../components/ui.jsx';
import { toastError } from '../../components/overlays.jsx';
import { Ms } from '../../components/kit.jsx';
import Frame from '../../components/desktop/frame.jsx';

const KINDS = [['all', 'All'], ['bookings', 'Bookings'], ['payments', 'Payments'], ['system', 'System']];

export function DesktopInbox({ first, user, reload }) {
    const [list, setList] = useState(() => read(first));
    useEffect(() => setList(read(first)), [first]);
    const [kind, setKind] = useState('all');
    const visible = list.items.filter((n) => kind === 'all' || kindOf(n.type) === kind);
    const today = ymdIn(Date.now(), browserZone);
    const todays = visible.filter((n) => ymdIn(n.createdAt, browserZone) >= today);
    const earlier = visible.filter((n) => ymdIn(n.createdAt, browserZone) < today);
    const open = async (n) => {
        const target = notificationTarget(n, user);
        try {
            if (!n.read) {
                await api.post(`/me/notifications/${n.id}/read`);
                setList((l) => ({ ...l, unread: Math.max(0, l.unread - 1), items: l.items.map((x) => (x.id === n.id ? { ...x, read: true } : x)) }));
                unreadChanged();
            }
            if (target) navigate(target);
        } catch (error) {
            toastError(error);
        }
    };
    const button = 'btn flex items-center gap-space-xs px-space-md py-2 rounded-xl bg-surface-container-low hover:bg-surface-container text-primary font-label-md text-label-md transition-all shadow-sm active:scale-95';

    return (
        <Frame variant="C">
            <main id="view" className="w-full pt-20 bg-surface flex-1">
                <div className="max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin-md py-margin-lg flex flex-col gap-space-lg">
                    <div className="flex items-center justify-between gap-space-md">
                        <div className="flex items-center gap-space-sm">
                            <div className="w-2.5 h-2.5 rounded-full bg-primary animate-pulse" />
                            <span className="font-label-md text-label-md text-on-surface-variant font-medium">{t('Activity Center')}</span>
                            <span className="text-outline-variant">•</span>
                            <div className="flex items-center gap-1 text-on-surface-variant font-label-md text-label-md">
                                <Ms name="schedule" className="text-[16px] text-primary" />
                                <span>{browserZone.split('/').pop().replaceAll('_', ' ')}</span>
                            </div>
                        </div>
                        <div className="flex items-center gap-space-sm">
                            {/* the design has no way to the notification settings */}
                            <Link className={button} to="/settings/notifications">
                                <Ms name="settings" className="text-[18px]" />
                                <span>{t('Settings')}</span>
                            </Link>
                            <Button
                                className={button}
                                onClick={async () => {
                                    await api.post('/me/notifications/read-all');
                                    unreadChanged();
                                    await reload();
                                }}
                            >
                                <Ms name="done_all" className="text-[18px]" />
                                <span>{t('Mark all as read')}</span>
                            </Button>
                        </div>
                    </div>

                    <div className="flex items-end justify-between gap-space-md bg-surface-container-lowest p-space-lg rounded-2xl shadow-sm">
                        <div className="flex flex-col gap-space-xs">
                            <div className="flex items-center gap-space-md">
                                <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight">{t('Notifications')}</h1>
                                {list.unread > 0 && <span className="status px-3 py-1 rounded-full bg-primary-container text-on-primary-container font-label-md text-label-md font-semibold tracking-wide">{t('{n} unread', { n: list.unread })}</span>}
                            </div>
                            <p className="font-body-md text-body-md text-on-surface-variant">{t('Stay updated on your schedule changes, confirmations, and billing receipts across Cairo.')}</p>
                        </div>
                        <div className="chips flex items-center gap-space-xs bg-surface-container-low p-1.5 rounded-xl" role="group">
                            {KINDS.map(([id, label]) => (
                                <button key={id} type="button" aria-pressed={kind === id} onClick={() => setKind(id)} className={`chip px-4 py-2 rounded-lg font-label-md text-label-md font-medium transition-all ${kind === id ? 'active bg-primary-container text-on-primary-container shadow-sm' : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}`}>
                                    {t(label)}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="flex flex-col gap-space-xl">
                        <Group title={t('Today')} items={todays} user={user} open={open} fresh count={t('{n} new events', { n: todays.length })} />
                        <Group title={t('Earlier')} note={t('Recent History')} items={earlier} user={user} open={open} count={t('{n} events', { n: earlier.length })} />
                        {!visible.length && (
                            <div className="empty w-full bg-surface-container-lowest rounded-2xl py-16 px-space-xl flex flex-col items-center text-center shadow-sm">
                                <div className="relative mb-space-md">
                                    <div className="w-20 h-20 rounded-2xl bg-surface-container-low flex items-center justify-center text-primary">
                                        <Ms name="notifications" className="text-[44px]" />
                                    </div>
                                    <div className="absolute -bottom-1 -end-1 w-7 h-7 rounded-full bg-tertiary text-on-tertiary flex items-center justify-center shadow-md">
                                        <Ms name="check" className="text-[18px]" />
                                    </div>
                                </div>
                                <h3 className="font-headline-sm text-headline-sm text-on-surface font-semibold mb-space-xs">{t("You're all caught up")}</h3>
                                <p className="font-body-md text-body-md text-on-surface-variant max-w-md mb-space-lg">{t("We'll tell you about your appointments and any changes to them.")}</p>
                                <Link className="flex items-center gap-space-xs px-space-lg py-3 rounded-xl bg-primary hover:bg-on-primary-fixed-variant text-on-primary font-label-md text-label-md transition-all shadow-md" to="/bookings">
                                    <Ms name="calendar_today" className="text-[20px]" />
                                    {t('View my bookings')}
                                </Link>
                            </div>
                        )}
                        {list.cursor && (
                            <Button
                                className={`self-center ${button}`}
                                onClick={async () => {
                                    const next = await api.get('/me/notifications', { limit: 20, cursor: list.cursor });
                                    setList((l) => ({ ...l, items: [...l.items, ...next.data], cursor: next.meta.nextCursor }));
                                }}
                            >
                                {t('Load more')}
                            </Button>
                        )}
                    </div>
                </div>
            </main>
        </Frame>
    );
}

const read = (result) => ({ items: result.data, cursor: result.meta.nextCursor, unread: result.meta.unreadCount ?? result.data.filter((n) => !n.read).length });

const CHIP = { bookings: ['Bookings', 'bg-secondary-container text-on-secondary-container'], payments: ['Payments', 'bg-tertiary-container/10 text-tertiary-container'], system: ['System', 'bg-primary-fixed text-primary'] };

function Group({ title, note, items, count, fresh = false, user, open }) {
    if (!items.length) return null;
    return (
        <section className="flex flex-col gap-space-md">
            <div className="flex items-center justify-between px-space-xs">
                <div className="flex items-center gap-space-sm">
                    <h2 className={`font-label-sm text-label-sm uppercase tracking-wider font-bold ${fresh ? 'text-primary' : 'text-on-surface-variant'}`}>{title}</h2>
                    <div className={`rounded-full ${fresh ? 'h-2 w-2 bg-primary' : 'h-1.5 w-1.5 bg-outline-variant'}`} />
                    {note && <span className="font-label-sm text-label-sm text-on-surface-variant">{note}</span>}
                </div>
                <span className="font-label-sm text-label-sm text-on-surface-variant">{count}</span>
            </div>
            <div className="list flex flex-col gap-space-sm">
                {items.map((n) => {
                    const [icon, tint] = look(n.type);
                    const [label, tone] = CHIP[kindOf(n.type)];
                    return (
                        <button key={n.id} type="button" onClick={() => open(n)} className={`notice group relative flex w-full items-center justify-between gap-space-md p-space-md rounded-2xl text-start bg-surface-container-lowest hover:bg-surface-container-low transition-all duration-200 shadow-sm ${n.read ? '' : 'unread'}`}>
                            <span className="flex items-start gap-space-md min-w-0">
                                <span className="relative shrink-0">
                                    <span className={`w-12 h-12 rounded-xl flex items-center justify-center ${tint}`}>
                                        <Ms name={icon} className="text-[26px]" />
                                    </span>
                                    {!n.read && <span className="absolute -top-1 -end-1 w-3 h-3 rounded-full bg-primary ring-4 ring-surface-container-lowest" role="img" aria-label={t('Unread')} />}
                                </span>
                                <span className="flex flex-col gap-1 min-w-0">
                                    <span className="flex items-center gap-space-sm flex-wrap">
                                        <span dir="auto" className="font-title-md text-title-md text-on-surface">{n.title}</span>
                                        <span className={`px-2.5 py-0.5 rounded-full font-label-sm text-label-sm font-medium ${tone}`}>{t(label)}</span>
                                    </span>
                                    <span dir="auto" className="font-body-md text-body-md text-on-surface-variant leading-relaxed">{n.body}</span>
                                </span>
                            </span>
                            <span className="flex items-center gap-space-md shrink-0">
                                <span className="font-label-sm text-label-sm text-on-surface-variant">{ago(n.createdAt)}</span>
                                {notificationTarget(n, user) && (
                                    <span className="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-on-surface-variant group-hover:bg-primary-container group-hover:text-on-primary-container transition-colors">
                                        <Ms name="chevron_right" flip className="text-[18px]" />
                                    </span>
                                )}
                            </span>
                        </button>
                    );
                })}
            </div>
        </section>
    );
}
