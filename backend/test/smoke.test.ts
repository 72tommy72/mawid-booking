import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/core/prisma';
import { truncateAll } from './helpers/db';

beforeEach(() => truncateAll());
afterAll(() => prisma.$disconnect());

describe('smoke', () => {
    it('serves the API docs and the generated OpenAPI document', async () => {
        expect((await request(app).get('/api-docs/')).status).toBe(200);
        const spec = await request(app).get('/api-docs.json');
        expect(spec.status).toBe(200);
        expect(spec.body.openapi).toBe('3.0.3');
        expect(spec.body.paths['/api/v1/auth/login']).toBeDefined();
    });

    it('registers a user without leaking secrets (F-06)', async () => {
        const res = await request(app)
            .post('/api/v1/auth/register')
            .send({ name: 'Mohamed', email: 'mohamed@example.com', password: 'a long password' });
        expect(res.status).toBe(202);
        expect(JSON.stringify(res.body)).not.toMatch(/password|activation|token/i);
    });
});
