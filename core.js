// Geometry, trail building, elevation, GPS filtering and GPX. No browser APIs,
// so the app, the build script and the tests all use the same code.
// Points are [lon, lat, elevation?]. Everything is metres and milliseconds.

const R = 6371008.8, RAD = Math.PI / 180;
export function dist(a, b) {
  const s1 = Math.sin((b[1] - a[1]) * RAD / 2), s2 = Math.sin((b[0] - a[0]) * RAD / 2);
  return 2 * R * Math.asin(Math.sqrt(s1 * s1 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * s2 * s2));
}
export function cumulative(line) { const c = [0]; for (let i = 1; i < line.length; i++) c.push(c[i - 1] + dist(line[i - 1], line[i])); return c; }
export const lineLen = line => cumulative(line).at(-1);

export function along(line, m, cum = cumulative(line)) {
  if (m <= 0) return line[0];
  if (m >= cum.at(-1)) return line.at(-1);
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const k = (lo + hi) >> 1; if (cum[k] <= m) lo = k; else hi = k; }
  const t = (m - cum[lo]) / (cum[hi] - cum[lo] || 1), a = line[lo], b = line[hi];
  return a.map((v, k) => v == null || b[k] == null ? null : v + (b[k] - v) * t);
}
// Nearest place on a line. Where a trail passes close to itself (loops, switchbacks)
// `hint`, the last known distance along it, decides between similar matches.
export function nearLine(p, line, cum = cumulative(line), hint = null) {
  const kx = RAD * R * Math.cos(p[1] * RAD), ky = RAD * R, hits = [];
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1][0] - p[0]) * kx, ay = (line[i - 1][1] - p[1]) * ky;
    const dx = (line[i][0] - line[i - 1][0]) * kx, dy = (line[i][1] - line[i - 1][1]) * ky, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0, d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best + 20) { hits.push({ d, m: cum[i - 1] + t * (cum[i] - cum[i - 1]) }); if (d < best) best = d; }
  }
  const ok = hits.filter(h => h.d <= best + (hint == null ? 0 : 20));
  return hint == null ? ok[0] : ok.reduce((a, b) => Math.abs(b.m - hint) + b.d * 3 < Math.abs(a.m - hint) + a.d * 3 ? b : a);
}
export function slice(line, m1, m2, cum = cumulative(line)) {
  const a = Math.min(m1, m2), b = Math.max(m1, m2);
  const out = [along(line, a, cum), ...line.filter((_, i) => cum[i] > a && cum[i] < b), along(line, b, cum)];
  return m1 <= m2 ? out : out.reverse();
}
// Douglas-Peucker: drop points that move the line by less than `tol` metres.
export function simplify(line, tol) {
  if (line.length < 3) return line;
  const keep = new Set([0, line.length - 1]), stack = [[0, line.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let w = tol, k = -1;
    for (let i = a + 1; i < b; i++) { const d = nearLine(line[i], [line[a], line[b]]).d; if (d > w) { w = d; k = i; } }
    if (k > 0) { keep.add(k); stack.push([a, k], [k, b]); }
  }
  return line.filter((_, i) => keep.has(i));
}
export function resample(line, step) {
  const c = cumulative(line), L = c.at(-1), n = Math.max(1, Math.round(L / step));
  return Array.from({ length: n + 1 }, (_, i) => along(line, L * i / n, c));
}

// If a line returns the way it came, give the outward half.
export function turnsBack(line) {
  const c = cumulative(line), L = c.at(-1); if (L < 200 || dist(line[0], line.at(-1)) > 60) return null; const half = slice(line, 0, L / 2, c);
  for (let k = .05; k < 1; k += .05) if (nearLine(along(line, L / 2 * (1 + k), c), half).d > 25) return null;
  return half;
}

// ---------- OpenStreetMap paths -> one walkable line ----------
const key = p => p[0].toFixed(7) + ',' + p[1].toFixed(7);
const geom = g => (g || []).filter(Boolean).map(q => [q.lon, q.lat]);
export class Graph {
  constructor() { this.id = new Map(); this.p = []; this.adj = []; }
  node(p) { const k = key(p); let i = this.id.get(k); if (i == null) { i = this.p.length; this.id.set(k, i); this.p.push(p); this.adj.push([]); } return i; }
  edge(a, b, f = 1) { if (a === b) return; const d = dist(this.p[a], this.p[b]) * f; this.adj[a].push([b, d]); this.adj[b].push([a, d]); }
  line(pts, f) { for (let i = 1; i < pts.length; i++) this.edge(this.node(pts[i - 1]), this.node(pts[i]), f); }
  nearest(p) { let b = -1, bd = Infinity; this.p.forEach((q, i) => { if (Math.abs(q[1] - p[1]) > 0.05 || !this.adj[i].length) return; const d = dist(p, q); if (d < bd) { bd = d; b = i; } }); return { i: b, d: bd }; }
  walk(from, to = -1) { // Dijkstra
    const D = new Float64Array(this.p.length).fill(Infinity), prev = new Int32Array(this.p.length).fill(-1), h = [[0, from]];
    D[from] = 0; let far = from;
    const up = i => { while (i) { const q = (i - 1) >> 1; if (h[q][0] <= h[i][0]) break; [h[q], h[i]] = [h[i], h[q]]; i = q; } };
    const down = () => { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= h.length) break; if (c + 1 < h.length && h[c + 1][0] < h[c][0]) c++; if (h[i][0] <= h[c][0]) break; [h[c], h[i]] = [h[i], h[c]]; i = c; } };
    while (h.length) {
      const [d, u] = h[0], last = h.pop(); if (h.length) { h[0] = last; down(); }
      if (d > D[u]) continue;
      far = u; if (u === to) break;
      for (const [v, w] of this.adj[u]) if (d + w < D[v]) { D[v] = d + w; prev[v] = u; h.push([D[v], v]); up(h.length - 1); }
    }
    return { D, prev, far };
  }
  path(prev, to) { const o = []; for (let i = to; i >= 0; i = prev[i]) o.push(this.p[i]); return o.reverse(); }
  // Join path ends that stop just short of each other.
  bridge(gap) {
    const ends = this.adj.flatMap((a, i) => a.length === 1 ? [i] : []);
    ends.forEach((a, x) => ends.slice(x + 1).forEach(b => { if (Math.abs(this.p[a][1] - this.p[b][1]) < 0.002 && dist(this.p[a], this.p[b]) < gap) this.edge(a, b); }));
  }
}
// Free public trail servers. If one is busy, use the other.
export const OVERPASS = ['https://overpass.private.coffee/api/interpreter', 'https://overpass-api.de/api/interpreter'];
const PATHS = /^(path|footway|steps|track|bridleway|pedestrian|cycleway)$/;
export function pathGraph(elements) {
  const g = new Graph(), seen = new Set();
  for (const e of elements) {
    const t = e.tags || {}; if (e.type !== 'way' || !e.geometry || seen.has(e.id)) continue; seen.add(e.id);
    const closed = /^(private|no)$/.test(t.foot || t.access || '');
    g.line(geom(e.geometry), (PATHS.test(t.highway) ? t.footway === 'sidewalk' ? 1.6 : 1 : 2) * (closed ? 4 : 1));
  }
  return g;
}
export function route(g, points) {
  const snaps = points.map(p => g.nearest(p)), out = [];
  for (let i = 1; i < snaps.length; i++) {
    const w = g.walk(snaps[i - 1].i, snaps[i].i);
    if (!isFinite(w.D[snaps[i].i])) return { line: null, snaps, broke: i };
    const seg = g.path(w.prev, snaps[i].i); out.push(...(out.length ? seg.slice(1) : seg));
  }
  return { line: out, snaps };
}
// Turn a loose set of mapped pieces into the longest sensible single line, or a loop.
export function stitch(lines) {
  const g = new Graph(); lines.forEach(l => g.line(l)); g.bridge(80);
  const comp = new Int32Array(g.p.length).fill(-1), sum = [];
  for (let s = 0; s < g.p.length; s++) {
    if (comp[s] >= 0) continue; const c = sum.length, st = [s]; comp[s] = c; let L = 0;
    while (st.length) { const u = st.pop(); for (const [v, w] of g.adj[u]) { L += w / 2; if (comp[v] < 0) { comp[v] = c; st.push(v); } } }
    sum.push(L);
  }
  if (!sum.length) return null;
  const c = sum.indexOf(Math.max(...sum)), nodes = [...comp.keys()].filter(i => comp[i] === c);
  if (nodes.length > 2 && nodes.every(i => g.adj[i].length === 2)) {
    const o = [nodes[0]]; let prev = -1, at = nodes[0];
    do { const n = g.adj[at][0][0] !== prev ? g.adj[at][0][0] : g.adj[at][1][0]; prev = at; at = n; o.push(at); } while (at !== nodes[0] && o.length <= nodes.length + 1);
    return { line: o.map(i => g.p[i]), kind: 'loop' };
  }
  const a = g.walk(nodes[0]).far, w = g.walk(a), line = g.path(w.prev, w.far);
  return { line, kind: 'line' };
}
export const bboxAround = (p, km) => { const dy = km / 111.2, dx = dy / Math.cos(p[1] * RAD); return [p[1] - dy, p[0] - dx, p[1] + dy, p[0] + dx].map(n => n.toFixed(4)).join(','); };
export const nearbyQuery = b => `[out:json][timeout:60];way["highway"~"^(path|footway|track|steps|bridleway)$"]["name"](${b});out tags geom;relation["route"~"^(hiking|foot)$"]["name"](${b});out body geom(${b});(nwr["name"]["natural"~"^(peak|arch|water|beach|rock|cave_entrance)$"](${b});nwr["name"]["waterway"="waterfall"](${b});nwr["tourism"~"^(viewpoint|camp_site)$"]["name"](${b}););out tags center;`;
// ---------- sights and tags ----------
const SIGHT = t => t.waterway === 'waterfall' ? 'Waterfall' : t.natural === 'peak' || t.natural === 'volcano' ? 'Peak' : t.tourism === 'viewpoint' ? 'Viewpoint' : t.natural === 'arch' ? 'Arch' : t.natural === 'beach' ? 'Beach'
  : t.natural === 'water' && !/^(wastewater|basin|reflecting_pool|pool)$/.test(t.water || '') && !/tank|sewage|pool/i.test(t.name) ? 'Lake' : t.natural === 'cave_entrance' ? 'Cave' : /^(rock|stone)$/.test(t.natural) ? 'Rock' : t.natural === 'glacier' ? 'Glacier' : /camp_site|_hut/.test(t.tourism || '') ? 'Camp' : '';
