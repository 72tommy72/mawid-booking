/** Pieces shared by the account screens of the designs. */
import { useState } from 'react';
import { Link } from '../router.jsx';
import { t } from '../lib/i18n.js';
import { card, Ms } from './kit.jsx';

export const Pad = ({ className = '', children }) => <div className={`flex flex-col gap-space-md px-margin pt-space-sm pb-space-lg ${className}`}>{children}</div>;

export const Pill = ({ tone = 'grey', children }) => {
    const tones = { green: 'bg-tertiary-fixed text-on-tertiary-fixed-variant', blue: 'bg-primary-fixed text-on-primary-fixed-variant', amber: 'bg-amber-50 text-amber-800', red: 'bg-error-container text-on-error-container', grey: 'bg-surface-container text-on-surface-variant' };
    return <span className={`status inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 font-label-sm text-label-sm font-semibold ${tones[tone]}`}>{children}</span>;
};

/** A titled group of rows. */
export const Section = ({ title, children }) => (
    <section className={`overflow-hidden ${card}`}>
        <h2 className="bg-surface-container-low px-space-md py-space-sm font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">{title}</h2>
        <div className="flex flex-col divide-y divide-surface-container">{children}</div>
    </section>
);

export function Row({ icon, label, value, to, onClick, danger = false }) {
    const body = (
        <>
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${danger ? 'bg-error-container/60 text-error' : 'bg-surface-container text-on-surface-variant'}`}>
                <Ms name={icon} className="text-[20px]" />
            </span>
            <span className="min-w-0 flex-1 text-start">
                {value === undefined ? (
                    <span className={`block font-label-md text-label-md ${danger ? 'text-error' : 'text-on-surface'}`}>{label}</span>
                ) : (
                    <>
                        <span className="block font-body-sm text-body-sm text-on-surface-variant">{label}</span>
                        <span className="block truncate font-label-md text-label-md font-semibold text-on-surface">{value}</span>
                    </>
                )}
            </span>
            <Ms name="chevron_right" flip className={`text-[20px] ${danger ? 'text-error' : 'text-on-surface-variant'}`} />
        </>
    );
    const className = 'setting flex w-full items-center gap-space-md px-space-md py-3 hover:bg-surface-container-low';
    return to ? (
        <Link to={to} className={className}>
            {body}
        </Link>
    ) : (
        <button type="button" className={className} onClick={onClick}>
            {body}
        </button>
    );
}

/** A tinted note with an icon. */
export const Info = ({ icon = 'info', title, tone = 'bg-surface-container', children }) => (
    <div className={`note flex gap-space-sm rounded-xl p-space-md ${tone}`}>
        <Ms name={icon} className="shrink-0 text-primary" />
        <div className="font-body-sm text-body-sm text-on-surface">
            {title && <strong className="block font-label-md text-label-md">{title}</strong>}
            {children}
        </div>
    </div>
);

/** Six boxes over one real input. */
export function CodeBoxes({ name = 'code', autoFocus = false }) {
    const [value, setValue] = useState('');
    const [focused, setFocused] = useState(false);
    return (
        <label className="relative block" dir="ltr">
            <span className="sr-only">{t('6-digit code')}</span>
            <span className="grid grid-cols-6 gap-2" aria-hidden="true">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                    <span key={i} className={`flex h-14 items-center justify-center rounded-xl font-headline-md text-headline-md ${focused && i === Math.min(value.length, 5) ? 'bg-surface-container-lowest ring-2 ring-primary' : 'bg-surface-container'}`}>
                        {value[i] ?? ''}
                    </span>
                ))}
            </span>
            <input
                name={name}
                className="input absolute inset-0 h-full w-full cursor-text opacity-0"
                value={value}
                onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                required
                autoFocus={autoFocus}
            />
        </label>
    );
}
