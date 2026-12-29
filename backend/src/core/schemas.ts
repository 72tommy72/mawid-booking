import { z } from 'zod';

/** Reusable schema pieces shared by modules. */
export const zId = z.uuid().meta({ example: '3fa85f64-5717-4562-b3fc-2c963f66afa6' });
export const idParams = z.object({ id: zId });

/** Instant with an explicit offset, e.g. 2026-10-01T09:00:00+03:00 or 2026-10-01T06:00:00Z. */
export const zInstant = z.iso
    .datetime({ offset: true })
    .transform((v) => new Date(v))
    .meta({ example: '2026-10-01T09:00:00+03:00' });

/** Calendar date without time, e.g. 2026-10-01. */
export const zLocalDate = z.iso.date().meta({ example: '2026-10-01' });

/** Local wall-clock time HH:mm (00:00–24:00). */
export const zLocalTime = z
    .string()
    .regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, 'Expected HH:mm')
    .meta({ example: '09:00' });

export const zBoolQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

export const zMoney = z.coerce.number().nonnegative().max(1_000_000).multipleOf(0.01).meta({ example: 250 });

/** A phone number as people type it: digits with optional +, spaces, dashes and brackets. */
export const zPhone = z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{6,20}$/, 'Expected a phone number')
    .meta({ example: '+20 100 000 0000' });