const REACH = { Lake: 250, Beach: 250, Glacier: 600, Camp: 200, Landmark: 400 };
export const placesFrom = elements => elements.flatMap(e => { const t = e.tags || {}, k = t.name && !e.geometry && !e.members && SIGHT(t), at = e.center || e; return k && at.lat != null && !/private|no/.test(t.access || '') ? [{ n: t.name, k, p: [at.lon, at.lat], w: t.wikidata || t.wikipedia ? 1 : 0 }] : []; });
// Named places beside a trail, in walking order: [name, kind, metres from the start, lon, lat].
export function sightsOn(line, places, max = 8) {
  const X = line.map(p => p[0]), Y = line.map(p => p[1]), b = [Math.min(...X) - .008, Math.min(...Y) - .006, Math.max(...X) + .008, Math.max(...Y) + .006], cum = cumulative(line), got = new Map();
  for (const s of places) {
    if (s.p[0] < b[0] || s.p[0] > b[2] || s.p[1] < b[1] || s.p[1] > b[3]) continue;
    const near = nearLine(s.p, line, cum); if (near.d > (REACH[s.k] || 110)) continue;
    const old = got.get(s.n); if (!old || near.d < old.d) got.set(s.n, { ...s, ...near });
  }
  const rank = s => s.w * 3 + ({ Waterfall: 4, Arch: 4, Landmark: 4, Peak: 3, Viewpoint: 3, Beach: 2, Lake: 2, Glacier: 3, Cave: 2, Rock: 1, Camp: 0 })[s.k];
  return [...got.values()].sort((a, b) => rank(b) - rank(a) || a.d - b.d).slice(0, max).sort((a, b) => a.m - b.m).map(s => [s.n, s.k, Math.round(s.m), +s.p[0].toFixed(5), +s.p[1].toFixed(5)]);
}
// Tags are only given when the map data says so. A missing tag means unknown, not "no".
export const TAGS = ['Dogs allowed', 'No dogs', 'Views', 'Waterfall', 'Lake', 'Beach', 'Forest', 'Wildflowers', 'No shade', 'Rocky', 'Scramble', 'Camping', 'Paved', 'Stairs', 'Wheelchair access', 'Bikes', 'Horses', 'Historic', 'Wildlife', 'Permit needed'];
export function tagsFrom(ways, sights, line) {
  const out = new Set(), total = ways.reduce((a, w) => a + w.len, 0) || 1, part = f => ways.reduce((a, w) => a + (f(w.tags) ? w.len : 0), 0) / total, has = k => sights.some(s => s[1] === k);
  if (part(t => /^(yes|leashed|unleashed|designated)$/.test(t.dog || '')) > .6) out.add('Dogs allowed'); if (part(t => t.dog === 'no') > .3) out.add('No dogs');
  if (has('Peak') || has('Viewpoint')) out.add('Views'); for (const k of ['Waterfall', 'Lake', 'Beach']) if (has(k)) out.add(k); if (has('Camp')) out.add('Camping');
  if (part(t => /^(paved|asphalt|concrete)/.test(t.surface || '')) > .7) out.add('Paved'); if (part(t => /^(rock|rocky|stone|scree|pebblestone|bare_rock)$/.test(t.surface || '')) > .25) out.add('Rocky');
  if (part(t => /demanding_mountain|alpine/.test(t.sac_scale || '')) > .05) out.add('Scramble'); if (part(t => t.highway === 'steps') > .15) out.add('Stairs');
  if (part(t => /^(yes|designated)$/.test(t.wheelchair || '')) > .8) out.add('Wheelchair access'); if (part(t => /^(yes|designated|permissive)$/.test(t.bicycle || '') || t.highway === 'cycleway') > .7) out.add('Bikes'); if (part(t => /^(yes|designated|permissive)$/.test(t.horse || '')) > .7) out.add('Horses'); if (part(t => (t.foot || t.access) === 'permit') > .2) out.add('Permit needed');
  return TAGS.filter(t => out.has(t));
}
export function parseNearby(elements) {
  const by = new Map(), out = [], names = new Set(), places = placesFrom(elements);
  const add = (id, name, lines, src, ways = []) => {
    const s = stitch(lines); if (!s) return;
    const len = lineLen(s.line); if (len < 800) return;
    let line = s.line, kind = s.kind;
    if (kind === 'line') kind = dist(line[0], line.at(-1)) < 60 ? 'loop' : 'out';
    line = simplify(line, 3); const sights = sightsOn(line, places);
    out.push({ id, name, kind, src, line, sights, tags: tagsFrom(ways, sights, line) });
  };
  for (const e of elements) if (e.type === 'relation' && e.tags?.name) {
    const ls = (e.members || []).filter(m => m.type === 'way' && m.geometry).flatMap(m => { const parts = [[]]; m.geometry.forEach(q => q ? parts.at(-1).push([q.lon, q.lat]) : parts.push([])); return parts.filter(x => x.length > 1); });
    if (ls.length) { names.add(e.tags.name); add('r' + e.id, e.tags.name, ls, 'Marked route'); }
  }
  for (const e of elements) {
    const t = e.tags || {}; if (e.type !== 'way' || !t.name || t.footway === 'sidewalk' || names.has(t.name) || /^(private|no)$/.test(t.foot || t.access || '')) continue;
    if (!by.has(t.name)) by.set(t.name, []); by.get(t.name).push(e);
  }
  for (const [name, ws] of by) add('w' + Math.min(...ws.map(w => w.id)), name, ws.map(w => geom(w.geometry)), 'Named trail', ws.map(w => ({ tags: w.tags, len: lineLen(geom(w.geometry)) })));
  return out;
}

