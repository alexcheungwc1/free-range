// Builds data/bay.json, every named Bay Area trail, from downloads made by tools/get-bay.mjs:
//   node tools/build-bay.mjs <osm folder> <agency folder> <terrain cache folder>
// OpenStreetMap comes first. Agency data then adds only trails that it does not already have.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as G from '../core.js';
import { terrain } from './terrain.mjs';

const [osm, gov, dem] = process.argv.slice(2), getTile = terrain(dem);
const read = f => JSON.parse(readFileSync(f, 'utf8'));
const tiles = k => { const m = new Map(); for (const f of readdirSync(osm)) if (f.startsWith(k + '_')) for (const e of read(`${osm}/${f}`).elements) m.set(e.type + e.id, e); return [...m.values()]; };
const LL = g => g.filter(Boolean).map(q => [q.lon, q.lat]);
const box = ps => { const b = [180, 90, -180, -90]; for (const p of ps) { if (p[0] < b[0]) b[0] = p[0]; if (p[1] < b[1]) b[1] = p[1]; if (p[0] > b[2]) b[2] = p[0]; if (p[1] > b[3]) b[3] = p[1]; } return b; };

// ---------- parks ----------
const parks = [...tiles('p').filter(e => e.type === 'way'), ...tiles('r')].flatMap(e => {
  const rings = e.geometry ? [LL(e.geometry)] : (e.members || []).filter(m => m.geometry && m.role !== 'label').map(m => LL(m.geometry)); if (!rings.length) return [];
  const b = box(rings.flat()); return [{ name: e.tags.name, rings, b, size: (b[2] - b[0]) * (b[3] - b[1]) }];
}).filter(p => p.size < .6 && !/^(Golden Gate Biosphere|Central California|California Coastal National Monument)|Marine|Sanctuary|Conservation Easement|Water District$/i.test(p.name)).sort((a, b) => a.size - b.size);
// Even-odd over every boundary piece, so split multipolygon rings need no joining.
const inside = (p, k) => { if (p[0] < k.b[0] || p[0] > k.b[2] || p[1] < k.b[1] || p[1] > k.b[3]) return false; let c = false; for (const r of k.rings) for (let i = 1; i < r.length; i++) { const [ax, ay] = r[i - 1], [bx, by] = r[i]; if ((ay > p[1]) !== (by > p[1]) && p[0] < (bx - ax) * (p[1] - ay) / (by - ay) + ax) c = !c; } return c; };
const parkOf = line => { const at = [.5, .25, .75].map(k => line[Math.floor((line.length - 1) * k)]); return parks.find(k => at.filter(p => inside(p, k)).length >= 2)?.name; };

// ---------- pieces with one name -> separate trails ----------
const plain = s => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9 ]/g, '').replace(/\b(trail|trails|trl|tr|path|road|rd|fire|fr|the|route|loop|connector|multi use|multiuse)\b/g, '').replace(/\s+/g, ' ').trim();
const cell = p => Math.floor(p[0] / .004) + ',' + Math.floor(p[1] / .003);
function groups(pieces) { // pieces of the same name join when they come within about 300 m
  const by = new Map(), out = []; for (const w of pieces) { const k = w.key; by.has(k) ? by.get(k).push(w) : by.set(k, [w]); }
  for (const ws of by.values()) {
    const at = new Map(), up = ws.map((_, i) => i), top = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
    ws.forEach((w, i) => { for (const c of new Set(G.resample(w.line, 200).map(cell))) { const [x, y] = c.split(',').map(Number); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const o = at.get(`${x + a},${y + b}`); if (o != null) up[top(o)] = top(i); } at.set(c, i); } });
    const g = new Map(); ws.forEach((w, i) => { const r = top(i); g.has(r) ? g.get(r).push(w) : g.set(r, [w]); }); out.push(...g.values());
  }
  return out;
}

// ---------- OpenStreetMap ----------
const skip = /\b(driveway|parking|access road|crosswalk|sidewalk|entrance|exit|alley|maintenance|(?<!old )haul road|runway|taxiway|cart path|golf|raceway|motocross|ohv|service road|closed|abandoned|no name)\b|^nn\d+$|^(unnamed|unknown|unknown trail|trail|path|road|fire road|dirt road|private road|loop)$/i;
const ways = tiles('t').filter(e => e.geometry && !skip.test(e.tags.name) && !/^(private|no|customers)$/.test(e.tags.foot || e.tags.access || '') && !/^(sidewalk|crossing)$/.test(e.tags.footway || '') && e.tags.indoor !== 'yes' && !/abandoned|no/.test(e.tags.trail_visibility || ''))
  .map(e => ({ id: e.id, name: e.tags.name, key: e.tags.name, tags: e.tags, line: LL(e.geometry), len: G.lineLen(LL(e.geometry)) }));
