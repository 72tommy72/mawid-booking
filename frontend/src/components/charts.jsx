/** The simple charts of the dashboard screens, drawn with HTML. */
import { t } from '../lib/i18n.js';
import { Nothing } from './studio.jsx';

const COLORS = {
    COMPLETED: 'bg-primary-container', CONFIRMED: 'bg-primary', PENDING: 'bg-amber-400', AWAITING_PAYMENT: 'bg-amber-600',
    CANCELLED: 'bg-secondary', REJECTED: 'bg-outline', EXPIRED: 'bg-outline-variant', NO_SHOW: 'bg-error',
};

/** One bar split by booking status, with the counts under it. */
export function StatusBars({ counts }) {
    const rows = Object.entries(counts ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    const total = rows.reduce((sum, [, n]) => sum + n, 0);
    if (!total) return <Nothing icon="donut_large" title="No bookings in this period" />;
    return (
        <div className="flex flex-col gap-space-md">
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-surface-container">
                {rows.map(([status, n]) => (
                    <span key={status} className={COLORS[status] ?? 'bg-outline'} style={{ width: `${(n / total) * 100}%` }} />
                ))}
            </div>
            <ul className="flex flex-col gap-2">
                {rows.map(([status, n]) => (
                    <li key={status} className="flex items-center gap-space-sm font-label-md text-label-md">
                        <span className={`h-3 w-3 rounded ${COLORS[status] ?? 'bg-outline'}`} />
                        <span className="flex-1 text-on-surface">{t(`status.${status}`)}</span>
                        <span className="font-semibold">{n}</span>
                        <span className="w-14 text-right font-body-sm text-body-sm text-on-surface-variant">{((n / total) * 100).toFixed(1)}%</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}