// ---------- elevation ----------
export const tileXY = (p, z) => { const n = 2 ** z, r = p[1] * RAD; return [(p[0] + 180) / 360 * n, (1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n]; };
export const tileLL = (x, y, z) => { const n = 2 ** z; return [x / n * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) / RAD]; };
export const DEM_Z = 13;
// `getTile(z, x, y)` resolves to { h: Float32Array(256 * 256) }, heights in metres.
export async function demAt(p, getTile) {
  const [fx, fy] = tileXY(p, DEM_Z), x = Math.floor(fx), y = Math.floor(fy), { h } = await getTile(DEM_Z, x, y);
  const cl = v => Math.max(0, Math.min(255, v)), u = (fx - x) * 256 - .5, v = (fy - y) * 256 - .5, i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j;
  const q = (a, b) => h[cl(b) * 256 + cl(a)];
  return (q(i, j) * (1 - s) + q(i + 1, j) * s) * (1 - t) + (q(i, j + 1) * (1 - s) + q(i + 1, j + 1) * s) * t;
}
export async function addElevation(line, getTile) {
  const L = lineLen(line), pts = resample(line, Math.max(25, L / 1500)), z = [];
  for (const p of pts) z.push(await demAt(p, getTile));
  const sm = smooth(z, 2), c = cumulative(pts), cl = cumulative(line);
  const withZ = pts.map((p, i) => [p[0], p[1], sm[i]]);
  return { line: line.map((p, i) => [p[0], p[1], Math.round(along(withZ, cl[i] * c.at(-1) / (cl.at(-1) || 1), c)[2])]), prof: sm.map(v => Math.round(v)) };
}
export const smooth = (a, k) => a.map((_, i) => { let s = 0, n = 0; for (let j = Math.max(0, i - k); j <= Math.min(a.length - 1, i + k); j++) { s += a[j]; n++; } return s / n; });
// Climb and descent, ignoring wobbles smaller than `min` metres.
export function climb(z, min = 6) {
  let up = 0, down = 0, ref = null, dir = 0;
  for (const v of z) {
    if (v == null) continue; if (ref == null) { ref = v; continue; }
    const d = v - ref;
    if (dir > 0 && d > 0) { up += d; ref = v; } else if (dir < 0 && d < 0) { down -= d; ref = v; }
    else if (d >= min) { up += d; ref = v; dir = 1; } else if (d <= -min) { down -= d; ref = v; dir = -1; }
  }
  return { up, down };
}
// kind: 'out' (walk out and back), 'loop' or 'one' (one way)
export function trailStats(line, prof, kind) {
  const one = lineLen(line), c = climb(prof), twice = kind === 'out';
  const len = one * (twice ? 2 : 1), up = twice ? c.up + c.down : c.up;
  // The National Park Service (Shenandoah) formula: sqrt(gain in feet * 2 * miles).
  return { len, up, high: Math.max(...prof), low: Math.min(...prof), hard: grade(len, up), mins: hikeMins(len, up) };
}
export function grade(len, up) { const score = Math.sqrt(up * 3.28084 * 2 * len / 1609.344); return len > 40000 ? 'Multi-day' : score < 50 ? 'Easy' : score < 100 ? 'Moderate' : score < 200 ? 'Hard' : 'Very hard'; }
// Naismith-style walking time: 3 mph, plus 30 minutes per 1,000 ft climbed.
export const hikeMins = (len, up) => len / 80.5 + up / 304.8 * 30;

