import { createPublicKey, type KeyObject } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../../config/env';
import { UnauthorizedError, UnprocessableError } from '../../core/errors';
import { logger } from '../../core/logger';

/**
 * Verifies Google ID tokens (Sign in with Google on the web, Android and iOS): an RS256 JWT signed
 * by one of Google's rotating keys (fetched from its JWKS endpoint and cached as long as Google
 * allows), issued by accounts.google.com, for one of our OAuth client ids, not expired.
 */

const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS: [string, string] = ['accounts.google.com', 'https://accounts.google.com'];
/** An unknown key id triggers a refresh at most this often (Google rotates keys, attackers invent ids). */
const MIN_REFRESH_MS = 60_000;

export interface GoogleIdentity {
    /** Google's stable account id */
    sub: string;
    email: string;
    emailVerified: boolean;
    name: string;
}

interface Jwk {
    kid: string;
    kty: string;
    n: string;
    e: string;
    alg?: string;
}

export class GoogleTokenVerifier {
    private keys = new Map<string, KeyObject>();
    private expiresAt = 0;
    private fetchedAt = 0;
    private readonly fetchImpl: typeof fetch;

    constructor(private readonly o: { clientIds: string[]; fetch?: typeof fetch; now?: () => number }) {
        this.fetchImpl = o.fetch ?? fetch;
    }

    private now() {
        return this.o.now?.() ?? Date.now();
    }

    private async refresh(): Promise<void> {
        const res = await this.fetchImpl(JWKS_URL, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new Error(`Google keys answered ${res.status}`);
        const body = (await res.json()) as { keys: Jwk[] };
        this.keys = new Map(
            body.keys.map((k) => [k.kid, createPublicKey({ key: { kty: k.kty, n: k.n, e: k.e }, format: 'jwk' })]),
        );
        const maxAge = /max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1];
        this.fetchedAt = this.now();
        this.expiresAt = this.fetchedAt + (maxAge ? Number(maxAge) * 1000 : 3_600_000);
    }

    private async key(kid: string): Promise<KeyObject | undefined> {
        const stale = this.now() >= this.expiresAt;
        const unknown = !this.keys.has(kid) && this.now() - this.fetchedAt >= MIN_REFRESH_MS;
        if (stale || unknown) await this.refresh();
        return this.keys.get(kid);
    }

    async verify(idToken: string): Promise<GoogleIdentity> {
        const invalid = new UnauthorizedError('Google sign-in failed; try again', 'INVALID_GOOGLE_TOKEN');
        const decoded = jwt.decode(idToken, { complete: true });
        const kid = decoded?.header.kid;
        if (!decoded || !kid || decoded.header.alg !== 'RS256') throw invalid;
        let key: KeyObject | undefined;
        try {
            key = await this.key(kid);
        } catch (err) {
            logger.error({ error: (err as Error).message }, 'could not fetch Google signing keys');
            throw new UnauthorizedError('Google sign-in is unavailable right now; try again', 'GOOGLE_UNAVAILABLE');
        }
        if (!key) throw invalid;
        let claims: jwt.JwtPayload;
        try {
            claims = jwt.verify(idToken, key, {
                algorithms: ['RS256'],
                audience: this.o.clientIds as [string, ...string[]],
                issuer: ISSUERS,
                clockTimestamp: Math.floor(this.now() / 1000),
                clockTolerance: 60,
            }) as jwt.JwtPayload;
        } catch {
            throw invalid;
        }
        if (!claims.sub || typeof claims.email !== 'string') throw invalid;
        const verified = claims.email_verified === true || claims.email_verified === 'true';
        const [localPart = claims.email] = claims.email.split('@');
        const name = typeof claims.name === 'string' && claims.name.trim() ? claims.name.trim() : localPart;
        return {
            sub: claims.sub,
            email: claims.email.toLowerCase(),
            emailVerified: verified,
            name: name.slice(0, 100),
        };
    }
}

let verifier: GoogleTokenVerifier | null | undefined;

/** The verifier, or a 422 when Google sign-in is not configured (GOOGLE_CLIENT_IDS). */
export function googleVerifier(): GoogleTokenVerifier {
    verifier ??= config.google.clientIds.length
        ? new GoogleTokenVerifier({ clientIds: config.google.clientIds })
        : null;
    if (!verifier) throw new UnprocessableError('Sign in with Google is not enabled', 'GOOGLE_SIGNIN_DISABLED');
    return verifier;
}

/** Tests install a verifier with their own keys. */
export function setGoogleVerifier(v: GoogleTokenVerifier | null | undefined): void {
    verifier = v;
}
