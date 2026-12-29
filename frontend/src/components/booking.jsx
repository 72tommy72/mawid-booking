/** Screens: cancel_booking and write_a_review, shown as sheets over the current screen. */
import { useState } from 'react';
import { api } from '../api/client.js';
import { t, pickField } from '../lib/i18n.js';
import { dateTime, money } from '../lib/format.js';
import { Form, SubmitButton } from './form.jsx';
import { showDialog } from './overlays.jsx';
import { btn, IconButton, Ms } from './kit.jsx';

const REASONS = ['Plans changed', 'Found another time', 'Health issue', 'Provider requested', 'Other'];

/** Resolves true when the booking was cancelled. */
export const cancelSheet = (booking, user) =>
    showDialog((close) => <Cancel booking={booking} mustSayWhy={user.role === 'ADMIN' || user.id !== booking.customer.id} close={close} />).then(Boolean);

function Cancel({ booking: b, mustSayWhy, close }) {
    const [reason, setReason] = useState('');
    const tz = b.provider.timezone;
    const free = b.customerCancellationDeadline && Date.parse(b.customerCancellationDeadline) > Date.now();
    const paid = b.payment?.status === 'SUCCEEDED' ? b.payment.amount - b.payment.amountRefunded : 0;
    return (
        <Form
            className="cancel-sheet flex flex-col px-margin pt-3 pb-space-xl"
            onSubmit={async () => {
                await api.post(`/bookings/${b.id}/cancel`, { reason: reason.trim() || undefined });
                close(true);
            }}
        >
            <span className="w-10 h-1.5 rounded-full bg-outline-variant/60 self-center mb-3" />
            <div className="flex items-start justify-between mb-4">
                <span className="w-12 h-12 rounded-full bg-error-container/50 flex items-center justify-center text-error shadow-sm">
                    <Ms name="event_busy" className="text-[26px]" />
                </span>
                <IconButton icon="close" label={t('Close')} className="bg-surface-container-low" onClick={() => close()} />
            </div>
            <h2 className="font-headline-sm text-headline-sm text-on-surface tracking-tight">{t('Cancel this booking?')}</h2>
            <p className="font-body-md text-body-md text-on-surface-variant mt-1">
                {pickField(b.service, 'name')} • <span className="font-medium text-on-surface">{pickField(b.provider, 'name')}</span>
            </p>
            <p className="flex items-center gap-1.5 font-label-sm text-label-sm text-secondary mt-1 mb-5">
                <Ms name="schedule" className="text-[16px] text-primary" />
                {dateTime(b.startAt, tz)}
            </p>
            {(free || paid > 0) && (
                <div className="p-4 rounded-xl bg-tertiary/10 flex flex-col gap-3 mb-5">
                    {free && (
                        <div className="flex items-start gap-3">
                            <span className="w-8 h-8 rounded-full bg-tertiary/20 flex items-center justify-center text-tertiary shrink-0">
                                <Ms name="verified_user" className="text-[18px]" />
                            </span>
                            <span>
                                <span className="block font-label-md text-label-md font-semibold text-tertiary">{t('Free cancellation available')}</span>
                                <span className="block font-body-sm text-body-sm text-on-surface">{t('Free until {time}', { time: dateTime(b.customerCancellationDeadline, tz) })}</span>
                            </span>
                        </div>
                    )}
                    {paid > 0 && (
                        <div className="p-3 rounded-lg bg-surface-container-lowest shadow-sm flex items-center gap-2.5">
                            <Ms name="account_balance_wallet" className="text-[20px] text-primary" />
                            <span>
                                <span className="block font-label-sm text-label-sm text-secondary">{t('The amount paid will be refunded.')}</span>
                                <span className="block font-tabular-data text-tabular-data text-on-surface">{money(paid, b.payment.currency)}</span>
                            </span>
                        </div>
                    )}
                </div>
            )}
            <div className="flex items-center justify-between mb-2">
                <h3 className="font-label-md text-label-md text-on-surface font-semibold">{t('Why do you need to cancel?')}</h3>
                <span className="font-label-sm text-label-sm text-secondary">{mustSayWhy ? t('Required') : t('Optional')}</span>
            </div>
            <div className="flex flex-wrap gap-2 mb-space-sm">
                {REASONS.map((r) => {
                    const on = reason === t(r);
                    return (
                        <button type="button" key={r} aria-pressed={on} onClick={() => setReason(on ? '' : t(r))} className={`px-3 py-1.5 rounded-full font-label-sm text-label-sm flex items-center gap-1 ${on ? 'bg-primary-container text-on-primary' : 'bg-surface-container text-on-surface'}`}>
                            {on && <Ms name="check" className="text-[14px]" />}
                            {t(r)}
                        </button>
                    );
                })}
            </div>
            <textarea className="w-full min-h-20 p-3 mb-space-lg rounded-xl bg-surface-container-low font-body-md text-body-md placeholder:text-outline" name="reason" aria-label={t('Reason')} placeholder={t('Additional details')} minLength={3} maxLength={500} required={mustSayWhy} value={reason} onChange={(e) => setReason(e.target.value)} />
            <div className="flex flex-col gap-2.5">
                <SubmitButton className={`confirm-cancel w-full ${btn.danger}`}>
                    <Ms name="cancel" className="text-[20px]" />
                    {t('Cancel booking')}
                </SubmitButton>
                <button type="button" className={btn.soft} onClick={() => close()}>
                    {t('Keep booking')}
                </button>
            </div>
        </Form>
    );
}