// ---------- recording ----------
// Track points: [lon, lat, ground height, time, phone altitude, gap?]
export const newTrack = () => ({ pts: [], len: 0, moving: 0, m: null, m0: null, dir: 0, turned: false, seen: 0 });
export function addFix(t, f, trail = null) {
  if (!(f.acc <= 40)) return false;
  const last = t.pts.at(-1), p = [f.lon, f.lat, f.z ?? null, f.t, f.alt ?? null];
  if (last) {
    // `quiet` is the time since any fix arrived, `dt` the time since the hiker last moved.
    const d = dist(last, p), dt = (f.t - last[3]) / 1000, quiet = (f.t - (t.heard ?? last[3])) / 1000;
    if (dt <= 0) return false;
    t.heard = f.t;
    // A GPS jump, not a hiker. If it keeps up, the hiker really has moved (a shuttle, say).
    if (d > 30 && d / Math.max(quiet, 1) > 9 && quiet < 300 && (t.jumps = (t.jumps || 0) + 1) < 6) return false;
    t.jumps = 0;
    if (d < Math.max(5, Math.min(15, f.acc * .5))) return false; // standing still
    let add = d;
    if (quiet > 75 && d > 80) {                               // the phone was asleep
      p[5] = 1;
      if (trail) {
        // If both ends are on the trail, assume the hiker stayed on it.
        const a = nearLine(last, trail.line, trail.cum, t.m), b = nearLine(p, trail.line, trail.cum, t.m ?? a.m), way = Math.abs(a.m - b.m);
        if (a.d < 45 && b.d < 45 && way >= d * .8 && way < d * 5 && way / dt < 3) {
          slice(trail.line, a.m, b.m, trail.cum).slice(1, -1).forEach((q, i, all) => t.pts.push([q[0], q[1], q[2] ?? null, Math.round(last[3] + (f.t - last[3]) * (i + 1) / (all.length + 1)), null, 1]));
          add = way;
        }
      }
    }
    t.len += add; if (add / dt > .25) t.moving += dt;
  }
  t.pts.push(p);
  return true;
}
// Where the hiker is relative to the planned trail, and how much is left.
export function progress(t, p, trail) {
  const L = trail.cum.at(-1), n = nearLine(p, trail.line, trail.cum, t.m ?? 0);
  if (n.d < 60) {
    if (t.m0 == null) t.m0 = n.m;
    t.m = n.m;
    let k = n.m - t.m0; if (trail.kind === 'loop') k = ((k + L / 2) % L + L) % L - L / 2;
    if (!t.dir && Math.abs(k) > 80) t.dir = Math.sign(k);
    if (trail.kind === 'out' && n.m > L - 60) t.turned = true;
  }
  const m = t.m ?? 0; let left = trail.kind === 'out' ? t.turned ? m : 2 * L - m : t.dir < 0 ? m : L - m;
  if (trail.kind === 'loop' && t.m0 != null && t.dir === 0) left = L;
  return { off: n.d, m, left };
}
export function trackClimb(pts) {
  const dem = pts.filter(p => p[2] != null);
  return dem.length > pts.length * .8 ? climb(dem.map(p => p[2]), 6) : climb(smooth(pts.map(p => p[4]).filter(v => v != null), 3), 9);
}

