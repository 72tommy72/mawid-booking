/**
 * Free times of a service. Screens: choose_a_time and waiting_list for a new booking,
 * reschedule for moving one (the customer, the provider or an administrator).
 */
import { useState } from 'react';
import { api } from '../../api/client.js';
import { Link, navigate, Navigate, withQuery } from '../../router.jsx';
import { t, pickField, placeName } from '../../lib/i18n.js';
import { addDays, calendarDate, date, dateTime, duration, time, ymdIn, zoneNote } from '../../lib/format.js';
import { bookingPath, loginPath } from '../../lib/paths.js';
import Load from '../../components/Load.jsx';
import { Button } from '../../components/ui.jsx';
import { Form, FormError } from '../../components/form.jsx';
import { BottomBar, btn, card, EmptyState, Img, Ms, Price, Screen } from '../../components/kit.jsx';
import { toast } from '../../components/overlays.jsx';
import DesktopTimes from '../desktop/Time.jsx';
import { Loaded, useLarge } from '../desktop/shared.jsx';

async function load(id, { bookingId, staffId, week, requested }) {
    const moving = bookingId ? (await api.get(`/bookings/${bookingId}`)).data : null;
    // without a date the API starts at "today" in the provider's time zone
    const from = week || requested;
    const { data: slots } = await api.get(`/services/${id}/slots`, { days: 7, forBooking: bookingId, staffId, date: from });
    // an answer filtered to one person lists only them: ask once more for the whole team
    const team = staffId || moving?.staff ? (await api.get(`/services/${id}/slots`, { days: 7, date: from })).data : slots;
    // the booking carries only a summary of its service; the screens need the whole of it
    const service = (await api.get(`/services/${id}`).catch((e) => (moving ? { data: null } : Promise.reject(e)))).data;
    return { moving, slots, team, service };
}

export default function ChooseTime({ params, query, user }) {
    const { id } = params;
    const bookingId = query.get('booking') || undefined;
    const staffId = query.get('staff') || undefined;
    const requested = query.get('date') || undefined;
    const large = useLarge();
    if (bookingId && !user) return <Navigate to={loginPath()} />;
    const loadTimes = () => load(id, { bookingId, staffId, week: query.get('week'), requested });
    // wide screens have their own design for a new booking
    if (large && !bookingId)
        return (
            <Loaded load={loadTimes}>
                {(data) => <DesktopTimes {...data} serviceId={id} staffId={staffId} requested={requested} user={user} />}
            </Loaded>
        );
    return (
        <Screen width="split" title={bookingId ? t('Reschedule') : t('Choose a time')} back={bookingId ? '/bookings' : `/services/${id}`}>
            <Load load={loadTimes}>
                {(data) => <Times {...data} serviceId={id} staffId={staffId} requested={requested} user={user} />}
            </Load>
        </Screen>
    );
}

const PERIODS = [
    ['Morning', 'light_mode', (s) => s.start < '12:00'],
    ['Afternoon', 'wb_twilight', (s) => s.start >= '12:00' && s.start < '17:00'],
    ['Evening', 'dark_mode', (s) => s.start >= '17:00'],
];
const periodOf = (slot) => PERIODS.find(([, , match]) => match(slot))[0];
const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('');
const REASONS = ['Work conflict', 'Feeling unwell', 'Traffic delay'];

