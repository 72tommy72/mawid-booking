/**
 * A small QR code encoder (ISO/IEC 18004), for the authenticator setup link only, so the secret never
 * leaves the browser: byte mode, error correction level M, versions 1–10 (up to 213 bytes).
 */
// per version: error correction codewords per block, then the data length of each block
const BLOCKS = [
    [10, [16]], [16, [28]], [26, [44]], [18, [32, 32]], [24, [43, 43]], [16, [27, 27, 27, 27]], [18, [31, 31, 31, 31]],
    [22, [38, 38, 39, 39]], [22, [36, 36, 36, 37, 37]], [26, [43, 43, 43, 43, 44]],
];
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
    EXP[i] = EXP[i + 255] = x;
    LOG[x] = i;
    x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/** The Reed–Solomon remainder of one block. */
function correction(data, length) {
    let divisor = [1];
    for (let i = 0; i < length; i++) divisor = [...divisor, 0].map((c, j) => c ^ (j ? mul(divisor[j - 1], EXP[i]) : 0));
    const rest = new Array(length).fill(0);
    for (const byte of data) {
        const factor = byte ^ rest.shift();
        rest.push(0);
        for (let i = 0; i < length; i++) rest[i] ^= mul(divisor[i + 1], factor);
    }
    return rest;
}

function codewords(bytes, version) {
    const [ecLength, sizes] = BLOCKS[version - 1];
    const capacity = sizes.reduce((a, b) => a + b, 0);
    const bits = [];
    const push = (value, length) => {
        for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
    };
    push(4, 4);
    push(bytes.length, version < 10 ? 8 : 16);
    bytes.forEach((b) => push(b, 8));
    push(0, Math.min(4, capacity * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((n, bit) => (n << 1) | bit, 0));
    for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);
    let at = 0;
    const blocks = sizes.map((size) => data.slice(at, (at += size)));
    const checks = blocks.map((block) => correction(block, ecLength));
    const out = [];
    for (let i = 0; i < Math.max(...sizes); i++) blocks.forEach((block) => i < block.length && out.push(block[i]));
    for (let i = 0; i < ecLength; i++) checks.forEach((check) => out.push(check[i]));
    return out;
}

const bch = (value, generator, length) => {
    let rest = value;
    for (let i = 0; i < length; i++) rest = (rest << 1) ^ ((rest >>> (length - 1)) * generator);
    return (value << length) | rest;
};

const MASKS = [
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function draw(words, version, mask) {
    const size = 17 + 4 * version;
    const dark = Array.from({ length: size }, () => new Array(size).fill(false));
    const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, on) => {
        if (x < 0 || y < 0 || x >= size || y >= size) return;
        dark[y][x] = Boolean(on);
        fixed[y][x] = true;
    };
    for (let i = 0; i < size; i++) {
        set(6, i, i % 2 === 0);
        set(i, 6, i % 2 === 0);
    }
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
        for (let dy = -4; dy <= 4; dy++) {
            for (let dx = -4; dx <= 4; dx++) {
                const ring = Math.max(Math.abs(dx), Math.abs(dy));
                set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
            }
        }
    }
    const centres = ALIGN[version - 1];
    const last = centres.length - 1;
    centres.forEach((cx, i) =>
        centres.forEach((cy, j) => {
            if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
            for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }),
    );
    // format information, twice (level M is 00)
    const format = bch(mask, 0x537, 10) ^ 0x5412;
    const bit = (i) => (format >>> i) & 1;
    for (let i = 0; i < 6; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
    if (version >= 7) {
        const info = bch(version, 0x1f25, 12);
        for (let i = 0; i < 18; i++) {
            const a = size - 11 + (i % 3);
            const b = Math.floor(i / 3);
            set(a, b, (info >>> i) & 1);
            set(b, a, (info >>> i) & 1);
        }
    }
    // the data, in two-column strips from the right, alternately upwards and downwards
    let n = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let v = 0; v < size; v++) {
            const y = (right + 1) & 2 ? v : size - 1 - v;
            for (const x of [right, right - 1]) {
                if (fixed[y][x]) continue;
                const on = n < words.length * 8 && (words[n >>> 3] >>> (7 - (n & 7))) & 1;
                n++;
                dark[y][x] = Boolean(on) !== MASKS[mask](x, y);
            }
        }
    }
    return dark;
}

/** How hard a pattern is to scan: long runs, solid squares, finder look-alikes and imbalance. */
function penalty(grid) {
    const size = grid.length;
    let score = 0;
    let total = 0;
    const lines = [...grid, ...grid.map((_, x) => grid.map((row) => row[x]))];
    for (const line of lines) {
        const text = line.map(Number).join('');
        for (const run of text.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
        score += 40 * (text.match(/(?=00001011101|10111010000)/g)?.length ?? 0);
    }
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            total += Number(grid[y][x]);
            if (x && y && grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x - 1]) score += 3;
        }
    }
    return score + 10 * Math.floor(Math.abs((total * 20) / (size * size) - 10));
}

/** The modules of `text` as rows of booleans, or null when it is too long. */
export function qrMatrix(text) {
    const bytes = [...new TextEncoder().encode(text)];
    const version = BLOCKS.findIndex(([, sizes], i) => bytes.length + (i < 9 ? 2 : 3) <= sizes.reduce((a, b) => a + b, 0)) + 1;
    if (!version) return null;
    const words = codewords(bytes, version);
    const options = MASKS.map((_, mask) => draw(words, version, mask));
    const scores = options.map(penalty);
    return options[scores.indexOf(Math.min(...scores))];
}
