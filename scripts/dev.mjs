/** Runs the API, the worker and the web app together. Ctrl+C stops all of them. */
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import { startDatabase, log, PORTS } from './_shared.mjs';

const dir = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

await startDatabase();
log(`API on http://localhost:${PORTS.api}, web on http://localhost:${PORTS.web}`);
const windows = process.platform === 'win32';
const services = [
    ['api', 'backend', 'npm run dev'],
    ['worker', 'backend', 'npm run dev:worker'],
    ['web', 'frontend', 'npm run dev'],
];
let stopping = false;

const children = services.map(([name, folder, command]) => {
    // outside Windows each service gets its own process group, so its sub-processes stop with it
    const child = spawn(command, { cwd: dir(folder), shell: true, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [child.stdout, child.stderr]) {
        createInterface({ input: stream }).on('line', (line) => console.log(`[${name}] ${line}`));
    }
    child.on('exit', (code) => {
        if (stopping) return;
        console.error(`[${name}] stopped (exit code ${code}): stopping the others`);
        stop(code || 1);
    });
    return child;
});

function stop(code) {
    if (stopping) return;
    stopping = true;
    process.exitCode = code;
    for (const child of children) {
        if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        else {
            try {
                process.kill(-child.pid, 'SIGTERM');
            } catch {
                // already gone
            }
        }
    }
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
