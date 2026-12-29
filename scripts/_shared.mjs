// Shared helpers for setup / dev / reset. No dependencies: plain Node.
import { spawnSync } from 'node:child_process';
import { existsSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createConnection } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = dirname(dirname(fileURLToPath(import.meta.url)));
export const backend = join(root, 'backend');
export const frontend = join(root, 'frontend');

export const PORTS = { web: 5202, api: 3102, db: 5502 };
export const DEMO = { email: 'customer1@booking.local', password: 'Password123' };

export const log = (text) => console.log(`\n> ${text}`);
export const die = (text) => { console.error(`\n! ${text}`); process.exit(1); };

export function run(command, args, cwd, extraEnv = {}) {
    const result = spawnSync(command, args, {
        cwd,
        stdio: 'inherit',
        shell: process.platform === 'win32',
        env: { ...process.env, ...extraEnv },
    });
    if (result.status !== 0) die(`${command} ${args.join(' ')} failed in ${cwd}`);
}

export function install(folder) {
    const hasLock = existsSync(join(folder, 'package-lock.json'));
    log(`Installing ${folder === backend ? 'backend' : 'frontend'} (${hasLock ? 'npm ci' : 'npm install'})`);
    run('npm', hasLock ? ['ci', '--no-audit', '--no-fund'] : ['install', '--no-audit', '--no-fund'], folder);
}

/**
 * Creates the .env files once. The backend one gets a random JWT secret,
 * because the example ships an empty one.
 */
export function ensureEnv(folder) {
    const name = folder === backend ? 'backend' : 'frontend';
    const example = join(folder, '.env.example');
    const target = join(folder, '.env');
    if (existsSync(target)) {
        log(`Keeping existing ${name}/.env`);
        return;
    }
    if (!existsSync(example)) die(`Missing ${example}`);
    let text = readFileSync(example, 'utf8');
    if (folder === backend) {
        text = text.replace(/^JWT_ACCESS_SECRET=.*$/m, `JWT_ACCESS_SECRET=${randomBytes(48).toString('hex')}`);
    }
    writeFileSync(target, text);
    log(`Created ${name}/.env from .env.example`);
}

export function hasDocker() {
    const result = spawnSync('docker', ['--version'], { stdio: 'ignore', shell: process.platform === 'win32' });
    return result.status === 0;
}

const canConnect = (port) => new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.setTimeout(1500);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => resolve(false));
});

/** Starts the database container and waits until the port answers. */
export async function startDatabase() {
    if (await canConnect(PORTS.db)) {
        log(`Database already running on port ${PORTS.db}`);
        return;
    }
    if (!hasDocker()) {
        die(`No database on port ${PORTS.db} and Docker is not available.\n  Start Docker Desktop, or point DATABASE_URL in backend/.env at a PostgreSQL you run yourself.`);
    }
    log(`Starting the database (docker compose up -d --wait db), port ${PORTS.db}`);
    run('docker', ['compose', 'up', '-d', '--wait', 'db'], backend);
    for (let attempt = 0; attempt < 30; attempt += 1) {
        if (await canConnect(PORTS.db)) return;
        await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    die(`The database container started but port ${PORTS.db} never answered.`);
}
