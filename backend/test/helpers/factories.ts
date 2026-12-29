import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { signAccessToken } from '../../src/core/auth';
import { prisma } from '../../src/core/prisma';
import { type Prisma, Role, type User } from '../../src/generated/prisma/client';

export const DEFAULT_PASSWORD = 'Password123!';
const PASSWORD_HASH = bcrypt.hashSync(DEFAULT_PASSWORD, 4);

export async function makeUser(overrides: Partial<User> & { password?: string } = {}): Promise<User> {
    const { password, ...rest } = overrides;
    return prisma.user.create({
        data: {
            name: 'Test User',
            email: `user-${randomUUID()}@example.com`,
            passwordHash: password ? bcrypt.hashSync(password, 4) : PASSWORD_HASH,
            emailVerifiedAt: new Date(),
            ...rest,
        },
    });
}

export const makeCustomer = (o: Partial<User> = {}) => makeUser({ role: Role.CUSTOMER, name: 'Customer', ...o });
/** A provider account with its business profile (named after the account unless given). */
export async function makeProvider(
    o: Partial<User> = {},
    profile: Omit<Partial<Prisma.ProviderProfileUncheckedCreateInput>, 'userId'> = {},
) {
    const user = await makeUser({ role: Role.PROVIDER, name: 'Provider', ...o });
    await prisma.providerProfile.create({ data: { userId: user.id, businessName: user.name, ...profile } });
    return user;
}
export const makeAdmin = (o: Partial<User> = {}) => makeUser({ role: Role.ADMIN, name: 'Admin', ...o });

/** Authorization header for a user (skips the login round-trip). */
export function bearer(user: Pick<User, 'id' | 'role'>): [string, string] {
    return ['Authorization', `Bearer ${signAccessToken(user)}`];
}

export async function makeService(providerId: string, overrides: Partial<Prisma.ServiceUncheckedCreateInput> = {}) {
    return prisma.service.create({
        data: { name: 'Consultation', durationMin: 30, price: 300, providerId, ...overrides },
    });
}

/** Inserts a booking directly (bypasses the API). Times default to tomorrow 10:00–10:30 UTC. */
export async function makeBooking(
    input: { customerId: string; providerId: string; serviceId: string } & Partial<Prisma.BookingUncheckedCreateInput>,
) {
    const startAt = input.startAt ? new Date(input.startAt) : new Date(Date.UTC(2030, 0, 1, 10, 0));
    const endAt = input.endAt ? new Date(input.endAt) : new Date(startAt.getTime() + 30 * 60_000);
    return prisma.booking.create({
        data: {
            priceAmount: 300,
            currency: 'EGP',
            ...input,
            startAt,
            endAt,
            blockedUntil: input.blockedUntil ?? endAt,
        },
    });
}
