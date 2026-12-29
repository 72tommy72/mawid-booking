/**
 * Writes the API description files from the running code (no server needed):
 *   docs/api/openapi.json                      the OpenAPI 3 document served at /api-docs.json
 *   docs/api/booking-api.postman_collection.json  a Postman / Bruno / Insomnia collection
 *
 *   npm run docs:api
 *
 * The collection uses two variables: {{baseUrl}} (default http://localhost:3000) and
 * {{bearerToken}} — paste the accessToken from "Sign in" into it.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

process.env.NODE_ENV ??= 'development';
process.env.DATABASE_URL ??= 'postgresql://unused:unused@localhost:5432/unused';
process.env.JWT_ACCESS_SECRET ??= 'only-used-to-load-the-routes-0123456789';
process.env.LOG_LEVEL = 'silent';

type Converted = { result: boolean; reason?: string; output: { data: Record<string, unknown> }[] };

async function main() {
    // imported after the environment is set: loading the app registers every route in the spec
    await import('../src/app');
    const { buildOpenApiDocument } = await import('../src/core/openapi');
    const converter = (await import('openapi-to-postmanv2')) as unknown as {
        convert: (
            input: { type: 'json'; data: unknown },
            options: Record<string, unknown>,
            cb: (err: unknown, res: Converted) => void,
        ) => void;
    };

    const spec = buildOpenApiDocument();
    const outDir = join(__dirname, '..', 'docs', 'api');
    writeFileSync(join(outDir, 'openapi.json'), `${JSON.stringify(spec, null, 2)}\n`);

    const converted = await new Promise<Converted>((resolve, reject) =>
        converter.convert(
            { type: 'json', data: spec },
            { folderStrategy: 'Tags', requestParametersResolution: 'Example', includeAuthInfoInExample: true },
            (err, res) => (err ? reject(err instanceof Error ? err : new Error('conversion failed')) : resolve(res)),
        ),
    );
    if (!converted.result) throw new Error(`Conversion failed: ${converted.reason ?? 'unknown'}`);
    const collection = converted.output[0].data;
    collection.variable = [
        { key: 'baseUrl', value: 'http://localhost:3000', type: 'string' },
        { key: 'bearerToken', value: '', type: 'string' },
    ];
    writeFileSync(join(outDir, 'booking-api.postman_collection.json'), `${JSON.stringify(collection, null, 2)}\n`);
    process.stdout.write('wrote docs/api/openapi.json and docs/api/booking-api.postman_collection.json\n');
    process.exit(0);
}

main().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : 'export failed'}\n`);
    process.exit(1);
});
