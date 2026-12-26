// Map tiles: where they come from, saving them for no-signal use, and the map style.
import { tileXY, along, lineLen, cumulative, contours } from './core.js';

const USGS = 'https://basemap.nationalmap.gov/arcgis/rest/services/';
let vector; // OpenFreeMap puts a date in its tile address, so look it up once
const vectorBase = () => vector ||= fetch('https://tiles.openfreemap.org/planet').then(r => r.json()).then(j => j.tiles[0]).catch(e => { vector = null; throw e; });
const SRC = {
  map: async (z, x, y) => (await vectorBase()).replace('{z}', z).replace('{x}', x).replace('{y}', y),
  dem: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
  topo: (z, x, y) => `${USGS}USGSTopo/MapServer/tile/${z}/${y}/${x}`,
  sat: (z, x, y) => `${USGS}USGSImageryOnly/MapServer/tile/${z}/${y}/${x}`,
  otm: (z, x, y) => `https://tile.opentopomap.org/${z}/${x}/${y}.png`,
  font: (f, r) => `https://tiles.openfreemap.org/fonts/${encodeURIComponent(f)}/${r}`,
};
// Saved tiles are filed under a made-up address, so a changed server address still finds them.
const keyOf = path => 'https://saved.invalid/' + path;
const find = async path => 'caches' in window ? caches.match(keyOf(path)) : undefined;
async function download(path, signal) {
  const [src, ...a] = path.split('/'), url = await SRC[src](...a);
  const r = await fetch(url, { signal: signal || AbortSignal.timeout(30000) });
  if (!r.ok) { const e = new Error('tile ' + r.status); e.status = r.status; throw e; }
  return r;
}
async function load(path, signal) {
  const hit = await find(path); if (hit) return hit.arrayBuffer();
  const r = await download(path, signal), copy = r.clone();
  if ('caches' in window) caches.open('fr-seen').then(c => c.put(keyOf(path), copy)).catch(() => {});
  return r.arrayBuffer();
}
// Keep the "recently seen" tiles from growing forever.
export async function trim() {
  if (!('caches' in window)) return;
  const c = await caches.open('fr-seen'), ks = await c.keys();
  if (ks.length > 4000) await Promise.all(ks.slice(0, ks.length - 3000).map(k => c.delete(k)));
}

// ---------- heights ----------
const heights = new Map();
export function getHeights(z, x, y) {
  const k = `${z}/${x}/${y}`;
  if (heights.has(k)) return heights.get(k);
  const job = (async () => {
    const img = await createImageBitmap(new Blob([await load('dem/' + k)], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const cv = document.createElement('canvas'); cv.width = cv.height = 256;
    const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0); img.close?.();
    const d = g.getImageData(0, 0, 256, 256).data, h = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
    return { h };
  })();
  heights.set(k, job); job.catch(() => heights.delete(k));
  if (heights.size > 40) heights.delete(heights.keys().next().value);
  return job;
}

// ---------- offline ----------
export const inUS = p => (p[0] > -125 && p[0] < -66.5 && p[1] > 24.3 && p[1] < 49.4) || (p[0] > -161 && p[0] < -154 && p[1] > 18 && p[1] < 23) || (p[0] > -170 && p[0] < -129.9 && p[1] > 54 && p[1] < 72);
export function tilesFor(line) {
  const L = lineLen(line), cum = cumulative(line), set = new Set(), long = L > 40000, us = inUS(line[0]);
  const plan = [['map', 0, 14], ['dem', 5, 13], ...(us ? [['topo', 11, long ? 14 : 16]] : [])];
  for (let m = 0; m <= L; m += 200) {
    const p = along(line, m, cum);
    for (const [s, a, b] of plan) for (let z = a; z <= b; z++) {
      const [x, y] = tileXY(p, z), r = z < 9 ? 0 : Math.min(1, 900 / (40075017 * Math.cos(p[1] * Math.PI / 180) / 2 ** z)), n = 2 ** z;
      for (let i = Math.floor(x - r); i <= x + r; i++) for (let j = Math.floor(y - r); j <= y + r; j++) if (j >= 0 && j < n) set.add(`${s}/${z}/${(i + n) % n}/${j}`);
    }
  }
  for (const f of ['Noto Sans Regular', 'Noto Sans Bold']) for (const r of ['0-255', '256-511', '8192-8447']) set.add(`font/${f}/${r}.pbf`);
  return [...set];
}
export async function saveOffline(id, line, tick) {
  const c = await caches.open('fr-keep-' + id), list = tilesFor(line), all = list.length; let done = 0, bad = 0, bytes = 0, full = false;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (list.length && !full) {
      const path = list.pop();
      try {
        if (!await c.match(keyOf(path))) {
          let r = await find(path);
          for (let n = 1; !r; n++) try { r = await download(path); } catch (e) { if (e.status === 404 || e.status === 204) break; if (n === 3) throw e; await new Promise(k => setTimeout(k, 900 * n)); }
          if (r) { const b = await r.blob(); bytes += b.size; try { await c.put(keyOf(path), new Response(b)); } catch { full = true; bad++; } }
        }
      } catch { bad++; }
      tick(++done, all);
    }
  }));
  return { bad, all, bytes, full };
}
export const dropOffline = id => caches.delete('fr-keep-' + id);