function Times({ moving, slots, team, service, serviceId, staffId, requested, user }) {
    const weekStart = slots.days[0].date;
    const today = ymdIn(Date.now(), slots.timezone);
    const selected = slots.days.find((d) => d.date === requested) ?? slots.days.find((d) => d.slots.length) ?? slots.days[0];
    const next = slots.days.find((d) => d.date > selected.date && d.slots.length);
    const previousWeek = addDays(weekStart, -7) < today ? today : addDays(weekStart, -7);
    const [chosenAt, setChosenAt] = useState(null);
    const chosen = selected.slots.find((s) => s.startAt === chosenAt);
    const tz = slots.timezone;
    const everyone = team.staff ?? [];
    const teamDay = team.days.find((d) => d.date === selected.date);
    const nameOf = (id) => everyone.find((m) => m.id === id)?.name;
    const who = staffId ? nameOf(staffId) : null;
    const when = chosen && `${date(chosen.startAt, tz)} · ${time(chosen.startAt, tz)}`;
    const zone = zoneNote(tz) || t('{zone} time', { zone: tz.split('/').pop().replaceAll('_', ' ') });

    const confirmSlot = () => {
        const params = new URLSearchParams({ startAt: chosen.startAt, ...(staffId ? { staff: staffId } : {}) });
        navigate(`/services/${serviceId}/confirm?${params}`);
    };

    const slotButton = (s) => {
        const on = s.startAt === chosenAt;
        const free = (s.staffIds ?? []).map(nameOf).filter(Boolean);
        const moveRow = Boolean(moving);
        return (
            <button
                type="button"
                key={s.startAt}
                aria-pressed={on}
                onClick={() => setChosenAt(on ? null : s.startAt)}
                className={`slot flex items-center justify-between gap-space-sm p-3 rounded-xl text-start transition-all ${on ? 'selected bg-primary text-on-primary shadow-md' : 'bg-surface-container-lowest text-on-surface shadow-sm hover:shadow'}`}
            >
                <span className="flex flex-col">
                    <span className="font-tabular-data text-tabular-data text-[15px]" dir="ltr">{s.start}</span>
                    {!moveRow && <span className={`font-body-sm text-body-sm ${on ? 'text-on-primary-container' : 'text-on-surface-variant'}`}>{on ? t('Selected') : t(periodOf(s))}</span>}
                </span>
                {moveRow ? (
                    on ? <Ms name="check_circle" className="text-[20px]" /> : <span className="font-body-sm text-body-sm text-on-surface-variant">{duration(slots.durationMin)}</span>
                ) : (
                    <span className="flex -space-x-2 rtl:space-x-reverse">
                        {free.slice(0, 3).map((name) => (
                            <span key={name} title={name} className="w-6 h-6 rounded-full bg-primary-fixed text-on-primary-fixed text-[10px] font-bold flex items-center justify-center shadow-sm ring-2 ring-surface-container-lowest">
                                {initials(name)}
                            </span>
                        ))}
                    </span>
                )}
            </button>
        );
    };

    const waitlist = !moving && selected.date >= today;

    return (
        <div className="px-margin pt-space-md flex flex-col gap-space-lg lg:grid lg:grid-cols-12 lg:items-start">
            <div className="flex min-w-0 flex-col gap-space-lg lg:col-span-5">
            {moving ? (
                <>
                    <section className={`p-space-md flex flex-col gap-space-sm ${card}`}>
                        <div className="flex items-start justify-between gap-space-sm">
                            <div className="flex items-center gap-space-md min-w-0">
                                <Img src={service?.images?.[0]?.thumbUrl} icon="event" className="w-12 h-12 rounded-full shrink-0" />
                                <div className="min-w-0">
                                    <span className="flex items-center gap-1 font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                                        <span className="w-1.5 h-1.5 rounded-full bg-error" />
                                        {t('Current booking')}
                                    </span>
                                    <h2 className="font-title-md text-title-md text-on-surface truncate">{pickField(moving.service, 'name')}</h2>
                                    <p className="font-body-sm text-body-sm text-on-surface-variant truncate">{[moving.provider.name, moving.staff?.name].filter(Boolean).map((v) => t(v)).join(' · ')}</p>
                                </div>
                            </div>
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-error-container text-on-error-container font-label-sm text-label-sm shrink-0">
                                <Ms name="edit_calendar" className="text-[14px]" />
                                {t('Moving')}
                            </span>
                        </div>
                        <div className="flex items-center justify-between gap-space-sm p-space-sm rounded-lg bg-surface-container-low font-body-sm text-body-sm text-on-surface-variant">
                            <span className="flex items-center gap-1">
                                <Ms name="schedule" className="text-[16px]" />
                                {t('Existing reservation:')}
                            </span>
                            <span className="line-through font-semibold">{dateTime(moving.startAt, tz)}</span>
                        </div>
                    </section>
                    {service && !service.autoConfirm && user.id === moving.customer.id && (
                        <div className="flex items-start gap-space-sm p-space-md rounded-xl bg-amber-50 text-amber-900">
                            <Ms name="hourglass_top" className="text-amber-700 text-[22px]" />
                            <div>
                                <p className="font-label-md text-label-md font-semibold">{t('Provider approval required')}</p>
                                <p className="font-body-sm text-body-sm">{t('The provider has to confirm the new time.')}</p>
                            </div>
                        </div>
                    )}
                </>
            ) : (
                <section className={`p-space-md flex items-center gap-space-md ${card}`}>
                    <Img src={service.images[0]?.thumbUrl} icon="storefront" className="w-14 h-14 rounded-xl shrink-0 shadow-sm" />
                    <div className="min-w-0 flex flex-col">
                        <span className="flex items-center gap-1 text-primary">
                            <Ms name="storefront" className="text-[16px]" />
                            <span className="font-label-sm text-label-sm uppercase tracking-wider font-semibold truncate">{pickField(service.provider, 'businessName')}</span>
                        </span>
                        <h2 className="font-title-md text-title-md text-on-surface truncate">{pickField(service, 'name')}</h2>
                        <div className="flex items-center gap-space-xs text-on-surface-variant font-body-sm text-body-sm mt-0.5">
                            <span className="whitespace-nowrap">{duration(slots.durationMin)}</span>
                            <span className="w-1 h-1 rounded-full bg-outline-variant" />
                            <Price amount={service.price} currency={service.currency} className="font-tabular-data text-tabular-data text-on-surface" />
                            {service.provider.area && (
                                <>
                                    <span className="w-1 h-1 rounded-full bg-outline-variant" />
                                    <span className="truncate">{placeName(service.provider)}</span>
                                </>
                            )}
                        </div>
                    </div>
                </section>
            )}

            {everyone.length > 0 && (
                <section className="flex flex-col gap-space-sm">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-space-xs">
                            <h3 className="font-title-md text-title-md text-on-surface">{t('Select team member')}</h3>
                            <span className="px-2 py-0.5 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm">
                                {t('{n} available', { n: everyone.filter((m) => teamDay?.slots.some((s) => s.staffIds?.includes(m.id))).length })}
                            </span>
                        </div>
                        {staffId && (
                            <Link to={withQuery({ staff: null })} className="text-primary font-label-sm text-label-sm hover:underline">
                                {t('Clear')}
                            </Link>
                        )}
                    </div>
                    <div className="team flex items-stretch gap-space-sm overflow-x-auto scrollbar-none py-1 -mx-margin px-margin">
                        {[null, ...everyone].map((m) => {
                            const on = (m?.id ?? undefined) === staffId;
                            const first = m && teamDay?.slots.find((s) => s.staffIds?.includes(m.id));
                            return (
                                <Link
                                    key={m?.id ?? 'any'}
                                    to={withQuery({ staff: m?.id })}
                                    aria-current={on ? 'true' : undefined}
                                    className={`member relative flex flex-col items-center justify-between min-w-[114px] p-space-sm rounded-xl text-center shrink-0 transition-all ${on ? 'active bg-primary text-on-primary shadow-md' : 'bg-surface-container-lowest text-on-surface shadow-sm'} ${m && !first ? 'opacity-60' : ''}`}
                                >
                                    {on && (
                                        <span className="absolute top-2 end-2 w-4 h-4 rounded-full bg-on-primary text-primary flex items-center justify-center">
                                            <Ms name="check" className="text-[12px] font-bold" />
                                        </span>
                                    )}
                                    <span className={`w-12 h-12 rounded-full flex items-center justify-center my-1 font-title-md text-title-md ${on ? 'bg-on-primary/15 text-on-primary' : 'bg-surface-container text-primary'}`}>
                                        {m ? initials(m.name) : <Ms name="group" className="text-[24px]" />}
                                    </span>
                                    <span className="flex flex-col items-center mt-1">
                                        <span className="font-label-md text-label-md font-semibold leading-tight">{m ? m.name : moving ? t('Same person') : t('Anyone')}</span>
                                        <span className={`font-label-sm text-label-sm leading-tight mt-0.5 ${on ? 'text-on-primary-container' : 'text-on-surface-variant'}`}>
                                            {m ? (first ? t('From {time}', { time: first.start }) : t('No free times')) : moving ? moving.staff?.name ?? '' : t('First available')}
                                        </span>
                                    </span>
                                </Link>
                            );
                        })}
                    </div>
                </section>
            )}

            <section className="flex flex-col gap-space-sm">
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-space-sm">
                        <h3 className="font-title-md text-title-md text-on-surface">{calendarDate(selected.date, { month: 'long', year: 'numeric' })}</h3>
                        <label className="relative w-8 h-8 flex items-center justify-center text-primary cursor-pointer">
                            <Ms name="calendar_month" className="text-[18px]" />
                            <input
                                className="jump absolute inset-0 opacity-0 cursor-pointer"
                                type="date"
                                min={today}
                                value={selected.date}
                                aria-label={t('Date')}
                                onClick={(e) => e.currentTarget.showPicker?.()}
                                onChange={(e) => e.target.value >= today && navigate(withQuery({ week: e.target.value, date: e.target.value }), { replace: true })}
                            />
                        </label>
                    </div>
                    <div className="flex items-center gap-1">
                        <Link aria-label={t('Previous week')} disabled={weekStart <= today} to={withQuery({ week: previousWeek, date: null })} className="w-8 h-8 rounded-full bg-surface-container-lowest text-on-surface-variant flex items-center justify-center shadow-sm">
                            <Ms name="chevron_left" flip className="text-[18px]" />
                        </Link>
                        <Link aria-label={t('Next week')} to={withQuery({ week: addDays(weekStart, 7), date: null })} className="w-8 h-8 rounded-full bg-surface-container-lowest text-on-surface-variant flex items-center justify-center shadow-sm">
                            <Ms name="chevron_right" flip className="text-[18px]" />
                        </Link>
                    </div>
                </div>
                <div className="days flex items-stretch gap-space-xs overflow-x-auto scrollbar-none -mx-margin px-margin py-1">
                    {slots.days.map((d) => {
                        const on = d.date === selected.date;
                        return (
                            <Link
                                key={d.date}
                                to={withQuery({ week: weekStart, date: d.date })}
                                aria-current={on ? 'date' : undefined}
                                className={`day flex flex-col items-center justify-center py-2.5 px-2 rounded-xl shrink-0 flex-1 transition-transform active:scale-95 ${on ? 'selected min-w-[56px] bg-primary text-on-primary shadow-md' : `min-w-[50px] bg-surface-container-lowest text-on-surface shadow-sm ${d.slots.length ? '' : 'empty opacity-50'}`}`}
                            >
                                <span className={`font-label-sm text-label-sm ${on ? 'uppercase text-on-primary-container font-semibold' : 'text-on-surface-variant'}`}>
                                    {d.date === today ? t('Today') : calendarDate(d.date, { weekday: 'short' })}
                                </span>
                                <span className="font-headline-sm text-headline-sm mt-0.5">{calendarDate(d.date, { day: 'numeric' })}</span>
                                <span className={`w-1.5 h-1.5 rounded-full mt-1 ${d.slots.length ? (on ? 'bg-tertiary-fixed' : 'bg-tertiary') : 'bg-transparent'}`} />
                            </Link>
                        );
                    })}
                </div>
            </section>
            </div>

            <div className="flex min-w-0 flex-col gap-space-lg lg:col-span-7">
            {selected.slots.length ? (
                <section className="flex flex-col gap-space-sm">
                    <div className="flex items-baseline justify-between gap-space-sm">
                        <div className="flex items-center gap-space-xs">
                            <h3 className="font-title-md text-title-md text-on-surface">{t('Available times')}</h3>
                            <span className="text-tertiary font-label-sm text-label-sm flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-tertiary" />
                                {t('{n} open', { n: selected.slots.length })}
                            </span>
                        </div>
                        <span className="font-label-sm text-label-sm text-on-surface-variant">{zone}</span>
                    </div>
                    {moving ? (
                        PERIODS.map(([label, icon, match]) => {
                            const group = selected.slots.filter(match);
                            return (
                                group.length > 0 && (
                                    <div className="flex flex-col gap-space-sm" key={label}>
                                        <h4 className="flex items-center gap-space-xs font-label-md text-label-md text-on-surface font-semibold">
                                            <Ms name={icon} className="text-[18px] text-primary" />
                                            {t(label)}
                                        </h4>
                                        <div className="slots grid grid-cols-2 gap-space-sm">{group.map(slotButton)}</div>
                                    </div>
                                )
                            );
                        })
                    ) : (
                        <div className="slots grid grid-cols-2 gap-space-sm">{selected.slots.map(slotButton)}</div>
                    )}
                </section>
            ) : (
                <EmptyState
                    icon="event_busy"
                    tone="error"
                    title={t('No free times on {date}', { date: calendarDate(selected.date) })}
                    text={who ? t('{name} is fully booked or off on this day.', { name: who }) : t('This day is fully booked or closed.')}
                >
                    {next && (
                        <div className="flex items-center justify-between gap-space-md p-space-sm rounded-xl bg-surface-container-low text-start">
                            <span className="flex items-center gap-space-sm">
                                <Ms name="calendar_today" className="text-primary text-[20px]" />
                                <span>
                                    <span className="block font-label-md text-label-md text-on-surface">{t('Next open day')}</span>
                                    <span className="block font-body-sm text-body-sm text-on-surface-variant">
                                        {calendarDate(next.date)} · {t('{n} open', { n: next.slots.length })}
                                    </span>
                                </span>
                            </span>
                            <Link to={withQuery({ week: weekStart, date: next.date })} className="next-day px-3 py-1.5 rounded-lg bg-surface-container-lowest text-primary font-label-sm text-label-sm font-semibold shadow-sm">
                                {t('Show it')}
                            </Link>
                        </div>
                    )}
                    {waitlist && (
                        <Button
                            className={`waitlist ${btn.soft}`}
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
                </EmptyState>
            )}
            </div>

            <div className="lg:col-span-12">
            {moving ? (
                <MoveForm moving={moving} chosen={chosen} when={when} staffId={staffId} duration={slots.durationMin} user={user} />
            ) : (
                <BottomBar>
                    <div className="flex flex-col gap-space-sm">
                        <div className="flex items-center justify-between gap-space-md">
                            <div className="flex items-center gap-2 min-w-0">
                                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${chosen ? 'bg-primary animate-pulse' : 'bg-outline-variant'}`} />
                                <span className="flex flex-col min-w-0">
                                    <span className="font-label-sm text-label-sm text-on-surface-variant">{t('Selected time')}</span>
                                    <span className="font-label-md text-label-md text-on-surface font-semibold truncate">
                                        {chosen ? [when, who && t('with {name}', { name: who })].filter(Boolean).join(' ') : t('Choose a time above')}
                                    </span>
                                </span>
                            </div>
                            <span className="shrink-0">
                                <Price amount={service.price} currency={service.currency} className="font-headline-sm text-headline-sm text-primary font-bold" />
                            </span>
                        </div>
                        <button type="button" className={`continue w-full ${btn.primary} disabled:opacity-50`} disabled={!chosen} onClick={confirmSlot}>
                            {t('Continue to review')}
                            <Ms name="arrow_forward" flip className="text-[18px]" />
                        </button>
                    </div>
                </BottomBar>
            )}
            </div>
        </div>
    );
}

/** The reason and the confirm bar of the reschedule screen. */
function MoveForm({ moving, chosen, when, staffId, duration: minutes, user }) {
    const [reason, setReason] = useState('');
    const back = bookingPath(user, moving);
    return (
        <Form
            id="move-form"
            className="flex flex-col gap-space-sm"
            onSubmit={async () => {
                if (!chosen) return;
                await api.post(`/bookings/${moving.id}/reschedule`, { startAt: chosen.startAt, staffId, reason: reason.trim() || undefined });
                toast(t('Booking moved'));
                navigate(back, { replace: true });
            }}
        >
            <div className="flex items-center justify-between">
                <h3 className="font-title-md text-title-md text-on-surface">{t('Reason for rescheduling')}</h3>
                <span className="font-label-sm text-label-sm text-on-surface-variant">{t('Optional')}</span>
            </div>
            <div className="flex gap-space-sm overflow-x-auto scrollbar-none">
                {REASONS.map((r) => (
                    <button type="button" key={r} className="shrink-0 px-3 py-1.5 rounded-full bg-surface-container-lowest shadow-sm font-label-sm text-label-sm text-on-surface" onClick={() => setReason(t(r))}>
                        {t(r)}
                    </button>
                ))}
            </div>
            <textarea className="w-full min-h-24 p-space-md rounded-xl bg-surface-container-lowest shadow-sm font-body-md text-body-md placeholder:text-outline" name="reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('e.g. a meeting at work')} aria-label={t('Reason for rescheduling')} />
            <FormError />
            <BottomBar>
                <div className="flex flex-col gap-space-sm">
                    <div className="flex items-center justify-between gap-space-sm">
                        <span className="flex items-center gap-space-sm min-w-0">
                            <Ms name="update" className="text-primary" />
                            <span className="flex flex-col min-w-0">
                                <span className="font-label-sm text-label-sm text-on-surface-variant">{t('Proposed time')}</span>
                                <span className="font-label-md text-label-md text-on-surface font-semibold truncate">{when ?? t('Choose a time above')}</span>
                            </span>
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-surface-container font-label-sm text-label-sm text-on-surface-variant">{duration(minutes)}</span>
                    </div>
                    {/* the bar is drawn outside the form element: `form` ties the button to it */}
                    <button type="submit" form="move-form" className={`move w-full ${btn.primary} disabled:opacity-50`} disabled={!chosen}>
                        {chosen ? t('Move to {time}', { time: when }) : t('Move booking')}
                        <Ms name="arrow_forward" flip className="text-[18px]" />
                    </button>
                    <Link to={back} className="text-center font-label-md text-label-md text-on-surface-variant py-1">
                        {t('Keep the original booking')}
                    </Link>
                </div>
            </BottomBar>
        </Form>
    );
}
