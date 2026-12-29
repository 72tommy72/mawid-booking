import { Prisma } from '../generated/prisma/client';

/** Base class for every error that is safe to show to API clients. */
export class AppError extends Error {
    constructor(
        public readonly status: number,
        public readonly code: string,
        message: string,
        public readonly details?: unknown,
    ) {
        super(message);
        this.name = new.target.name;
    }
}

export class BadRequestError extends AppError {
    constructor(message = 'Bad request', code = 'BAD_REQUEST', details?: unknown) {
        super(400, code, message, details);
    }
}
export class ValidationError extends AppError {
    constructor(details: unknown, message = 'Request validation failed') {
        super(400, 'VALIDATION_ERROR', message, details);
    }
}
export class UnauthorizedError extends AppError {
    constructor(message = 'Authentication required', code = 'UNAUTHORIZED') {
        super(401, code, message);
    }
}
export class ForbiddenError extends AppError {
    constructor(message = 'You are not allowed to perform this action', code = 'FORBIDDEN') {
        super(403, code, message);
    }
}
export class NotFoundError extends AppError {
    constructor(resource = 'Resource', code = 'NOT_FOUND') {
        super(404, code, `${resource} not found`);
    }
}
export class ConflictError extends AppError {
    constructor(message = 'Conflict', code = 'CONFLICT', details?: unknown) {
        super(409, code, message, details);
    }
}
/** A well-formed request that breaks a business rule (e.g. outside working hours). */
export class UnprocessableError extends AppError {
    constructor(message: string, code = 'UNPROCESSABLE', details?: unknown) {
        super(422, code, message, details);
    }
}

/** Exclusion / check constraints that map to specific client-facing errors. */
const CONSTRAINT_ERRORS: Record<string, () => AppError> = {
    booking_no_overlap: () => new ConflictError('This time slot is no longer available', 'SLOT_TAKEN'),
    booking_customer_no_overlap: () => new ConflictError('You already have a booking at this time', 'CUSTOMER_OVERLAP'),
    working_hours_no_overlap: () =>
        new ConflictError('Working hours overlap an existing window on the same day', 'WORKING_HOURS_OVERLAP'),
    staff_working_hours_no_overlap: () =>
        new ConflictError('Working hours overlap an existing window on the same day', 'WORKING_HOURS_OVERLAP'),
    provider_application_one_pending: () =>
        new ConflictError('You already have an application waiting for review', 'APPLICATION_PENDING'),
};

interface DriverCause {
    originalCode?: string;
    originalMessage?: string;
    constraint?: { index?: string; fields?: string[] };
}

function driverCause(err: Prisma.PrismaClientKnownRequestError): DriverCause | undefined {
    const meta = err.meta as { driverAdapterError?: { cause?: DriverCause } } | undefined;
    return meta?.driverAdapterError?.cause;
}

/** Translates database errors into client-facing errors; returns null when unknown. */
export function fromDatabaseError(err: unknown): AppError | null {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return null;
    const cause = driverCause(err);
    const pgCode = cause?.originalCode;

    if (pgCode === '23P01' || pgCode === '23514') {
        const name = /constraint "([^"]+)"/.exec(cause?.originalMessage ?? err.message)?.[1];
        const mapped = name ? CONSTRAINT_ERRORS[name] : undefined;
        if (mapped) return mapped();
        return pgCode === '23514'
            ? new BadRequestError('A value violates a data constraint', 'CONSTRAINT_VIOLATION')
            : new ConflictError('The request conflicts with existing data');
    }
    switch (err.code) {
        case 'P2002':
            return new ConflictError('A record with the same unique value already exists', 'UNIQUE_VIOLATION');
        case 'P2003':
            return new ConflictError('The record is referenced by or references other data', 'FOREIGN_KEY_VIOLATION');
        case 'P2025':
            return new NotFoundError();
        case 'P2024': // timed out waiting for a pool connection
        case 'P2028': // could not start / finish the transaction in time
            return new AppError(503, 'SERVICE_BUSY', 'The service is busy, please retry shortly');
        case 'P2034':
            // deadlock/serialization failure that survived withTransaction's retries
            return new ConflictError(
                'The request conflicted with a concurrent one; please retry',
                'TRANSACTION_CONFLICT',
            );
        default:
            return null;
    }
}
