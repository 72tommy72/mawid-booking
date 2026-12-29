import { z } from 'zod';
import { createRouter } from '../../core/http';
import { zId } from '../../core/schemas';
import * as favorites from './favorites.service';
import { FavoriteProviderSchema, ListFavoritesQuery } from './favorites.service';

const r = createRouter('/api/v1/me/favorites', ['Favorites']);
const providerParams = z.object({ providerId: zId });

r.get('/', {
    summary: 'Your favorite providers (newest first)',
    auth: 'required',
    request: { query: ListFavoritesQuery },
    response: FavoriteProviderSchema,
    paginated: true,
    handler: ({ user, query }) => favorites.listFavorites(user, query),
});

r.put('/providers/:providerId', {
    summary: 'Add a provider to your favorites',
    description: 'Idempotent: adding one that is already there changes nothing.',
    auth: 'required',
    request: { params: providerParams },
    status: 204,
    errors: [422],
    handler: ({ user, params }) => favorites.addFavorite(user, params.providerId),
});

r.delete('/providers/:providerId', {
    summary: 'Remove a provider from your favorites',
    description: 'Idempotent: removing one that is not there answers 204 too.',
    auth: 'required',
    request: { params: providerParams },
    status: 204,
    handler: ({ user, params }) => favorites.removeFavorite(user, params.providerId),
});

export default r.router;
