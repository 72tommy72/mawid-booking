import sharp from 'sharp';
import { AppError, UnprocessableError } from '../core/errors';

// libvips caches decoded images for reuse; uploads are one-off, so the cache only costs memory
sharp.cache(false);

export type ImageFormat = 'jpeg' | 'png' | 'webp';

/** Recognises the accepted formats by their leading bytes, before any decoder sees the file. */
export function sniffImageFormat(buf: Buffer): ImageFormat | null {
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
    if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
        return 'png';
    if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP')
        return 'webp';
    return null;
}

interface Variant {
    width: number;
    height: number;
    /** cover: crop to exactly width × height; inside: fit within, keeping the aspect ratio. */
    fit: 'cover' | 'inside';
    quality: number;
}

export const IMAGE_PRESETS = {
    avatar: {
        full: { width: 512, height: 512, fit: 'cover', quality: 82 },
        thumb: { width: 128, height: 128, fit: 'cover', quality: 80 },
    },
    service: {
        full: { width: 1600, height: 1600, fit: 'inside', quality: 82 },
        thumb: { width: 480, height: 360, fit: 'cover', quality: 80 },
    },
} as const satisfies Record<string, { full: Variant; thumb: Variant }>;

export type ImagePreset = keyof typeof IMAGE_PRESETS;

/** Smallest accepted side; decompression bombs are stopped by the pixel limit. */
export const MIN_IMAGE_SIDE = 64;
const MAX_INPUT_PIXELS = 40_000_000; // e.g. 8000 × 5000

export interface ProcessedVariant {
    buffer: Buffer;
    width: number;
    height: number;
}

// a few images at a time: each decode can take tens of MB of memory, and every waiting request
// holds its upload in memory, so the queue is bounded too (beyond it: 503, retry shortly)
const MAX_CONCURRENT = 2;
export const MAX_WAITING_IMAGES = 8;
let running = 0;
const waiting: (() => void)[] = [];
async function withSlot<T>(work: () => Promise<T>): Promise<T> {
    if (running < MAX_CONCURRENT) running++;
    else if (waiting.length >= MAX_WAITING_IMAGES) {
        throw new AppError(503, 'SERVICE_BUSY', 'Too many images are being processed right now, please retry shortly');
    } else await new Promise<void>((r) => waiting.push(r)); // the releasing call hands its slot over
    try {
        return await work();
    } finally {
        const next = waiting.shift();
        if (next) next();
        else running--;
    }
}

const unsupported = () => new AppError(415, 'UNSUPPORTED_IMAGE_TYPE', 'Upload a JPEG, PNG or WebP image');

const unreadable = () => new UnprocessableError('The file could not be read as an image', 'INVALID_IMAGE');

async function render(input: Buffer, v: Variant): Promise<ProcessedVariant> {
    const { data, info } = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
        .rotate() // apply the EXIF orientation; the output carries no metadata (no GPS, no camera data)
        .resize({ width: v.width, height: v.height, fit: v.fit, withoutEnlargement: true })
        .webp({ quality: v.quality })
        .toBuffer({ resolveWithObject: true });
    return { buffer: data, width: info.width, height: info.height };
}

/**
 * Validates an uploaded image and renders its WebP variants. The declared content type and the
 * file name are ignored: only the bytes decide.
 */
export async function processImage(input: Buffer, preset: ImagePreset) {
    const sniffed = sniffImageFormat(input);
    if (!sniffed) throw unsupported();
    return withSlot(async () => {
        // the header only: dimensions are checked before anything is decoded
        const meta = await sharp(input, { limitInputPixels: false })
            .metadata()
            .catch(() => {
                throw unreadable();
            });
        if (meta.format !== sniffed) throw unsupported();
        const { width: w, height: h } = meta;
        if (!w || !h) throw unreadable();
        if (w * h > MAX_INPUT_PIXELS) {
            throw new UnprocessableError('The image is too large (at most 40 megapixels)', 'IMAGE_TOO_LARGE');
        }
        if (Math.min(w, h) < MIN_IMAGE_SIDE) {
            throw new UnprocessableError(
                `The image is too small (at least ${MIN_IMAGE_SIDE} × ${MIN_IMAGE_SIDE} pixels)`,
                'IMAGE_TOO_SMALL',
            );
        }
        const variants = IMAGE_PRESETS[preset];
        try {
            const full = await render(input, variants.full);
            const thumb = await render(input, variants.thumb);
            return { full, thumb };
        } catch {
            throw unreadable();
        }
    });
}
