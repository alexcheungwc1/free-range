import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as G from '../core.js';

const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const M = 1 / 111195; // degrees of latitude per metre
const straight = Array.from({ length: 101 }, (_, i) => [-122, 37 + i * 20 * M, 100 + i]); // 2 km north, climbing 100 m
const trail = (line, kind) => ({ line, kind, cum: G.cumulative(line) });
const walk = (t, tr, from, to, step, t0, lon = -122) => { let k = t0; for (let m = from; step > 0 ? m <= to : m >= to; m += step) { const p = [lon, 37 + m * M]; G.addFix(t, { lon: p[0], lat: p[1], acc: 6, t: k += 15000, z: 100 }, tr); if (tr) t.last = G.progress(t, p, tr); } return k; };

test('distance and nearest point', () => {
  near(G.lineLen(straight), 2000, 2);
  const n = G.nearLine([-122 + 50 * M / Math.cos(37 * Math.PI / 180), 37 + 990 * M], straight);
  near(n.d, 50, 1); near(n.m, 990, 1);
});
test('climb ignores small wobble but counts real hills', () => {
  const c = G.climb([100, 102, 99, 101, 150, 148, 151, 200, 100]); near(c.up, 100, 3); near(c.down, 100, 3);
});
test('climb is about right on a wobbly slope', () => { const z = Array.from({ length: 300 }, (_, i) => i + 2 * Math.sin(i * 1.7)); near(G.climb(z).up, 299, 8); });
test('out and back doubles distance and counts both climbs', () => {
  const s = G.trailStats(straight, [0, 50, 20, 100], 'out'); near(s.len, 4000, 4); near(s.up, 160, 1);
});
test('GPS filter: standing still adds nothing, jumps and bad fixes are dropped', () => {
  const t = G.newTrack(); let k = 0;
  for (let i = 0; i < 100; i++) G.addFix(t, { lon: -122 + (i % 3) * 2 * M, lat: 37, acc: 12, t: k += 2000 });
  assert.equal(t.len, 0);
  assert.equal(G.addFix(t, { lon: -122, lat: 37.01, acc: 5, t: k += 2000 }), false);
  assert.equal(G.addFix(t, { lon: -122, lat: 37.0002, acc: 90, t: k += 20000 }), false);
});
test('a real relocation is accepted once it persists', () => {
  const t = G.newTrack(); let k = 0, n = 0; G.addFix(t, { lon: -122, lat: 37, acc: 5, t: k += 1000 });
  for (let i = 0; i < 8; i++) n += G.addFix(t, { lon: -122, lat: 37.05, acc: 5, t: k += 1000 }); assert.equal(n, 1);
});
test('out and back progress counts down past the turnaround', () => {
  const tr = trail(straight, 'out'), t = G.newTrack(); let k = walk(t, tr, 0, 2000, 20, 0);
  near(t.last.left, 2000, 30); assert.ok(t.turned); walk(t, tr, 1980, 500, -20, k); near(t.last.left, 500, 30); near(t.len, 3500, 50);
});
test('loop progress works in both directions', () => {
  const ring = Array.from({ length: 73 }, (_, i) => { const a = i * 5 * Math.PI / 180; return [-122 + 500 * M * Math.sin(a) / Math.cos(37 * Math.PI / 180), 37 + 500 * M * Math.cos(a)]; });
  const tr = trail(ring, 'loop'), L = tr.cum.at(-1);
  for (const way of [ring, [...ring].reverse()]) { const t = G.newTrack(); let p, k = 0; way.slice(0, 55).forEach(q => { G.addFix(t, { lon: q[0], lat: q[1], acc: 5, t: k += 40000 }, tr); p = G.progress(t, q, tr); }); near(p.left, L / 4, 40); }
});
test('a locked phone is filled in along the trail', () => {
  const bend = [[-122, 37], [-122, 37 + 1000 * M], [-122 + 1000 * M / Math.cos(37 * Math.PI / 180), 37 + 1000 * M]], tr = trail(bend, 'one'), t = G.newTrack();
  const k = walk(t, tr, 0, 500, 20, 0), q = [bend[2][0] - 500 * M / Math.cos(37 * Math.PI / 180), bend[2][1]];
  G.addFix(t, { lon: q[0], lat: q[1], acc: 6, t: k + 15 * 60000 }, tr); near(t.len, 1500, 40);
});
test('GPX survives a round trip', () => {
  const g = G.fromGPX(G.toGPX('Bob & "Jo" <3', straight)); assert.equal(g.name, 'Bob & "Jo" <3'); assert.equal(g.line.length, 101); near(g.line[50][1], straight[50][1], 1e-6);
  assert.equal(G.fromGPX('<gpx></gpx>'), null);
});
test('stitch joins shuffled, flipped pieces and finds loops', () => {
  const s = G.stitch([straight.slice(40, 71).reverse(), straight.slice(0, 41), straight.slice(70)]); near(G.lineLen(s.line), 2000, 2); assert.equal(s.kind, 'line');
  const sq = [[0, 0], [0, .01], [.01, .01], [.01, 0]]; assert.equal(G.stitch(sq.map((p, i) => [p, sq[(i + 1) % 4]])).kind, 'loop');
});
test('contours follow a slope', () => {
  const h = new Float32Array(65536).map((_, i) => i % 256), c = G.contours(h, 13, 1310, 3170, 50, 1);
  assert.deepEqual(c.map(q => q.l).sort((a, b) => a - b).filter(l => l), [50, 100, 150, 200, 250]); assert.ok(c.find(q => q.l === 100).c.length > 60);
});
test('sunset is right north and south, whatever the time of day', () => {
  // San Francisco: published times. Queenstown: worked out by hand from latitude, longitude and solstice declination.
  for (const [p, at, want] of [[[-122.42, 37.77], '2026-06-21T12:00-07:00', '2026-06-21T20:35-07:00'], [[-122.42, 37.77], '2026-12-21T12:00-08:00', '2026-12-21T16:54-08:00'], [[-122.42, 37.77], '2026-12-21T07:00-08:00', '2026-12-21T16:54-08:00'], [[168.66, -45.03], '2026-06-21T12:00+12:00', '2026-06-21T17:09+12:00']]) near((G.sunset(p, Date.parse(at)) - Date.parse(want)) / 6e4, 0, 5);
});
test('built-in hikes are complete and plausible', () => {
  const ts = JSON.parse(readFileSync(new URL('../data/trails.json', import.meta.url))); assert.ok(ts.length >= 50); assert.equal(new Set(ts.map(t => t.id)).size, ts.length);
  for (const t of ts) {
    const line = G.unpack(t.g); let v = 0; const prof = t.prof.map(d => v += d), s = G.trailStats(line, prof, t.kind);
    assert.ok(line.length > 5 && line.every(p => p.every(Number.isFinite)), t.id); assert.ok(s.high < 6000 && s.low > -100, t.id); assert.ok(s.len > 1000, t.id);
    if (t.kind === 'loop') assert.ok(G.dist(line[0], line.at(-1)) < 60, t.id + ' does not close');
  }
});
test('a route back the same way is out and back, a real loop is not', () => {
  const half = G.turnsBack([...straight, ...straight.slice(0, -1).reverse()]); near(G.lineLen(half), 2000, 5);
  const e = .01, sq = [[-122, 37], [-122 + e, 37], [-122 + e, 37 + e], [-122, 37 + e], [-122, 37]]; assert.equal(G.turnsBack(sq), null); assert.equal(G.turnsBack(straight), null);
});
test('text lines survive a round trip', () => {
  const l = [[-122.12345, 37.5], [-122.12, 37.50321], [179.99999, -45.00001], [0, 0]]; assert.deepEqual(G.decode(G.encode(l)), l); assert.deepEqual(G.decode(G.encode(l), 1), [l[0]]);
});
test('sights: only close ones, best first when there are too many, in walking order', () => {
  const at = (n, k, m, side = 0, w = 0) => ({ n, k, p: [-122 + side * M / Math.cos(37 * Math.PI / 180), 37 + m * M], w });
  const ps = [at('Top', 'Peak', 1900, 50), at('Far peak', 'Peak', 900, 400), at('Falls', 'Waterfall', 500, 80), at('Pond', 'Lake', 100, 200), at('Stone', 'Rock', 1200)];
  const s = G.sightsOn(straight, ps); assert.deepEqual(s.map(x => x[0]), ['Pond', 'Falls', 'Stone', 'Top']); near(s[1][2], 500, 2);
  assert.deepEqual(G.sightsOn(straight, ps, 2).map(x => x[0]), ['Falls', 'Top']);
});
test('tags come only from what the map says', () => {
  const w = (tags, len = 100) => ({ tags, len });
  assert.deepEqual(G.tagsFrom([w({ highway: 'path' })], [], straight), []);
  assert.deepEqual(G.tagsFrom([w({ dog: 'leashed', surface: 'asphalt' }), w({ dog: 'yes', surface: 'asphalt' })], [['A', 'Waterfall', 0]], straight), ['Dogs allowed', 'Waterfall', 'Paved']);
  assert.deepEqual(G.tagsFrom([w({ dog: 'no' }, 40), w({ dog: 'yes' }, 60)], [], straight), ['No dogs']); // part of the way is enough to rule dogs out
});
test('built-in hikes have tags, photos with credits, and sights that sit on the route', () => {
  for (const t of JSON.parse(readFileSync(new URL('../data/trails.json', import.meta.url)))) {
    assert.ok(t.tags.length && t.tags.every(x => G.TAGS.includes(x)), t.id); assert.ok(!(t.tags.includes('No dogs') && t.tags.includes('Dogs allowed')), t.id);
    assert.ok(t.photos.length, t.id + ' has no photo'); for (const p of t.photos) assert.ok(/^\w\/\w\w\/.+\.jpe?g$/i.test(p[0]) && p[2], t.id + ' ' + p);
    const L = G.lineLen(G.unpack(t.g)); for (const s of t.sights) assert.ok(s[2] >= 0 && s[2] <= L + 60, t.id + ' ' + s[0]);
  }
});
test('Bay Area trails are complete and plausible', () => {
  const ts = JSON.parse(readFileSync(new URL('../data/bay.json', import.meta.url))); assert.ok(ts.length > 3000, String(ts.length)); assert.equal(new Set(ts.map(t => t[0])).size, ts.length, 'ids repeat');
  for (const [id, name, , , loop, len, up, enc, dz, tags, sights] of ts) {
    const l = G.decode(enc); let v = 0; const z = dz.map(d => v += d);
    assert.ok(name && l.length > 1 && l.every(p => p[0] > -123.8 && p[0] < -120.8 && p[1] > 36.5 && p[1] < 39.3), id); assert.ok(z.length > 1 && z.every(h => h > -60 && h < 1500), id + ' ' + z);
    near(len / (G.lineLen(l) * (loop ? 1 : 2)), 1, .02); assert.ok(up >= 0 && tags.every(i => G.TAGS[i]) && sights.every(s => s.length === 5), id);
  }
});
