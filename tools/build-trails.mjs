// Rebuilds data/trails.json from OpenStreetMap paths and open terrain tiles:
//   node tools/build-trails.mjs <cache folder> [hike id ...]
// Downloads are kept in the cache folder, so a second run is quick.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import * as G from '../core.js';
import { HIKES } from './hikes.mjs';

const cached = process.argv.includes('--cached'); // use only what is already downloaded
const [dir, ...only] = process.argv.slice(2).filter(a => a !== '--cached');
if (!dir) { console.error('Give a folder for downloads.'); process.exit(1); }
mkdirSync(dir, { recursive: true });
const wait = ms => new Promise(r => setTimeout(r, ms));

async function overpass(id, q) {
  const f = `${dir}/${id}.json`; if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8')).elements;
  if (cached) throw new Error('not downloaded yet');
  for (let n = 1; ; n++) {
    try {
      const r = await fetch(G.OVERPASS[n % 4 ? 0 : 1], { method: 'POST', body: new URLSearchParams({ data: q }), headers: { 'User-Agent': 'hike-app-build' }, signal: AbortSignal.timeout(100000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const t = await r.text(), j = JSON.parse(t); if (j.remark) throw new Error(j.remark);
      writeFileSync(f, t); await wait(10000); return j.elements;
    } catch (e) { if (n === 7) throw e; await wait(/429/.test(e.message) ? 60000 : 5000); }
  }
}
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
const mem = new Map();
function getTile(z, x, y) {
  const k = `dem-${z}-${x}-${y}`;
  if (!mem.has(k)) mem.set(k, (async () => {
    const f = `${dir}/${k}.png`;
    if (!existsSync(f)) { const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error('terrain ' + r.status); writeFileSync(f, Buffer.from(await r.arrayBuffer())); }
    const { px, ch } = readPNG(readFileSync(f)), h = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) h[i] = px[i * ch] * 256 + px[i * ch + 1] + px[i * ch + 2] / 256 - 32768;
    return { h };
  })());
  return mem.get(k);
}

const out = [], bad = [];
for (const s of HIKES) {
  if (only.length && !only.includes(s.id)) continue;
  try {
    const known = [...s.pts.filter(Array.isArray), ...(s.c ? [s.c] : [])], la = known.map(p => p[0]), lo = known.map(p => p[1]);
    const pad = Math.max(.012, (Math.max(...la) - Math.min(...la)) * .12), cos = Math.cos(la[0] * Math.PI / 180);
    const bb = s.bbox || [Math.min(...la) - pad, Math.min(...lo) - pad / cos, Math.max(...la) + pad, Math.max(...lo) + pad / cos].map(n => +n.toFixed(4));
    const names = s.pts.filter(p => !Array.isArray(p)).map(p => p.slice(1));
    const q = s.rel ? `[out:json][timeout:170];relation${s.rel}(${bb})->.a;(.a;rel(r.a););way(r);out body geom;`
      : `[out:json][timeout:170];way["highway"~"^(path|footway|steps|track|bridleway|pedestrian|cycleway|service|residential|unclassified|tertiary|secondary|living_street)$"](${bb});out body geom;${names.map(n => `nwr["name"~"^${n}",i](${bb});out tags center;`).join('')}`;
    const els = await overpass(s.id, q);
    const pts = s.pts.map(p => {
      if (Array.isArray(p) && !p[2]) return [p[1], p[0]];
      if (Array.isArray(p)) { // the nearest point of a particular trail
        const v = els.filter(e => e.geometry && e.tags?.name === p[2]).flatMap(e => e.geometry.map(q => [q.lon, q.lat])), at = [p[1], p[0]];
        if (!v.length) throw new Error('no trail called ' + p[2]); return v.reduce((a, b) => G.dist(b, at) < G.dist(a, at) ? b : a);
      }
      const n = p.slice(1).toLowerCase(), m = els.filter(e => !e.geometry && e.tags?.name?.toLowerCase().startsWith(n));
      const e = m.find(e => e.tags.natural || e.tags.waterway === 'waterfall') || m.find(e => e.type === 'node') || m[0];
      if (!e) throw new Error('no place called ' + p); return [e.lon ?? e.center.lon, e.lat ?? e.center.lat];
    });
    const g = G.pathGraph(els); if (s.rel || s.gap) g.bridge(s.gap || 150);
    const r = G.route(g, pts); if (!r.line) throw new Error('no path to point ' + r.broke + ', snaps ' + r.snaps.map(x => Math.round(x.d)));
    const line = G.simplify(r.line, s.mi > 30 ? 6 : 2), { line: l3, prof } = await G.addElevation(line, getTile), st = G.trailStats(l3, prof, s.kind);
    const mi = st.len / 1609.344, off = mi / s.mi - 1, snap = Math.max(...r.snaps.map(x => x.d));
    console.log(`${Math.abs(off) > .15 || snap > 250 ? '!!' : 'ok'} ${s.id.padEnd(17)} ${mi.toFixed(1)} mi (quoted ${s.mi}) gain ${Math.round(st.up * 3.28)} ft, ${Math.round(st.low * 3.28)}-${Math.round(st.high * 3.28)} ft, ${st.hard}, pts ${l3.length}, snap ${r.snaps.map(x => Math.round(x.d))}`);
    const { id, name, area, group, kind, note } = s;
    // The profile is stored once, evenly spaced, so the climb figures match the build.
    out.push({ id, name, area, group, kind, note, g: G.pack(l3), prof: prof.map((v, i) => i ? v - prof[i - 1] : v) });
  } catch (e) { bad.push(s.id); console.log('XX', s.id, e.message); }
}
if (!only.length) { writeFileSync(new URL('../data/trails.json', import.meta.url), JSON.stringify(out)); console.log(out.length, 'hikes saved.', bad.length ? 'Failed: ' + bad.join(', ') : ''); }
