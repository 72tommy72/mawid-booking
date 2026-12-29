import { prisma } from './prisma';

/**
 * Text search over content that exists in two languages.
 *
 * The term and the stored text both go through the database's `mawid_normalize` (see the
 * arabic_content migration), so a word matches however it was typed: with or without hamza
 * (أ إ آ ا), taa marbuta or haa (ة ه), yaa or alef maqsura (ي ى), the hamza seats (ؤ و، ئ ي),
 * diacritics, tatweel, and Arabic-Indic or Western digits. English still matches case-insensitively,
 * and a Latin term never matches Arabic text, so one search box serves both languages.
 *
 * Each helper returns the ids that match, or null when there is nothing to search for. The caller
 * keeps its own filters, ordering and paging: this only narrows the set.
 */

/** `%term%`, with the LIKE wildcards in the term escaped (the pattern is normalised in SQL). */
function likePattern(term: string): string {
    return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Ids of services whose name, description, provider name or business name match, in either language. */
export async function serviceIdsMatching(term: string): Promise<string[]> {
    const pattern = likePattern(term);
    const rows = await prisma.$queryRaw<{ id: string }[]>`
        SELECT s.id
        FROM "Service" s
        JOIN "User" u ON u.id = s."providerId"
        LEFT JOIN "ProviderProfile" p ON p."userId" = u.id
        WHERE mawid_normalize(s.name) LIKE mawid_normalize(${pattern})
           OR mawid_normalize(s."nameAr") LIKE mawid_normalize(${pattern})
           OR mawid_normalize(s.description) LIKE mawid_normalize(${pattern})
           OR mawid_normalize(s."descriptionAr") LIKE mawid_normalize(${pattern})
           OR mawid_normalize(u.name) LIKE mawid_normalize(${pattern})
           OR mawid_normalize(u."nameAr") LIKE mawid_normalize(${pattern})
           OR mawid_normalize(p."businessName") LIKE mawid_normalize(${pattern})
           OR mawid_normalize(p."businessNameAr") LIKE mawid_normalize(${pattern})
        LIMIT 5000
    `;
    return rows.map((r) => r.id);
}

/** Ids of providers whose account name or business name match, in either language. */
export async function providerIdsMatching(term: string): Promise<string[]> {
    const pattern = likePattern(term);
    const rows = await prisma.$queryRaw<{ id: string }[]>`
        SELECT u.id
        FROM "User" u
        LEFT JOIN "ProviderProfile" p ON p."userId" = u.id
        WHERE mawid_normalize(u.name) LIKE mawid_normalize(${pattern})
           OR mawid_normalize(u."nameAr") LIKE mawid_normalize(${pattern})
           OR mawid_normalize(p."businessName") LIKE mawid_normalize(${pattern})
           OR mawid_normalize(p."businessNameAr") LIKE mawid_normalize(${pattern})
        LIMIT 5000
    `;
    return rows.map((r) => r.id);
}

/** Ids of accounts whose name matches, in either language (the admin people search). */
export async function userIdsMatching(term: string): Promise<string[]> {
    const pattern = likePattern(term);
    const rows = await prisma.$queryRaw<{ id: string }[]>`
        SELECT u.id
        FROM "User" u
        WHERE mawid_normalize(u.name) LIKE mawid_normalize(${pattern})
           OR mawid_normalize(u."nameAr") LIKE mawid_normalize(${pattern})
        LIMIT 5000
    `;
    return rows.map((r) => r.id);
}