const places = G.placesFrom(tiles('s').map(e => ({ ...e, geometry: undefined, members: undefined })));
console.log(ways.length, 'mapped pieces,', parks.length, 'parks,', places.length, 'sights');

const out = [], why = {}, no = k => { why[k] = (why[k] || 0) + 1; };
// A name can cover several branches. Take the longest walk, then look again at what it did not cover.
function add(id, name, ws, src, extra = [], turn = 0) {
  const s = G.stitch(ws.map(w => w.line)); if (!s) return no('empty'); const len = G.lineLen(s.line); if (len < (turn && src !== 'MTC Bay Trail' ? 800 : 400)) return no(turn ? 'short spur' : 'under a quarter mile');
  const cum = G.cumulative(s.line), rest = ws.filter(w => G.resample(w.line, 40).filter(p => G.nearLine(p, s.line, cum).d > 30).length * 40 > Math.min(200, w.len / 2));
  one(turn ? `${id}-${turn + 1}` : id, name, turn || rest.length ? ws.filter(w => !rest.includes(w)) : ws, src, extra, s, len);
  if (rest.length && rest.length < ws.length && turn < 5) add(id, name, rest, src, extra, turn + 1);
}
function one(id, name, ws, src, extra, s, len) {
  const kind = s.kind === 'loop' || G.dist(s.line[0], s.line.at(-1)) < 60 ? 'loop' : 'out', park = parkOf(s.line);
  // Outside parks, farm and ranch roads are usually private, and city footways are not hikes.
  if (!park && src === 'OpenStreetMap') { const t = ws.map(w => w.tags); if (!/\b(trail|path|loop|walk)\b/i.test(name) && t.every(x => x.highway === 'track' && !/yes|designated|permissive/.test(x.foot || ''))) return no('road outside a park'); if (t.every(x => /^(footway|steps)$/.test(x.highway)) && len < 1000) return no('short city walkway'); }
  const line = G.simplify(s.line, 3), sights = G.sightsOn(line, places, 6), tags = new Set([...G.tagsFrom(ws, sights, line), ...extra]); if (tags.has('No dogs')) tags.delete('Dogs allowed');
  out.push({ id, name, park, src, kind, line, sights, tags: G.TAGS.filter(t => tags.has(t)) });
}
for (const ws of groups(ways)) add('w' + Math.min(...ws.map(w => w.id)), ws[0].name, ws, 'OpenStreetMap');
console.log(out.length, 'from OpenStreetMap', JSON.stringify(why));