// ---------- GPX ----------
const xml = s => String(s ?? '').replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
export function toGPX(name, pts) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Free Range" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${xml(name)}</name><trkseg>\n${pts.map(p => `<trkpt lat="${p[1].toFixed(6)}" lon="${p[0].toFixed(6)}">${(p[2] ?? p[4]) != null ? `<ele>${(+(p[2] ?? p[4])).toFixed(1)}</ele>` : ''}${p[3] ? `<time>${new Date(p[3]).toISOString()}</time>` : ''}</trkpt>`).join('\n')}\n</trkseg></trk></gpx>\n`;
}
export function fromGPX(text) {
  const un = s => s.replace(/<!\[CDATA\[(.*?)\]\]>/gs, '$1').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
  const pull = tag => [...text.matchAll(new RegExp(`<(?:\\w+:)?${tag}\\b([^>]*)>`, 'g'))].map(m => [+/\blon\s*=\s*["']([^"']+)/.exec(m[1])?.[1], +/\blat\s*=\s*["']([^"']+)/.exec(m[1])?.[1]]).filter(p => Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90);
  let line = pull('trkpt'); if (line.length < 2) line = pull('rtept');
  const name = /<(?:trk|rte)>[\s\S]*?<name>([\s\S]*?)<\/name>/.exec(text)?.[1] || /<name>([\s\S]*?)<\/name>/.exec(text)?.[1] || 'Imported trail';
  return line.length < 2 ? null : { name: un(name).slice(0, 80), line };
}

// ---------- contour lines ----------
// Marching squares over one height tile, joined into longer lines. Heights use `unit` metres per level step.
export function contours(h, z, x, y, step, unit) {
  const N = 64, q = 256 / N, g = new Float32Array((N + 1) ** 2), segs = new Map();
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) g[j * (N + 1) + i] = h[Math.min(255, j * q) * 256 + Math.min(255, i * q)] / unit;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = g[j * (N + 1) + i], b = g[j * (N + 1) + i + 1], c = g[(j + 1) * (N + 1) + i + 1], d = g[(j + 1) * (N + 1) + i];
    const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d);
    for (let l = Math.ceil(lo / step) * step; l <= hi; l += step) {
      const v = l + 1e-4, e = [], cut = (p, r, k, px, py, dx, dy) => { if ((p > v) !== (r > v)) { const t = (v - p) / (r - p); e.push([k, px + dx * t, py + dy * t]); } };
      cut(a, b, `h${i},${j}`, i, j, 1, 0); cut(b, c, `v${i + 1},${j}`, i + 1, j, 0, 1); cut(d, c, `h${i},${j + 1}`, i, j + 1, 1, 0); cut(a, d, `v${i},${j}`, i, j, 0, 1);
      if (!segs.has(l)) segs.set(l, []);
      if (e.length === 2) segs.get(l).push(e); else if (e.length === 4) segs.get(l).push([e[0], e[1]], [e[2], e[3]]);
    }
  }
  const out = [];
  for (const [l, ss] of segs) {
    const at = new Map(), used = new Set();
    ss.forEach((s, i) => s.forEach(e => { if (!at.has(e[0])) at.set(e[0], []); at.get(e[0]).push(i); }));
    const grow = (line, end) => { for (;;) { const n = at.get(end[0]).find(i => !used.has(i)); if (n == null) return line; used.add(n); end = ss[n][0][0] === end[0] ? ss[n][1] : ss[n][0]; line.push(end); } };
    ss.forEach((s, i) => {
      if (used.has(i)) return; used.add(i);
      const line = [...grow([s[0]], s[0]).reverse(), ...grow([s[1]], s[1])];
      if (line.length > 2) out.push({ l, c: line.map(e => tileLL(x + e[1] / N, y + e[2] / N, z).map(n => +n.toFixed(6))) });
    });
  }
  return out;
}

// ---------- compact trail files ----------
export const pack = line => { let x = 0, y = 0, e = 0; return line.flatMap(p => { const a = Math.round(p[0] * 1e5), b = Math.round(p[1] * 1e5), c = Math.round(p[2] || 0), o = [a - x, b - y, c - e]; x = a; y = b; e = c; return o; }); };
export const unpack = f => { const o = []; let x = 0, y = 0, e = 0; for (let i = 0; i < f.length; i += 3) { x += f[i]; y += f[i + 1]; e += f[i + 2]; o.push([x / 1e5, y / 1e5, e]); } return o; };

// Text form of a line (the common "encoded polyline"), small and quick to read. No heights.
export const encode = line => { let x = 0, y = 0, s = ''; const put = v => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 32) { s += String.fromCharCode((32 | v & 31) + 63); v >>= 5; } s += String.fromCharCode(v + 63); }; for (const p of line) { const a = Math.round(p[1] * 1e5), b = Math.round(p[0] * 1e5); put(a - y); put(b - x); y = a; x = b; } return s; };
export function decode(s, max = Infinity) { const o = []; let i = 0, x = 0, y = 0; const take = () => { let r = 0, k = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << k; k += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; }; while (i < s.length && o.length < max) { y += take(); x += take(); o.push([x / 1e5, y / 1e5]); } return o; }

// ---------- sunset ----------
// Works without signal. Good to a couple of minutes on flat ground. Null in polar day or night.
export function sunset(p, t) {
  const day = Math.round(t / 864e5 - 10957.5 + p[0] / 360), J = day - p[0] / 360, M = (357.5291 + .98560028 * J) * RAD;
  const lam = M + (1.9148 * Math.sin(M) + .02 * Math.sin(2 * M) + 282.9372) * RAD, noon = J + .0053 * Math.sin(M) - .0069 * Math.sin(2 * lam);
  const dec = Math.asin(Math.sin(lam) * Math.sin(23.44 * RAD)), c = (Math.sin(-.833 * RAD) - Math.sin(p[1] * RAD) * Math.sin(dec)) / (Math.cos(p[1] * RAD) * Math.cos(dec));
  return Math.abs(c) > 1 ? null : (noon + Math.acos(c) / RAD / 360 + 10957.5) * 864e5;
}
