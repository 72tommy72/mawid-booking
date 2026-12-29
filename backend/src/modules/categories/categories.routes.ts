import { z } from 'zod';
import { createRouter } from '../../core/http';
import { CategorySchema, listCategories } from './categories.service';

const r = createRouter('/api/v1/categories', ['Categories']);

r.get('/', {
    summary: 'Catalog categories',
    description: 'Active categories in display order, with names in English and Arabic and bookable-service counts.',
    cache: 'public, max-age=300',
    response: z.array(CategorySchema),
    handler: () => listCategories(),
});

export default r.router;
