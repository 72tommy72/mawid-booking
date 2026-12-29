import express, { type Router } from 'express';
import { NotFoundError } from '../core/errors';
import { IMMUTABLE_CACHE } from './storage';

/**
 * Serves the local media storage at /media. Every key is written once and never changed, so the
 * files are cacheable forever. Images are embedded by the web and mobile clients from other
 * origins, hence Cross-Origin-Resource-Policy: cross-origin (helmet's default is same-origin).
 * With MEDIA_STORAGE=s3 the bucket or its CDN serves them instead.
 */
export function serveLocalMedia(dir: string): Router {
    const router = express.Router();
    router.use((_req, res, next) => {
        res.locals.route = '/media'; // one metrics label for all files
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        next();
    });
    router.use(
        express.static(dir, {
            index: false,
            dotfiles: 'ignore',
            redirect: false,
            fallthrough: true,
            setHeaders: (res) => res.setHeader('Cache-Control', IMMUTABLE_CACHE),
        }),
    );
    router.use(() => {
        throw new NotFoundError('File');
    });
    return router;
}
