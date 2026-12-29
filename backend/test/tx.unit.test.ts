/** Deadlock / serialization failures are retried; everything else is not. */
import { fromDatabaseError } from '../src/core/errors';
import { prisma } from '../src/core/prisma';
import { isRetryableTransactionError, withTransaction } from '../src/core/tx';
import { Prisma } from '../src/generated/prisma/client';

const known = (code: string, originalCode?: string) =>
    new Prisma.PrismaClientKnownRequestError('boom', {
        code,
        clientVersion: 'test',
        meta: originalCode ? { driverAdapterError: { cause: { originalCode } } } : undefined,
    });

afterEach(() => jest.restoreAllMocks());
afterAll(() => prisma.$disconnect());

describe('transaction retries', () => {
    it('classifies retryable errors', () => {
        expect(isRetryableTransactionError(known('P2034'))).toBe(true);
        expect(isRetryableTransactionError(known('P2010', '40P01'))).toBe(true); // deadlock
        expect(isRetryableTransactionError(known('P2010', '40001'))).toBe(true); // serialization
        expect(isRetryableTransactionError(known('P2002'))).toBe(false);
        expect(isRetryableTransactionError(known('P2010', '23P01'))).toBe(false); // exclusion violation = business outcome
        expect(isRetryableTransactionError(new Error('x'))).toBe(false);
    });

    it('re-runs the whole transaction after a deadlock and returns its result', async () => {
        const spy = jest
            .spyOn(prisma, '$transaction')
            .mockRejectedValueOnce(known('P2034'))
            .mockRejectedValueOnce(known('P2010', '40P01'))
            .mockResolvedValueOnce('committed');
        await expect(withTransaction(() => Promise.resolve('ignored'))).resolves.toBe('committed');
        expect(spy).toHaveBeenCalledTimes(3);
    });

    it('gives up after 4 attempts; the leftover conflict maps to 409 TRANSACTION_CONFLICT', async () => {
        const spy = jest.spyOn(prisma, '$transaction').mockRejectedValue(known('P2034'));
        const error = await withTransaction(() => Promise.resolve('x')).catch((e: unknown) => e);
        expect(spy).toHaveBeenCalledTimes(4);
        expect(fromDatabaseError(error)).toMatchObject({ status: 409, code: 'TRANSACTION_CONFLICT' });
    });

    it('does not retry non-transient errors', async () => {
        const spy = jest.spyOn(prisma, '$transaction').mockRejectedValue(known('P2002'));
        await expect(withTransaction(() => Promise.resolve('x'))).rejects.toBeInstanceOf(
            Prisma.PrismaClientKnownRequestError,
        );
        expect(spy).toHaveBeenCalledTimes(1);
    });
});

describe('overload mapping (P6-3)', () => {
    it('pool and transaction-start timeouts become 503 SERVICE_BUSY', () => {
        expect(fromDatabaseError(known('P2024'))).toMatchObject({ status: 503, code: 'SERVICE_BUSY' });
        expect(fromDatabaseError(known('P2028'))).toMatchObject({ status: 503, code: 'SERVICE_BUSY' });
    });
});
