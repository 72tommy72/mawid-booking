import { z } from 'zod';
import { clock } from '../../core/clock';
import { NotFoundError, UnprocessableError } from '../../core/errors';
import { offsetQuery, offsetPage } from '../../core/pagination';
import { prisma } from '../../core/prisma';
import type { Actor } from '../../core/types';
import { Role } from '../../generated/prisma/client';
import { ProviderSchema } from '../providers/providers.schemas';
import { providersByIds } from '../providers/providers.service';

/**
 * Favorite providers: a customer's shortlist to book again. Adding and removing are idempotent
 * (PUT / DELETE on the same URL), so a double tap in the app does no harm.
 */

export const FavoriteProviderSchema = ProviderSchema.extend({
    favoritedAt: z.iso.datetime(),
}).meta({ id: 'FavoriteProvider' });

export const ListFavoritesQuery = z.object({ ...offsetQuery });

export async function addFavorite(actor: Actor, providerId: string) {
    if (providerId === actor.id) {
        throw new UnprocessableError('You cannot add yourself to your favorites', 'FAVORITE_SELF');
    }
    const provider = await prisma.user.findFirst({
        where: { id: providerId, role: Role.PROVIDER, isActive: true },
        select: { id: true },
    });
    if (!provider) throw new NotFoundError('Provider');
    await prisma.favorite.upsert({
        where: { userId_providerId: { userId: actor.id, providerId } },
        create: { userId: actor.id, providerId, createdAt: clock.now() },
        update: {},
    });
}

export async function removeFavorite(actor: Actor, providerId: string) {
    await prisma.favorite.deleteMany({ where: { userId: actor.id, providerId } });
}

/** Newest first. Providers that are no longer active are left out (and come back if reactivated). */
export async function listFavorites(actor: Actor, q: { page: number; limit: number }) {
    const where = { userId: actor.id, provider: { role: Role.PROVIDER, isActive: true } };
    const [rows, total] = await Promise.all([
        prisma.favorite.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { providerId: 'asc' }],
            skip: (q.page - 1) * q.limit,
            take: q.limit,
        }),
        prisma.favorite.count({ where }),
    ]);
    const added = new Map(rows.map((r) => [r.providerId, r.createdAt]));
    const providers = await providersByIds(rows.map((r) => r.providerId));
    return offsetPage(
        providers.map((p) => ({ ...p, favoritedAt: added.get(p.id)!.toISOString() })),
        q,
        total,
    );
}
