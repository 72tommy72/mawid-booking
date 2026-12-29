import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DeleteObjectsCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { config } from '../config/env';

/**
 * Where image files live. Keys are relative paths like `services/<id>/<mediaId>.webp`; objects are
 * written once and never modified (a new upload gets a new key), so they can be cached forever.
 */
export interface MediaStorage {
    put(key: string, body: Buffer, contentType: string): Promise<void>;
    /** Deleting a missing key is not an error (deletes are retried by the job queue). */
    delete(keys: string[]): Promise<void>;
}

export const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';

const KEY_PATTERN = /^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_.-]*)*$/i;

export function assertSafeKey(key: string) {
    if (!KEY_PATTERN.test(key) || key.includes('..')) throw new Error(`Unsafe media key: ${key}`);
}

/** Files under a directory, served by the API at /media (see app.ts). */
export class LocalStorage implements MediaStorage {
    constructor(private readonly root: string) {}

    private pathOf(key: string) {
        assertSafeKey(key);
        const full = resolve(this.root, key);
        if (!full.startsWith(resolve(this.root) + sep)) throw new Error(`Unsafe media key: ${key}`);
        return full;
    }

    async put(key: string, body: Buffer, _contentType?: string) {
        const target = this.pathOf(key); // served with a type from the extension (.webp)
        await mkdir(dirname(target), { recursive: true });
        // write then rename: a reader never sees a half-written file
        const temp = join(dirname(target), `.${randomUUID()}.tmp`);
        await writeFile(temp, body);
        await rename(temp, target);
    }

    async delete(keys: string[]) {
        await Promise.all(keys.map((key) => rm(this.pathOf(key), { force: true })));
    }
}

/** Amazon S3 or a compatible store (Cloudflare R2, MinIO, DigitalOcean Spaces…). */
export class S3Storage implements MediaStorage {
    constructor(
        private readonly client: Pick<S3Client, 'send'>,
        private readonly bucket: string,
    ) {}

    async put(key: string, body: Buffer, contentType: string) {
        assertSafeKey(key);
        await this.client.send(
            new PutObjectCommand({
                Bucket: this.bucket,
                Key: key,
                Body: body,
                ContentType: contentType,
                CacheControl: IMMUTABLE_CACHE,
            }),
        );
    }

    async delete(keys: string[]) {
        keys.forEach(assertSafeKey);
        // DeleteObjects takes at most 1000 keys per request
        for (let i = 0; i < keys.length; i += 1000) {
            const batch = keys.slice(i, i + 1000);
            const out = await this.client.send(
                new DeleteObjectsCommand({
                    Bucket: this.bucket,
                    Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
                }),
            );
            const failed = (out.Errors ?? []).filter((e) => e.Code !== 'NoSuchKey');
            if (failed.length) {
                throw new Error(`S3 could not delete ${failed.length} object(s): ${failed[0]?.Code ?? 'unknown'}`);
            }
        }
    }
}

let instance: MediaStorage | undefined;

async function createStorage(): Promise<MediaStorage> {
    const { storage, dir, s3 } = config.media;
    if (storage === 'local') return new LocalStorage(dir);
    const { S3Client } = await import('@aws-sdk/client-s3');
    const client = new S3Client({
        region: s3.region,
        endpoint: s3.endpoint,
        forcePathStyle: s3.forcePathStyle,
        credentials: s3.credentials,
    });
    return new S3Storage(client, s3.bucket as string);
}

export async function mediaStorage(): Promise<MediaStorage> {
    instance ??= await createStorage();
    return instance;
}

/** Tests swap in a fake. */
export function setMediaStorage(storage: MediaStorage | undefined) {
    instance = storage;
}

/** Absolute URL of a stored object. */
export function mediaUrl(key: string) {
    return `${config.media.publicUrl}/${key}`;
}