// ---------- style ----------
let contourUnit = { m: 0.3048, step: 40, major: 200, name: 'ft' };
export const setContourUnit = metric => { contourUnit = metric ? { m: 1, step: 10, major: 50, name: 'm' } : { m: 0.3048, step: 40, major: 200, name: 'ft' }; made.clear(); };
const made = new Map();
export async function drawContours(map) {
  const z = map.getZoom(), src = map.getSource('contour'); if (!src) return;
  if (z < 11.8 || map.getLayoutProperty('contour', 'visibility') === 'none') return src.setData({ type: 'FeatureCollection', features: [] });
  const b = map.getBounds(), dz = z < 13 ? 11 : z < 14 ? 12 : 13, wide = z < 13 ? 5 : z < 14 ? 2.5 : 1, step = contourUnit.step * wide, major = contourUnit.major * wide;
  const [x0, y0] = tileXY([b.getWest(), b.getNorth()], dz).map(Math.floor), [x1, y1] = tileXY([b.getEast(), b.getSouth()], dz).map(Math.floor), jobs = [];
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > 20) return;
  const run = drawContours.run = (drawContours.run || 0) + 1;
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    const k = [dz, x, y, step, contourUnit.name].join();
    if (!made.has(k)) { if (made.size > 60) made.delete(made.keys().next().value); made.set(k, getHeights(dz, x, y).then(({ h }) => contours(h, dz, x, y, step, contourUnit.m).map(q => ({ type: 'Feature', properties: { big: q.l % major === 0, t: `${q.l} ${contourUnit.name}` }, geometry: { type: 'LineString', coordinates: q.c } }))).catch(() => { made.delete(k); return []; })); }
    jobs.push(made.get(k));
  }
  const f = (await Promise.all(jobs)).flat();
  if (run === drawContours.run) src.setData({ type: 'FeatureCollection', features: f });
}

