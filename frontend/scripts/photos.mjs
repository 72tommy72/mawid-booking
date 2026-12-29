/**
 * npm run photos
 *
 * Gives the demo accounts of the backend's seed their service pictures. The files are the same
 * ones the app serves from public/images, uploaded through the API like any other upload, so the
 * backend's code is not touched. Safe to run again: a service that already has a picture is skipped.
 * `npm run photos:replace` swaps the pictures that are already there for these.
 *
 * The photos are free-licence stock (see public/images/CREDITS.md).
 * Development only: it signs in with the seed's password.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const local = (path) => fileURLToPath(new URL(path, import.meta.url));
const dotEnv = existsSync(local('../.env')) ? readFileSync(local('../.env'), 'utf8') : '';
const API = `${(process.env.API_URL || dotEnv.match(/^\s*API_URL\s*=\s*["']?([^"'\s#]+)/m)?.[1] || 'http://localhost:3000').replace(/\/$/, '')}/api/v1`;
const PASSWORD = process.env.SEED_PASSWORD || 'Password123';

const REPLACE = process.argv.includes('--replace');

/** The first picture of a service is its cover. */
const ACCOUNTS = [
    {
        email: 'dr.salma@booking.local',
        services: {
            'General consultation': ['consultation-1', 'consultation-2', 'consultation-3'],
            'Follow-up visit': ['follow-up'],
        },
    },
    {
        email: 'dr.yasmine@booking.local',
        services: {
            'Dental cleaning': ['consultation-2', 'consultation-3'],
            'Teeth whitening': ['whitening-1'],
        },
    },
    {
        email: 'barber.omar@booking.local',
        services: {
            Haircut: ['haircut'],
            'Haircut + beard': ['haircut-beard-1', 'haircut-beard-2'],
            'Groom package': ['groom-1', 'barber-2'],
        },
    },
    {
        email: 'nour.beauty@booking.local',
        services: {
            'Blow-dry': ['beauty-1'],
            Manicure: ['beauty-2'],
            'Bridal make-up': ['bridal-makeup-1', 'beauty-2'],
        },
    },
    {
        email: 'hany.fitness@booking.local',
        services: {
            'Personal training session': ['fitness-1', 'fitness-2'],
            'Fitness assessment': ['fitness-3'],
        },
    },
    {
        email: 'mostafa.photo@booking.local',
        services: {
            'Portrait session': ['photo-1', 'photo-2'],
            'Product shoot': ['photo-3'],
        },
    },
    {
        email: 'dr.tarek@booking.local',
        services: {
            'Dermatology consultation': ['consultation-3'],
            'Skin follow-up': ['skin-follow-up-1'],
        },
    },
];

async function call(path, { token, method = 'GET', json, form } = {}) {
    let response;
    try {
        response = await fetch(API + path, {
            method,
            headers: { ...(token && { authorization: `Bearer ${token}` }), ...(json && { 'content-type': 'application/json' }) },
            body: json ? JSON.stringify(json) : form,
        });
    } catch {
        throw Object.assign(new Error(`Cannot reach the API at ${API}. Is the backend running (npm run dev)?`), { fatal: true });
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error?.message ?? `${method} ${path} answered ${response.status}`);
    return body.data;
}

/** The type the file's first bytes say it is (the API accepts these three). */
function typeOf(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return ['image/jpeg', 'jpg'];
    if (bytes.subarray(1, 4).toString() === 'PNG') return ['image/png', 'png'];
    if (bytes.subarray(8, 12).toString() === 'WEBP') return ['image/webp', 'webp'];
    return null;
}

/** The picture file, if it is one the API accepts. */
function picture(name) {
    const file = local(`../public/images/${name}.jpg`);
    if (!existsSync(file)) return null;
    const bytes = readFileSync(file);
    return typeOf(bytes) && bytes.length <= 5 * 1024 * 1024 ? bytes : null;
}

let added = 0;
let skipped = 0;
let failed = 0;

async function upload(path, method, name, token) {
    const bytes = picture(name);
    if (!bytes) {
        console.log(`    - ${name}: no usable file in public/images, skipped`);
        skipped += 1;
        return false;
    }
    const [type, extension] = typeOf(bytes);
    const form = new FormData();
    form.append('file', new Blob([bytes], { type }), `${name}.${extension}`);
    await call(path, { method, token, form });
    console.log(`    + ${name}`);
    return true;
}

/** One failure is reported and the rest carries on; an unreachable API stops everything. */
async function attempt(what, work) {
    try {
        await work();
    } catch (e) {
        if (e.fatal) throw e;
        failed += 1;
        console.error(`    ! ${what}: ${e.message}`);
    }
}

try {
    for (const account of ACCOUNTS) {
        console.log(`\n${account.email}`);
        await attempt('sign-in', async () => {
            const session = await call('/auth/login', { method: 'POST', json: { email: account.email, password: PASSWORD } });
            if (!session.accessToken) throw new Error('this account asks for a second sign-in step: add its photos from the app');
            const { accessToken: token, user } = session;

            const services = await call(`/services?providerId=${user.id}&limit=50`);
            for (const [title, names] of Object.entries(account.services)) {
                const service = services.find((s) => s.name === title);
                if (!service) console.log(`    ${title}: no such active service, skipped`);
                else if (service.images.length && !REPLACE) console.log(`    ${title}: already has photos`);
                else {
                    console.log(`  ${title}`);
                    for (const image of service.images) {
                        await attempt('old photo', () => call(`/services/${service.id}/images/${image.id}`, { method: 'DELETE', token }));
                    }
                    for (const name of names) {
                        await attempt(name, async () => {
                            if (await upload(`/services/${service.id}/images`, 'POST', name, token)) added += 1;
                        });
                    }
                }
            }
        });
    }
    console.log(`\nDone: ${added} photos added${skipped ? `, ${skipped} skipped` : ''}${failed ? `, ${failed} problems (see above)` : ''}. Reload the app.`);
    if (failed) process.exitCode = 1;
} catch (e) {
    console.error(`\n${e.message}`);
    process.exitCode = 1;
}