// ---------- agencies: only what is missing ----------
// Fine grid of everything already covered, named or not, so a renamed copy is not added twice.
const have = new Map(), GX = 2.6e-4, GY = 2e-4, gk = (p, a = 0, b = 0) => (Math.floor(p[0] / GX) + a) + ',' + (Math.floor(p[1] / GY) + b);
const mark = (line, name) => { for (const p of G.resample(line, 15)) { const k = gk(p); have.has(k) ? have.get(k).add(name) : have.set(k, new Set([name])); } };
const covered = line => { const ps = G.resample(line, 25); let n = 0; for (const p of ps) { let hit = false; for (let a = -1; a <= 1 && !hit; a++) for (let b = -1; b <= 1 && !hit; b++) hit = have.has(gk(p, a, b)); n += hit; } return n / ps.length; };
ways.forEach(w => mark(w.line, w.name));
const near = new Map(); const remember = t => { const k = plain(t.name); near.has(k) ? near.get(k).push(t) : near.set(k, [t]); }; out.forEach(remember);
const dup = (name, line) => (near.get(plain(name)) || []).some(t => { const m = line[line.length >> 1]; return G.nearLine(m, t.line).d < 500; });
const where = s => { // "Unincorporated Napa, Napa" and the like
  const all = [...new Set(s.split(/,\s*/).map(x => x.replace(/^Unincorporated (.*)$/, '$1 County').trim()))], city = all.filter(x => !/ County$|^(Marin|Contra Costa)$/.test(x) && !(x === 'San Mateo' && all.includes('South San Francisco')));
  return (city.length ? city : all.map(x => x.replace(/^(Marin|Contra Costa)$/, '$1 County'))).join(' and ');
};
const A = [
  ['midpen', 'Midpeninsula Regional Open Space District', p => p.TRLACCESS === 'Public' && p.NAME, p => [p.DOG === 'Yes' ? 'Dogs allowed' : p.DOG === 'No' ? 'No dogs' : '', p.SUNEXPOSRE === 'Full sun' ? 'No shade' : p.SUNEXPOSRE === 'Shaded' ? 'Forest' : '', p.BICYCLING === 'Yes' ? 'Bikes' : '', p.EQUESTRIAN === 'Yes' ? 'Horses' : '', /Asphalt|Concrete/.test(p.SURFTYPE) ? 'Paved' : '']],
  ['marinparks', 'Marin County Parks', p => p.Name, p => [/Voice|Leash/.test(p.Use_Type) ? 'Dogs allowed' : '', /Bikes/.test(p.Use_Type) ? 'Bikes' : '', /Horses/.test(p.Use_Type) ? 'Horses' : '']],
  ['nps', 'National Park Service', p => p.TRLSTATUS !== 'Temporarily Closed' && /Hik/i.test(p.TRLUSE) && p.TRLNAME, p => [/Bi(ke|cycle)/.test(p.TRLUSE) ? 'Bikes' : '', /Pack/i.test(p.TRLUSE) ? 'Horses' : '']],
  ['usgs', 'USGS', p => p.hikerpedestrian && p.hikerpedestrian !== 'N' && p.primarytrailmaintainer !== 'Private' && p.name, p => [/^Y/.test(p.bicycle) ? 'Bikes' : '', p.packsaddle === 'Y' ? 'Horses' : '', p.trailsurface === 'Paved' ? 'Paved' : '']],
  ['marin', 'County of Marin', p => p.TrailName, () => []],
  // Open, official routes for walkers. The county also lists ordinary roads, informal paths and Stanford's closed Jasper Ridge.
  ['sanmateo', 'San Mateo County', p => p.Trail_yesno === 'Yes' && (p.Hiking === 'Yes' || /regional|bay trail|shores trail/i.test(p.Trail_Name || p.NAME || '')) && (!p.Phase || p.Phase === 'Existing') && (/^(Open|Active)$/.test(p.Status || 'Open') || p.Status === 'Restricted' && p.TrailOwner === 'SFPUC') && !/non-system/i.test(p.RouteType || '') && p.Hiking !== 'No' && (p.Road_yesno !== 'Yes' || p.Hiking === 'Yes') && !/private|JRBP/i.test(p.TrailOwner + ' ' + p.MngAgency)
    && !/easement|landfill|\bBFI\b|tree farm|unmarked|street|offshoot|^(to|south of|bridge$|connector (to|from))\b|between|samtrans|disc line|^BCL|\b(road|rd|ave|avenue|blvd|dr|drive|way|hwy|highway|lane|ln|ct)$/i.test((p.Trail_Name || p.NAME || '').trim()) && (p.Trail_Name || p.NAME), p => [/^Yes/.test(p.Dogs) ? 'Dogs allowed' : p.Dogs === 'No' ? 'No dogs' : '', p.Biking === 'Yes' ? 'Bikes' : '', p.Equestrian === 'Yes' ? 'Horses' : '', p.SurfaceType === 'Paved' ? 'Paved' : '', p.Accessibil === 'ADA' ? 'Wheelchair access' : '', p.Status === 'Restricted' ? 'Permit needed' : '']],
  // The official Bay Trail map. Built sections only: about a third of the planned loop does not exist yet.
  ['baytrail', 'MTC Bay Trail', p => p.status === 'Existing' && `Bay Trail: ${where(p.city || p.county)}${/on street/.test(p.legend) ? ' (on street)' : ''}`, p => [p.surface === 'Paved' ? 'Paved' : '', p.class === '1' || p.class === 1 ? 'Bikes' : '']],
];
// The stretches of a line that nothing in the app follows yet.
function gaps(line) {
  const ps = G.resample(line, 10), out = []; let run = [], miss = 0; const end = () => { run.splice(run.length - miss); if (G.lineLen(run) > 250) out.push(run); run = []; miss = 0; };
  for (const p of ps) { const hit = covered([p, p]) > 0; if (hit && !run.length) continue; run.push(p); miss = hit ? miss + 1 : 0; if (miss > 12) end(); } end(); return out;
}
const tidy = s => String(s).replace(/\s*\([A-Z]{2}\d+\)$/, '').replace(/RedWood/, 'Redwood').replace(/^SF Bay Trail\/(.*) trail$/, '$1 Bay Trail').replace(/^SF Bay\b/, 'San Francisco Bay').replace(/^Loma mar redwoods$/, 'Loma Mar Redwoods').replace(/^(.*) \(Fire Road\)$/, '$1 Fire Road').replace(/^Old Haul$/, 'Old Haul Road').replace(/\s+/g, ' ').trim().replace(/\bTrl?\b\.?/g, 'Trail').replace(/\bRd\b\.?/g, 'Road').replace(/\bFr\b\.?/g, 'Fire Road').replace(/\bMtn\b\.?/g, 'Mountain').replace(/^([^a-z]{6,})$/, x => x.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()));
const counts = {};
for (const [k, label, ok, tagsOf] of A) {
  if (k === 'sanmateo' || k === 'baytrail') { have.clear(); out.forEach(t => mark(t.line, t.name)); } // compare with what made it in, not with every piece seen
  const before = out.length, pieces = read(`${gov}/${k}.json`).flatMap((f, i) => {
    const p = f.properties, n = ok(p) && tidy(ok(p)); if (!n || n.length < 4 || skip.test(n) || /unknown|unnamed|non-system|social trail|^trail\b|no name|proposed|closed|decommission|abandon|restricted|staff only|residence|utility/i.test(n) || !f.geometry) return [];
    return (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates).filter(l => l.length > 1).flatMap(l => k === 'baytrail' ? gaps(l) : [l]).map(l => ({ id: i, name: n, key: n, line: l.map(q => [q[0], q[1]]), len: G.lineLen(l), tags: {}, more: tagsOf(p) }));
  });
  for (const ws of groups(pieces)) {
    const s = G.stitch(ws.map(w => w.line)); if (!s) continue; const t = out.find(t => t.name === ws[0].name && G.nearLine(s.line[s.line.length >> 1], t.line).d < 60), total = ws.reduce((a, w) => a + w.len, 0);
    const extra = G.TAGS.filter(x => ws.reduce((a, w) => a + (w.more.includes(x) ? w.len : 0), 0) > total * (x === 'No dogs' ? .3 : .6));
    if (t) { const m = new Set([...t.tags, ...extra]); if (m.has('No dogs')) m.delete('Dogs allowed'); t.tags = G.TAGS.filter(x => m.has(x)); } // the agency knows its own dog and shade rules
    // San Mateo has long stretches of trails we only know in part. Add those stretches, not the whole trail again.
    const gap = k === 'baytrail' ? ws : k === 'sanmateo' ? ws.filter(w => covered(w.line) < .4) : ws; if (!gap.length) continue;
    if (k === 'baytrail' ? false : k === 'sanmateo' ? gap.reduce((a, w) => a + w.len, 0) < (t ? 1200 : 400) : t || dup(ws[0].name, s.line) || covered(s.line) > .6) continue;
    const n = out.length; add(`${k}-${plain(ws[0].name).replace(/ /g, '-')}-${gk(s.line[0]).replace(/[^\d]/g, '').slice(-7)}`, ws[0].name, gap, label, extra); if (out.length > n) remember(out.at(-1));
  }
  pieces.forEach(w => mark(w.line, w.name)); counts[label] = out.length - before;
}
console.log('added', counts, 'total', out.length);