export const LAYERS = { map: 'Trail map', topo: 'Topo', sat: 'Satellite' };
export function setBase(map, base, us) {
  const show = (id, on) => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  for (const l of map.getStyle().layers) { const g = l.metadata?.g; if (g) show(l.id, g === base || (g === 'usgs' && base === 'topo' && us) || (g === 'otm' && base === 'topo' && !us) || (g === 'names' && base !== 'topo')); }
  drawContours(map);
}
export function register() {
  maplibregl.addProtocol('t', async (p, ab) => {
    try { return { data: await load(decodeURIComponent(p.url.slice(4)), ab.signal) }; }
    catch (e) { if (e.status === 404 || e.status === 204) return { data: new ArrayBuffer(0) }; throw e; }
  });
}
const cls = (k, ...v) => ['in', ['get', k], ['literal', v]];
const by = (...s) => ['interpolate', ['exponential', 1.5], ['zoom'], ...s];
const NAME = ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']];
export function style(metric) {
  const m = { g: 'map' }, n = { g: 'names' }, o = 'omt', halo = { 'text-halo-color': '#fffffff0', 'text-halo-width': 1.6 };
  const fill = (id, sl, filter, color, op = 1) => ({ id, type: 'fill', source: o, 'source-layer': sl, filter, metadata: m, paint: { 'fill-color': color, 'fill-opacity': op } });
  const road = (id, filter, color, width, extra = {}) => ({ id, type: 'line', source: o, 'source-layer': 'transportation', filter, metadata: m, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width, ...extra } });
  const text = (id, sl, filter, field, size, color, extra = {}, meta = n, font = 'Noto Sans Regular') => ({ id, type: 'symbol', source: o, 'source-layer': sl, filter, metadata: meta, layout: { 'text-field': field, 'text-size': size, 'text-font': [font], 'text-max-width': 8, ...extra }, paint: { 'text-color': color, ...halo } });
  const OSM = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
  return {
    version: 8, glyphs: 't://font/{fontstack}/{range}.pbf',
    sources: {
      omt: { type: 'vector', tiles: ['t://map/{z}/{x}/{y}'], maxzoom: 14, attribution: `<a href="https://openfreemap.org">OpenFreeMap</a> © OpenMapTiles, ${OSM}` },
      dem: { type: 'raster-dem', tiles: ['t://dem/{z}/{x}/{y}'], tileSize: 256, maxzoom: 13, encoding: 'terrarium', attribution: 'Terrain: Mapzen, USGS and others' },
      ground: { type: 'raster-dem', tiles: ['t://dem/{z}/{x}/{y}'], tileSize: 256, maxzoom: 13, encoding: 'terrarium' }, // the same tiles, for 3D
      topo: { type: 'raster', tiles: ['t://topo/{z}/{x}/{y}'], tileSize: 256, maxzoom: 16, attribution: 'USGS' },
      sat: { type: 'raster', tiles: ['t://sat/{z}/{x}/{y}'], tileSize: 256, maxzoom: 16, attribution: 'USGS' },
      otm: { type: 'raster', tiles: ['t://otm/{z}/{x}/{y}'], tileSize: 256, maxzoom: 17, attribution: `${OSM}, © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)` },
      contour: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      trail: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      track: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      heads: { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, cluster: true, clusterRadius: 34, clusterMaxZoom: 11 },
      me: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#eef1e6' } },
      fill('wood', 'landcover', cls('class', 'wood', 'forest'), '#cfe0bf'), fill('grass', 'landcover', cls('class', 'grass'), '#e0ebcf'),
      fill('rock', 'landcover', cls('class', 'rock'), '#dedcd6'), fill('sand', 'landcover', cls('class', 'sand'), '#f3e9c6'),
      fill('wet', 'landcover', cls('class', 'wetland'), '#cfe3da'), fill('ice', 'landcover', cls('class', 'ice'), '#f5fbff'),
      fill('town', 'landuse', cls('class', 'residential', 'commercial', 'industrial', 'suburb', 'neighbourhood'), '#e6e4df', .8),
      { id: 'shade', type: 'hillshade', source: 'dem', metadata: m, paint: { 'hillshade-exaggeration': .42, 'hillshade-shadow-color': '#3d4a3f', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#5b6a58' } },
      fill('water', 'water', ['!=', ['get', 'brunnel'], 'tunnel'], '#9fcbe6'),
      { id: 'stream', type: 'line', source: o, 'source-layer': 'waterway', metadata: m, paint: { 'line-color': '#6fb0d6', 'line-width': by(9, .5, 14, 1.4, 18, 4) } },
      { id: 'contour', type: 'line', source: 'contour', metadata: m, minzoom: 11.8, paint: { 'line-color': '#a06a35', 'line-opacity': ['case', ['get', 'big'], .65, .32], 'line-width': ['case', ['get', 'big'], 1.1, .7] } },
      { id: 'park', type: 'line', source: o, 'source-layer': 'park', metadata: m, paint: { 'line-color': '#4d8a52', 'line-width': 1.3, 'line-opacity': .6, 'line-dasharray': [4, 2] } },
      road('minorc', cls('class', 'minor', 'service', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'), '#b9b4aa', by(9, .6, 14, 3.4, 18, 15)),
      road('minor', cls('class', 'minor', 'service', 'tertiary'), '#ffffff', by(11, .4, 14, 2, 18, 12)),
      road('major', cls('class', 'secondary', 'primary', 'trunk', 'motorway'), '#fbe3a4', by(8, .6, 14, 3, 18, 14)),
      road('trackl', cls('class', 'track'), '#8a6a45', by(12, .8, 16, 2), { 'line-dasharray': [5, 2] }),
      road('path', cls('class', 'path'), '#8c3b2a', by(11, .7, 14, 1.4, 17, 2.4), { 'line-dasharray': [2.5, 1.4] }),
      { id: 'house', type: 'fill', source: o, 'source-layer': 'building', minzoom: 14, metadata: m, paint: { 'fill-color': '#cfc8bd' } },
      { id: 'usgs', type: 'raster', source: 'topo', metadata: { g: 'usgs' }, layout: { visibility: 'none' } },
      { id: 'otm', type: 'raster', source: 'otm', metadata: { g: 'otm' }, layout: { visibility: 'none' } },
      { id: 'sat', type: 'raster', source: 'sat', metadata: { g: 'sat' }, layout: { visibility: 'none' } },
      { id: 'trailc', type: 'line', source: 'trail', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': by(9, 4.5, 15, 8.5) } },
      { id: 'trail', type: 'line', source: 'trail', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#d2341a', 'line-width': by(9, 2.6, 15, 5) } },
      { id: 'track', type: 'line', source: 'track', filter: ['!', ['get', 'gap']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1558d6', 'line-width': by(9, 2.6, 15, 4.5) } },
      { id: 'trackgap', type: 'line', source: 'track', filter: ['get', 'gap'], paint: { 'line-color': '#1558d6', 'line-width': 3, 'line-dasharray': [1, 1.4] } },
      { id: 'contourt', type: 'symbol', source: 'contour', metadata: m, minzoom: 12.5, filter: ['get', 'big'], layout: { 'symbol-placement': 'line', 'symbol-spacing': 320, 'text-field': ['get', 't'], 'text-size': 10, 'text-font': ['Noto Sans Regular'] }, paint: { 'text-color': '#7c4d20', ...halo } },
      text('streamt', 'waterway', ['has', 'name'], NAME, 11, '#2b6d96', { 'symbol-placement': 'line' }),
      text('watert', 'water_name', ['has', 'name'], NAME, 12, '#2b6d96'),
      { ...text('patht', 'transportation_name', cls('class', 'path', 'track'), NAME, 11.5, '#74301f', { 'symbol-placement': 'line', 'symbol-spacing': 260 }), minzoom: 13 },
      { ...text('roadt', 'transportation_name', cls('class', 'minor', 'tertiary', 'secondary', 'primary'), NAME, 11, '#55524c', { 'symbol-placement': 'line', 'symbol-spacing': 300 }), minzoom: 13 },
      { ...text('poit', 'poi', cls('subclass', 'camp_site', 'alpine_hut', 'wilderness_hut', 'shelter', 'drinking_water', 'toilets', 'parking', 'information', 'viewpoint', 'picnic_site', 'waterfall', 'ranger_station'), ['match', ['get', 'subclass'], 'drinking_water', 'Water', 'toilets', 'Toilets', 'parking', ['coalesce', NAME, 'Parking'], ['coalesce', NAME, '']], 11, '#1c5a86'), minzoom: 14 },
      text('peakt', 'mountain_peak', ['has', 'name'], ['concat', '▲\n', NAME, ['case', ['has', 'ele'], ['concat', '\n', ['to-string', ['get', metric ? 'ele' : 'ele_ft']], metric ? ' m' : ' ft'], '']], 11.5, '#40352a', {}, n, 'Noto Sans Bold'),
      text('placet', 'place', cls('class', 'city', 'town', 'village', 'state', 'country'), NAME, ['interpolate', ['linear'], ['zoom'], 3, 11, 12, 15], '#2f3430', {}, n, 'Noto Sans Bold'),
      { id: 'clus', type: 'circle', source: 'heads', filter: ['has', 'point_count'], paint: { 'circle-color': '#1c6b47', 'circle-radius': 17, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } },
      { id: 'clust', type: 'symbol', source: 'heads', filter: ['has', 'point_count'], layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Bold'], 'text-size': 14, 'text-allow-overlap': true }, paint: { 'text-color': '#fff' } },
      { id: 'head', type: 'circle', source: 'heads', filter: ['!', ['has', 'point_count']], paint: { 'circle-color': '#d2341a', 'circle-radius': 9, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } },
      { id: 'headt', type: 'symbol', source: 'heads', filter: ['!', ['has', 'point_count']], layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 12.5, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-max-width': 9 }, paint: { 'text-color': '#8f2413', ...halo } },
    ],
  };
}
