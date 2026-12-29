/** Helpers shared by the phone and desktop booking screens. */
import { useEffect, useState } from 'react';
import { t } from '../../lib/i18n.js';
import { zoneNote } from '../../lib/format.js';
import { calendarFile } from '../../lib/bookingActions.js';
import { download } from '../../lib/browser.js';
import { toast } from '../../components/overlays.jsx';

export const reference = (b) => `#${b.id.slice(0, 8).toUpperCase()}`;
export const copy = async (text) => {
    await navigator.clipboard?.writeText(text);
    toast(t('Copied'));
};
export const addToCalendar = (b) => download('booking.ics', calendarFile(b), 'text/calendar');
export const zoneOf = (tz) => zoneNote(tz) || t('{zone} time', { zone: tz.split('/').pop().replaceAll('_', ' ') });
export const addressOf = (provider) => [provider?.addressLine, provider?.area, provider?.city].filter(Boolean);
export const mapsLink = (b, provider) =>
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        provider?.location ? `${provider.location.latitude},${provider.location.longitude}` : [b.provider.name, ...addressOf(provider)].join(', '),
    )}`;

export function useCountdown(until) {
    const seconds = () => Math.max(0, Math.round((Date.parse(until) - Date.now()) / 1000));
    const [left, setLeft] = useState(seconds);
    useEffect(() => {
        const timer = setInterval(() => {
            const next = seconds();
            setLeft(next);
            if (next === 0) clearInterval(timer);
        }, 1000);
        return () => clearInterval(timer);
    }, [until]);
    return `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
}

/** Back from the payment page: the booking changes when the payment provider's webhook arrives. */
export function useWaitForPayment(waiting, reload) {
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        if (!waiting || attempt >= 10) return undefined;
        const timer = setTimeout(async () => {
            await reload();
            setAttempt((a) => a + 1);
        }, 3000);
        return () => clearTimeout(timer);
    }, [waiting, attempt, reload]);
}

