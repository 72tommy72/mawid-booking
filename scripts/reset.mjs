// npm run reset: drop the schema and rebuild it from scratch (migrations + demo data).
import { backend, startDatabase, log, run } from './_shared.mjs';

await startDatabase();

log('Dropping the schema and re-applying every migration (prisma migrate reset)');
run('npx', ['prisma', 'migrate', 'reset', '--force'], backend);

log('Loading the demo data again (reset already runs the seed; this is idempotent)');
run('npm', ['run', 'db:seed'], backend);

log('Database reset. npm run dev when you are ready.');
