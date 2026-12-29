import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import sharp from 'sharp';
import request from 'supertest';
import app from '../src/app';
import { type AppConfig, config } from '../src/config/env';
import { prisma } from '../src/core/prisma';
import { handlers } from '../src/jobs/handlers';
import { processAvailableJobs } from '../src/jobs/runner';
import { LocalStorage, type MediaStorage, S3Storage, setMediaStorage } from '../src/media/storage';
import { MAX_WAITING_IMAGES, processImage } from '../src/media/images';
import { MAX_SERVICE_IMAGES } from '../src/modules/media/media.service';
import { truncateAll } from './helpers/db';
import { bearer, makeAdmin, makeCustomer, makeProvider, makeService } from './helpers/factories';

beforeEach(() => truncateAll());
afterEach(() => setMediaStorage(undefined));
afterAll(() => prisma.$disconnect());

const api = () => request(app);

// ---- test images --------------------------------------------------------------------------------

function canvas(width: number, height: number) {
    return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 60, b: 40 } } });
}
const jpeg = (width = 800, height = 600) => canvas(width, height).jpeg().toBuffer();
const png = (width = 800, height = 600) => canvas(width, height).png().toBuffer();
/** A phone photo: camera data in EXIF and "rotate 90° clockwise" as the orientation flag. */
const phonePhoto = () =>
    canvas(800, 600)
        .jpeg()
        .withExif({ IFD0: { Artist: 'Jane Doe', Copyright: 'secret-camera-serial' } })
        .withMetadata({ orientation: 6 })
        .toBuffer();

/** A tiny PNG claiming 10000 × 10000 pixels (the shape of a decompression bomb). */
function hugePngHeader() {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(10_000, 0);
    ihdr.writeUInt32BE(10_000, 4);
    ihdr.set([8, 2, 0, 0, 0], 8);
    const chunk = (type: string, data: Buffer) => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length);
        const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(crc32(body));
        return Buffer.concat([len, body, crc]);
    };
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', deflateSync(Buffer.alloc(1000))),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

// ---- helpers ------------------------------------------------------------------------------------

