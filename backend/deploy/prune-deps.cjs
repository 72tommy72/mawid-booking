// Dockerfile prod-deps stage, after `npm ci --omit=dev --omit=peer`: removes optional packages.
//
// `npm ci --omit=optional` would do this, but it would also drop sharp's native image library,
// which ships as optional per-platform packages (@img/sharp-<os>-<cpu>). So optional packages are
// removed here instead, keeping the sharp build that matches this platform. What goes: the Prisma
// CLI, Studio and TypeScript (optional peers of @prisma/client) and sharp builds for other systems.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const root = process.cwd();
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const libc = process.report.getReport().header.glibcVersionRuntime ? 'glibc' : 'musl';

/** npm's os/cpu/libc fields: a list of allowed values, or of "!value" exclusions. */
function allows(list, value) {
    if (list.includes(value)) return true;
    return list.every((v) => v.startsWith('!')) && !list.includes(`!${value}`);
}

/**
 * A native sharp build for exactly this system. The lockfile does not record `libc`, so the
 * installed package.json decides; the WebAssembly fallback (no platform fields) is not needed.
 */
function isSharpForThisPlatform(dir) {
    if (!dir.startsWith('node_modules/@img/')) return false;
    const manifest = path.join(root, dir, 'package.json');
    if (!fs.existsSync(manifest)) return false;
    const { os, cpu, libc: libcs } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    if (!os || !cpu) return false;
    return allows(os, process.platform) && allows(cpu, process.arch) && (!libcs || allows(libcs, libc));
}

let removed = 0;
for (const [dir, pkg] of Object.entries(lock.packages)) {
    if (!dir || !(pkg.optional || pkg.devOptional)) continue;
    if (isSharpForThisPlatform(dir)) continue;
    const full = path.join(root, dir);
    if (fs.existsSync(full)) {
        fs.rmSync(full, { recursive: true, force: true });
        removed++;
    }
}

// command links whose package is gone
const bin = path.join(root, 'node_modules/.bin');
if (fs.existsSync(bin)) {
    for (const name of fs.readdirSync(bin)) if (!fs.existsSync(path.join(bin, name))) fs.rmSync(path.join(bin, name));
}

require(path.join(root, 'node_modules/sharp')); // fails the build if the platform build was removed
process.stdout.write(
    `prune-deps: removed ${removed} optional packages (kept sharp for ${process.platform}-${process.arch}-${libc})\n`,
);
