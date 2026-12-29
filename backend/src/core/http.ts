import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { Role } from '../generated/prisma/enums';
import { authenticate, requireRole } from './auth';
import { ValidationError } from './errors';
import { ErrorResponseSchema, registry } from './openapi';
import { readIdempotencyKey, requestFingerprint, withIdempotency, type StoredResponse } from './idempotency';
import { Page, PageMetaSchema } from './pagination';
import { singleFileUpload, type UploadedFile } from '../media/upload';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type AnyObject = z.ZodObject<z.ZodRawShape>;
export type AuthMode = 'none' | 'optional' | 'required';

export interface RequestSchemas {
    body?: z.ZodType;
    params?: AnyObject;
    query?: AnyObject;
}
type Out<T> = T extends z.ZodType ? z.output<T> : undefined;
type UserFor<A extends AuthMode> = A extends 'required' ? Express.AuthUser : Express.AuthUser | undefined;

export interface RouteContext<S extends RequestSchemas, A extends AuthMode> {
    body: Out<S['body']>;
    params: Out<S['params']>;
    query: Out<S['query']>;
    user: UserFor<A>;
    /** The uploaded file of an `upload` route (always present there; the middleware rejects requests without one). */
    file?: UploadedFile;
    req: Request;
    res: Response;
}

export interface RouteSpec<S extends RequestSchemas, A extends AuthMode> {
    summary: string;
    description?: string;
    tags?: string[];
    auth?: A;
    roles?: Role[];
    request?: S;
    /** Success status. 204 sends no body. */
    status?: 200 | 201 | 202 | 204;
    /** Schema of `data` in the success body (documentation only). */
    response?: z.ZodType;
    /** `data` is an array and the body includes pagination `meta`. */
    paginated?: boolean;
    /** Extra documented error statuses, e.g. [409, 422]. */
    errors?: number[];
    /** Runs before authentication/validation (rate limiters, raw body parsers…). */
    middleware?: RequestHandler[];
    /**
     * Cache-Control for anonymous GETs (e.g. 'public, max-age=60'). Default: 'no-cache' (revalidate
     * with the ETag). Personalized responses are always 'private, no-store'; writes 'no-store'.
     */
    cache?: string;
    /** For 201 responses: path of the created resource, sent as the Location header. */
    location?: (data: never) => string;
    /**
     * Accepts an `Idempotency-Key` header: a retried request with the same key returns the first
     * outcome instead of running again (see core/idempotency.ts). Requires authentication.
     */
    idempotent?: boolean;
    /** multipart/form-data with one file in this field (see media/upload.ts); runs after authentication. */
    upload?: { field: string; description: string };
    handler: (ctx: RouteContext<S, A>) => Promise<unknown>;
}

const ERROR_DESCRIPTIONS: Record<number, string> = {
    400: 'Validation error',
    401: 'Missing or invalid access token',
    403: 'Not allowed',
    404: 'Not found',
    409: 'Conflict with current state',
    413: 'File too large',
    415: 'Unsupported media type',
    422: 'Business rule violation',
    429: 'Too many requests',
};

function parseRequest(schemas: RequestSchemas | undefined, req: Request) {
    const out: Record<string, unknown> = { body: undefined, params: undefined, query: undefined };
    const issues: { location: string; path: string; message: string }[] = [];
    for (const location of ['params', 'query', 'body'] as const) {
        const schema = schemas?.[location];
        if (!schema) continue;
        const raw: unknown = location === 'body' ? ((req.body as unknown) ?? {}) : req[location];
        const result = schema.safeParse(raw);
        if (result.success) out[location] = result.data;
        else
            for (const issue of result.error.issues)
                issues.push({ location, path: issue.path.join('.'), message: issue.message });
    }
    if (issues.length) throw new ValidationError(issues);
    return out;
}

function toOpenApiPath(path: string) {
    return path.replace(/:(\w+)/g, '{$1}').replace(/\/$/, '') || '/';
}

/**
 * Creates a module router whose routes validate input with zod, run the handler,
 * wrap the result as `{ data, meta? }`, and register themselves in the OpenAPI registry.
 */
