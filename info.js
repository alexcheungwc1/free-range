// Photos, tags and sights for a trail.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// ---------- photos, from Wikimedia Commons ----------
// A photo is [path on Commons, photographer, licence]. The path ends with the file name.
const file = p => p[0].split('/').slice(2).join('/');
const src = (p, w) => { const [a, b] = p[0].split('/'), f = encodeURIComponent(file(p)); return `https://upload.wikimedia.org/wikipedia/commons/thumb/${a}/${b}/${f}/${w}px-${f}`; };
const img = (p, w, cls, alt = '') => `<img class="${cls}" src="${esc(src(p, w))}" alt="${esc(alt)}" loading="lazy" decoding="async" crossorigin="anonymous">`;
const title = p => file(p).replace(/\.\w+$/, '').replace(/_/g, ' ');
export const thumb = p => img(p, 330, 'thumb');
// The big photo behind a title, and the blurred copy that tints the page around it.
export const shot = p => img(p, 960, 'shot').replace('loading="lazy"', 'fetchpriority="high"');
export const glow = p => img(p, 330, 'glow');
export const credit = p => `Photo: ${esc(p[1] || 'unknown')}, ${esc(p[2])}`;
export const lead = (t, sub) => !t.photos?.length || t.nearby ? `<div class="name"><h3>${esc(t.name)}</h3><small>${sub}</small></div>` : `<button class="lead" data-a="photo" data-v="0" aria-label="${esc(t.name)}, open photo">${shot(t.photos[0])}<span><b>${esc(t.name)}</b><small>${sub}</small></span></button>${glow(t.photos[0])}`;
export function strip(t) {
  const from = t.nearby ? 0 : 1; if (!(t.photos?.length > from)) return '';
  return `<div class="pics">${t.photos.map((p, i) => i < from ? '' : `<button data-a="photo" data-v="${i}" aria-label="Open photo: ${esc(title(p))}">${img(p, 500, '')}</button>`).join('')}</div>${t.nearby ? '<p class="small">Taken near this trail, not always on it.</p>' : ''}`;
}
export function full(t, i) {
  const p = t.photos[i], n = t.photos.length;
  return `${img(p, 960, 'pic', title(p))}<p class="small">${esc(title(p))}. Photo: ${esc(p[1] || 'unknown')}, ${esc(p[2])}, <a href="https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file(p))}" target="_blank" rel="noopener">Wikimedia Commons</a>, resized.</p>
  <div class="btns">${n > 1 ? `<button class="btn" data-a="photo" data-v="${(i + n - 1) % n}">Previous</button><button class="btn" data-a="photo" data-v="${(i + 1) % n}">Next</button>` : ''}<button class="btn" data-a="close">Close</button></div>`;
}
export const keepPhotos = t => t.photos?.forEach((p, i) => { fetch(src(p, i || t.nearby ? 500 : 960), { mode: 'cors' }).catch(() => {}); });
const strip2 = s => (new DOMParser().parseFromString(s || '', 'text/html').body.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
export async function findPhotos(t) {
  const [x, y] = t.line[t.line.length >> 1], q = new URLSearchParams({ action: 'query', format: 'json', origin: '*', generator: 'geosearch', ggscoord: `${y.toFixed(4)}|${x.toFixed(4)}`, ggsradius: Math.round(Math.max(500, Math.min(2000, t.cum.at(-1) / 2))), ggslimit: 40, ggsnamespace: 6, prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiextmetadatafilter: 'Artist|LicenseShortName|Categories' });
  const r = await fetch('https://commons.wikimedia.org/w/api.php?' + q, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json(); if (j.error) throw new Error(j.error.code);
  // Most geotagged photos are of species, buildings or events. Keep scenery, clearest matches first.
  const about = p => p.title + ' ' + (p.imageinfo?.[0]?.extmetadata?.Categories?.value || ''), nice = p => /trail|view|lake|peak|falls|ridge|beach|creek|hills|canyon|valley|redwood|park|coast/i.test(p.title), scenic = p => nice(p) || /\btrails\b|hiking|views (of|from)|landscapes|waterfalls|sunsets/i.test(about(p));
  return Object.values(j.query?.pages || {}).filter(p => scenic(p) && !/fungi|mushroom|agaric|observer|iNaturalist|species|specimen|flora of|fauna|insect|spider|\bbirds?\b|\bzoo\b|golf|wildlife|\bISS\d|view of earth|nasa|navy|\bbus(es)?\b|parking|airport|airline|reptil|amphib|mammal|plantae|botan|lichen|taxon|larva|\bnewts?\b|salamander|taricha|snake|lizard|frogs?\b|toads?\b|turtle|butterfl|moths?\b|beetle|\bbees?\b|caterpillar|squirrel|deer\b|coyotes?\b|hawks?\b|\bowls?\b|close-?ups?|macro|people|portrait|event|protest|vehicle|train|aircraft|graffiti|interior|railroad|railway|\bships?\b|\bauto|\bgalls?\b|closed|\broad\b.*sign/i.test(about(p))).sort((a, b) => nice(b) - nice(a) || a.index - b.index).flatMap(p => {
    const i = p.imageinfo?.[0], m = i?.extmetadata || {}, l = m.LicenseShortName?.value || ''; if (!i || i.mime !== 'image/jpeg' || i.width < 1000 || i.width < i.height || i.width > i.height * 2.4 || /^File:[A-Z][a-z]+ [a-z]+(us|a|um|is|ii|ens|ae)\b/.test(p.title) ||  !/^(CC|Public)/i.test(l) || /map|sign|plaque|building|house|station|school|logo|church|store|street|car\b|aerial/i.test(p.title)) return [];
    return [[decodeURIComponent(new URL(i.url).pathname.split('/commons/')[1]), strip2(m.Artist?.value), l]];
  }).slice(0, 5);
}

// ---------- tags ----------
const paw = '<circle cx="7" cy="10" r="1.8"/><circle cx="10.5" cy="6.5" r="1.8"/><circle cx="14.5" cy="6.5" r="1.8"/><circle cx="18" cy="10" r="1.8"/><path d="M12.5 11.5c-2.500 0-5 3-5 5.200 0 2.800 3 2 5 2s5 .8 5-2c0-2.200-2.500-5.200-5-5.200z"/>';
const ICON = {
  'Dogs allowed': paw, 'No dogs': paw + '<path d="M4 4l16 16"/>', Views: '<path d="M2 19l6.500-10 4 6 2.500-3.500L22 19z"/><circle cx="17" cy="6" r="2"/>', Waterfall: '<path d="M4 4h16M8 4v11M12 4v13M16 4v11M4 20q2-2 4 0t4 0 4 0 4 0"/>', Lake: '<path d="M3 9q2.300-2.500 4.500 0t4.500 0 4.500 0T21 9M3 15q2.300-2.500 4.500 0t4.500 0 4.500 0 4.500 0"/>', Beach: '<path d="M4 11a8 8 0 0 1 15-3zM11.500 9.500L15 20M3 20h18"/>', Forest: '<path d="M12 3l5 7h-3l4 6H6l4-6H7zM12 16v5"/>', Wildflowers: '<circle cx="12" cy="8" r="2"/><path d="M12 6c-3-5 3-5 0 0M14 8c5-3 5 3 0 0M12 10c3 5-3 5 0 0M10 8c-5 3-5-3 0 0M12 13v8M12 18c2-3 4-3 5-3"/>', 'No shade': '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>', Rocky: '<path d="M3 19l3-7 5-2 3 4 4-1 3 6zM11 10l1 9"/>', Scramble: '<path d="M4 21V9l6-5 4 5 6 3v9M10 4l1 8-3 4 4 5"/>', Camping: '<path d="M3 20L12 5l9 15zM12 5l-1-2M12 5l1-2M12 12l-4 8M12 12l4 8"/>', Paved: '<path d="M8 3L4 21M16 3l4 18M12 4v3M12 10.500v3M12 17v3"/>', Stairs: '<path d="M3 20h5v-5h5v-5h5V5h3"/>', 'Wheelchair access': '<circle cx="10" cy="4.500" r="1.700"/><path d="M10 8v6h5l3 5M10 10.500h5M7.500 12a5 5 0 1 0 7 6"/>', Bikes: '<circle cx="6" cy="16" r="3.700"/><circle cx="18" cy="16" r="3.700"/><path d="M6 16l3.500-7h6L18 16M9.500 9l3.500 7H6M15.500 9l-2.500 7M14.500 6.500h3M8 7h3"/>', Horses: '<path d="M6 4v9a6 6 0 0 0 12 0V4h-3v9a3 3 0 0 1-6 0V4zM6 8h3M15 8h3"/>', Historic: '<path d="M4 9l8-5 8 5zM6 9v8M10 9v8M14 9v8M18 9v8M4 20h16"/>', Wildlife: '<path d="M3 8c4-4 7-2 9 2 2-4 5-6 9-2-4 0-6 2-9 7-3-5-5-7-9-7z"/>', 'Permit needed': '<path d="M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4zM14 7v10"/>',
};
const icon = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k] || ''}</svg>`;
export function chips(tags, all) {
  if (!tags?.length) return '';
  const cut = !all && tags.length > 6 ? 5 : tags.length;
  return `<ul class="tags" aria-label="Features">${tags.slice(0, cut).map(t => `<li>${icon(t)}${t}</li>`).join('')}${cut < tags.length ? '<li style="border:0;padding:0"><button data-a="moretags">Show more</button></li>' : ''}</ul>`;
}

// ---------- sights ----------
const LOOK = { Peak: 'Views', Viewpoint: 'Views', Waterfall: 'Waterfall', Lake: 'Lake', Beach: 'Beach', Camp: 'Camping', Arch: 'Rocky', Rock: 'Rocky', Cave: 'Rocky', Glacier: 'Views', Landmark: 'Historic' };
export const sights = (t, far) => !t.sights?.length ? '' : `<h2>Top sights</h2><div class="card">${t.sights.map((s, i) => `<button class="row" data-a="sight" data-v="${i}"><span class="sight">${icon(LOOK[s[1]])}</span><span class="g"><b>${esc(s[0])}</b><small>${s[1]}${s[2] < 100 ? ', at the start' : `, ${far(s[2])} in`}</small></span></button>`).join('')}</div>`;

// ---------- conditions ----------
// The three daylight hours today (or tomorrow, once it is late) that score best for comfort, rain, sun and wind.
export function bestHours(j, metric, now = Date.now() + 0) {
  const h = j.hourly, off = j.utc_offset_seconds * 1000, t = h.time.map(s => Date.parse(s + 'Z') - off), day = s => Date.parse(s + 'Z') - off, C = v => metric ? v : (v - 32) / 1.8, K = v => metric ? v : v * 1.609;
  const cost = i => Math.abs(C(h.apparent_temperature[i]) - 14) + (h.precipitation_probability[i] ?? 0) / 4 + Math.max(0, h.uv_index[i] - 5) * 2 + Math.max(0, K(h.wind_gusts_10m[i]) - 35) / 3;
  for (const d of [3, 4]) {
    const a = Math.max(day(j.daily.sunrise[d]), now), b = day(j.daily.sunset[d]), ok = t.flatMap((x, i) => x >= a - 18e5 && x + 3 * 36e5 <= b && h.apparent_temperature[i + 2] != null ? [i] : []); if (!ok.length) continue;
    const best = ok.reduce((p, i) => { const s = cost(i) + cost(i + 1) + cost(i + 2); return s < p.s ? { i, s } : p; }, { s: Infinity }); return { from: h.time[best.i], to: h.time[best.i + 3] || j.daily.sunset[d], today: d === 3, wet: Math.min(...[0, 1, 2].map(k => h.precipitation_probability[best.i + k] ?? 0)) >= 60, rain: Math.max(...[0, 1, 2].map(k => h.precipitation_probability[best.i + k] ?? 0)) };
  }
  return null;
}
export function conditions(j, air, { metric, high, clock }) {
  const out = [], add = (v, l, n = '') => out.push(`<div class="tile"><small>${l}</small><b>${v}</b><small>${n}</small></div>`), d = j.daily, best = bestHours(j, metric);
  const aqi = air?.current?.us_aqi; if (aqi != null) add(Math.round(aqi), 'Air quality', aqi <= 50 ? 'Good' : aqi <= 100 ? 'Moderate' : aqi <= 150 ? 'Unhealthy if sensitive' : 'Unhealthy, rethink the hike');
  const uv = d.uv_index_max[3]; if (uv != null) add(Math.round(uv), 'UV today', uv < 3 ? 'Low' : uv < 6 ? 'Moderate' : uv < 8 ? 'High, cover up' : 'Very high, cover up');
  const rain = d.precipitation_sum.slice(0, 3).reduce((a, b) => a + (b || 0), 0); add(metric ? Math.round(rain) + ' mm' : (rain / 25.4).toFixed(1) + ' in', 'Rain, last 3 days', rain > 15 ? 'Likely muddy' : rain > 4 ? 'Maybe damp' : 'Likely dry');
  const near = Math.max(0, j.hourly.time.findIndex(s => Date.parse(s + 'Z') - j.utc_offset_seconds * 1000 > Date.now()) - 1), snow = j.hourly.snow_depth?.[near]; if (snow != null) add(snow < .01 ? 'None' : metric ? Math.round(snow * 100) + ' cm' : Math.round(snow * 39.37) + ' in', 'Snow up high', snow > .15 ? 'Bring traction' : snow >= .01 ? 'Thin cover' : '');
  return `<h2>Conditions</h2>${best ? `<p class="best">Best time ${best.today ? 'today' : 'tomorrow'}: <b>${clock(best.from)} to ${clock(best.to)}</b>${best.wet ? ', though rain is likely all day' : best.rain >= 20 ? `, ${best.rain}% chance of rain` : ''}</p>` : ''}<div class="tiles cond">${out.join('')}</div>`;
}
