import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { config } from '../config/env';

/**
 * Encryption of small secrets at rest (TOTP secrets): AES-256-GCM with a key derived from
 * DATA_ENCRYPTION_KEY by HKDF. A database dump alone does not reveal them.
 * Format: v1.<iv>.<tag>.<ciphertext>, each part base64url.
 */

const VERSION = 'v1';
let key: Buffer | undefined;

function dataKey(): Buffer {
    key ??= Buffer.from(hkdfSync('sha256', config.security.dataEncryptionKey, 'booking-api', 'data-at-rest', 32));
    return key;
}

export function encryptSecret(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', dataKey(), iv);
    const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [VERSION, iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}

/** Throws when the value was altered or encrypted with another key. */
export function decryptSecret(stored: string): string {
    const [version, iv, tag, ct] = stored.split('.');
    if (version !== VERSION || !iv || !tag || ct === undefined) throw new Error('Unsupported encrypted value');
    const decipher = createDecipheriv('aes-256-gcm', dataKey(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}
