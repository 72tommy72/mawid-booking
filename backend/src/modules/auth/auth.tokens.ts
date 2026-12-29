import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { config } from '../../config/env';
import { clock } from '../../core/clock';
import type { Tx } from '../../core/types';

/** 256-bit random token, URL-safe. Only its SHA-256 hash is stored. */
export function newOpaqueToken(): string {
    return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
}

export async function issueRefreshToken(
    tx: Tx,
    userId: string,
    opts: { familyId?: string; userAgent?: string },
): Promise<{ id: string; familyId: string; token: string; expiresAt: Date }> {
    const token = newOpaqueToken();
    const now = clock.now();
    const expiresAt = new Date(now.getTime() + config.auth.refreshTtlDays * 86_400_000);
    const familyId = opts.familyId ?? randomUUID();
    const row = await tx.refreshToken.create({
        data: {
            userId,
            tokenHash: hashToken(token),
            familyId,
            expiresAt,
            userAgent: opts.userAgent?.slice(0, 300),
            // the application clock, like expiresAt (session lists compare them)
            createdAt: now,
        },
        select: { id: true },
    });
    return { id: row.id, familyId, token, expiresAt };
}
