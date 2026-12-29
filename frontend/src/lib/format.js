import { getLocale, t } from './i18n.js';

const tag = () => (getLocale() === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');
export const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const WEEKDAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
export const weekdayName = (day) =>
    new Intl.DateTimeFormat(tag(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + WEEKDAYS.indexOf(day))));

export const money = (amount, currency = 'EGP') =>
    new Intl.NumberFormat(tag(), { style: 'currency', currency, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2 }).format(amount);

const fmt = (options, timeZone) => new Intl.DateTimeFormat(tag(), { ...options, ...(timeZone ? { timeZone } : {}) });
export const date = (iso, tz) => fmt({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }, tz).format(new Date(iso));
export const time = (iso, tz) => fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, tz).format(new Date(iso));
/** A start–end pair that reads left to right in both languages. */
export const timeRange = (from, to, tz, separator = '–') => `\u2066${time(from, tz)}${separator}${time(to, tz)}\u2069`;
export const dateTime = (iso, tz) => `${date(iso, tz)}${getLocale() === 'ar' ? '،' : ','} ${time(iso, tz)}`;
/** A calendar date (YYYY-MM-DD), which has no time zone. */
export const calendarDate = (ymd, options = { weekday: 'short', day: 'numeric', month: 'short' }) =>
    fmt(options, 'UTC').format(new Date(`${ymd}T00:00:00Z`));
/** "Cairo time", shown when the provider's zone differs from the viewer's device. */
export const zoneNote = (tz) => (tz && tz !== browserZone ? t('{zone} time', { zone: tz.split('/').pop().replaceAll('_', ' ') }) : '');

export function ago(iso) {
    const seconds = (new Date(iso) - Date.now()) / 1000;
    const rtf = new Intl.RelativeTimeFormat(tag(), { numeric: 'auto' });
    for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]]) {
        if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
    }
    return rtf.format(0, 'minute');
}

export const duration = (min) => t('{n} min', { n: min });

/** Wall-clock parts of an instant in a time zone. */
function partsIn(ms, tz) {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
            timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
        }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]),
    );
    return parts;
}
export const ymdIn = (value, tz) => {
    const p = partsIn(new Date(value).getTime(), tz || browserZone);
    return `${p.year}-${p.month}-${p.day}`;
};
export const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** `YYYY-MM-DDTHH:mm` of an instant in a zone, for datetime-local inputs. */
export const localInput = (iso, tz) => {
    const p = partsIn(new Date(iso).getTime(), tz);
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};
/** A wall-clock `YYYY-MM-DDTHH:mm` in a zone → ISO instant (DST gaps resolve forward). */
export function zonedToIso(local, tz) {
    const wanted = Date.parse(`${local.length === 10 ? `${local}T00:00` : local}:00Z`);
    const offsetAt = (ms) => {
        const p = partsIn(ms, tz);
        return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms;
    };
    const first = wanted - offsetAt(wanted);
    const second = wanted - offsetAt(first);
    const matches = (ms) => ms + offsetAt(ms) === wanted;
    return new Date(matches(second) ? second : matches(first) ? first : Math.max(first, second)).toISOString();
}

export const timeZones = () => (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [browserZone, 'Africa/Cairo', 'UTC']);

/** The area a provider is in, as the visitor reads it: "المعادي" / "Maadi". */
export const placeName = (p) => (getLocale() === 'ar' ? (p.areaAr ?? p.cityAr ?? p.area ?? p.city) : (p.area ?? p.city));
export const placeText = (p) =>
    [placeName(p), p.distanceKm !== undefined ? t('{n} km', { n: p.distanceKm }) : null].filter(Boolean).join(' · ');