const RATINGS = ['Poor', 'Fair', 'Good', 'Very good', 'Great'];

/** Resolves true when the review was saved. */
export const reviewSheet = (title, current, submit, booking) =>
    showDialog((close) => <Review title={title} current={current} submit={submit} booking={booking} close={close} />).then(Boolean);

function Review({ title, current, submit, booking: b, close }) {
    const [rating, setRating] = useState(current.rating ?? 5);
    return (
        <Form
            className="review-sheet flex flex-col gap-space-md px-margin pt-3 pb-space-xl"
            onSubmit={async ({ comment }) => {
                await submit({ rating, comment: comment || undefined });
                close(true);
            }}
        >
            <span className="w-10 h-1.5 rounded-full bg-outline-variant/60 self-center" />
            <div className="flex items-start justify-between gap-space-sm">
                <div className="min-w-0">
                    <h2 className="font-headline-sm text-headline-sm text-on-surface">{title}</h2>
                    {b && (
                        <p className="font-body-sm text-body-sm text-secondary mt-0.5">
                            {pickField(b.service, 'name')} · {pickField(b.provider, 'name')} · {dateTime(b.startAt, b.provider.timezone)}
                        </p>
                    )}
                </div>
                <IconButton icon="close" label={t('Close')} className="bg-surface-container-low" onClick={() => close()} />
            </div>
            <fieldset className="flex flex-col items-center py-2">
                <legend className="mx-auto mb-2 font-label-sm text-label-sm text-secondary uppercase tracking-wider">{t('Tap to rate')}</legend>
                <div className="stars flex items-center gap-1" dir="ltr">
                    {[1, 2, 3, 4, 5].map((n) => (
                        <button type="button" key={n} aria-label={`${n} / 5`} aria-pressed={n === rating} className="p-1 text-[#D97706] active:scale-90 transition-transform" onClick={() => setRating(n)}>
                            <Ms name="star" fill={n <= rating} className="text-[36px]" />
                        </button>
                    ))}
                </div>
                <span className="mt-2 font-title-md text-title-md text-[#D97706]">
                    {t(RATINGS[rating - 1])} ({rating}/5)
                </span>
            </fieldset>
            <label className="flex flex-col gap-1.5">
                <span className="flex justify-between">
                    <span className="font-label-md text-label-md text-on-surface">{t('Comment (optional)')}</span>
                    <span className="font-body-sm text-body-sm text-secondary">{t('Public review')}</span>
                </span>
                <textarea name="comment" className="w-full min-h-28 p-3 rounded-xl bg-surface-container-low font-body-md text-body-md" maxLength={1000} defaultValue={current.comment ?? ''} />
            </label>
            <SubmitButton className={`save-review w-full ${btn.primary}`}>
                {t('Save')}
                <Ms name="send" flip className="text-[18px]" />
            </SubmitButton>
        </Form>
    );
}
