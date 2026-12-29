import { z } from 'zod';
import { UnauthorizedError } from '../../core/errors';
import { prisma } from '../../core/prisma';
import { withTransaction } from '../../core/tx';
import { zPhone } from '../../core/schemas';
import type { Tx } from '../../core/types';
import { type Prisma, Role } from '../../generated/prisma/client';

// ---- schemas ------------------------------------------------------------------------------------

export const GeoPointSchema = z
    .object({
        latitude: z.number().min(-90).max(90).meta({ example: 30.0444 }),
        longitude: z.number().min(-180).max(180).meta({ example: 31.2357 }),
    })
    .meta({ id: 'GeoPoint', description: 'WGS 84 coordinates (what map pickers and phone GPS return)' });

/** The public business side of a provider (flattened into the Provider object). */
export const ProviderProfileSchema = z
    .object({
        businessName: z.string().meta({ example: 'Smile Dental Clinic' }),
        businessNameAr: z.string().nullable().meta({ description: 'The same business name in Arabic' }),
        bio: z.string().nullable(),
        bioAr: z.string().nullable(),
        city: z.string().nullable().meta({ example: 'Cairo' }),
        cityAr: z.string().nullable().meta({ example: 'القاهرة' }),
        area: z.string().nullable().meta({ example: 'Heliopolis' }),
        areaAr: z.string().nullable().meta({ example: 'مصر الجديدة' }),
        addressLine: z.string().nullable().meta({ example: '12 El-Merghany St, 3rd floor' }),
        addressLineAr: z.string().nullable(),
        location: GeoPointSchema.nullable().meta({
            description: 'Map pin. Until it is set the provider does not appear in "near" searches.',
        }),
        contactPhone: z
            .string()
            .nullable()
            .meta({ description: 'Public business phone (the account phone stays private)' }),
    })
    .meta({ id: 'ProviderProfile' });

/** Collapses runs of whitespace so "New   Cairo" and "New Cairo" are the same place. */
const zPlace = z
    .string()
    .trim()
    .min(2)
    .max(80)
    .transform((v) => v.replace(/\s+/g, ' '));

export const UpdateProviderProfileBody = z
    .object({
        businessName: z.string().trim().min(2).max(120),
        businessNameAr: z.string().trim().max(120).nullable().meta({ description: 'The same business name in Arabic' }),
        bio: z.string().trim().max(2000).nullable(),
        bioAr: z.string().trim().max(2000).nullable(),
        city: zPlace.nullable(),
        cityAr: zPlace.nullable(),
        area: zPlace.nullable(),
        areaAr: zPlace.nullable(),
        addressLine: z.string().trim().min(3).max(200).nullable(),
        addressLineAr: z.string().trim().max(200).nullable(),
        location: GeoPointSchema.nullable().meta({ description: 'null removes the map pin' }),
        contactPhone: zPhone.nullable(),
    })
    .partial()
    .refine((b) => Object.keys(b).length > 0, 'Provide at least one field');

export type ProfileUpdate = z.infer<typeof UpdateProviderProfileBody>;

export const CitySchema = z
    .object({
        city: z.string(),
        cityAr: z.string().nullable().meta({ description: 'The same city in Arabic, when providers wrote one' }),
        providersCount: z.number().int(),
        areas: z.array(
            z.object({
                area: z.string(),
                areaAr: z.string().nullable(),
                providersCount: z.number().int(),
            }),
        ),
    })
    .meta({ id: 'City' });

// ---- mapping ------------------------------------------------------------------------------------

export const profileSelect = {
    businessName: true,
    businessNameAr: true,
    bio: true,
    bioAr: true,
    city: true,
    cityAr: true,
    area: true,
    areaAr: true,
    addressLine: true,
    addressLineAr: true,
    latitude: true,
    longitude: true,
    contactPhone: true,
} satisfies Prisma.ProviderProfileSelect;

export type ProfileRow = Prisma.ProviderProfileGetPayload<{ select: typeof profileSelect }>;

/** Every provider has a profile; the fallback only covers rows created outside the API. */
export function toProfileDto(p: ProfileRow | null, accountName: string): z.infer<typeof ProviderProfileSchema> {
    return {
        businessName: p?.businessName ?? accountName,
        businessNameAr: p?.businessNameAr ?? null,
        bio: p?.bio ?? null,
        bioAr: p?.bioAr ?? null,
        city: p?.city ?? null,
        cityAr: p?.cityAr ?? null,
        area: p?.area ?? null,
        areaAr: p?.areaAr ?? null,
        addressLine: p?.addressLine ?? null,
        addressLineAr: p?.addressLineAr ?? null,
        location:
            p && p.latitude !== null && p.longitude !== null ? { latitude: p.latitude, longitude: p.longitude } : null,
        contactPhone: p?.contactPhone ?? null,
    };
}

/**
 * Exact match on city and/or area, case-insensitive, in either language: the picker offers what
 * GET /providers/cities returned, and a client that sends the Arabic label gets the same rows as
 * one that sends the English name.
 */
