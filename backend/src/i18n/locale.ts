import { DateTime } from 'luxon';
import { z } from 'zod';
import { Locale } from '../generated/prisma/enums';

export { Locale };
export type LocaleCode = (typeof Locale)[keyof typeof Locale];

export const LOCALES = Object.values(Locale) as LocaleCode[];
export const DEFAULT_LOCALE: LocaleCode = Locale.en;

export const zLocale = z
    .enum(Locale)
    .meta({ example: 'ar', description: 'Language of emails and notifications: en (English) or ar (Arabic)' });

/**
 * The first supported language in an Accept-Language header, by preference weight
 * ("ar-EG,ar;q=0.9,en;q=0.8" → ar). Falls back to English.
 */
export function localeFromAcceptLanguage(header: string | undefined): LocaleCode {
    if (!header) return DEFAULT_LOCALE;
    const ranked = header
        .split(',')
        .map((part, index) => {
            const [tag = '', ...params] = part.trim().split(';');
            const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
            const weight = q ? Number(q.slice(2)) : 1;
            return { lang: tag.toLowerCase().split('-')[0] ?? '', weight: Number.isFinite(weight) ? weight : 0, index };
        })
        .filter((x) => x.weight > 0)
        .sort((a, b) => b.weight - a.weight || a.index - b.index);
    const match = ranked.find((x) => (LOCALES as string[]).includes(x.lang));
    return (match?.lang as LocaleCode | undefined) ?? DEFAULT_LOCALE;
}

/**
 * A booking time as people read it, in the provider's time zone:
 * "Monday 7 January 2030, 10:00 (Africa/Cairo)" / "الاثنين 7 يناير 2030، 10:00 (Africa/Cairo)".
 * Arabic uses Western digits, like the prices and times elsewhere in the app.
 */
export function formatWhen(startAt: Date, timezone: string, locale: LocaleCode = DEFAULT_LOCALE): string {
    if (locale === Locale.ar) {
        const local = DateTime.fromJSDate(startAt, { zone: timezone }).reconfigure({
            locale: 'ar',
            numberingSystem: 'latn',
        });
        return `${local.toFormat('cccc d LLLL yyyy، HH:mm')} (${timezone})`;
    }
    const local = DateTime.fromJSDate(startAt, { zone: timezone }).setLocale('en');
    return `${local.toFormat('cccc d LLLL yyyy, HH:mm')} (${timezone})`;
}

/** A calendar day (YYYY-MM-DD) as people read it: "Monday 7 January 2030" / "الاثنين 7 يناير 2030". */
export function formatDate(date: string, locale: LocaleCode = DEFAULT_LOCALE): string {
    const day = DateTime.fromISO(date, { zone: 'UTC' });
    return locale === Locale.ar
        ? day.reconfigure({ locale: 'ar', numberingSystem: 'latn' }).toFormat('cccc d LLLL yyyy')
        : day.setLocale('en').toFormat('cccc d LLLL yyyy');
}
