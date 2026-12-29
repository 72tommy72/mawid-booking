/** Screen: choose_a_time_desktop (a new booking; moving one keeps its own screen). */
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { Link, navigate, withQuery } from '../../router.jsx';
import { t, pickField } from '../../lib/i18n.js';
import { addDays, calendarDate, duration, time, ymdIn, zoneNote } from '../../lib/format.js';
import { loginPath } from '../../lib/paths.js';
import { Button } from '../../components/ui.jsx';
import { Ms } from '../../components/kit.jsx';
import { toast } from '../../components/overlays.jsx';
import Frame, { soon } from '../../components/desktop/frame.jsx';
import { amountText, CATEGORY, initials, openToday, optional, Picture, StaffFace } from './shared.jsx';

const periodOf = (start) => (start < '12:00' ? 'Morning' : start < '13:00' ? 'Noon' : start < '17:00' ? 'Afternoon' : 'Evening');
const box = 'bg-surface-container-lowest rounded-xl shadow-sm p-space-lg';
const weekButton = 'w-8 h-8 rounded-lg bg-surface-container-low flex items-center justify-center text-on-surface hover:bg-surface-container transition-colors';

export default function DesktopTimes({ slots, team, service: s, serviceId, staffId, requested, user }) {
    const weekStart = slots.days[0].date;
    const tz = slots.timezone;
    const today = ymdIn(Date.now(), tz);
    const selected = slots.days.find((d) => d.date === requested) ?? slots.days.find((d) => d.slots.length) ?? slots.days[0];
    const next = slots.days.find((d) => d.date > selected.date && d.slots.length);
    const previousWeek = addDays(weekStart, -7) < today ? today : addDays(weekStart, -7);
    const [chosenAt, setChosenAt] = useState(null);
    const chosen = selected.slots.find((slot) => slot.startAt === chosenAt);
    const everyone = team.staff ?? [];
    const teamDay = team.days.find((d) => d.date === selected.date);
    const nameOf = (id) => everyone.find((m) => m.id === id)?.name;
    const who = staffId ? nameOf(staffId) : null;
    const business = pickField(s.provider, 'businessName');
    const when = chosen && `${calendarDate(selected.date)}, ${time(chosen.startAt, tz)}`;
    // the titles of the team and today's opening are extras of the design
    const [extra, setExtra] = useState({});
    useEffect(() => {
        let live = true;
        Promise.all([optional(api.get(`/providers/${s.provider.id}/staff`)), optional(api.get(`/providers/${s.provider.id}/working-hours`))]).then(
            ([staff, hours]) => live && setExtra({ staff, open: openToday(hours) }),
        );
        return () => {
            live = false;
        };
    }, [s.provider.id]);
    const titleOf = (id) => extra.staff?.find((m) => m.id === id)?.title;
    const confirm = () => navigate(`/services/${serviceId}/confirm?${new URLSearchParams({ startAt: chosen.startAt, ...(staffId ? { staff: staffId } : {}) })}`);
    const waitlist = selected.date >= today;
    // The action bar floats over the page, so the page has to reserve its full height
    // (plus its 1rem bottom offset) or the last row of times would end up underneath it.
    // Measuring the bar keeps that true at any width, and it holds whether the bar is
    // pinned to the bottom of the window or resting at the end of the page.
    const barRef = useRef(null);
    const [barHeight, setBarHeight] = useState(0);
    useEffect(() => {
        const el = barRef.current;
        if (!el) return undefined;
        const measure = () => setBarHeight(el.getBoundingClientRect().height);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    return (
        <Frame variant="A">
            <main id="view" className="w-full pt-20 bg-surface flex-1">
                <div className="w-full max-w-[1440px] 2xl:max-w-[1720px] mx-auto px-margin-lg pt-space-xl" style={{ paddingBottom: `calc(${barHeight || 96}px + 1rem)` }}>
                    <div className="flex items-center justify-between mb-space-lg">
                        <div className="flex items-center gap-space-sm text-secondary font-body-sm text-body-sm">
                            <Link className="flex items-center gap-1 hover:text-primary transition-colors" to={`/services/${serviceId}`}>
                                <Ms name="arrow_back" flip className="text-[18px]" />
                                <span>{t('Services')}</span>
                            </Link>
                            <span>/</span>
                            <Link to={`/providers/${s.provider.id}`} className="text-on-surface-variant hover:text-primary">{business}</Link>
                            <span>/</span>
                            <span className="text-primary font-label-sm text-label-sm font-semibold">{t('Choose a time')}</span>
                        </div>
                        <div className="flex items-center gap-space-sm">
                            <button type="button" className="p-2 rounded-xl text-secondary hover:text-on-surface hover:bg-surface-container transition-colors" aria-label={t('Help & Policies')} title={t('Help & Policies')} onClick={soon}>
                                <Ms name="help_outline" className="text-[20px]" />
                            </button>
                            {user && <div className="w-8 h-8 rounded-full bg-surface-container-high flex items-center justify-center text-primary font-label-sm text-label-sm font-semibold">{initials(user.name)}</div>}
                        </div>
                    </div>
                    <div className="flex items-baseline justify-between gap-space-sm mb-space-lg">
                        <div>
                            <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary">{t('Step {n} of {total}', { n: 2, total: 3 })}</span>
                            <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight mt-0.5">{t('Choose a time')}</h1>
                        </div>
                        <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-container-low text-secondary font-body-sm text-body-sm">
                            <span className={`w-2 h-2 rounded-full ${s.autoConfirm ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                            <span>{s.autoConfirm ? t('Instant Confirmation Active') : t('Needs provider approval')}</span>
                        </div>
                    </div>

                    <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-lg mb-space-xl transition-shadow hover:shadow-md">
                        <div className="flex items-center justify-between gap-space-md">
                            <div className="flex items-center gap-space-md min-w-0">
                                <div className="relative w-20 h-20 rounded-xl overflow-hidden shrink-0 bg-surface-container">
                                    <Picture src={s.images[0]?.thumbUrl} icon="storefront" />
                                </div>
                                <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 text-secondary font-label-sm text-label-sm mb-1">
                                        <Ms name={CATEGORY[s.category.slug]?.[0] ?? 'storefront'} className="text-[16px] text-primary" />
                                        <span className="truncate">{business}</span>
                                        {extra.open && (
                                            <>
                                                <span className="text-outline-variant">•</span>
                                                <span className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full text-[11px]">{t('Open today')}</span>
                                            </>
                                        )}
                                    </div>
                                    <h2 className="font-headline-sm text-headline-sm text-on-surface truncate">{pickField(s, 'name')}</h2>
                                    <div className="flex items-center gap-x-2 mt-1 text-secondary font-body-sm text-body-sm">
                                        <span className="flex items-center gap-1">
                                            <Ms name="schedule" className="text-[15px]" />
                                            {duration(slots.durationMin)}
                                        </span>
                                        <span>•</span>
                                        <span className="font-semibold text-on-surface">{amountText(s.price, s.currency)}</span>
                                        <span>•</span>
                                        <span className="flex items-center gap-1">
                                            <Ms name="location_on" className="text-[15px]" />
                                            <bdi>{[s.provider.area, s.provider.city].filter(Boolean).join(', ')}</bdi>
                                        </span>
                                    </div>
                                </div>
                            </div>
                            <Link to={`/providers/${s.provider.id}`} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-surface-container-low text-primary font-label-md text-label-md hover:bg-surface-container transition-colors shrink-0">
                                <Ms name="swap_horiz" className="text-[18px]" />
                                <span>{t('Change service')}</span>
                            </Link>
                        </div>
                    </div>

                    <div className="grid grid-cols-12 gap-space-lg items-start">
                        <div className="col-span-5 flex flex-col gap-space-lg min-w-0">
                            {everyone.length > 0 && (
                                <div className={box}>
                                    <div className="flex items-center justify-between mb-space-md">
                                        <div>
                                            <h3 className="font-title-md text-title-md text-on-surface">{t('Select team member')}</h3>
                                            <p className="font-body-sm text-body-sm text-secondary">{t('{n} available', { n: everyone.filter((m) => teamDay?.slots.some((x) => x.staffIds?.includes(m.id))).length })}</p>
                                        </div>
                                        {staffId && (
                                            <Link to={withQuery({ staff: null })} className="font-label-sm text-label-sm text-secondary hover:text-primary transition-colors py-1 px-2 rounded-lg hover:bg-surface-container">{t('Clear')}</Link>
                                        )}
                                    </div>
                                    <div className="team grid grid-cols-1 gap-2.5">
                                        {[null, ...everyone].map((m) => {
                                            const on = (m?.id ?? undefined) === staffId;
                                            const first = m && teamDay?.slots.find((x) => x.staffIds?.includes(m.id));
                                            return (
                                                <Link key={m?.id ?? 'any'} to={withQuery({ staff: m?.id })} aria-current={on ? 'true' : undefined} className={`member w-full flex items-center justify-between p-3 rounded-xl text-on-surface transition-all ${on ? 'active bg-surface-container' : 'bg-surface-container-low hover:bg-surface-container'} ${m && !first ? 'opacity-60' : ''}`}>
                                                    <span className="flex items-center gap-3 min-w-0">
                                                        {m ? (
                                                            <StaffFace provider={business} name={pickField(m, 'name')} className="w-11 h-11 rounded-full" />
                                                        ) : (
                                                            <span className="w-11 h-11 rounded-full bg-primary text-on-primary flex items-center justify-center shrink-0">
                                                                <Ms name="groups" className="text-[20px]" />
                                                            </span>
                                                        )}
                                                        <span className="min-w-0">
                                                            <span className="font-label-md text-label-md text-on-surface font-semibold flex items-center gap-1.5">
                                                                <span>{m ? m.name : t('Anyone')}</span>
                                                                {!m && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />}
                                                            </span>
                                                            <span className="block font-body-sm text-body-sm text-secondary truncate">
                                                                {m ? [titleOf(m.id), first ? t('From {time}', { time: first.start }) : t('No free times')].filter(Boolean).join(' • ') : t('First available')}
                                                            </span>
                                                        </span>
                                                    </span>
                                                    {on && (
                                                        <span className="w-6 h-6 rounded-full bg-primary text-on-primary flex items-center justify-center shrink-0">
                                                            <Ms name="check" className="text-[16px]" />
                                                        </span>
                                                    )}
                                                </Link>
                                            );
                                        })}
                                    </div>
                                    <div className="mt-space-md p-3 rounded-xl bg-surface-container-low flex items-start gap-2.5">
                                        <Ms name="info" className="text-[18px] text-primary mt-0.5 shrink-0" />
                                        <p className="font-body-sm text-body-sm text-secondary leading-relaxed">
                                            <strong className="font-label-sm text-label-sm text-on-surface">{who ? t('Staff filtering active:') : t('Staff filtering:')}</strong>{' '}
                                            {who ? t('Only the times {name} is free are shown.', { name: who }) : t('Choose a person to see only the times they are free.')}
                                        </p>
                                    </div>
                                </div>
                            )}

                            <div className={box}>
                                <div className="flex items-center justify-between mb-space-md">
                                    <div className="flex items-center gap-2">
                                        <label className="relative flex items-center cursor-pointer">
                                            <Ms name="calendar_month" className="text-[20px] text-primary" />
                                            <input className="jump absolute inset-0 opacity-0 cursor-pointer" type="date" min={today} value={selected.date} aria-label={t('Date')} onClick={(e) => e.currentTarget.showPicker?.()} onChange={(e) => e.target.value >= today && navigate(withQuery({ week: e.target.value, date: e.target.value }), { replace: true })} />
                                        </label>
                                        <h3 className="font-title-md text-title-md text-on-surface">{calendarDate(selected.date, { month: 'long', year: 'numeric' })}</h3>
                                    </div>
                                    <div className="flex items-center gap-1">
                                        <Link aria-label={t('Previous week')} disabled={weekStart <= today} to={withQuery({ week: previousWeek, date: null })} className={`${weekButton} ${weekStart <= today ? 'opacity-40' : ''}`}>
                                            <Ms name="chevron_left" flip className="text-[18px]" />
                                        </Link>
                                        <Link aria-label={t('Next week')} to={withQuery({ week: addDays(weekStart, 7), date: null })} className={weekButton}>
                                            <Ms name="chevron_right" flip className="text-[18px]" />
                                        </Link>
                                    </div>
                                </div>
                                <div className="days grid grid-cols-7 gap-2 text-center select-none">
                                    {slots.days.map((d) => {
                                        const on = d.date === selected.date;
                                        return (
                                            <Link key={d.date} to={withQuery({ week: weekStart, date: d.date })} aria-current={on ? 'date' : undefined} className={`day flex flex-col items-center py-2.5 px-1 rounded-xl transition-all ${on ? 'selected bg-primary text-on-primary shadow-sm ring-2 ring-primary/20' : `bg-surface-container-low hover:bg-surface-container ${d.slots.length ? '' : 'empty opacity-50'}`}`}>
                                                <span className={`font-label-sm text-label-sm ${on ? 'text-on-primary' : 'text-secondary'} ${d.date === today ? 'uppercase tracking-tight text-[10px] font-bold' : ''}`}>{d.date === today ? t('Today') : calendarDate(d.date, { weekday: 'short' })}</span>
                                                <span className={`font-tabular-data text-tabular-data mt-1 ${on ? 'text-on-primary font-bold' : 'text-on-surface'}`}>{calendarDate(d.date, { day: 'numeric' })}</span>
                                                {on && <span className="w-1.5 h-1.5 rounded-full bg-white mt-1" />}
                                            </Link>
                                        );
                                    })}
                                </div>
                                <div className="mt-space-md pt-space-sm flex items-center justify-between gap-2 text-secondary font-body-sm text-body-sm">
                                    <span className="flex items-center gap-1.5">
                                        <Ms name="schedule" className="text-[16px] text-primary" />
                                        <span>{zoneNote(tz) || t('Cairo time (GMT+2)')}</span>
                                    </span>
                                    <span className="font-label-sm text-label-sm text-primary font-semibold">{t('{date} Selected', { date: calendarDate(selected.date, { day: 'numeric', month: 'long' }) })}</span>
                                </div>
                            </div>
                        </div>

                        <div className="col-span-7 flex flex-col gap-space-lg min-w-0">
                            <div className={box}>
                                <div className="flex items-center justify-between pb-space-md gap-2">
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <h3 className="font-title-md text-title-md text-on-surface">{t('Available times')}</h3>
                                            <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-label-sm text-label-sm font-semibold">{t('{n} open', { n: selected.slots.length })}</span>
                                        </div>
                                        <p className="font-body-sm text-body-sm text-secondary mt-0.5">{t('Select a time to reserve your appointment')}</p>
                                    </div>
                                    <div className="flex items-center gap-3 text-secondary">
                                        <span className="flex items-center gap-1.5 text-[12px]">
                                            <span className="w-3 h-3 rounded bg-primary" />
                                            {t('Selected')}
                                        </span>
                                        <span className="flex items-center gap-1.5 text-[12px]">
                                            <span className="w-3 h-3 rounded bg-surface-container" />
                                            {t('Available')}
                                        </span>
                                    </div>
                                </div>
                                {selected.slots.length > 0 && (
                                    <div className="slots grid grid-cols-3 gap-3">
                                        {selected.slots.map((slot) => {
                                            const on = slot.startAt === chosenAt;
                                            const free = (slot.staffIds ?? []).map(nameOf).filter(Boolean);
                                            const shown = who ? [who] : free;
                                            return (
                                                <button type="button" key={slot.startAt} aria-pressed={on} onClick={() => setChosenAt(on ? null : slot.startAt)} className={`slot relative p-3 rounded-xl flex flex-col items-start justify-between min-h-[72px] text-start transition-all group ${on ? 'selected bg-primary text-on-primary shadow-md ring-2 ring-primary ring-offset-2' : 'bg-surface-container-low hover:bg-surface-container'}`}>
                                                    <span className="flex items-center justify-between w-full gap-1">
                                                        <span className={`font-tabular-data text-tabular-data ${on ? 'text-on-primary font-bold' : 'text-on-surface font-semibold group-hover:text-primary'}`} dir="ltr">{slot.start}</span>
                                                        <span className={`text-[11px] font-label-sm ${on ? 'px-2 py-0.5 rounded-full bg-white/20 text-on-primary' : 'text-secondary'}`}>{on ? t('Selected') : t(periodOf(slot.start))}</span>
                                                    </span>
                                                    {shown.length > 0 && (
                                                        <span className="flex items-center gap-1.5 mt-2 w-full">
                                                            <span className="flex -space-x-1.5 rtl:space-x-reverse">
                                                                {shown.slice(0, 3).map((name) => (
                                                                    <StaffFace key={name} provider={business} name={name} text="text-[9px]" className={`w-5 h-5 rounded-full ${on ? 'ring-1 ring-white' : ''}`} />
                                                                ))}
                                                            </span>
                                                            <span className={`text-[11px] font-label-sm flex-1 truncate ${on ? 'text-white/90' : 'text-secondary'}`}>{shown.length === 1 ? shown[0] : t('{n} people', { n: shown.length })}</span>
                                                            {on && <Ms name="check_circle" className="text-[16px] text-white" />}
                                                        </span>
                                                    )}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                            {!selected.slots.length && (
                                <div className={`empty ${box}`}>
                                    <div className="flex items-center justify-between gap-space-md p-4 rounded-xl bg-surface-container-low">
                                        <div className="flex items-start gap-space-md">
                                            <div className="w-12 h-12 rounded-xl bg-secondary-container flex items-center justify-center shrink-0">
                                                <Ms name="event_busy" className="text-[24px] text-secondary" />
                                            </div>
                                            <div>
                                                <h4 className="font-label-md text-label-md font-semibold text-on-surface">{t('No free times on {date}', { date: calendarDate(selected.date) })}</h4>
                                                <p className="font-body-sm text-body-sm text-secondary mt-0.5">{who ? t('{name} is fully booked or off on this day.', { name: who }) : t('This day is fully booked or closed.')}</p>
                                            </div>
                                        </div>
                                        {next && (
                                            <div className="flex items-center gap-3">
                                                <div className="text-end">
                                                    <span className="block font-label-sm text-label-sm text-secondary">{t('Next open day')}</span>
                                                    <span className="block font-tabular-data text-tabular-data text-on-surface font-semibold">{calendarDate(next.date)} · {t('{n} open', { n: next.slots.length })}</span>
                                                </div>
                                                <Link to={withQuery({ week: weekStart, date: next.date })} className="next-day px-3.5 py-2 rounded-xl bg-surface-container-high text-primary font-label-md text-label-md hover:bg-primary hover:text-on-primary transition-all flex items-center gap-1 whitespace-nowrap">
                                                    <span>{t('Show it')}</span>
                                                    <Ms name="arrow_forward" flip className="text-[16px]" />
                                                </Link>
                                            </div>
                                        )}
                                    </div>
                                    {waitlist && (
                                        <Button
                                            className="waitlist mt-space-md w-full h-11 rounded-xl bg-surface-container text-primary font-label-md text-label-md flex items-center justify-center gap-2"
                                            onClick={async () => {
                                                if (!user) return navigate(loginPath());
                                                await api.post(`/services/${serviceId}/waitlist`, { date: selected.date });
                                                toast(t("You're on the waiting list for {date}", { date: calendarDate(selected.date) }));
                                                return undefined;
                                            }}
                                        >
                                            <Ms name="notifications_active" className="text-[18px]" />
                                            {t('Tell me when a time opens')}
                                        </Button>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="sticky bottom-0 z-40 mt-space-xl -mb-4 bg-surface pb-4">
                        <div ref={barRef} className="bg-inverse-surface text-inverse-on-surface rounded-xl shadow-xl p-space-lg flex items-center justify-between gap-space-md">
                            <div className="flex items-center gap-space-md min-w-0">
                                <div className={`w-3 h-3 rounded-full shrink-0 ${chosen ? 'bg-emerald-400 animate-pulse' : 'bg-outline'}`} />
                                <div className="min-w-0">
                                    <span className="font-label-sm text-[11px] uppercase tracking-wider text-surface-variant font-semibold">{t('Selected time')}</span>
                                    <p className="font-title-md text-title-md font-semibold truncate mt-0.5">{chosen ? [when, who && t('with {name}', { name: who })].filter(Boolean).join(' ') : t('Choose a time above')}</p>
                                </div>
                            </div>
                            <div className="flex items-center gap-space-lg shrink-0">
                                <div className="text-end">
                                    <span className="block font-label-sm text-label-sm text-surface-variant">{t('Total Amount')}</span>
                                    <span className="font-headline-sm text-headline-sm font-bold">{amountText(s.price, s.currency)}</span>
                                </div>
                                <button type="button" className="continue inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-primary-container text-on-primary font-label-md text-label-md font-semibold hover:bg-primary transition-all shadow-md active:scale-[0.98] disabled:opacity-50" disabled={!chosen} onClick={confirm}>
                                    <span>{t('Continue to review')}</span>
                                    <Ms name="arrow_forward" flip className="text-[18px]" />
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </main>
        </Frame>
    );
}
