import jwt from 'jsonwebtoken';
import type { Request, RequestHandler } from 'express';
import { config } from '../config/env';
import { Role } from '../generated/prisma/enums';
import { ForbiddenError, UnauthorizedError } from './errors';
import { prisma } from './prisma';

const ISSUER = 'booking-api';
const AUDIENCE = 'booking-api';

/**
 * `sessionId` is the refresh-token family of the sign-in that issued the token (claim `sid`):
 * it lets the API tell "this session" apart in the session list and keep it when signing out others.
 */
export function signAccessToken(user: { id: string; role: Role }, sessionId?: string): string {
    return jwt.sign({ role: user.role, ...(sessionId ? { sid: sessionId } : {}) }, config.auth.accessSecret, {
        algorithm: 'HS256',
        subject: user.id,
        issuer: ISSUER,
        audience: AUDIENCE,
        expiresIn: config.auth.accessTtlSeconds,
    });
}

function verifyAccessToken(token: string): { sub: string; sid?: string } {
    try {
        const payload = jwt.verify(token, config.auth.accessSecret, {
            algorithms: ['HS256'],
            issuer: ISSUER,
            audience: AUDIENCE,
        });
        if (typeof payload === 'string' || !payload.sub) throw new Error('malformed');
        const sid = (payload as { sid?: unknown }).sid;
        return { sub: payload.sub, ...(typeof sid === 'string' ? { sid } : {}) };
    } catch (e) {
        if (e instanceof jwt.TokenExpiredError) throw new UnauthorizedError('Access token expired', 'TOKEN_EXPIRED');
        throw new UnauthorizedError('Invalid access token', 'INVALID_TOKEN');
    }
}

/**
 * What an administrator without two-factor authentication may still do when it is required:
 * read their own account, set up two-factor, and sign in or out.
 */
function allowedWithoutTwoFactor(req: Request): boolean {
    const [rawPath = ''] = req.originalUrl.split('?');
    const path = rawPath.replace(/\/+$/, '');
    return (
        (req.method === 'GET' && path === '/api/v1/me') ||
        path.startsWith('/api/v1/me/2fa') ||
        path.startsWith('/api/v1/auth/')
    );
}

/**
 * Bearer access-token authentication. The user is re-read by primary key so that
 * deactivation and role changes take effect immediately. Only `{ id, role, sessionId }` is attached.
 */
export function authenticate(mode: 'optional' | 'required'): RequestHandler {
    return async (req, _res, next) => {
        const header = req.get('authorization');
        if (!header) {
            if (mode === 'optional') return next();
            throw new UnauthorizedError();
        }
        const [scheme, token] = header.split(' ');
        if (scheme?.toLowerCase() !== 'bearer' || !token) {
            throw new UnauthorizedError('Authorization header must be "Bearer <token>"', 'INVALID_TOKEN');
        }
        const { sub, sid } = verifyAccessToken(token);
        const user = await prisma.user.findUnique({
            where: { id: sub },
            select: { id: true, role: true, isActive: true, twoFactorEnabledAt: true },
        });
        if (!user || !user.isActive) throw new UnauthorizedError('Account not found or disabled', 'ACCOUNT_DISABLED');
        if (
            user.role === Role.ADMIN &&
            config.security.twoFactorRequiredForAdmins &&
            !user.twoFactorEnabledAt &&
            !allowedWithoutTwoFactor(req)
        ) {
            throw new ForbiddenError(
                'Administrators must turn on two-factor authentication (POST /api/v1/me/2fa/setup)',
                'TWO_FACTOR_SETUP_REQUIRED',
            );
        }
        req.user = { id: user.id, role: user.role, ...(sid ? { sessionId: sid } : {}) };
        next();
    };
}

export function requireRole(...roles: Role[]): RequestHandler {
    return (req, _res, next) => {
        if (!req.user) throw new UnauthorizedError();
        if (!roles.includes(req.user.role)) throw new ForbiddenError();
        next();
    };
}
