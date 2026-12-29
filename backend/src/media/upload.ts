import type { RequestHandler } from 'express';
import multer from 'multer';
import { config } from '../config/env';
import { AppError, BadRequestError } from '../core/errors';

export interface UploadedFile {
    buffer: Buffer;
    size: number;
    /** As declared by the client; informational only (the bytes decide the type). */
    mimetype: string;
    originalname: string;
}

/**
 * Parses a multipart/form-data request with one file in `field`, kept in memory (bounded by
 * MEDIA_MAX_UPLOAD_MB). Runs after authentication, so anonymous callers can't make us buffer
 * uploads. The file is available to the handler as `ctx.file`.
 */
export function singleFileUpload(field: string): RequestHandler {
    const maxBytes = config.media.maxUploadBytes;
    const parse = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: maxBytes, files: 1, fields: 10, parts: 11, fieldSize: 1024 },
    }).single(field);

    return (req, res, next) => {
        if (!req.is('multipart/form-data')) {
            next(
                new AppError(
                    415,
                    'UNSUPPORTED_MEDIA_TYPE',
                    `Send the image as multipart/form-data in a field named "${field}"`,
                ),
            );
            return;
        }
        parse(req, res, (err: unknown) => {
            if (!err) {
                if (!req.file) next(new BadRequestError(`Missing file field "${field}"`, 'FILE_REQUIRED'));
                else next();
                return;
            }
            if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
                next(new AppError(413, 'FILE_TOO_LARGE', `Images can be at most ${maxBytes / 1024 / 1024} MB`));
                return;
            }
            if (err instanceof multer.MulterError) {
                next(new BadRequestError(`Invalid upload: ${err.message} (${err.field ?? field})`, 'INVALID_UPLOAD'));
                return;
            }
            // malformed multipart bodies (busboy errors)
            next(new BadRequestError('Malformed multipart/form-data body', 'INVALID_UPLOAD'));
        });
    };
}

/** The file of an `upload` route (the middleware guarantees it; this narrows the type). */
export function uploaded(file: UploadedFile | undefined): UploadedFile {
    if (!file) throw new BadRequestError('Missing file', 'FILE_REQUIRED');
    return file;
}
