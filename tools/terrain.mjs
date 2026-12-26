// Reads free terrain height tiles, keeping each download in a folder.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

// Just enough PNG for terrain tiles: 8-bit RGB or RGBA, not interlaced.
export function readPNG(b) {
  let o = 8, w, h, ch; const idat = [];
  while (o < b.length) {
    const n = b.readUInt32BE(o), t = b.toString('latin1', o + 4, o + 8), d = b.subarray(o + 8, o + 8 + n);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ch = { 2: 3, 6: 4 }[d[9]]; if (d[8] !== 8 || !ch || d[12]) throw new Error('PNG type'); }
    if (t === 'IDAT') idat.push(d); o += n + 12;
  }
  const raw = inflateSync(Buffer.concat(idat)), px = new Uint8Array(w * h * ch), S = w * ch;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (S + 1)];
    for (let i = 0; i < S; i++) {
      const a = i >= ch ? px[y * S + i - ch] : 0, u = y ? px[(y - 1) * S + i] : 0, c = y && i >= ch ? px[(y - 1) * S + i - ch] : 0;
      const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c);
      px[y * S + i] = raw[y * (S + 1) + 1 + i] + [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f];
    }
  }
  return { px, ch };
}
export function terrain(dir) { mkdirSync(dir, { recursive: true }); const mem = new Map(); return (z, x, y) => {
  const k = `dem-${z}-${x}-${y}`;
  if (!mem.has(k)) mem.set(k, (async () => {
    const f = `${dir}/${k}.png`;
    if (!existsSync(f)) { const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error('terrain ' + r.status); writeFileSync(f, Buffer.from(await r.arrayBuffer())); }
    const { px, ch } = readPNG(readFileSync(f)), h = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) h[i] = px[i * ch] * 256 + px[i * ch + 1] + px[i * ch + 2] / 256 - 32768;
    return { h };
  })());
  return mem.get(k);
}; }
