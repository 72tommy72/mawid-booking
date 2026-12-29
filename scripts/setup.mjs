// npm run setup: install both sides, create the .env files, start the database,
// apply the migrations and load the demo data. Safe to run again.
import { backend, frontend, install, ensureEnv, startDatabase, log, run } from './_shared.mjs';

const major = Number(process.versions.node.split('.')[0]);
if (major < 22) {
    console.error(`\n! Node 22 or newer is required, this is ${process.versions.node}`);
    process.exit(1);
}

install(backend);
install(frontend);
ensureEnv(backend);
ensureEnv(frontend);
await startDatabase();

log('Applying the database migrations (prisma migrate deploy)');
run('npx', ['prisma', 'migrate', 'deploy'], backend);

log('Loading the demo data');
run('npm', ['run', 'db:seed'], backend);

log('Ready');
console.log(`
  API      http://localhost:3102
  Web      http://localhost:5202
  Database postgresql://localhost:5502/booking_dev

  Demo accounts, password Password123:
    admin@booking.local          customer1@booking.local
    dr.salma@booking.local       customer2@booking.local
    barber.omar@booking.local    dr.yasmine@booking.local

  Next: npm run dev
`);
