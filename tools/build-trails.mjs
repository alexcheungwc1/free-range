// Rebuilds data/trails.json from OpenStreetMap paths and open terrain tiles:
//   node tools/build-trails.mjs <cache folder> [hike id ...]
// Sights come from <cache folder>/s-<hike id>.json where present, photos from tools/photos.json.
// Downloads are kept in the cache folder, so a second run is quick.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as G from '../core.js';
import { HIKES } from './hikes.mjs';
import { DROP, extra } from './extras.mjs';
import { terrain } from './terrain.mjs';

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
const getTile = terrain(dir);

const photos = JSON.parse(readFileSync(new URL('photos.json', import.meta.url), 'utf8')), latin = s => s.replace(/[\u3000-\u9fff]+/g, '').trim();
function sightsFor(s, line) {
  const f = `${dir}/s-${s.id}.json`, found = existsSync(f) ? G.placesFrom(JSON.parse(readFileSync(f, 'utf8'))) : [], add = extra(s.id).more.map(([n, k, y, x]) => ({ n, k, p: x ? [x, y] : line.at(-1).slice(0, 2), w: 2 }));
  const all = [...add, ...found.map(p => ({ ...p, n: latin(p.n) }))].filter(p => /[a-z]{3}/i.test(p.n) && !DROP.test(p.n));
  return G.sightsOn(line, all, 8);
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
    out.push({ id, name, area, group, kind, note, g: G.pack(l3), prof: prof.map((v, i) => i ? v - prof[i - 1] : v), tags: extra(id).tags, sights: sightsFor(s, l3), photos: photos[id] || [] });
  } catch (e) { bad.push(s.id); console.log('XX', s.id, e.message); }
}
if (!only.length) { writeFileSync(new URL('../data/trails.json', import.meta.url), JSON.stringify(out)); console.log(out.length, 'hikes saved.', bad.length ? 'Failed: ' + bad.join(', ') : ''); }