// ---------- heights, then a compact file ----------
let done = 0; const rows = [], todo = [...out];
await Promise.all(Array.from({ length: 12 }, async () => {
  while (todo.length) {
    const t = todo.pop(), raw = (await G.addElevation(t.line, getTile)).prof; if (Math.min(...raw) < -60) { console.log('runs into the sea:', t.name); continue; }
    const prof = raw.map(v => Math.max(-3, v)), st = // bridges and piers sit above the water, not on its bed
      G.trailStats(t.line, prof, t.kind), n = Math.min(prof.length, Math.max(12, Math.min(70, Math.round(st.len / 150))));
    const small = Array.from({ length: n }, (_, i) => prof[Math.round(i * (prof.length - 1) / (n - 1))]);
    rows.push([t.id, t.name, t.park || '', t.src === 'OpenStreetMap' ? '' : t.src, t.kind === 'loop' ? 1 : 0, Math.round(st.len), Math.round(st.up), G.encode(t.line), small.map((v, i) => i ? v - small[i - 1] : v), t.tags.map(x => G.TAGS.indexOf(x)), t.sights]);
    if (++done % 1000 === 0) console.log(done);
  }
}));
rows.sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0])); const text = JSON.stringify(rows);
writeFileSync(new URL('../data/bay.json', import.meta.url), text); console.log(rows.length, 'trails,', (text.length / 1e6).toFixed(2), 'MB');