const pathOf = (url: string) => new URL(url).pathname; // http://media.test/media/x → /media/x
const fileOf = (url: string) => join(config.media.dir, pathOf(url).replace(/^\/media\//, ''));

async function fetchImage(url: string) {
    const res = await api()
        .get(pathOf(url))
        .buffer(true)
        .parse((r, cb) => {
            const parts: Buffer[] = [];
            r.on('data', (c: Buffer) => parts.push(c));
            r.on('end', () => cb(null, Buffer.concat(parts)));
        });
    return { res, body: res.body as Buffer };
}

async function runJobs() {
    while ((await processAvailableJobs(handlers, 50)) > 0);
}

const putAvatar = (user: { id: string; role: 'CUSTOMER' | 'PROVIDER' | 'ADMIN' }, file: Buffer, name = 'me.jpg') =>
    api()
        .put('/api/v1/me/avatar')
        .set(...bearer(user))
        .attach('file', file, name);

const addImage = (
    user: { id: string; role: 'CUSTOMER' | 'PROVIDER' | 'ADMIN' },
    serviceId: string,
    file: Buffer,
    name = 'photo.jpg',
) =>
    api()
        .post(`/api/v1/services/${serviceId}/images`)
        .set(...bearer(user))
        .attach('file', file, name);

// ---- avatars ------------------------------------------------------------------------------------

describe('profile pictures', () => {
    it('are cropped to squares, served as immutable WebP, and replaced cleanly', async () => {
        const user = await makeCustomer();
        const res = await putAvatar(user, await jpeg(900, 600));
        expect(res.status).toBe(200);
        const avatar = res.body.data.avatar as { url: string; thumbUrl: string };
        expect(avatar.url).toMatch(new RegExp(`^http://media\\.test/media/avatars/${user.id}/[0-9a-f-]{36}\\.webp$`));
        expect(avatar.thumbUrl).toMatch(/-thumb\.webp$/);

        const { res: file, body } = await fetchImage(avatar.url);
        expect(file.status).toBe(200);
        expect(file.headers['content-type']).toBe('image/webp');
        expect(file.headers['cache-control']).toBe('public, max-age=31536000, immutable');
        expect(file.headers['cross-origin-resource-policy']).toBe('cross-origin');
        expect(await sharp(body).metadata()).toMatchObject({ format: 'webp', width: 512, height: 512 });
        const thumb = await fetchImage(avatar.thumbUrl);
        expect(await sharp(thumb.body).metadata()).toMatchObject({ width: 128, height: 128 });

        const me = await api()
            .get('/api/v1/me')
            .set(...bearer(user));
        expect(me.body.data.avatar).toEqual(avatar);

        // replacing: the new picture is live at once, the old files go with the next job run
        const replaced = await putAvatar(user, await png(300, 300), 'new.png');
        expect(replaced.body.data.avatar.url).not.toBe(avatar.url);
        expect(await prisma.media.count({ where: { ownerId: user.id } })).toBe(1);
        expect(existsSync(fileOf(avatar.url))).toBe(true);
        await runJobs();
        expect(existsSync(fileOf(avatar.url))).toBe(false);
        expect(existsSync(fileOf(avatar.thumbUrl))).toBe(false);
        expect((await api().get(pathOf(avatar.url))).status).toBe(404);

        const newUrl = replaced.body.data.avatar.url as string;
        const removed = await api()
            .delete('/api/v1/me/avatar')
            .set(...bearer(user));
        expect(removed.status).toBe(204);
        await runJobs();
        expect(existsSync(fileOf(newUrl))).toBe(false);
        const after = await api()
            .get('/api/v1/me')
            .set(...bearer(user));
        expect(after.body.data.avatar).toBeNull();
        expect(
            (
                await api()
                    .delete('/api/v1/me/avatar')
                    .set(...bearer(user))
            ).status,
        ).toBe(204);
    });

    it('drops camera metadata and applies the EXIF orientation', async () => {
        const provider = await makeProvider();
        const service = await makeService(provider.id);
        const input = await phonePhoto();
        expect((await sharp(input).metadata()).exif).toBeDefined();

        const res = await addImage(provider, service.id, input);
        expect(res.status).toBe(201);
        expect(res.body.data).toMatchObject({ width: 600, height: 800 }); // stored upright
        const { body } = await fetchImage(res.body.data.url as string);
        const meta = await sharp(body).metadata();
        expect(meta).toMatchObject({ width: 600, height: 800 });
        expect(meta.exif).toBeUndefined();
        expect(meta.orientation).toBeUndefined();
        expect(body.includes(Buffer.from('secret-camera-serial'))).toBe(false);
    });

    it('rejects what is not a usable JPEG, PNG or WebP image', async () => {
        const user = await makeCustomer();
        const code = async (req: request.Test) => {
            const res = await req;
            return [res.status, res.body.error?.code as string];
        };
        expect(
            await code(
                api()
                    .put('/api/v1/me/avatar')
                    .set(...bearer(user))
                    .send({ file: 'x' }),
            ),
        ).toEqual([415, 'UNSUPPORTED_MEDIA_TYPE']);
        expect(
            await code(
                api()
                    .put('/api/v1/me/avatar')
                    .set(...bearer(user))
                    .field('note', 'no file'),
            ),
        ).toEqual([400, 'FILE_REQUIRED']);
        expect(
            await code(
                api()
                    .put('/api/v1/me/avatar')
                    .set(...bearer(user))
                    .attach('picture', await jpeg(), 'me.jpg'),
            ),
        ).toEqual([400, 'INVALID_UPLOAD']);
        // the name and declared type don't matter, the bytes do
        expect(await code(putAvatar(user, Buffer.from('<?php echo "hi"; ?>'), 'me.jpg'))).toEqual([
            415,
            'UNSUPPORTED_IMAGE_TYPE',
        ]);
        expect(await code(putAvatar(user, await canvas(100, 100).gif().toBuffer(), 'me.jpg'))).toEqual([
            415,
            'UNSUPPORTED_IMAGE_TYPE',
        ]);
        expect(await code(putAvatar(user, (await jpeg()).subarray(0, 300)))).toEqual([422, 'INVALID_IMAGE']);
        expect(await code(putAvatar(user, await png(40, 400)))).toEqual([422, 'IMAGE_TOO_SMALL']);
        expect(await code(putAvatar(user, hugePngHeader(), 'bomb.png'))).toEqual([422, 'IMAGE_TOO_LARGE']);
        const tooBig = Buffer.concat([await jpeg(), Buffer.alloc(config.media.maxUploadBytes)]);
        expect(await code(putAvatar(user, tooBig))).toEqual([413, 'FILE_TOO_LARGE']);
        expect(
            await code(
                api()
                    .put('/api/v1/me/avatar')
                    .attach('file', await jpeg(), 'me.jpg'),
            ),
        ).toEqual([401, 'UNAUTHORIZED']);

        // a PNG named .jpg is fine
        expect((await putAvatar(user, await png(), 'actually-a-png.jpg')).status).toBe(200);
        expect(await prisma.media.count()).toBe(1);
    });
});

// ---- service photos ---------------------------------------------------------------------------------

describe('service photos', () => {
    it('owners and admins add, reorder and remove photos; the catalog shows them in order', async () => {
        const provider = await makeProvider({ name: 'Omar' });
        const service = await makeService(provider.id, { name: 'Haircut' });
        const first = await addImage(provider, service.id, await jpeg(2400, 1200));
        expect(first.status).toBe(201);
        expect(first.body.data).toMatchObject({ width: 1600, height: 800 }); // fits in 1600 × 1600
        const thumb = await fetchImage(first.body.data.thumbUrl as string);
        expect(await sharp(thumb.body).metadata()).toMatchObject({ width: 480, height: 360 });

        const admin = await makeAdmin();
        const second = await addImage(admin, service.id, await png(500, 500));
        expect(second.status).toBe(201);
        expect(await prisma.media.findUnique({ where: { id: second.body.data.id as string } })).toMatchObject({
            ownerId: provider.id, // the provider's content, whoever uploaded it
            position: 1,
        });

        const catalog = await api().get('/api/v1/services');
        expect(catalog.body.data[0].images.map((i: { id: string }) => i.id)).toEqual([
            first.body.data.id,
            second.body.data.id,
        ]);

        const reorder = (ids: string[]) =>
            api()
                .put(`/api/v1/services/${service.id}/images/order`)
                .set(...bearer(provider))
                .send({ imageIds: ids });
        const swapped = await reorder([second.body.data.id, first.body.data.id]);
        expect(swapped.status).toBe(200);
        expect(swapped.body.data.map((i: { id: string }) => i.id)).toEqual([second.body.data.id, first.body.data.id]);
        expect((await reorder([second.body.data.id])).body.error.code).toBe('IMAGE_ORDER_MISMATCH');
        expect((await reorder([second.body.data.id, second.body.data.id])).status).toBe(422);

        const removed = await api()
            .delete(`/api/v1/services/${service.id}/images/${second.body.data.id as string}`)
            .set(...bearer(provider));
        expect(removed.status).toBe(204);
        await runJobs();
        expect(existsSync(fileOf(second.body.data.url as string))).toBe(false);
        const detail = await api().get(`/api/v1/services/${service.id}`);
        expect(detail.body.data.images.map((i: { id: string }) => i.id)).toEqual([first.body.data.id]);
        expect(
            (
                await api()
                    .delete(`/api/v1/services/${service.id}/images/${second.body.data.id as string}`)
                    .set(...bearer(provider))
            ).status,
        ).toBe(404);
    });

    it('other providers get 404, customers 403; nothing is stored for them', async () => {
        const owner = await makeProvider();
        const service = await makeService(owner.id);
        const other = await makeProvider();
        const customer = await makeCustomer();
        expect((await addImage(other, service.id, await jpeg())).status).toBe(404);
        expect((await addImage(customer, service.id, await jpeg())).status).toBe(403);
        expect(existsSync(join(config.media.dir, 'services', service.id))).toBe(false);
    });

    it(`allows at most ${MAX_SERVICE_IMAGES} photos, also under concurrent uploads`, async () => {
        const provider = await makeProvider();
        const service = await makeService(provider.id);
        await prisma.media.createMany({
            data: Array.from({ length: MAX_SERVICE_IMAGES - 1 }, (_, i) => ({
                kind: 'SERVICE_IMAGE' as const,
                ownerId: provider.id,
                serviceId: service.id,
                position: i,
                key: `services/${service.id}/seed-${i}.webp`,
                thumbKey: `services/${service.id}/seed-${i}-thumb.webp`,
                width: 100,
                height: 100,
                bytes: 100,
            })),
        });
        const puts: string[] = [];
        const deletes: string[] = [];
        const recording: MediaStorage = {
            put: (key) => {
                puts.push(key);
                return Promise.resolve();
            },
            delete: (keys) => {
                deletes.push(...keys);
                return Promise.resolve();
            },
        };
        setMediaStorage(recording);

        const [a, b] = await Promise.all([
            addImage(provider, service.id, await jpeg()),
            addImage(provider, service.id, await png()),
        ]);
        expect([a.status, b.status].sort()).toEqual([201, 422]);
        expect([a, b].find((r) => r.status === 422)?.body.error.code).toBe('TOO_MANY_IMAGES');
        expect(await prisma.media.count({ where: { serviceId: service.id } })).toBe(MAX_SERVICE_IMAGES);
        // the loser's files were written, then removed again
        expect(puts).toHaveLength(4);
        expect(deletes).toHaveLength(2);
        const winner = await prisma.media.findFirstOrThrow({ where: { serviceId: service.id, position: 7 } });
        expect(deletes).not.toContain(winner.key);

        // a full service is refused before the image is even processed
        puts.length = 0;
        const refused = await addImage(provider, service.id, await jpeg());
        expect(refused.body.error.code).toBe('TOO_MANY_IMAGES');
        expect(puts).toEqual([]);
    });

    it('providers and services carry avatars and photos in the catalog', async () => {
        const provider = await makeProvider();
        await putAvatar(provider, await jpeg());
        const service = await makeService(provider.id);
        await addImage(provider, service.id, await jpeg());

        const listed = await api().get('/api/v1/services');
        expect(listed.body.data[0].provider.avatar).toEqual({
            url: expect.stringMatching(/^http:\/\/media\.test\/media\/avatars\//),
            thumbUrl: expect.stringMatching(/-thumb\.webp$/),
        });
        expect(listed.body.data[0].images).toHaveLength(1);
        const profile = await api().get(`/api/v1/providers/${provider.id}`);
        expect(profile.body.data.avatar).toEqual(listed.body.data[0].provider.avatar);
    });
});

describe('robustness', () => {
    it('a failed write of one variant removes the other and reports the error', async () => {
        const provider = await makeProvider();
        const service = await makeService(provider.id);
        const deleted: string[] = [];
        setMediaStorage({
            put: (key) =>
                key.endsWith('-thumb.webp') ? Promise.reject(new Error('bucket unavailable')) : Promise.resolve(),
            delete: (keys) => {
                deleted.push(...keys);
                return Promise.resolve();
            },
        });
        const res = await addImage(provider, service.id, await jpeg());
        expect(res.status).toBe(500);
        expect(deleted).toHaveLength(2);
        expect(await prisma.media.count()).toBe(0);
    });

    it('bounds the processing queue: beyond it, busy (503) instead of holding more uploads in memory', async () => {
        const input = await jpeg(400, 300);
        const results = await Promise.allSettled(
            Array.from({ length: 2 + MAX_WAITING_IMAGES + 1 }, () => processImage(input, 'avatar')),
        );
        const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        expect(rejected).toHaveLength(1);
        expect(rejected[0]?.reason).toMatchObject({ status: 503, code: 'SERVICE_BUSY' });
    });
});

describe('media configuration', () => {
    const load = (env: Record<string, string>) => {
        const saved = { ...process.env };
        Object.assign(process.env, env);
        try {
            let media!: AppConfig['media'];
            jest.isolateModules(() => {
                media = (require('../src/config/env') as { config: AppConfig }).config.media;
            });
            return media;
        } finally {
            process.env = saved;
        }
    };

    it('local images are served under the public API URL; a bucket needs its own URL', () => {
        expect(load({ MEDIA_PUBLIC_URL: '', PUBLIC_API_URL: 'https://api.example.com/' }).publicUrl).toBe(
            'https://api.example.com/media',
        );
        expect(load({ MEDIA_PUBLIC_URL: 'https://cdn.example.com/img/' }).publicUrl).toBe(
            'https://cdn.example.com/img',
        );
        expect(() =>
            load({
                MEDIA_STORAGE: 's3',
                S3_BUCKET: 'booking-media',
                MEDIA_PUBLIC_URL: '',
                PUBLIC_API_URL: 'https://api.example.com',
            }),
        ).toThrow(/S3_BUCKET and MEDIA_PUBLIC_URL are required/);
        expect(() =>
            load({ NODE_ENV: 'production', PAYMENTS_PROVIDER: 'none', MEDIA_PUBLIC_URL: '', PUBLIC_API_URL: '' }),
        ).toThrow(/PUBLIC_API_URL \(https\) is required in production/);
    });
});

// ---- storage drivers --------------------------------------------------------------------------------

describe('media storage', () => {
    it('the local driver refuses keys that leave its directory and ignores missing files on delete', async () => {
        const storage = new LocalStorage(config.media.dir);
        await expect(storage.put('../outside.webp', Buffer.from('x'), 'image/webp')).rejects.toThrow(/Unsafe/);
        await expect(storage.put('/etc/passwd', Buffer.from('x'), 'image/webp')).rejects.toThrow(/Unsafe/);
        await expect(storage.delete(['services/none/missing.webp'])).resolves.toBeUndefined();
        expect((await api().get('/media/services/none/missing.webp')).status).toBe(404);
        expect((await api().get('/media/../package.json')).status).toBe(404);
    });

    it('the S3 driver writes cacheable objects and deletes in batches of 1000', async () => {
        const sent: { name: string; input: Record<string, unknown> }[] = [];
        let failWith: string | undefined;
        const client = {
            send: (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
                sent.push({ name: cmd.constructor.name, input: cmd.input });
                return Promise.resolve(failWith ? { Errors: [{ Key: 'k', Code: failWith }] } : {});
            },
        };
        const storage = new S3Storage(client as never, 'booking-media');

        await storage.put('avatars/u1/a.webp', Buffer.from('img'), 'image/webp');
        expect(sent[0]).toEqual({
            name: 'PutObjectCommand',
            input: {
                Bucket: 'booking-media',
                Key: 'avatars/u1/a.webp',
                Body: Buffer.from('img'),
                ContentType: 'image/webp',
                CacheControl: 'public, max-age=31536000, immutable',
            },
        });

        sent.length = 0;
        const keys = Array.from({ length: 2500 }, (_, i) => `services/s/${i}.webp`);
        await storage.delete(keys);
        expect(sent.map((c) => (c.input.Delete as { Objects: unknown[] }).Objects.length)).toEqual([1000, 1000, 500]);
        expect(sent[0]?.name).toBe('DeleteObjectsCommand');

        failWith = 'NoSuchKey';
        await expect(storage.delete(['a/b.webp'])).resolves.toBeUndefined();
        failWith = 'AccessDenied';
        await expect(storage.delete(['a/b.webp'])).rejects.toThrow(/AccessDenied/);
        await expect(storage.put('a/../../b.webp', Buffer.from('x'), 'image/webp')).rejects.toThrow(/Unsafe/);
    });
});
