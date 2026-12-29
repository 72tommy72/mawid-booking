/**
 * P11-2 — the published OpenAPI document is valid, complete, and every operation it documents exists.
 */
import SwaggerParser from '@apidevtools/swagger-parser';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';

afterAll(() => prisma.$disconnect());

type Operation = {
    summary?: string;
    tags?: string[];
    responses: Record<string, unknown>;
    parameters?: { name: string; in: string }[];
};
type Spec = { paths: Record<string, Record<string, Operation>>; tags: { name: string }[] };

const spec = async () => (await request(app).get('/api-docs.json')).body as Spec;
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

function operations(s: Spec) {
    return Object.entries(s.paths).flatMap(([path, item]) =>
        METHODS.filter((m) => item[m]).map((method) => ({ path, method, op: item[method] })),
    );
}

describe('OpenAPI document (P11-2)', () => {
    it('is a valid OpenAPI 3 document', async () => {
        const doc = await spec();
        // validate() dereferences in place; give it a copy
        await expect(SwaggerParser.validate(structuredClone(doc) as never)).resolves.toBeDefined();
    });

    it('every operation has a summary, a known tag and a success response', async () => {
        const doc = await spec();
        const known = new Set(doc.tags.map((t) => t.name));
        const ops = operations(doc);
        expect(ops.length).toBeGreaterThan(60);
        for (const { path, method, op } of ops) {
            const where = `${method.toUpperCase()} ${path}`;
            expect({ where, summary: Boolean(op.summary) }).toEqual({ where, summary: true });
            for (const tag of op.tags ?? [])
                expect({ where, tag, known: known.has(tag) }).toEqual({ where, tag, known: true });
            expect({ where, success: Object.keys(op.responses).some((c) => c.startsWith('2')) }).toEqual({
                where,
                success: true,
            });
        }
    });

    it('the committed docs/api/openapi.json matches the code (run `npm run docs:api` after API changes)', async () => {
        const committed: unknown = JSON.parse(
            readFileSync(join(__dirname, '..', 'docs', 'api', 'openapi.json'), 'utf8'),
        );
        expect(committed).toEqual(await spec());
    });

    it('every documented operation is actually routed (the spec cannot describe a route that does not exist)', async () => {
        const doc = await spec();
        const id = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
        for (const { path, method } of operations(doc)) {
            const url = path.replace(/\{[^}]+\}/g, (m) => (m === '{provider}' ? 'stripe' : id));
            const res = await request(app)[method](url).send({});
            const where = `${method.toUpperCase()} ${path}`;
            expect({ where, code: res.body?.error?.code }).not.toEqual({ where, code: 'ROUTE_NOT_FOUND' });
        }
    });
});
