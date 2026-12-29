import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';
import { prisma } from './prisma';

/** "lat,lng" query parameter, e.g. `near=30.0444,31.2357`. */
export const zNear = z
    .string()
    .trim()
    .regex(/^-?\d{1,2}(\.\d+)?,-?\d{1,3}(\.\d+)?$/, 'Expected "latitude,longitude"')
    .transform((v) => {
        const [lat, lng] = v.split(',').map(Number) as [number, number];
        return { latitude: lat, longitude: lng };
    })
    .refine((p) => Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180, 'Coordinates out of range')
    .meta({ example: '30.0444,31.2357', description: 'Search around this point ("latitude,longitude")' });

export const zRadiusKm = z.coerce
    .number()
    .positive()
    .max(50)
    .default(10)
    .meta({ description: 'Search radius in kilometres (default 10, max 50)' });

export interface Point {
    latitude: number;
    longitude: number;
}

/** Nearby search looks at the closest matching providers only; plenty for a result list, bounded for the query. */
export const MAX_NEARBY_PROVIDERS = 500;

const KM_PER_DEGREE = 111.045;

/** Conditions applied before the cap, so a busy area can't push matching providers out of it. */
export interface NearbyFilters {
    /** Category slug: the provider offers an active service in it. */
    category?: string;
    city?: string;
    area?: string;
}

/**
 * Bookable providers (active, with an active service) with coordinates within `radiusKm` of
 * `origin`, closest first, as a map of provider id → distance in km (rounded to 0.1). A bounding
 * box on the (latitude, longitude) index narrows the candidates; the great-circle (haversine)
 * distance decides. At most MAX_NEARBY_PROVIDERS are returned.
 */
export async function nearbyProviders(
    origin: Point,
    radiusKm: number,
    filters: NearbyFilters = {},
): Promise<Map<string, number>> {
    const dLat = radiusKm / KM_PER_DEGREE;
    const dLng = radiusKm / (KM_PER_DEGREE * Math.max(Math.cos((origin.latitude * Math.PI) / 180), 0.01));
    const inCategory = filters.category
        ? Prisma.sql`JOIN "Category" c ON c.id = s."categoryId" AND c.slug = ${filters.category} AND c."isActive"`
        : Prisma.empty;
    const inCity = filters.city ? Prisma.sql`AND lower(p.city) = lower(${filters.city})` : Prisma.empty;
    const inArea = filters.area ? Prisma.sql`AND lower(p.area) = lower(${filters.area})` : Prisma.empty;
    const rows = await prisma.$queryRaw<{ id: string; km: number }[]>`
        SELECT id, km FROM (
            SELECT p."userId" AS id,
                   6371 * 2 * asin(sqrt(
                       power(sin(radians(p.latitude - ${origin.latitude}) / 2), 2) +
                       cos(radians(${origin.latitude})) * cos(radians(p.latitude)) *
                       power(sin(radians(p.longitude - ${origin.longitude}) / 2), 2)
                   )) AS km
            FROM "ProviderProfile" p
            JOIN "User" u ON u.id = p."userId"
            WHERE u.role = 'PROVIDER' AND u."isActive"
              AND p.latitude BETWEEN ${origin.latitude - dLat} AND ${origin.latitude + dLat}
              AND p.longitude BETWEEN ${origin.longitude - dLng} AND ${origin.longitude + dLng}
              AND EXISTS (SELECT 1 FROM "Service" s ${inCategory} WHERE s."providerId" = u.id AND s."isActive")
              ${inCity} ${inArea}
        ) candidates
        WHERE km <= ${radiusKm}
        ORDER BY km, id
        LIMIT ${MAX_NEARBY_PROVIDERS}`;
    return new Map(rows.map((r) => [r.id, Math.round(Number(r.km) * 10) / 10]));
}
