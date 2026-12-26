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
