import type { Prisma } from '../generated/prisma/client';

/** The authenticated caller, as seen by services: `{ id, role }` only. */
export type Actor = Express.AuthUser;

/** A Prisma client bound to an interactive transaction. Services that must compose atomically accept one. */
export type Tx = Prisma.TransactionClient;
