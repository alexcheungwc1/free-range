// Downloads the public data behind data/bay.json. Safe to stop and run again: it skips what it already has.
//   node tools/get-bay.mjs <osm folder> <agency folder>
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { OVERPASS } from '../core.js';
const [osm, gov] = process.argv.slice(2), wait = ms => new Promise(r => setTimeout(r, ms)), H = { 'User-Agent': 'hike-app-build' }, BOX = '-123.1,36.9,-121.2,38.9';
mkdirSync(osm, { recursive: true }); mkdirSync(gov, { recursive: true });

// Agencies that publish trails as public domain or for open reuse.
const A = (n, org, name) => `https://services${n}.arcgis.com/${org}/arcgis/rest/services/${name}/FeatureServer/0`;
const AGENCIES = {
  usgs: ['https://carto.nationalmap.gov/arcgis/rest/services/transportation/MapServer/37', 'name IS NOT NULL'], midpen: [A(2, 'qmhndvC947rDNl6t', 'Trail_(public)')], nps: [A(2, 'FiaPA4ga0iQKduv3', 'National_Park_Service_Trails')],
  sanmateo: ['https://services1.arcgis.com/4usxdjWKL0Lq9x6D/arcgis/rest/services/SanMateoCounty_Trails/FeatureServer/2'],
  baytrail: [A(3, 'i2dkYWmb4wHvYPda', 'bay_trail'), "status='Existing'"],
  marinparks: [A(6, 'T8eS7sop5hLmgRRH', 'MCOSD_Published_Roads_Trails_view')], marin: [A(6, 'T8eS7sop5hLmgRRH', 'Trails')],
};
for (const [k, [url, where = '1=1']] of Object.entries(AGENCIES)) {
  const f = `${gov}/${k}.json`, all = []; if (existsSync(f)) continue;
  for (;;) {
    const q = new URLSearchParams({ where, outFields: '*', outSR: 4326, geometryPrecision: 5, geometry: BOX, geometryType: 'esriGeometryEnvelope', inSR: 4326, resultOffset: all.length, resultRecordCount: 500, f: 'geojson' });
    const j = await (await fetch(`${url}/query?${q}`, { headers: H, signal: AbortSignal.timeout(60000) })).json(); if (!j.features) throw new Error(k + ' ' + JSON.stringify(j).slice(0, 200));
    all.push(...j.features); if (j.features.length < 500) break;
  }
  writeFileSync(f, JSON.stringify(all)); console.log(k, all.length);
}

// OpenStreetMap, one small tile at a time: t = trails, p = parks, r = parks made of several pieces, s = sights.
const jobs = [];
for (let y = 36.9; y < 38.85; y += .4) for (let x = -123.1; x < -121.25; x += .4) {
  const b = [y, x, y + .4, x + .4].map(v => v.toFixed(2)).join(), k = `${y.toFixed(1)}_${x.toFixed(1)}`;
  jobs.push([`t_${k}`, `way["highway"~"^(path|footway|track|steps|bridleway|cycleway)$"]["name"](${b});out tags geom;`]);
  jobs.push([`p_${k}`, `(way["leisure"~"^(park|nature_reserve)$"]["name"](${b});way["boundary"~"^(national_park|protected_area)$"]["name"](${b}););out tags geom;`]);
  jobs.push([`r_${k}`, `(relation["leisure"~"^(park|nature_reserve)$"]["name"](${b});relation["boundary"~"^(national_park|protected_area)$"]["name"](${b}););out body geom;`]);
  jobs.push([`s_${k}`, `(nwr["name"]["natural"~"^(peak|arch|water|beach|rock|cave_entrance)$"](${b});nwr["name"]["waterway"="waterfall"](${b});nwr["tourism"~"^(viewpoint|camp_site)$"]["name"](${b}););out tags center;`]);
}
for (const [k, q] of jobs) while (!existsSync(`${osm}/${k}.json`)) try {
  const r = await fetch(OVERPASS[0], { method: 'POST', headers: H, body: new URLSearchParams({ data: '[out:json][timeout:55];' + q }), signal: AbortSignal.timeout(90000) }), t = await r.text();
  if (!r.ok) { await wait((+r.headers.get('retry-after') || 10) * 1000); continue; }
  if (JSON.parse(t).remark) { await wait(8000); continue; }
  writeFileSync(`${osm}/${k}.json`, t); console.log(k); await wait(4000);
} catch (e) { console.log(k, e.message); await wait(8000); }
