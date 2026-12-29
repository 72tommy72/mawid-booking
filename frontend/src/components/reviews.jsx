/** The rating summary and review cards of the reviews_replies screen. */
import { t, pickField } from '../lib/i18n.js';
import { ago, calendarDate } from '../lib/format.js';
import { reportDialog } from './cards.jsx';
import { Button, Pager } from './ui.jsx';
import { card, Ms } from './kit.jsx';

const initials = (name) => (name ?? '?').trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('');

export const Stars = ({ value }) => (
    <span className="flex items-center gap-0.5 text-primary" role="img" aria-label={`${value}/5`}>
        {[1, 2, 3, 4, 5].map((i) => (
            <Ms key={i} name="star" fill={i <= Math.round(value)} className="text-[18px]" />
        ))}
    </span>
);

export function ReviewCard({ review: r, user }) {
    const when = Date.now() - Date.parse(r.createdAt) < 7 * 86400000 ? ago(r.createdAt) : calendarDate(r.createdAt.slice(0, 10), { day: 'numeric', month: 'short', year: 'numeric' });
    return (
        <article id={`review-${r.id}`} className={`review p-space-md ${card}`}>
            <div className="flex items-start justify-between gap-space-sm">
                <div className="flex items-center gap-space-sm min-w-0">
                    <span className="w-11 h-11 rounded-full bg-primary-fixed-dim text-on-primary-fixed flex items-center justify-center font-title-md text-title-md font-bold shrink-0">{initials(r.author.name)}</span>
                    <span className="flex flex-col min-w-0">
                        <span className="font-title-md text-title-md text-on-surface truncate">{pickField(r.author, 'name')}</span>
                        <span className="font-body-sm text-body-sm text-secondary">
                            {when}
                            {r.updatedAt !== r.createdAt && ` · ${t('Edited')}`}
                        </span>
                    </span>
                </div>
                {user && r.author.id !== user.id && (
                    <Button className="btn report w-11 h-11 -me-2 rounded-full flex items-center justify-center text-secondary hover:bg-surface-container shrink-0" aria-label={t('Report')} title={t('Report')} onClick={() => reportDialog('REVIEW', r.id, { author: r.author.name, text: r.comment })}>
                        <Ms name="flag" className="text-[20px]" />
                    </Button>
                )}
            </div>
            <div className="flex items-center gap-2 mt-2">
                <Stars value={r.rating} />
                <span className="font-label-sm text-label-sm text-secondary">{Number(r.rating).toFixed(1)}</span>
            </div>
            {r.comment && <p dir="auto" className="font-body-md text-body-md text-on-surface mt-2.5 leading-relaxed">{r.comment}</p>}
            {r.reply && (
                <div className="mt-space-sm p-space-sm rounded-lg bg-surface-container-low border-s-4 !border-primary">
                    <p className="flex items-center gap-1.5 font-label-md text-label-md text-on-surface font-semibold">
                        <Ms name="storefront" className="text-[16px] text-primary" />
                        {t('Reply from the provider')}
                    </p>
                    <p dir="auto" className="font-body-md text-body-md text-on-surface-variant mt-1">{r.reply.text}</p>
                </div>
            )}
        </article>
    );
}

export function ReviewList({ reviews, rating, user }) {
    const distribution = reviews.meta.distribution ?? {};
    const total = Object.values(distribution).reduce((a, b) => a + b, 0);
    return (
        <>
            {total > 0 && (
                <div className={`p-space-md flex items-center gap-space-md ${card}`}>
                    <div className="flex flex-col items-center gap-1 shrink-0">
                        <span className="font-display-mobile text-display-mobile text-on-surface">{Number(rating?.average ?? 0).toFixed(1)}</span>
                        <Stars value={rating?.average ?? 0} />
                        <span className="font-body-sm text-body-sm text-secondary">{t('{n} reviews', { n: total })}</span>
                    </div>
                    <div className="flex-1 flex flex-col gap-1">
                        {[5, 4, 3, 2, 1].map((n) => (
                            <div className="flex items-center gap-2 font-body-sm text-body-sm text-secondary" key={n}>
                                <span>{n}★</span>
                                <span className="flex-1 h-1.5 rounded-full bg-surface-container overflow-hidden">
                                    <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.round(((distribution[n] ?? 0) / total) * 100)}%` }} />
                                </span>
                                <span className="w-6 text-end">{distribution[n] ?? 0}</span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
            {!total && !reviews.data.length && <p className="font-body-md text-body-md text-on-surface-variant">{t('No reviews yet')}</p>}
            {reviews.data.map((r) => (
                <ReviewCard key={r.id} review={r} user={user} />
            ))}
            <Pager meta={reviews.meta} />
        </>
    );
}
