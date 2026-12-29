import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Time-based one-time passwords (RFC 6238, the scheme of Google Authenticator, Microsoft
 * Authenticator, 1Password…): HMAC-SHA1 over 30-second steps, 6 digits.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
/** Codes of the previous and next step are accepted too (clock drift between phone and server). */
const WINDOW = 1;

/** RFC 4648 base32 without padding: the format authenticator apps expect for the secret. */
export function base32Encode(buf: Buffer): string {
    let bits = 0;
    let value = 0;
    let out = '';
    for (const byte of buf) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            out += ALPHABET[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
    return out;
}

export function base32Decode(input: string): Buffer {
    const clean = input.replace(/[\s=-]/g, '').toUpperCase();
    let bits = 0;
    let value = 0;
    const out: number[] = [];
    for (const ch of clean) {
        const idx = ALPHABET.indexOf(ch);
        if (idx === -1) throw new Error('Invalid base32 character');
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) {
            out.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    return Buffer.from(out);
}

/** A new 160-bit secret (the RFC 4226 recommendation), base32-encoded. */
export function generateTotpSecret(): string {
    return base32Encode(randomBytes(20));
}

export function totpStep(at: Date): number {
    return Math.floor(at.getTime() / 1000 / TOTP_PERIOD_SECONDS);
}

/** The code of one step (RFC 4226 dynamic truncation). */
export function totpCode(secret: string, step: number): string {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const hmac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
    const offset = hmac.readUInt8(hmac.length - 1) & 0x0f;
    const binary = hmac.readUInt32BE(offset) & 0x7fffffff;
    return (binary % 10 ** TOTP_DIGITS).toString().padStart(TOTP_DIGITS, '0');
}

/**
 * Checks a code against the steps around `at`. Returns the matching step, or null.
 * Steps at or before `lastStep` are refused: each code works once.
 */
export function verifyTotp(secret: string, code: string, at: Date, lastStep?: number | null): number | null {
    if (!/^\d{6}$/.test(code)) return null;
    const current = totpStep(at);
    for (let step = current - WINDOW; step <= current + WINDOW; step++) {
        if (lastStep !== undefined && lastStep !== null && step <= lastStep) continue;
        const expected = Buffer.from(totpCode(secret, step));
        if (timingSafeEqual(expected, Buffer.from(code))) return step;
    }
    return null;
}

/** The otpauth:// URI that authenticator apps read from a QR code. */
export function otpauthUrl(issuer: string, account: string, secret: string): string {
    const label = encodeURIComponent(`${issuer}:${account}`);
    const params = new URLSearchParams({
        secret,
        issuer,
        algorithm: 'SHA1',
        digits: String(TOTP_DIGITS),
        period: String(TOTP_PERIOD_SECONDS),
    });
    return `otpauth://totp/${label}?${params.toString()}`;
}
