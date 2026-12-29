import { z } from 'zod';
import { ConflictError, NotFoundError, UnprocessableError } from '../../core/errors';
import { prisma } from '../../core/prisma';
import { type Category, Prisma, Role } from '../../generated/prisma/client';

export const LocalizedNameSchema = z.object({ en: z.string(), ar: z.string() });

export const CategorySchema = z
    .object({
        id: z.uuid(),
        slug: z.string().meta({ example: 'barber' }),
        name: LocalizedNameSchema.meta({ example: { en: 'Barbers', ar: 'حلاقين' } }),
        icon: z.string().nullable().meta({ example: 'scissors' }),
        sortOrder: z.number().int(),
        isActive: z.boolean(),
        servicesCount: z.number().int().meta({ description: 'Bookable services in this category' }),
    })
    .meta({ id: 'Category' });

/** The short form embedded in services. */
export const CategoryRefSchema = z
    .object({ id: z.uuid(), slug: z.string(), name: LocalizedNameSchema })
    .meta({ id: 'CategoryRef' });

const zSlug = z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Lowercase letters, digits and single hyphens')
    .max(60);

export const CreateCategoryBody = z.object({
    slug: zSlug,
    nameEn: z.string().trim().min(2).max(80),
    nameAr: z.string().trim().min(2).max(80),
    icon: z.string().trim().max(40).optional(),
    sortOrder: z.number().int().min(0).max(10_000).default(0),
});
export const UpdateCategoryBody = CreateCategoryBody.extend({
    icon: z.string().trim().max(40).nullable(),
    isActive: z.boolean(),
})
    .partial()
    .refine((b) => Object.keys(b).length > 0, 'Provide at least one field');

export const toCategoryRef = (c: Pick<Category, 'id' | 'slug' | 'nameEn' | 'nameAr'>) => ({
    id: c.id,
    slug: c.slug,
    name: { en: c.nameEn, ar: c.nameAr },
});

/** A service counts when it could be booked: active, by an active provider. */
const bookable: Prisma.ServiceWhereInput = { isActive: true, provider: { isActive: true, role: Role.PROVIDER } };

async function serviceCounts(): Promise<Map<string, number>> {
    const rows = await prisma.service.groupBy({
        by: ['categoryId'],
        where: { ...bookable, categoryId: { not: null } },
        _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.categoryId!, r._count._all]));
}

function toDto(c: Category, counts: Map<string, number>) {
    return {
        ...toCategoryRef(c),
        icon: c.icon,
        sortOrder: c.sortOrder,
        isActive: c.isActive,
        servicesCount: counts.get(c.id) ?? 0,
    };
}

const ORDER: Prisma.CategoryOrderByWithRelationInput[] = [{ sortOrder: 'asc' }, { nameEn: 'asc' }];

/** Public: active categories in display order, with how many bookable services each has. */
export async function listCategories() {
    const [rows, counts] = await Promise.all([
        prisma.category.findMany({ where: { isActive: true }, orderBy: ORDER }),
        serviceCounts(),
    ]);
    return rows.map((c) => toDto(c, counts));
}

/** Admin: all categories, inactive ones included. */
export async function listAllCategories() {
    const [rows, counts] = await Promise.all([prisma.category.findMany({ orderBy: ORDER }), serviceCounts()]);
    return rows.map((c) => toDto(c, counts));
}

function slugTaken(e: unknown) {
    return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}

export async function createCategory(input: z.output<typeof CreateCategoryBody>) {
    try {
        return toDto(await prisma.category.create({ data: input }), new Map());
    } catch (e) {
        if (slugTaken(e)) throw new ConflictError('A category with this slug exists', 'CATEGORY_SLUG_TAKEN');
        throw e;
    }
}

export async function updateCategory(id: string, input: z.output<typeof UpdateCategoryBody>) {
    if (!(await prisma.category.findUnique({ where: { id }, select: { id: true } }))) {
        throw new NotFoundError('Category');
    }
    try {
        const updated = await prisma.category.update({ where: { id }, data: input });
        return toDto(updated, await serviceCounts());
    } catch (e) {
        if (slugTaken(e)) throw new ConflictError('A category with this slug exists', 'CATEGORY_SLUG_TAKEN');
        throw e;
    }
}

/** Services may only be filed under an active category. */
export async function assertActiveCategory(categoryId: string | null | undefined): Promise<void> {
    if (!categoryId) return;
    const c = await prisma.category.findFirst({ where: { id: categoryId, isActive: true }, select: { id: true } });
    if (!c) throw new UnprocessableError('Unknown or inactive category', 'INVALID_CATEGORY');
}