export function createRouter(basePath: string, defaultTags: string[]) {
    const router = Router();

    function add<S extends RequestSchemas, A extends AuthMode = 'none'>(
        method: Method,
        path: string,
        spec: RouteSpec<S, A>,
    ) {
        const auth: AuthMode = spec.auth ?? 'none';
        const routeTemplate = (basePath + path).replace(/\/$/, '') || '/';
        const handlers: RequestHandler[] = [
            // the declared template labels metrics (bounded cardinality, unlike the raw URL)
            (_req, res, next) => {
                res.locals.route = routeTemplate;
                next();
            },
            ...(spec.middleware ?? []),
        ];
        if (auth !== 'none' || spec.roles) {
            handlers.push(authenticate(auth === 'optional' ? 'optional' : 'required'));
            if (spec.roles?.length) handlers.push(requireRole(...spec.roles));
        }
        if (spec.upload) handlers.push(singleFileUpload(spec.upload.field));
        const status = spec.status ?? 200;
        /** Runs the handler and shapes the response; nothing is written to `res` here. */
        const execute = async (req: Request, res: Response): Promise<StoredResponse> => {
            const input = parseRequest(spec.request, req);
            const result = await spec.handler({ ...input, user: req.user, file: req.file, req, res } as RouteContext<
                S,
                A
            >);
            if (status === 204) return { status: 204, body: undefined };
            const location = spec.location && result ? (spec.location as (d: unknown) => string)(result) : undefined;
            if (result instanceof Page) {
                const page = result as Page<unknown>;
                return { status, body: { data: page.items, meta: page.meta }, location };
            }
            return { status, body: { data: result ?? null }, location };
        };
        handlers.push(async (req, res) => {
            res.setHeader(
                'Cache-Control',
                req.user ? 'private, no-store' : method === 'get' ? (spec.cache ?? 'no-cache') : 'no-store',
            );
            const key = spec.idempotent ? readIdempotencyKey(req) : undefined;
            let response: StoredResponse;
            if (key && req.user) {
                const outcome = await withIdempotency(req.user.id, key, requestFingerprint(req), () =>
                    execute(req, res),
                );
                response = outcome.response;
                if (outcome.replayed) res.setHeader('Idempotent-Replayed', 'true');
            } else {
                response = await execute(req, res);
            }
            if (res.headersSent) return;
            if (response.location) res.location(response.location);
            if (response.status === 204) res.status(204).end();
            else res.status(response.status).json(response.body);
        });
        router[method](path, ...handlers);

        const errorStatuses = new Set<number>(spec.errors ?? []);
        if (spec.request) errorStatuses.add(400);
        if (auth !== 'none') errorStatuses.add(401);
        if (spec.roles?.length) errorStatuses.add(403);
        if (spec.request?.params) errorStatuses.add(404);
        if (spec.upload) [400, 413, 415, 422].forEach((s) => errorStatuses.add(s));

        const dataSchema = spec.response ?? z.unknown();
        const successSchema = spec.paginated
            ? z.object({ data: z.array(dataSchema), meta: PageMetaSchema })
            : z.object({ data: dataSchema });

        registry.registerPath({
            method,
            path: toOpenApiPath(basePath + path),
            summary: spec.summary,
            description: spec.description,
            tags: spec.tags ?? defaultTags,
            security:
                auth === 'required' ? [{ bearerAuth: [] }] : auth === 'optional' ? [{}, { bearerAuth: [] }] : undefined,
            request: {
                params: spec.request?.params,
                query: spec.request?.query,
                headers: spec.idempotent
                    ? z.object({
                          'idempotency-key': z.string().optional().meta({
                              description:
                                  'Optional. A unique value per logical request (e.g. a UUID); a retry with the same key returns the first outcome.',
                          }),
                      })
                    : undefined,
                body: spec.upload
                    ? {
                          required: true,
                          content: {
                              'multipart/form-data': {
                                  schema: z.object({
                                      [spec.upload.field]: z
                                          .string()
                                          .meta({ format: 'binary', description: spec.upload.description }),
                                  }),
                              },
                          },
                      }
                    : spec.request?.body
                      ? { content: { 'application/json': { schema: spec.request.body } } }
                      : undefined,
            },
            responses: {
                [status]:
                    status === 204
                        ? { description: 'No content' }
                        : { description: 'Success', content: { 'application/json': { schema: successSchema } } },
                ...Object.fromEntries(
                    [...errorStatuses].sort().map((s) => [
                        s,
                        {
                            description: ERROR_DESCRIPTIONS[s] ?? 'Error',
                            content: { 'application/json': { schema: ErrorResponseSchema } },
                        },
                    ]),
                ),
            },
        });
    }

    return {
        router,
        get: <S extends RequestSchemas, A extends AuthMode = 'none'>(p: string, s: RouteSpec<S, A>) => add('get', p, s),
        post: <S extends RequestSchemas, A extends AuthMode = 'none'>(p: string, s: RouteSpec<S, A>) =>
            add('post', p, s),
        put: <S extends RequestSchemas, A extends AuthMode = 'none'>(p: string, s: RouteSpec<S, A>) => add('put', p, s),
        patch: <S extends RequestSchemas, A extends AuthMode = 'none'>(p: string, s: RouteSpec<S, A>) =>
            add('patch', p, s),
        delete: <S extends RequestSchemas, A extends AuthMode = 'none'>(p: string, s: RouteSpec<S, A>) =>
            add('delete', p, s),
    };
}