export function placeFilter(q: { city?: string; area?: string }): Prisma.ProviderProfileWhereInput | undefined {
    if (!q.city && !q.area) return undefined;
    return {
        AND: [
            ...(q.city
                ? [
                      {
                          OR: [
                              { city: { equals: q.city, mode: 'insensitive' as const } },
                              { cityAr: { equals: q.city, mode: 'insensitive' as const } },
                          ],
                      },
                  ]
                : []),
            ...(q.area
                ? [
                      {
                          OR: [
                              { area: { equals: q.area, mode: 'insensitive' as const } },
                              { areaAr: { equals: q.area, mode: 'insensitive' as const } },
                          ],
                      },
                  ]
                : []),
        ],
    };
}

// ---- writes -------------------------------------------------------------------------------------

/** Called whenever an account becomes a provider; an existing profile (from an earlier stint) is kept. */
export async function ensureProviderProfile(tx: Tx, userId: string, businessName: string) {
    await tx.providerProfile.upsert({ where: { userId }, create: { userId, businessName }, update: {} });
}

export async function getOwnProfile(userId: string) {
    const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { name: true, providerProfile: { select: profileSelect } },
    });
    return toProfileDto(user.providerProfile, user.name);
}

export async function updateOwnProfile(userId: string, input: ProfileUpdate) {
    const { location, ...fields } = input;
    const data = {
        ...fields,
        ...(location !== undefined
            ? { latitude: location?.latitude ?? null, longitude: location?.longitude ?? null }
            : {}),
    };
    return withTransaction(async (tx) => {
        // the user row lock orders this after (or before) an account deletion, never in between
        const [user] = await tx.$queryRaw<{ name: string; isActive: boolean }[]>`
            SELECT name, "isActive" FROM "User" WHERE id = ${userId} FOR UPDATE`;
        if (!user?.isActive) throw new UnauthorizedError('Account disabled', 'ACCOUNT_DISABLED');
        const row = await tx.providerProfile.upsert({
            where: { userId },
            create: { userId, businessName: user.name, ...data },
            update: data,
            select: profileSelect,
        });
        return toProfileDto(row, user.name);
    });
}

// ---- reads --------------------------------------------------------------------------------------

/**
 * Cities (and their areas) where bookable providers are, for a location picker. Spellings are
 * grouped case-insensitively; the most common spelling is shown.
 */
export async function listCities() {
    const rows = await prisma.providerProfile.groupBy({
        by: ['city', 'cityAr', 'area', 'areaAr'],
        where: {
            city: { not: null },
            user: { role: Role.PROVIDER, isActive: true, services: { some: { isActive: true } } },
        },
        _count: { _all: true },
    });
    type Tally = Map<string, number>; // spelling -> providers
    type Place = { spellings: Tally; arSpellings: Tally };
    const cities = new Map<string, Place & { areas: Map<string, Place> }>();
    const bump = (m: Tally, k: string | null, n: number) => k && m.set(k, (m.get(k) ?? 0) + n);
    for (const r of rows) {
        if (!r.city) continue;
        const key = r.city.toLocaleLowerCase();
        const entry = cities.get(key) ?? {
            spellings: new Map<string, number>(),
            arSpellings: new Map<string, number>(),
            areas: new Map<string, Place>(),
        };
        cities.set(key, entry);
        bump(entry.spellings, r.city, r._count._all);
        bump(entry.arSpellings, r.cityAr, r._count._all);
        if (r.area) {
            const areaKey = r.area.toLocaleLowerCase();
            const place = entry.areas.get(areaKey) ?? { spellings: new Map<string, number>(), arSpellings: new Map<string, number>() };
            entry.areas.set(areaKey, place);
            bump(place.spellings, r.area, r._count._all);
            bump(place.arSpellings, r.areaAr, r._count._all);
        }
    }
    const total = (m: Tally) => [...m.values()].reduce((a, b) => a + b, 0);
    const commonest = (m: Tally) =>
        [...m].reduce((best, cur) => (cur[1] > best[1] || (cur[1] === best[1] && cur[0] < best[0]) ? cur : best))[0];
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    return [...cities.values()]
        .map((c) => ({
            name: commonest(c.spellings),
            cityAr: c.arSpellings.size ? commonest(c.arSpellings) : null,
            count: total(c.spellings),
            areas: c.areas,
        }))
        .sort(byName)
        .map((c) => ({
            city: c.name,
            cityAr: c.cityAr,
            providersCount: c.count,
            areas: [...c.areas.values()]
                .map((a) => ({
                    name: commonest(a.spellings),
                    areaAr: a.arSpellings.size ? commonest(a.arSpellings) : null,
                    count: total(a.spellings),
                }))
                .sort(byName)
                .map((a) => ({ area: a.name, areaAr: a.areaAr, providersCount: a.count })),
        }));
}
