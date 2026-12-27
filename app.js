import * as G from './core.js';
import * as T from './tiles.js';
import * as I from './info.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const rd = Math.round;

// ---------- saved on this phone only ----------
const db = Object.assign({ metric: false, favs: [], offline: {}, base: 'map', loc: null }, (() => { try { return JSON.parse(localStorage.getItem('freerange')); } catch { return null; } })());
const save = () => { try { localStorage.setItem('freerange', JSON.stringify(db)); } catch { toast('Could not save. This phone is out of storage.'); } };
let idb;
const store = (mode, fn) => (idb ||= new Promise((ok, no) => { const r = indexedDB.open('freerange', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => { idb = null; no(r.error); }; }))
  .then(d => new Promise((ok, no) => { const tx = d.transaction('kv', mode), q = fn(tx.objectStore('kv')); tx.oncomplete = () => ok(q?.result); tx.onerror = tx.onabort = () => no(tx.error); }));
const get = k => store('readonly', s => s.get(k)), put = (k, v) => store('readwrite', s => s.put(v, k)), del = k => store('readwrite', s => s.delete(k));

let builtin = [], bay = [], custom = [], hikes = [], found = [], live = null;
let tab = 'explore', query = '', group = 'All', sort = 'near', hard = '', places = null, busy = '', feat = '', shown = 40, allTags = false;

// ---------- units ----------
const far = m => db.metric ? (m / 1000).toFixed(m < 1e5 ? 1 : 0) + ' km' : (m / 1609.344).toFixed(m < 16e4 ? 1 : 0) + ' mi';
const high = m => db.metric ? rd(m).toLocaleString() + ' m' : rd(m * 3.28084).toLocaleString() + ' ft';
const mins = n => { n = rd(n); return n < 60 ? n + ' min' : Math.floor(n / 60) + ' h ' + String(n % 60).padStart(2, '0'); };
const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const HOME = [-122.25, 37.88]; // where the map opens before it knows your location
const KIND = { out: 'Out and back', loop: 'Loop', one: 'One way' };

// ---------- trails ----------
// Bay Area trails arrive as compact rows. Their lines are only unpacked when one is shown.
const fromBay = ([id, name, area, src, loop, len, up, enc, dz, tags, sights]) => ({ id, name, area, src: src || 'OpenStreetMap', group: 'Bay Area', kind: loop ? 'loop' : 'out', stats: { len, up, hard: G.grade(len, up), mins: G.hikeMins(len, up) }, at: G.decode(enc, 1)[0], enc, dz, tags: tags.map(i => G.TAGS[i]), sights });
function ready(t) {
  if (t.enc) {
    let v = 0; t.prof = t.dz.map(d => v += d); const l = G.decode(t.enc), c = t.cum = G.cumulative(l), k = (t.prof.length - 1) / (c.at(-1) || 1);
    t.line = l.map((p, i) => { const f = c[i] * k, a = Math.min(Math.floor(f), t.prof.length - 2); return [...p, rd(t.prof[a] + (t.prof[a + 1] - t.prof[a]) * (f - a))]; });
    t.stats.high = Math.max(...t.prof); t.stats.low = Math.min(...t.prof); delete t.enc; delete t.dz;
  }
  if (t.stats) return t;
  if (t.g) { t.line = G.unpack(t.g); let v = 0; t.prof = t.prof.map(d => v += d); delete t.g; }
  t.cum = G.cumulative(t.line); t.stats = G.trailStats(t.line, t.prof, t.kind); t.at = t.line[0];
  return t;
}
const bare = ({ id, name, area, kind, note, line, prof, group, src, photos, sights, tags }) => ({ id, name, area, kind, note, line, prof, group, src, photos, sights, tags });
const allTrails = () => [...[...custom, ...builtin].map(ready), ...bay.filter(t => !custom.some(c => c.id === t.id))];
const trailBy = id => [...custom, ...builtin, ...bay, ...found].find(t => t.id === id);
async function withHeights(t) { if (!t.prof) { const e = await G.addElevation(t.line, T.getHeights); t.line = e.line; t.prof = e.prof; } return ready(t); }

// ---------- messages and sheets ----------
let toastT, back;
function toast(m, ms = 3400) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); }
function sheet(html) { if ($('#sheet').hidden) back = document.activeElement; $('#sheet').innerHTML = html; $('#sheet').hidden = $('#shade').hidden = false; $('#sheet').scrollTop = 0; $('#sheet').focus(); }
function close() { $('#sheet').hidden = $('#shade').hidden = true; back?.isConnected && back.focus(); }

// ---------- pages ----------
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const TABICON = { explore: '<circle cx="12" cy="12" r="9"/><path class="a" d="M15.500 8.500l-2 5-5 2 2-5z"/>', map: '<path class="a" d="M3 6.500l6-2.500 6 2.500 6-2.500v13.500l-6 2.500-6-2.500-6 2.500zM9 4v13.500M15 6.500V20"/>', hikes: '<path class="a" pathLength="1" d="M2 19l7-12 4 7 2.500-4L22 19z"/>' };
const TABS = { explore: 'Explore', map: 'Map', hikes: 'My hikes' }, ORDER = Object.keys(TABS), body = document.body.classList;
$('#tabs').innerHTML = `<div class="grow" inert><div id="menu"></div></div><div class="cells"><i class="blob"></i>${ORDER.map(k => `<button data-a="tab" data-v="${k}" aria-label="${TABS[k]}">${svg(TABICON[k])}<span>${TABS[k]}</span></button>`).join('')}<button data-a="plus" aria-label="Quick actions" aria-expanded="false">${svg('<path class="x" d="M12 5v14M5 12h14"/>')}<span>More</span></button></div>`;
function setTab(i = ORDER.indexOf(tab), at = i) {
  $('#tabs').style.setProperty('--i', at);
  $('#tabs').querySelectorAll('[data-a=tab]').forEach((b, n) => { b.classList.toggle('on', n === i); n === i ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
}
function page() {
  setTab();
  $('#head').innerHTML = `<button class="pill dark sq" data-a="drawer" aria-label="Menu">${svg('<path d="M4 7h16M4 12h16M4 17h10"/>')}</button><b aria-hidden="true">${tab === 'hikes' ? 'My hikes' : 'Free Range'}</b>${tab === 'hikes' ? '<i class="sq"></i>' : '<button class="pill dark" data-a="nearme">Near me</button>'}`;
  $('#page').innerHTML = tab === 'hikes' ? hikesPage() : explorePage(); onScroll();
}
// The tab bar's size follows the scroll: small is 0 (full) to 1 (icons only), over 120 pixels of travel.
// It holds wherever your finger stops, and glides to the nearer size once you let go.
let lastY = 0, small = 0, finger = false, restT, glide = 0;
const setSmall = m => { small = m; $('#tabs').style.setProperty('--m', m.toFixed(3)); };
function glideTo(to) {
  cancelAnimationFrame(glide); clearTimeout(restT); if (calm.matches) return setSmall(to);
  const from = small, t0 = performance.now(), step = t => { const k = Math.max(0, Math.min(1, (t - t0) / 260)); setSmall(from + (to - from) * (1 - (1 - k) ** 3)); if (k < 1) glide = requestAnimationFrame(step); };
  if (from !== to) glide = requestAnimationFrame(step);
}
const rest = () => { clearTimeout(restT); if (!finger && small > 0 && small < 1) restT = setTimeout(() => glideTo(small > .5 && scrollY > 60 ? 1 : 0), 120); };
addEventListener('touchstart', () => { finger = true; clearTimeout(restT); }, { passive: true });
for (const n of ['touchend', 'touchcancel']) addEventListener(n, e => { finger = e.touches.length > 0; rest(); }, { passive: true });
// The big title shrinks into the top bar.
function onScroll() {
  const y = Math.max(0, Math.min(scrollY, document.documentElement.scrollHeight - innerHeight)), h = $('#hero h1'); if (!h) return;
  const p = Math.max(0, Math.min(1, (y - h.offsetTop + $('#head').offsetHeight - 8) / 40));
  $('#head').style.setProperty('--p', p); h.style.opacity = 1 - p; h.style.transform = p ? `scale(${1 - .3 * p})` : '';
  if (y !== lastY && !body.contains('menu')) { cancelAnimationFrame(glide); setSmall(Math.max(0, Math.min(1, y / 120, small + (y - lastY) / 120))); rest(); }
  lastY = y;
}
addEventListener('scroll', onScroll, { passive: true });
$('#dock').addEventListener('scroll', () => named(), { passive: true });
// On a trail, its name moves up beside the back button once you scroll past it.
const named = () => body.toggle('named', mode !== 'trail' || !!fly || $('#dock').scrollTop > (($('#dock .lead') || $('#dock .name'))?.offsetHeight || 0) - 8);

// ---------- the tab bar's menu, and the drawer ----------
const M = { rec: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>', plan: '<circle cx="6" cy="18" r="2.500"/><circle cx="18" cy="6" r="2.500"/><path d="M8.500 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.500"/>', near: '<path d="M20 4L4 11l7 2 2 7z"/>', file: '<path d="M12 15V4M8 8l4-4 4 4M4 15v5h16v-5"/>', star: '<path d="M12 4l2.500 5 5.500.800-4 3.900 1 5.500-5-2.700-5 2.700 1-5.500-4-3.900 5.500-.800z"/>', down: '<path d="M12 4v11M8 11l4 4 4-4M4 20h16"/>' };
function menuItems(k) {
  const rec = ['free', '', live ? 'Resume your hike' : 'Record a hike', M.rec], plan = ['newplan', '', 'Build a route', M.plan], file = ['import', '', 'Import a file', M.file], last = [...hikes].sort((a, b) => b.start - a.start)[0], pick = pickHike();
  return ({ explore: [['nearme', '', 'Sort by near me', M.near], ['list', 'Saved', 'Saved hikes', M.star], ...pick ? [['open', pick.id, "Today's pick: " + pick.name, TABICON.hikes]] : []],
    map: [['mapme', '', 'Show where I am', M.near], rec, plan], hikes: [...last ? [['past', last.id, 'Last hike: ' + last.name, TABICON.hikes]] : [], ['backup', '', 'Export backup', M.down], file],
    plus: [rec, plan, ['aroundme', '', 'Find trails around me', M.near], file] })[k];
}
function openMenu(k) {
  $('#menu').innerHTML = menuItems(k).map(([a, v, l, i]) => `<button data-a="${a}" data-v="${esc(v)}">${svg(i)}<span>${esc(l)}</span></button>`).join('');
  body.add('menu'); glideTo(0); $('.grow').inert = false; $('#veil').hidden = false; $('[data-a=plus]').setAttribute('aria-expanded', 'true'); $('#menu button').focus({ preventScroll: true, focusVisible: false });
}
function closeMenu(refocus) { if (!body.contains('menu')) return; body.remove('menu'); $('.grow').inert = true; $('#veil').hidden = true; $('[data-a=plus]').setAttribute('aria-expanded', 'false'); if (refocus) $('[data-a=plus]').focus(); }
const calm = matchMedia('(prefers-reduced-motion:reduce)'), EASE = 'cubic-bezier(.2,.8,.2,1)';
// Move something to x, then tidy up. Used to finish every swipe.
function slide(el, x, done) { el.style.transition = calm.matches ? 'none' : `transform .26s ${EASE}`; el.style.transform = `translateX(${x})`; setTimeout(() => { el.style.transition = el.style.transform = ''; done?.(); }, calm.matches ? 0 : 260); }
const drawerW = () => Math.min(304, innerWidth * .82), pushed = () => ['#page', '#head', '#tabs', '#screen'].map($);
function fillDrawer() {
  const n = { Saved: db.favs.length, Offline: Object.keys(db.offline).length, Mine: custom.length }, ic = { Saved: M.star, Offline: M.down, Mine: M.plan }, lb = { Saved: 'Saved hikes', Offline: 'Offline maps', Mine: 'My trails' };
  $('#drawer').innerHTML = `<div class="brand"><img src="icon-180.png" alt="" width="48" height="48"><h3>Free Range</h3></div>${Object.keys(n).map(k => `<button class="item" data-a="list" data-v="${k}">${svg(ic[k])}<b>${lb[k]}</b><small>${n[k]}</small></button>`).join('')}<button class="item" data-a="import">${svg(M.file)}<b>Import a file</b></button>
  <h2>Units</h2>${unitChips()}`;
}
// The drawer pushes the whole app aside. x is how far it is open, in pixels.
function drawerAt(x, smooth) {
  const t = smooth && !calm.matches ? `transform .3s ${EASE}` : 'none', W = drawerW(), d = $('#drawer');
  d.style.width = W + 'px'; for (const el of pushed()) { el.style.transition = t; el.style.transform = x ? `translateX(${x}px)` : ''; } d.style.transition = t; d.style.transform = `translateX(${x - W}px)`;
  $('#veil').style.transition = smooth ? 'opacity .3s' : 'none'; $('#veil').style.opacity = x / W;
}
function startDrawer() { if ($('#drawer').hidden) { fillDrawer(); $('#drawer').hidden = $('#veil').hidden = false; body.add('drawn'); drawerAt(0); $('#drawer').offsetWidth; } }
let drawerT;
function openDrawer() { clearTimeout(drawerT); startDrawer(); drawerAt(drawerW(), true); pushed().forEach(e => e.inert = true); $('#drawer').focus({ preventScroll: true }); }
function closeDrawer(now) {
  if ($('#drawer').hidden) return; const end = () => { pushed().forEach(e => e.style.transition = e.style.transform = ''); $('#drawer').hidden = $('#veil').hidden = true; $('#veil').style.opacity = ''; body.remove('drawn'); };
  $('#page').inert = $('#head').inert = !!mode; $('#screen').inert = false; $('#tabs').inert = !!mode && mode !== 'browse'; drawerAt(0, true); clearTimeout(drawerT); now === true ? end() : drawerT = setTimeout(end, 300);
}
// A popular hike for the top of the page: near you if there are any, and a new one each day.
function pickHike() {
  const ts = builtin.filter(t => t.photos?.length).map(ready), near = ts.filter(t => G.dist(db.loc || HOME, t.at) < 120e3), l = near.length ? near : ts, d = new Date();
  return l[Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5) % l.length];
}
const liveCard = () => live ? `<button class="card row now" data-a="resume"><span class="g"><b>${esc(live.name)}</b><small>${far(live.track.len)} so far</small></span><span>Resume</span></button>` : '';
function explorePage() {
  const opt = (v, l, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`;
  const t = pickHike(), p = t?.photos[0];
  return `<header id="hero" class="${query ? 'slim' : ''}">${p ? I.shot(p) : ''}<div><h1>Free Range</h1>
  <input id="q" class="dark" type="search" enterkeyhint="search" placeholder="Hike, park or town" aria-label="Search hikes" value="${esc(query)}">
  ${t ? `<button class="pick" data-a="open" data-v="${esc(t.id)}"><small>Today's pick, ${esc(t.area)}</small><b>${esc(t.name)}</b><span>${far(t.stats.len)}, ${high(t.stats.up)} climb, ${t.stats.hard.toLowerCase()}</span></button><small class="credit">${I.credit(p)}</small>` : ''}</div></header>
  ${p ? I.glow(p) : '<div class="spill"></div>'}<div class="wrap">${liveCard()}
  <div class="chips scroll">${['All', 'Popular', 'Saved', 'Offline', 'Bay Area', 'California', 'US', 'World', 'Mine'].map(g => `<button class="chip ${g === group ? 'on' : ''}" data-a="group" data-v="${g}">${g}</button>`).join('')}</div>
  <div class="picks"><label><select id="sort" aria-label="Sort by">${opt('near', 'Closest', sort) + opt('short', 'Shortest', sort) + opt('long', 'Longest', sort) + opt('flat', 'Least climb', sort)}</select></label>
  <label><select id="hard" aria-label="Difficulty">${opt('', 'Difficulty', hard) + ['Easy', 'Moderate', 'Hard', 'Very hard', 'Multi-day'].map(x => opt(x, x, hard)).join('')}</select></label><label><select id="feat" aria-label="Feature">${opt('', 'Feature', feat) + G.TAGS.map(x => opt(x, x, feat)).join('')}</select></label></div>
  <div id="list">${list()}</div>
  <p class="small foot">Trails and maps © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors. More Bay Area trails from USGS, the National Park Service, Midpen, San Mateo and Marin counties, and the Metropolitan Transportation Commission. Photos from Wikimedia Commons. Always check park alerts, permits and closures before you go.</p></div>`;
}
// The shape of the actual trail, drawn small.
function shape(line) {
  const k = Math.cos(line[0][1] * Math.PI / 180), P = line.map(p => [p[0] * k, -p[1]]), X = P.map(p => p[0]), Y = P.map(p => p[1]);
  const x0 = Math.min(...X), y0 = Math.min(...Y), w = Math.max(...X) - x0, h = Math.max(...Y) - y0, s = 40 / (Math.max(w, h) || 1), st = Math.ceil(P.length / 90);
  return `<svg class="shape" viewBox="0 0 52 52" aria-hidden="true"><polyline points="${P.filter((_, i) => i % st === 0 || i === P.length - 1).map(p => `${((p[0] - x0) * s + 26 - w * s / 2).toFixed(1)},${((p[1] - y0) * s + 26 - h * s / 2).toFixed(1)}`).join(' ')}"/></svg>`;
}
function row(t) {
  ready(t); const s = t.stats, away = db.loc && G.dist(db.loc, t.at);
  return `<button class="row" data-a="open" data-v="${esc(t.id)}">${t.photos?.length ? I.thumb(t.photos[0]) : shape(t.line)}<span class="g"><b>${esc(t.name)}${db.favs.includes(t.id) ? ' <i class="fav" aria-label="Saved">★</i>' : ''}</b><small class="facts">${far(s.len)}, ${high(s.up)} climb, <span class="h h${['Easy', 'Moderate', 'Hard', 'Very hard', 'Multi-day'].indexOf(s.hard)}">${s.hard}</span></small>
  <small>${esc(t.area || t.src || 'Added by you')}${away ? `, ${far(away)} away` : ''}</small></span></button>`;
}
function list() {
  const q = query.trim().toLowerCase();
  const ts = allTrails().filter(t => (t.name + ' ' + (t.area || '')).toLowerCase().includes(q) && (q || group === 'All' || (group === 'Saved' ? db.favs.includes(t.id) : group === 'Offline' ? !!db.offline[t.id] : group === 'Mine' ? custom.includes(t) : group === 'Popular' ? builtin.includes(t) : t.group === group)) && (!hard || t.stats.hard === hard) && (!feat || t.tags?.includes(feat)));
  if (sort === 'near') { if (db.loc) { const d = new Map(ts.map(t => [t, G.dist(db.loc, t.at)])); ts.sort((a, b) => d.get(a) - d.get(b)); } } else ts.sort((a, b) => ({ short: a.stats.len - b.stats.len, long: b.stats.len - a.stats.len, flat: a.stats.up - b.stats.up })[sort]);
  const none = group === 'Saved' ? 'Tap the star on a hike to keep it here.' : group === 'Offline' ? 'Hikes with maps saved for offline use appear here.' : group === 'Mine' ? 'Trails you find or import appear here.' : feat ? 'No trail here is tagged with that. Many trails have no tags yet.' : 'No built-in trail matches.';
  return `${!q && group === 'All' && db.loc ? '<button class="btn full" data-a="aroundme">Find more trails around you</button>' : ''}${q ? `<button class="btn full go" data-a="places" ${busy ? 'disabled' : ''}>${busy || `Find every trail near “${esc(query.trim())}”`}</button>` : ''}
  ${places ? `<div class="card gap">${places.map((p, i) => `<button class="row" data-a="around" data-v="${i}"><span class="g">${esc(p.display_name)}</span></button>`).join('') || '<div class="row dim">No place found with that name.</div>'}</div>` : ''}
  <p class="small" role="status">${ts.length.toLocaleString()} ${ts.length === 1 ? 'trail' : 'trails'}</p>
  <div class="card gap">${ts.slice(0, shown).map(row).join('') || `<div class="row dim">${none}</div>`}</div>${ts.length > shown ? '<button class="btn full gap" data-a="moretrails">Show more</button>' : ''}
  ${group === 'Mine' ? '<button class="btn full gap" data-a="import">Import a GPX file</button>' : ''}`;
}
const relist = () => { if ($('#list')) $('#list').innerHTML = list(); };
const unitChips = () => `<div class="chips"><button class="chip ${db.metric ? '' : 'on'}" data-a="units" data-v="">Miles and feet</button><button class="chip ${db.metric ? 'on' : ''}" data-a="units" data-v="1">Kilometers and meters</button></div>`;
function hikesPage() {
  const sum = k => hikes.reduce((a, h) => a + h[k], 0);
  return `<header id="hero" class="plain"><div><h1>My hikes</h1>
  ${hikes.length ? `<div class="sum"><b>${far(sum('len'))}</b><small>walked</small><div class="stats dark">${stat(hikes.length, hikes.length === 1 ? 'hike' : 'hikes')}${stat(high(sum('up')), 'climbed')}${stat(mins(sum('moving') / 60), 'moving')}</div></div>` : ''}</div></header><div class="spill"></div><div class="wrap">${liveCard()}
  <div class="card">${[...hikes].sort((a, b) => b.start - a.start).map(h => `<button class="row" data-a="past" data-v="${esc(h.id)}"><span class="g"><b>${esc(h.name)}</b><small>${new Date(h.start).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</small><small class="facts">${far(h.len)}, ${high(h.up)} climb, ${mins(h.moving / 60)}</small></span></button>`).join('') || '<div class="row dim">Finished hikes appear here with their map, distance and climb.</div>'}</div>
  <h2>Backup</h2><div class="btns"><button class="btn" data-a="backup">Export backup</button><button class="btn" data-a="import">Import file</button></div>
  <p class="small">Hikes are stored only on this phone, so export a backup now and then. Import takes a backup or a GPX file.</p></div>`;
}

// ---------- finding trails anywhere ----------
async function getJSON(url, opt = {}) { const r = await fetch(url, { signal: AbortSignal.timeout(75000), ...opt }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
async function findPlaces() {
  busy = 'Searching…'; places = null; relist();
  try {
    // Look near you and worldwide, then put parks, nature and well-known places first.
    // Only a rough area is sent, never your exact position.
    const [x, y] = (db.loc || HOME).map(rd), q = encodeURIComponent(query.trim()), url = 'https://nominatim.openstreetmap.org/search?format=json&limit=10&q=' + q;
    const near = await getJSON(`${url}&viewbox=${x - 2},${y + 2},${x + 2},${y - 2}`); await new Promise(ok => setTimeout(ok, 1000));
    const all = [...near, ...await getJSON(url).catch(() => [])].filter((p, i, l) => l.findIndex(o => o.display_name === p.display_name) === i);
    const score = p => +p.importance + (/^(boundary|leisure|natural|tourism|waterway)$/.test(p.class) ? .3 : 0) + (near.includes(p) ? .1 : 0) - (/^(highway|building|amenity|aeroway|shop|office)$/.test(p.class) ? .3 : 0);
    places = all.sort((a, b) => score(b) - score(a)).slice(0, 6);
  } catch { toast('Search failed. Check your signal and try again.'); }
  busy = ''; relist();
}
async function around(at, name) {
  sheet(`<h3>Trails near ${esc(name)}</h3><p>Looking up mapped trails within ${far(7000)}. This can take a minute or two when the free server is busy.</p>`);
  try {
    // Searches are remembered for a month: quicker, works without signal, and kinder to the free server.
    const k = 'near:' + at.map(n => n.toFixed(2)).join(), old = await get(k).catch(() => null); let ts = old?.ts;
    if (!ts || Date.now() - old.t > 30 * 864e5) {
      const ask = i => getJSON(G.OVERPASS[i], { method: 'POST', signal: AbortSignal.timeout(30000), body: new URLSearchParams({ data: G.nearbyQuery(G.bboxAround(at, 7)) }) }).then(j => { if (j.remark) throw new Error(j.remark); return j; });
      let res, err;
      // These free servers often refuse one request and accept the next, so be patient.
      for (const i of [0, 0, 0, 1, 0, 0, 0]) { try { res = await ask(i); break; } catch (e) { err = e; if ($('#sheet').hidden) return; await new Promise(ok => setTimeout(ok, 5000)); } }
      try { if (!res) throw err; ts = G.parseNearby(res.elements); if (ts.length) put(k, { t: Date.now(), ts }).catch(() => {}); } catch (e) { if (!ts) throw e; }
    }
    ts = ts.filter(t => !custom.some(c => c.id === t.id));
    ts.forEach(t => { t.len = G.lineLen(t.line) * (t.kind === 'out' ? 2 : 1); t.away = Math.min(...t.line.filter((_, i) => i % 8 === 0).map(p => G.dist(at, p))); });
    found = ts.sort((a, b) => a.away - b.away).slice(0, 150);
    if ($('#sheet').hidden) return;
    sheet(`<h3>Trails near ${esc(name)}</h3><p>${found.length ? `${found.length} from OpenStreetMap, closest first. These come from the map, so conditions and access are not checked.` : 'No named trails are mapped here.'}</p><div class="card gap">${found.map(t => `<button class="row" data-a="open" data-v="${esc(t.id)}">${shape(t.line)}<span class="g"><b>${esc(t.name)}</b><small>${t.src}, ${KIND[t.kind].toLowerCase()}</small><small class="facts">${far(t.len)}</small></span></button>`).join('')}</div>`);
  } catch { if (!$('#sheet').hidden) sheet(`<h3>That search did not finish</h3><p>The free trail server may be busy. Try again in a minute.</p><div class="btns"><button class="btn" data-a="close">Close</button></div>`); }
}

// ---------- map screen ----------
// mode: 'browse' (all trailheads), 'trail' (one trail), 'hike' (recording) or 'past' (a finished hike)
let seen = null, map, mapOK = false, mode = '', cur = null, past = null, me = null, follow = false, watch = null, gpsErr = '', wakeL = null, ticker = null, wx = {};
const dot = {}, fc = f => ({ type: 'FeatureCollection', features: f }), ls = (c, p = {}) => ({ type: 'Feature', properties: p, geometry: { type: 'LineString', coordinates: c.map(q => [q[0], q[1]]) } });
function show(m) {
  mode = m; $('#screen').hidden = false; $('#page').inert = $('#head').inert = true; setTab();
  if (!map) makeMap(); else map.resize();
  startGPS(); chrome(); paint(); frame();
}
function hide() {
  fly = null; if (three) flat(); plan = null;
  $('#screen').hidden = true; $('#page').inert = $('#head').inert = $('#tabs').inert = false; body.remove('hiking', 'browsing', 'named'); dot.scrub?.remove();
  if (!live && watch != null) { navigator.geolocation.clearWatch(watch); watch = null; }
  mode = ''; if (tab === 'map') tab = 'explore'; page();
}
function makeMap() {
  T.register(); T.setContourUnit(db.metric);
  map = new maplibregl.Map({ container: 'map', style: T.style(db.metric), center: db.loc || HOME, zoom: 9, maxZoom: 18, maxPitch: 70, pitchWithRotate: false, attributionControl: false });
  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-left');
  map.touchPitch.disable();
  const mk = c => { const e = document.createElement('div'); e.className = c; return new maplibregl.Marker({ element: e }); };
  dot.me = mk('me'); dot.scrub = mk('scrub'); dot.start = mk('start');
  map.once('style.load', () => { mapOK = true; T.setBase(map, db.base, usHere()); paint(); frame(); });
  map.once('idle', () => { const a = document.querySelector('.maplibregl-ctrl-attrib'); a?.classList.remove('maplibregl-compact-show'); a?.removeAttribute('open'); });
  map.on('moveend', () => { T.drawContours(map); });
  for (const n of ['mousedown', 'touchstart', 'wheel']) map.on(n, () => { if (fly) stopFly(); });
  map.on('dblclick', () => clearTimeout(tapT));
  map.on('dragstart', () => { if (follow) { follow = false; chrome(); } });
  map.on('click', async e => {
    if (mode === 'plan') { // wait a moment, so a double tap only zooms
      clearTimeout(tapT); const p = [e.lngLat.lng, e.lngLat.lat]; if (map.getZoom() < 11.5) return toast('Zoom in closer first.');
      return void (tapT = setTimeout(() => planTap(p), 320));
    }
    if (mode !== 'browse') return;
    const f = map.queryRenderedFeatures([[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]], { layers: ['head', 'headt', 'clus'] })[0];
    if (!f) return;
    if (f.properties.cluster) map.easeTo({ center: f.geometry.coordinates, zoom: await map.getSource('heads').getClusterExpansionZoom(f.properties.cluster_id) + .3 });
    else openTrail(f.properties.id);
  });
  new ResizeObserver(() => { if (!$('#screen').hidden) map.resize(); }).observe($('#map'));
}
// ---------- 3D ----------
let three = false, fly = null;
function set3D(on) {
  three = on; if (!mapOK) return;
  map.setTerrain(on ? { source: 'ground', exaggeration: 1.3 } : null); map.touchPitch[on ? 'enable' : 'disable']();
  on ? map.easeTo({ pitch: 60, duration: 900 }) : map.easeTo({ pitch: 0, bearing: 0, duration: 500 });
}
// Glide along the trail, looking ahead. Any touch stops it.
function startFly() {
  if (!mapOK || !cur) return; set3D(true); map.stop(); map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
  const t = cur, L = t.cum.at(-1), secs = Math.max(22, Math.min(75, L / 220)), look = Math.max(250, Math.min(1500, L / 14)), c = t.line.map(p => [p[0], p[1]]), at = m => G.along(c, Math.max(0, Math.min(L, m)), t.cum);
  // Averaging nearby points keeps switchbacks from throwing the camera around.
  const soft = m => { let x = 0, y = 0; for (let i = -4; i <= 4; i++) { const p = at(m + i * look / 6); x += p[0]; y += p[1]; } return [x / 9, y / 9]; };
  const face = m => { const a = soft(Math.min(m, L - look * .5)), b = soft(Math.min(L, m + look)), k = Math.cos(a[1] * Math.PI / 180); return Math.atan2((b[0] - a[0]) * k, b[1] - a[1]) * 180 / Math.PI; };
  const zoom = Math.max(12.8, Math.min(15, 17.2 - Math.log2(look / 60))); let brg = face(0), m = 0, last = 0, drawn = 0;
  const job = fly = { stop: false }; dock();
  const step = now => {
    if (fly !== job || job.stop || mode !== 'trail') return;
    const dt = Math.min(.5, (now - (last || now)) / 1000); last = now; m += L / secs * dt;
    brg += (((face(m) - brg) % 360 + 540) % 360 - 180) * Math.min(1, dt * 1.1);
    map.jumpTo({ center: soft(m), zoom, bearing: brg, pitch: 68 }); dot.scrub.setLngLat(at(m)).addTo(map);
    if (now - drawn > 150) { drawn = now; if ($('#flown')) $('#flown').textContent = `${far(m)} of ${far(L)}, ${high(t.prof[rd(Math.min(1, m / L) * (t.prof.length - 1))])}`; }
    if (m >= L) return setTimeout(stopFly, 1200); requestAnimationFrame(step);
  };
  map.once('idle', () => requestAnimationFrame(step)); setTimeout(() => { if (!last) requestAnimationFrame(step); }, 5000);
}
function stopFly() { if (!fly) return; fly = null; dot.scrub.remove(); if (mode === 'trail') { flat(); chrome(); frame(); } }
function flat() { three = false; if (!map) return; map.stop(); if (mapOK) map.setTerrain(null); map.touchPitch.disable(); map.jumpTo({ pitch: 0, bearing: 0 }); }
const usHere = () => T.inUS(cur ? cur.line[0] : past ? past.pts[0] : map ? map.getCenter().toArray() : [0, 0]);
function paint() {
  if (!mapOK) return;
  map.getSource('trail').setData(fc(mode === 'plan' && plan?.legs.length ? [ls(planLine())] : cur && mode !== 'browse' ? [ls(cur.line)] : []));
  map.getSource('heads').setData(fc(mode === 'browse' ? allTrails().map(t => ({ type: 'Feature', properties: { id: t.id, name: t.name }, geometry: { type: 'Point', coordinates: t.at.slice(0, 2) } })) : []));
  if (cur && mode !== 'browse') dot.start.setLngLat(cur.line[0].slice(0, 2)).addTo(map); else dot.start.remove();
  paintTrack();
}
function paintTrack() {
  if (!mapOK) return;
  const pts = mode === 'past' ? past.pts : mode === 'hike' && live ? live.track.pts : [], f = []; let run = [];
  pts.forEach((p, i) => { if (p[5] && i) { if (run.length > 1) f.push(ls(run, { gap: false })); f.push(ls([pts[i - 1], p], { gap: true })); run = []; } run.push(p); });
  if (run.length > 1) f.push(ls(run, { gap: false }));
  map.getSource('track').setData(fc(f));
}
const pad = () => ({ top: $('#top').offsetTop + 66, bottom: (mode === 'trail' ? innerHeight * .54 : Math.min($('#dock').offsetHeight, innerHeight * .54)) + 26, left: 34, right: 84 });
function frame() {
  if (!map) return; map.stop();
  if (mode === 'plan') return;
  if (mode === 'browse') { map.jumpTo({ ...seen || { center: db.loc || HOME, zoom: 9 }, padding: { top: 0, bottom: 0, left: 0, right: 0 } }); return; }
  if (mode === 'hike' && follow && me) return centre();
  const line = mode === 'past' ? past.pts : cur?.line; if (!line?.length) return centre();
  const b = new maplibregl.LngLatBounds(); line.forEach(p => b.extend([p[0], p[1]])); map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); map.fitBounds(b, { padding: pad(), animate: false, maxZoom: 16 });
}
function centre() { const c = me?.p || db.loc; if (c) map.easeTo({ center: c, zoom: Math.max(map.getZoom(), 14.5), padding: { top: 60, bottom: mode === 'browse' ? 0 : $('#dock').offsetHeight, left: 0, right: 0 } }); }

function chrome() {
  body.toggle('hiking', mode === 'hike'); body.toggle('browsing', mode === 'browse'); $('#tabs').inert = mode !== 'browse'; $('#edge').hidden = !canBack();
  const title = mode === 'plan' ? 'Build a route' : mode === 'browse' ? 'Trailheads' : mode === 'past' ? past.name : cur ? cur.name : live?.name || 'Hike';
  $('#top').innerHTML = `${mode === 'browse' ? `<button class="pane glass sq" data-a="drawer" aria-label="Menu">${svg('<path d="M4 7h16M4 12h16M4 17h10"/>')}</button>` : '<button class="pane glass sq" data-a="back" aria-label="Back">‹</button>'}<div class="pane glass ttl"><b>${esc(title)}</b></div>${mode === 'trail' ? `<button class="pane glass sq star ${db.favs.includes(cur.id) ? 'on' : ''}" data-a="fav" aria-label="Save this hike" aria-pressed="${db.favs.includes(cur.id)}">${db.favs.includes(cur.id) ? '★' : '☆'}</button>` : ''}`;
  $('#tools').innerHTML = `<button data-a="layers">Layers</button><button class="${follow ? 'on' : ''}" data-a="me">Find me</button><button class="${three ? 'on' : ''}" data-a="three" aria-pressed="${three}">3D</button>${mode === 'hike' ? '<button data-a="whole">Whole trail</button><button data-a="pocket">Pocket</button><button data-a="share">Share spot</button>' : ''}`;
  dock(); named();
}
// Elevation profile. Drag across it to see any point on the map.
function profile(prof, len, at = null) {
  const lo = Math.min(...prof), top = Math.max(...prof), hi = Math.max(top, lo + 30), W = 340, H = 74, x = i => i / (prof.length - 1) * W, y = v => 4 + (1 - (v - lo) / (hi - lo)) * (H - 6);
  const st = Math.max(1, Math.floor(prof.length / 340)), d = prof.map((v, i) => i % st === 0 || i === prof.length - 1 ? `${x(i).toFixed(1)},${y(v).toFixed(1)}` : '').filter(Boolean).join(' L');
  return `<figure class="prof"><div class="read"><span>${high(lo)} low</span><b id="read">Drag to explore</b><span>${high(top)} high</span></div>
  <svg id="prof" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Elevation from ${high(lo)} to ${high(top)} over ${far(len)}"><path class="ar" d="M0,${H} L${d} L${W},${H}Z"/><path class="li" d="M${d}"/>${at == null ? '' : `<line class="at" x1="${at * W}" x2="${at * W}" y1="0" y2="${H}"/>`}<line id="cur" x1="-9" x2="-9" y1="0" y2="${H}"/></svg>
  <div class="read"><span>0</span><span>${far(len)}</span></div></figure>`;
}
function scrub(e) {
  const s = $('#prof'); if (!s) return; const r = s.getBoundingClientRect(), k = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  const line = mode === 'past' ? past.pts : cur.line, cum = mode === 'past' ? past.cum ||= G.cumulative(past.pts) : cur.cum, prof = mode === 'past' ? past.prof : cur.prof, m = cum.at(-1) * k;
  $('#cur').setAttribute('x1', k * 340); $('#cur').setAttribute('x2', k * 340);
  $('#read').textContent = `${far(m)} in, ${high(prof[rd(k * (prof.length - 1))])}`;
  const p = G.along(line.map(q => [q[0], q[1]]), m, cum); dot.scrub.setLngLat(p).addTo(map);
}
const stat = (v, l) => `<div><b>${v}</b><small>${l}</small></div>`;
// ---------- route builder ----------
// Each tap adds a leg that follows mapped trails, worked out by the free BRouter service.
let plan = null, tapT;
const planLine = () => plan.legs.flatMap((l, i) => i ? l.slice(1) : l);
async function leg(a, b) {
  const j = await getJSON(`https://brouter.de/brouter?lonlats=${a[0].toFixed(5)},${a[1].toFixed(5)}|${b[0].toFixed(5)},${b[1].toFixed(5)}&profile=hiking-mountain&alternativeidx=0&format=geojson`, { signal: AbortSignal.timeout(20000) });
  const l = j.features[0].geometry.coordinates.map(p => [p[0], p[1]]); if (l.length < 2) throw new Error('empty'); return l;
}
async function planTap(p) {
  if (!plan || plan.busy) return; const from = plan.legs.length ? plan.legs.at(-1).at(-1) : plan.first;
  if (!from) { plan.first = p; return planShow(); }
  if (G.dist(from, p) > 40000) return toast('That is too far for one leg. Tap somewhere closer.');
  const mine = plan; plan.busy = true; planDock();
  try { const l = await leg(from, p); if (plan === mine) { if (plan.legs.length) l[0] = from; plan.legs.push(l); } }
  catch { if (plan === mine) toast(navigator.onLine === false ? 'Building a route needs signal.' : 'No trail found to that spot. Tap closer to a path.', 4500); }
  if (plan === mine) { plan.busy = false; planShow(); }
}
function planShow() {
  const l = planLine(); map.getSource('trail').setData(fc(l.length > 1 ? [ls(l)] : [])); const s = l[0] || plan.first; s ? dot.start.setLngLat(s).addTo(map) : dot.start.remove(); planDock();
}
function planDock() {
  const n = plan.legs.length, l = planLine(), len = n ? G.lineLen(l) : 0, shut = n && G.dist(l[0], l.at(-1)) < 60;
  $('#dock').innerHTML = `${n ? `<div class="stats big">${stat(far(len), shut ? 'loop' : 'one way')}${stat(n, n === 1 ? 'leg' : 'legs')}</div>` : `<b>${plan.first ? 'Now tap where to go next' : 'Tap the map to set the start'}</b><p class="small">Your route follows real trails between taps. Zoom in to see the paths.</p>`}
  <p class="small" role="status">${plan.busy ? 'Finding the trail…' : n ? 'Tap again to keep going.' : ''}</p><div class="btns"><button class="btn" data-a="undo" ${plan.busy || !plan.first ? 'disabled' : ''}>Undo</button><button class="btn" data-a="loopback" ${plan.busy || !n || shut ? 'disabled' : ''}>Back to start</button><button class="btn go" data-a="keepplan" ${plan.busy || !n ? 'disabled' : ''}>Save</button></div><p class="small">Routing by <a href="https://brouter.de">BRouter</a>.</p>`;
}
function dock() {
  const d = $('#dock');
  if (mode === 'browse') d.innerHTML = `<div class="btns"><button class="btn" data-a="here">Find trails</button><button class="btn" data-a="plan">Build route</button><button class="btn go" data-a="free">${live ? 'Resume' : 'Record'}</button></div>`;
  if (mode === 'trail' && fly) return void (d.innerHTML = `<h3>${esc(cur.name)}</h3><p id="flown">Loading the terrain…</p><div class="btns"><button class="btn" data-a="nofly">Stop flyover</button></div>`);
  if (mode === 'plan') return planDock();
  if (mode === 'trail') {
    const t = cur, s = t.stats, saved = db.offline[t.id];
    d.innerHTML = `${I.lead(t, esc(t.area || t.src || 'Added by you'))}<div class="stats">${stat(far(s.len), KIND[t.kind].toLowerCase())}${stat(high(s.up), 'climb')}${stat(mins(s.mins), 'moving time')}${stat(s.hard, 'difficulty')}</div>
    <div class="btns"><button class="btn go" data-a="begin">${live ? 'Hike in progress' : 'Start hike'}</button></div><div class="btns"><button class="btn" data-a="fly">3D flyover</button><button class="btn" data-a="offline">${saved ? 'Saved offline ✓' : 'Save offline'}</button><button class="btn sq" data-a="more" aria-label="More options">⋯</button></div>
    <div id="photos">${I.strip(t)}</div>${I.chips(t.tags, allTags)}${t.note ? `<p>${esc(t.note)}</p>` : ''}
    ${profile(t.prof, t.cum.at(-1))}${I.sights(t, far)}<div id="wx">${wx[t.id] || ''}</div>`;
    if (!wx[t.id]) weather(t);
    if (!t.photos) nearPhotos(t);
  }
  if (mode === 'past') {
    const h = past;
    d.innerHTML = `<div class="stats">${stat(far(h.len), 'distance')}${stat(high(h.up), 'climb')}${stat(mins(h.moving / 60), 'moving')}${stat(mins(h.total / 60), 'total')}</div>${h.prof ? profile(h.prof, h.len) : ''}
    <p>${new Date(h.start).toLocaleString([], { dateStyle: 'full', timeStyle: 'short' })}. ${h.moving ? `Average ${far(h.len / h.moving * 3600)} per hour while moving.` : ''}</p><div class="btns"><button class="btn" data-a="gpxpast">Export GPX</button><button class="btn" data-a="astrail">Hike it again</button><button class="btn bad" data-a="delpast">Delete</button></div>`;
  }
  if (mode === 'hike') hikeDock();
}
async function weather(t) {
  const p = t.line[0], top = t.stats.high, at = `latitude=${p[1].toFixed(2)}&longitude=${p[0].toFixed(2)}&timezone=auto`;
  try {
    const [j, air] = await Promise.all([
      getJSON(`https://api.open-meteo.com/v1/forecast?${at}&elevation=${rd(top)}&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_gusts_10m_max,sunrise,sunset,uv_index_max,precipitation_sum&hourly=apparent_temperature,precipitation_probability,wind_gusts_10m,uv_index,snow_depth&past_days=3&forecast_days=4${db.metric ? '' : '&temperature_unit=fahrenheit&wind_speed_unit=mph'}`),
      getJSON(`https://air-quality-api.open-meteo.com/v1/air-quality?${at}&current=us_aqi`).catch(() => null),
    ]);
    const w = j.daily, now = I.conditions(j, air, { metric: db.metric, high, clock });
    wx[t.id] = `${now}<h2>Forecast at the high point, ${high(top)}</h2><div class="wx">${w.time.slice(3).map((d, n) => { const i = n + 3; return `<div><b>${n ? new Date(d + 'T12:00').toLocaleDateString([], { weekday: 'short' }) : 'Today'}</b><span>${rd(w.temperature_2m_max[i])}° / ${rd(w.temperature_2m_min[i])}°</span><small>${w.precipitation_probability_max[i] ?? 0}% wet</small><small>${rd(w.wind_gusts_10m_max[i])} ${db.metric ? 'km/h' : 'mph'} gusts</small><small>Sunset ${clock(w.sunset[i])}</small></div>`; }).join('')}</div><p class="small">Weather and air: <a href="https://open-meteo.com/">Open-Meteo</a>. These are model estimates, not trail reports.</p>`;
    setTimeout(() => delete wx[t.id], 18e5);
    if (cur?.id === t.id && $('#wx')) $('#wx').innerHTML = wx[t.id];
  } catch { if (cur?.id === t.id && $('#wx')) $('#wx').innerHTML = '<p class="small">Conditions and forecast need signal.</p>'; }
}
// Trails without chosen photos get ones taken close by. Only the trail's position is sent, never yours.
async function nearPhotos(t) {
  const k = 'near-photos:' + t.id; let ps = await get(k).catch(() => null);
  if (!ps) try { ps = await I.findPhotos(t); put(k, ps).catch(() => {}); } catch { return; }
  t.photos = ps; t.nearby = true; if (cur?.id === t.id && mode === 'trail' && $('#photos')) $('#photos').innerHTML = I.strip(t);
}
async function openTrail(id) {
  const t = trailBy(id); if (!t) return;
  close(); allTags = false; if (mode === 'browse') seen = { center: map.getCenter(), zoom: map.getZoom() };
  if (!t.prof && !t.enc) { toast('Measuring the climb…', 20000); try { await withHeights(t); toast('Ready', 600); } catch { return toast('Could not load the terrain. Check your signal and try again.'); } }
  cur = { ...ready(t) }; past = null; follow = false; show('trail'); if (mapOK) T.setBase(map, db.base, usHere());
}

// ---------- GPS ----------
function startGPS() {
  if (watch != null) return;
  if (!navigator.geolocation) { gpsErr = 'This browser has no GPS'; return; }
  watch = navigator.geolocation.watchPosition(onFix, e => {
    gpsErr = e.code === 1 ? 'Location is off. Allow it for this site in Settings' : 'Looking for GPS signal';
    if (e.code === 1) { navigator.geolocation.clearWatch(watch); watch = null; }
    if (mode === 'hike') hikeDock();
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 });
}
let queue = Promise.resolve();
function onFix(g) {
  const c = g.coords; gpsErr = '';
  me = { p: [c.longitude, c.latitude], acc: c.accuracy };
  if (!db.loc || G.dist(db.loc, me.p) > 500) { db.loc = me.p; save(); if (!mode) relist(); }
  if (mapOK) { dot.me.setLngLat(me.p).addTo(map); if (mode === 'hike' && follow) centre(); }
  if (live && !live.paused) queue = queue.then(() => record(c, g.timestamp)).catch(() => {});
}
async function record(c, t) {
  // Prefer mapped ground height, which is far steadier than a phone's altitude. Give up quickly without signal.
  const p = [c.longitude, c.latitude];
  const z = await Promise.race([G.demAt(p, T.getHeights).catch(() => null), new Promise(ok => setTimeout(ok, 1500, null))]);
  if (!live || live.paused) return;
  const tr = live.track, added = G.addFix(tr, { lon: p[0], lat: p[1], acc: c.accuracy, alt: c.altitude, t, z }, liveTrail());
  if (added) { live.up = G.trackClimb(tr.pts).up; if (mode === 'hike') paintTrack(); if (++tr.seen % 5 === 0) put('live', live).catch(() => toast('Could not save your track. Storage may be full.')); }
  const lt = liveTrail();
  if (lt && c.accuracy <= 40) {
    live.pr = G.progress(tr, p, lt);
    live.offN = live.pr.off > 60 ? (live.offN || 0) + 1 : 0;
    if (live.offN === 3) { beep(); toast(`Off the trail by ${high(live.pr.off)}`, 6000); }
  }
  if (mode === 'hike') hikeDock(); pocketText();
}
let ltc = null;
function liveTrail() { if (!live?.trail) return null; if (ltc?.id !== live.id) ltc = { id: live.id, t: ready({ ...live.trail }) }; return ltc.t; }

// ---------- recording ----------
let audio;
function beep() { try { [0, .25, .5].forEach(d => { const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = 880; g.gain.value = .4; o.connect(g).connect(audio.destination); o.start(audio.currentTime + d); o.stop(audio.currentTime + d + .15); }); } catch { /* no sound */ } }
async function awake() { try { if (live && !live.paused && document.visibilityState === 'visible') wakeL = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ } }
function begin(trail) {
  if (live) return resume();
  sound();
  const now = Date.now();
  live = { id: 'h' + now, name: trail ? trail.name : 'Hike on ' + new Date(now).toLocaleDateString([], { month: 'short', day: 'numeric' }), start: now, idle: 0, paused: 0, up: 0, trail: trail ? bare(trail) : null, track: G.newTrack() };
  put('live', live).catch(() => {}); navigator.storage?.persist?.(); resume();
  toast('Keep this screen open while you hike. Use Pocket to dim it and block taps.', 6000);
}
function resume() { cur = liveTrail(); past = null; follow = true; show('hike'); if (mapOK) T.setBase(map, db.base, usHere()); awake(); clearInterval(ticker); ticker = setInterval(() => { if (mode === 'hike' && live) hikeDock(); pocketText(); }, 10000); }
const elapsed = () => ((live.paused || Date.now()) - live.start - live.idle) / 1000;
function left() {
  const t = liveTrail(), tr = live.track; if (!t) return null;
  const L = t.cum.at(-1), pr = live.pr || { left: t.stats.len, m: 0 }, cut = (a, b) => t.prof.slice(Math.floor(a / L * (t.prof.length - 1)), Math.ceil(b / L * (t.prof.length - 1)) + 1);
  const fwd = () => G.climb(cut(pr.m, L)).up, rev = m => G.climb(cut(0, m).reverse()).up;
  const up = t.kind === 'out' ? tr.turned ? rev(pr.m) : fwd() + rev(L) : tr.dir < 0 ? rev(pr.m) : fwd();
  return { len: pr.left, eta: Date.now() + G.hikeMins(pr.left, up) * 6e4, at: pr.m / L, off: pr.off };
}
function hikeDock() {
  if (!live || mode !== 'hike') return;
  const tr = live.track, l = left(), here = me?.p || db.loc, sun = here && G.sunset(here, Date.now()), msgs = [];
  if (live.paused) msgs.push('Paused');
  if (gpsErr) msgs.push(gpsErr); else if (!me) msgs.push('Finding you'); else if (me.acc > 40) msgs.push(`Weak GPS, within ${high(me.acc)}`);
  if (l?.off > 60) msgs.push(l.off > 3000 ? `You're ${far(l.off)} from the trail` : `Off the trail by ${high(l.off)}`);
  if (l && l.len < 48000 && sun && l.eta > sun && sun > Date.now()) msgs.push(`Finish is after sunset (${clock(sun)}). Bring a light or turn back`);
  // Rebuilding under a finger would cancel a drag or a tap, so wait for it to lift.
  if (touching) return; const sc = $('#dock').scrollTop;
  $('#dock').innerHTML = `${msgs.length ? `<p class="warn" role="status">${msgs.join('. ')}.</p>` : ''}<div class="stats big">${stat(far(tr.len), 'walked')}${stat(l ? far(l.len) : mins(tr.moving / 60), l ? 'to go' : 'moving')}${stat(high(live.up), 'climbed')}</div>
  <div class="line"><span>${mins(elapsed() / 60)} elapsed</span>${l && l.len < 48000 ? `<span>Done about ${clock(l.eta)}</span>` : ''}${sun && sun > Date.now() ? `<span>Sunset ${clock(sun)}</span>` : ''}</div>
  ${l ? profile(liveTrail().prof, liveTrail().cum.at(-1), l.at) : ''}<div class="btns"><button class="btn" data-a="pause">${live.paused ? 'Resume' : 'Pause'}</button><button class="btn go" data-a="finish">Finish</button></div>`;
  $('#dock').scrollTop = sc;
}
function pocketText() { const p = $('#pocket'); if (p.hidden || !live) return; const l = left(); p.innerHTML = `<div><b>${far(live.track.len)}</b><span>${l ? far(l.len) + ' to go' : mins(live.track.moving / 60) + ' moving'}</span>${l?.off > 60 ? '<span class="alert">Off the trail</span>' : ''}<small>Recording. Press and hold to unlock.</small></div>`; }
async function finish() {
  const h = live, tr = h.track; sheet('<h3>Saving your hike…</h3>'); clearInterval(ticker);
  for (const p of tr.pts) if (p[2] == null) { const z = await Promise.race([G.demAt(p, T.getHeights).catch(() => null), new Promise(ok => setTimeout(ok, 4000, null))]); if (z == null) break; p[2] = z; }
  const z = tr.pts.map(p => p[2]), pr = z.every(v => v != null) ? z : G.smooth(tr.pts.map(p => p[4] ?? 0), 3), c = G.cumulative(tr.pts);
  const prof = tr.pts.length > 1 ? G.resample(tr.pts.map((p, i) => [p[0], p[1], pr[i]]), Math.max(20, c.at(-1) / 600)).map(p => rd(p[2])) : null;
  const m = { id: h.id, name: h.name, start: h.start, len: tr.len, up: G.trackClimb(tr.pts).up, moving: tr.moving, total: ((h.paused || Date.now()) - h.start - h.idle) / 1000 };
  try { await put('hike:' + h.id, { pts: tr.pts, prof }); await put('hikes', [...hikes.filter(x => x.id !== m.id), m]); }
  catch { return sheet('<h3>Could not save</h3><p>This phone is out of storage. Free some space, then finish again. Your hike is still open.</p><div class="btns"><button class="btn" data-a="close">OK</button></div>'); }
  hikes = [...hikes.filter(x => x.id !== m.id), m]; await del('live'); endLive(); close(); openPast(m.id); toast('Hike saved');
}
function endLive() { live = null; ltc = null; wakeL?.release?.().catch(() => {}); wakeL = null; clearInterval(ticker); $('#pocket').hidden = true; }
async function openPast(id) {
  const m = hikes.find(h => h.id === id), d = m && await get('hike:' + id); if (!d) return toast('That hike has no saved track.');
  past = { ...m, ...d }; cur = null; follow = false; show('past'); if (mapOK) T.setBase(map, db.base, usHere());
}

// ---------- files ----------
async function send(name, text, type) {
  const f = new File([text], name, { type });
  try { if (navigator.maxTouchPoints && navigator.canShare?.({ files: [f] })) return await navigator.share({ files: [f] }); } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const fileName = s => s.replace(/[^\w -]+/g, '').trim() || 'hike';
async function readFile(f) {
  const text = await f.text();
  if (/<gpx/i.test(text)) {
    const g = G.fromGPX(text); if (!g) return toast('That GPX file has no track in it.');
    const line = G.simplify(g.line, 4), t = { id: 'g' + Date.now(), name: g.name, area: 'Imported', kind: G.dist(line[0], line.at(-1)) < 150 ? 'loop' : 'one', line };
    toast('Measuring the climb…', 20000);
    try { await withHeights(t); } catch { return toast('Importing needs signal to measure the climb.'); }
    custom.unshift(t); await put('trails', custom.map(bare)); toast('Trail added'); return openTrail(t.id);
  }
  try {
    const b = JSON.parse(text); if (b.app !== 'free-range') throw 0;
    for (const { track, ...m } of b.hikes) if (!hikes.some(h => h.id === m.id)) { await put('hike:' + m.id, track); hikes.push(m); }
    b.trails.forEach(t => { if (!custom.some(c => c.id === t.id)) custom.push(t); }); db.favs = [...new Set([...db.favs, ...b.favs])];
    await put('hikes', hikes); await put('trails', custom.map(bare)); save(); page(); toast('Backup restored');
  } catch { toast('That is not a GPX file or a Free Range backup.'); }
}

// ---------- taps ----------
const ACT = {
  three() { set3D(!three); chrome(); }, fly: startFly, nofly: stopFly,
  plan() { plan = { first: null, legs: [], busy: false }; cur = past = null; mode = 'plan'; paint(); chrome(); if (map.getZoom() < 12) toast('Zoom in to where you want to hike.'); },
  undo() { plan.legs.length ? plan.legs.pop() : plan.first = null; planShow(); }, loopback() { planTap(planLine()[0]); },
  keepplan() { sheet(`<h3>Save this route</h3><label class="lab">Name<input id="nm" maxlength="80" value="My route ${custom.filter(t => t.area === 'Your route').length + 1}"></label><div class="btns"><button class="btn" data-a="close">Keep editing</button><button class="btn go" data-a="saveplan">Save</button></div>`); },
  async saveplan() {
    const all = planLine(), back = G.turnsBack(all), line = G.simplify(back || all, 3), t = { id: 'r' + Date.now(), name: $('#nm').value.trim() || 'My route', area: 'Your route', kind: back ? 'out' : G.dist(line[0], line.at(-1)) < 60 ? 'loop' : 'one', line }; toast('Measuring the climb…', 20000);
    try { await withHeights(t); } catch { return toast('Saving needs signal to measure the climb. Try again.'); }
    custom.unshift(t); try { await put('trails', custom.map(bare)); } catch { custom.shift(); return toast('This phone is out of storage.'); } plan = null; close(); toast('Route saved in Mine'); openTrail(t.id);
  },
  close, back() { if (mode === 'plan') { plan = null; dot.start.remove(); return show('browse'); } if (fly) return stopFly(); mode === 'trail' && tab === 'map' ? (cur = null, show('browse')) : hide(); },
  // Tabs slide in from the side they sit on. Tapping the open one goes back to the top.
  tab(v) {
    if (v === tab && (mode === 'browse' || !mode)) return mode || scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' });
    const dir = ORDER.indexOf(v) > ORDER.indexOf(tab) ? 1 : -1; if (mode === 'browse') seen = { center: map.getCenter(), zoom: map.getZoom() };
    tab = v; if (v === 'map') { cur = past = null; show('browse'); if (mapOK) T.setBase(map, db.base, usHere()); } else { mode ? hide() : page(); scrollTo(0, 0); lastY = 0; glideTo(0); }
    if (!calm.matches) $(v === 'map' ? '#screen' : '#page').animate([{ transform: `translateX(${dir * (v === 'map' ? 100 : 30)}%)`, opacity: v === 'map' ? 1 : 0 }, { transform: 'none', opacity: 1 }], { duration: 300, easing: EASE });
  },
  plus() { body.contains('menu') ? closeMenu(true) : openMenu('plus'); }, drawer: openDrawer,
  list(v) { tab = 'explore'; if (mode) hide(); ACT.group(v); scrollTo(0, 0); },
  mapme() { if (mode !== 'browse') ACT.tab('map'); ACT.me(); }, newplan() { if (mode !== 'browse') ACT.tab('map'); ACT.plan(); },
  moretrails() { shown += 60; relist(); }, moretags() { allTags = true; const y = $('#dock').scrollTop; dock(); $('#dock').scrollTop = y; },
  photo(i) { sheet(I.full(cur, +i)); },
  sight(i) { const s = cur.sights[i]; map.easeTo({ center: [s[3], s[4]], zoom: Math.max(map.getZoom(), 14), padding: pad() }); dot.scrub.setLngLat([s[3], s[4]]).addTo(map); },
  group(v) { group = v; shown = 40; query = ''; places = null; page(); }, open: openTrail, past: openPast, resume,
  nearme() { toast('Finding you…', 8000); navigator.geolocation?.getCurrentPosition(p => { onFix(p); db.loc = me.p; save(); sort = 'near'; group = 'All'; query = ''; page(); toast('Sorted by distance from you', 2000); }, e => toast(e.code === 1 ? 'Location is off. Allow it for this site in Settings.' : 'No GPS signal yet. Try again outside.', 5000), { enableHighAccuracy: true, timeout: 15000 }); },
  aroundme() { db.loc ? around(db.loc, 'you') : ACT.nearme(); }, places: findPlaces, around(i) { const p = places[i]; around([+p.lon, +p.lat], p.display_name.split(',')[0]); },
  here() { if (map.getZoom() < 9) return toast('Zoom in closer first.'); around(map.getCenter().toArray(), 'here'); },
  free() { begin(null); }, begin() { live && live.trail?.id !== cur.id ? sheet(`<h3>You already have a hike open</h3><p>Finish ${esc(live.name)} before starting another.</p><div class="btns"><button class="btn go" data-a="toLive">Go to it</button></div>`) : begin(cur); }, toLive() { close(); resume(); },
  fav() { const i = db.favs.indexOf(cur.id); if (i >= 0) db.favs.splice(i, 1); else { db.favs.push(cur.id); keep(); } save(); chrome(); },
  me() { follow = mode === 'hike'; if (gpsErr) toast(gpsErr); if (!me && !db.loc) toast('Finding you…'); centre(); chrome(); startGPS(); }, whole() { follow = false; frame(); chrome(); },
  layers() { const us = usHere(); sheet(`<h3>Map layers</h3><div class="chips">${Object.entries(T.LAYERS).filter(([k]) => k !== 'sat' || us).map(([k, v]) => `<button class="chip ${k === db.base ? 'on' : ''}" data-a="base" data-v="${k}">${v}</button>`).join('')}</div><p>Trail map works everywhere and saves offline. ${us ? 'Topo is the official USGS map and also saves offline. Satellite needs signal unless you have already viewed the area.' : 'Topo is OpenTopoMap here and needs signal. Satellite covers the US only.'}</p>`); },
  base(v) { db.base = v; save(); T.setBase(map, v, usHere()); close(); },
  more() { sheet(`<h3>${esc(cur.name)}</h3><div class="card gap"><a class="row" href="https://maps.apple.com/?daddr=${cur.line[0][1]},${cur.line[0][0]}" target="_blank" rel="noopener">Directions to the start</a><button class="row" data-a="gpx">Export GPX</button><button class="row" data-a="flip">Start from the other end</button>${custom.some(t => t.id === cur.id) ? `<button class="row" data-a="kind">${cur.kind === 'one' ? 'Count it as out and back' : 'Count it as one way'}</button><button class="row bad" data-a="deltrail">Remove from My trails</button>` : found.some(t => t.id === cur.id) ? '<button class="row" data-a="keep">Keep in My trails</button>' : ''}${db.offline[cur.id] ? '<button class="row bad" data-a="dropoff">Delete offline maps</button>' : ''}</div>`); },
  flip() { const L = cur.cum.at(-1); cur = { ...bare(cur), nearby: cur.nearby, line: [...cur.line].reverse(), prof: [...cur.prof].reverse(), sights: cur.sights?.map(s => [s[0], s[1], L - s[2], s[3], s[4]]).reverse() }; ready(cur); close(); chrome(); paint(); },
  async kind() { const t = custom.find(t => t.id === cur.id); t.kind = t.kind === 'one' ? 'out' : 'one'; delete t.stats; delete t.at; await put('trails', custom.map(bare)); openTrail(t.id); },
  keep() { keep(); close(); toast('Kept in My trails'); },
  async deltrail() { const id = cur.id; custom = custom.filter(t => t.id !== id); db.favs = db.favs.filter(x => x !== id); delete db.offline[id]; save(); await put('trails', custom.map(bare)); T.dropOffline(id); close(); hide(); toast('Trail removed'); },
  async dropoff() { await T.dropOffline(cur.id); delete db.offline[cur.id]; save(); close(); chrome(); toast('Offline maps deleted'); },
  gpx() { close(); send(fileName(cur.name) + '.gpx', G.toGPX(cur.name, cur.line), 'application/gpx+xml'); }, gpxpast() { send(fileName(past.name) + '.gpx', G.toGPX(past.name, past.pts), 'application/gpx+xml'); },
  async offline() {
    if (!('caches' in window)) return toast('This browser cannot save maps.');
    const t = cur; keep(); sheet('<h3>Saving maps for offline use</h3><p id="prog">Starting…</p><progress id="bar" max="1" value="0"></progress><p class="small">Keep the app open until this finishes.</p>'); navigator.storage?.persist?.(); I.keepPhotos(t);
    const r = await T.saveOffline(t.id, t.line, (n, all) => { if ($('#prog')) { $('#prog').textContent = `${n} of ${all} map pieces`; $('#bar').value = n / all; } });
    if ($('#prog')) close();
    if (r.bad) toast(r.full ? 'This phone is out of storage.' : `${r.bad} pieces did not download. Save again to get the rest.`, 5000);
    else { db.offline[t.id] = 1; save(); toast(`Maps saved offline${r.bytes ? `, ${Math.max(1, rd(r.bytes / 1e6))} MB` : ''}`); if (mode === 'trail') chrome(); }
  },
  pause() { if (live.paused) { live.idle += Date.now() - live.paused; live.paused = 0; awake(); } else { live.paused = Date.now(); wakeL?.release?.().catch(() => {}); } put('live', live).catch(() => {}); hikeDock(); },
  finish() { sheet(`<h3>Finish this hike?</h3><p>${far(live.track.len)} walked, ${high(live.up)} climbed.</p><label class="lab">Name<input id="nm" maxlength="80" value="${esc(live.name)}"></label><div class="btns"><button class="btn" data-a="close">Keep going</button><button class="btn go" data-a="done" ${live.track.pts.length < 2 ? 'disabled' : ''}>Save hike</button></div>${live.track.pts.length < 2 ? '<p class="small">Nothing recorded yet.</p>' : ''}<button class="link bad" data-a="toss">Discard hike</button>`); },
  done() { live.name = $('#nm').value.trim() || live.name; finish(); },
  toss() { sheet('<h3>Discard this hike?</h3><p>The recorded track will be deleted. This cannot be undone.</p><div class="btns"><button class="btn" data-a="close">Keep it</button><button class="btn bad" data-a="toss2">Discard</button></div>'); }, async toss2() { await del('live'); endLive(); close(); hide(); },
  delpast() { sheet(`<h3>Delete this hike?</h3><p>${esc(past.name)} will be removed from this phone. This cannot be undone.</p><div class="btns"><button class="btn" data-a="close">Keep it</button><button class="btn bad" data-a="delpast2">Delete</button></div>`); },
  async delpast2() { hikes = hikes.filter(h => h.id !== past.id); await put('hikes', hikes); await del('hike:' + past.id); close(); hide(); },
  async astrail() { const line = G.simplify(past.pts.map(p => [p[0], p[1], p[2] ?? p[4] ?? 0]), 5), t = { id: 'p' + past.id, name: past.name, area: 'Your hike', kind: G.dist(line[0], line.at(-1)) < 150 ? 'loop' : 'one', line, prof: past.prof }; if (!custom.some(c => c.id === t.id)) { custom.unshift(t); await put('trails', custom.map(bare)); } openTrail(t.id); },
  pocket() { $('#pocket').hidden = false; pocketText(); },
  async share() { const p = me?.p || db.loc; if (!p) return toast('No location yet.'); const url = `https://maps.apple.com/?ll=${p[1].toFixed(5)},${p[0].toFixed(5)}&q=${encodeURIComponent('My location')}`; try { await navigator.share({ text: `I'm hiking here (${clock(Date.now())}): ${p[1].toFixed(5)}, ${p[0].toFixed(5)}`, url }); } catch (e) { if (e.name !== 'AbortError') { await navigator.clipboard?.writeText(url).catch(() => {}); toast('Location link copied'); } } },
  units(v) { db.metric = !!v; save(); wx = {}; if (map) { map.remove(); map = null; mapOK = false; maplibregl.removeProtocol('t'); } page(); if (mode) { show(mode); $('#page').inert = true; } if (!$('#drawer').hidden) { fillDrawer(); pushed().forEach(e => e.inert = true); } },
  async backup() { const b = { app: 'free-range', v: 1, favs: db.favs, trails: custom.map(bare), hikes: [] }; for (const h of hikes) b.hikes.push({ ...h, track: await get('hike:' + h.id) }); send(`free-range-backup-${new Date().toLocaleDateString('en-CA')}.json`, JSON.stringify(b), 'application/json'); },
  import() { $('#file').value = ''; $('#file').click(); },
};
function keep() { const t = found.find(t => t.id === cur?.id); if (t && !custom.includes(t)) { t.area = t.src; custom.unshift(t); put('trails', custom.map(bare)).catch(() => {}); } }
let touching = false, hold;
const sound = () => { try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); if (audio.state !== 'running') audio.resume(); } catch { /* no sound */ } };
// ---------- swipes and holds ----------
// Swipe sideways to change tab, swipe right to go back, hold a tab for its shortcuts.
const canBack = () => (mode === 'trail' && !fly) || mode === 'past' || mode === 'browse';
let g = null, eat = false;
document.addEventListener('pointerdown', e => {
  eat = false; if (g && !e.isPrimary) { const old = g; g = null; clearTimeout(old.hold); return settle(old); } if (!e.isPrimary || e.button) return;
  const t = e.target, on = s => t.closest(s), bar = on('.cells'); let kind = '';
  if (bar) kind = 'bar';
  else if (e.pointerType === 'mouse' || !$('#pocket').hidden || body.contains('menu') || on('.scroll,.pics,#prof,input')) return;
  else if (!$('#drawer').hidden) kind = 'drawer'; else if (!$('#sheet').hidden) kind = on('#sheet') && !$('#prog') ? 'sheet' : '';
  else if (mode) kind = canBack() && (on('#edge') || (mode !== 'browse' && on('#dock'))) ? 'back' : ''; else if (on('#page,#head')) kind = 'tabs';
  if (!kind) return; g = { kind, x: e.clientX, y: e.clientY, id: e.pointerId, t: e.timeStamp, dx: 0, on: false };
  if (bar && on('[data-a=tab]') && !body.contains('menu')) { const me = g, k = on('[data-a=tab]').dataset.v; g.hold = setTimeout(() => { if (g === me && !g.on) { g = null; eat = true; openMenu(k); } }, 450); }
});
const backEl = () => g.kind === 'sheet' ? $('#sheet') : mode === 'trail' && tab === 'map' ? $('#dock') : $('#screen');
document.addEventListener('pointermove', e => {
  if (!g || e.pointerId !== g.id) return; const dx = e.clientX - g.x, dy = e.clientY - g.y, w = innerWidth, i = ORDER.indexOf(tab);
  if (!g.on) {
    if (Math.hypot(dx, dy) < 10) return; clearTimeout(g.hold);
    if (Math.abs(dy) > Math.abs(dx) || (g.kind === 'bar' && body.contains('menu')) || (/back|sheet/.test(g.kind) && dx < 0)) { g = null; return; }
    g.on = eat = true; if (g.kind === 'bar') body.add('drag'); if (g.kind === 'tabs' && !i && dx > 0) { g.kind = 'open'; clearTimeout(drawerT); startDrawer(); }
  }
  g.v = (e.clientX - (g.px ?? g.x)) / Math.max(1, e.timeStamp - (g.pt ?? g.t)); g.px = e.clientX; g.pt = e.timeStamp; g.dx = dx;
  if (g.kind === 'bar') { const r = $('.cells').getBoundingClientRect(), at = Math.max(0, Math.min(2, (e.clientX - r.left) / (r.width / 4) - .5)); g.to = rd(at); setTab(g.to, at); }
  else if (g.kind === 'open') drawerAt(Math.max(0, Math.min(drawerW(), dx))); else if (g.kind === 'drawer') drawerAt(Math.max(0, Math.min(drawerW(), drawerW() + dx)));
  else if (g.kind === 'tabs') { const x = dx > 0 || i < 2 ? dx * .5 : dx * .15; $('#page').style.transition = 'none'; $('#page').style.transform = `translateX(${x}px)`; setTab(i, Math.max(0, Math.min(2, i - dx / w))); }
  else { const el = g.el ||= backEl(); el.style.transition = 'none'; el.style.transform = `translateX(${Math.max(0, dx)}px)`; }
});
// Put things back where they were after a swipe that did not go far enough.
function settle(s) {
  body.remove('drag'); if (!s.on) return; setTab();
  if (s.kind === 'open') closeDrawer(); else if (s.kind === 'drawer') openDrawer(); else if (s.kind === 'tabs') slide($('#page'), '0px'); else if (s.el) slide(s.el, '0px');
}
document.addEventListener('pointercancel', e => { if (g?.id === e.pointerId) { const s = g; g = null; clearTimeout(s.hold); settle(s); } });
document.addEventListener('pointerup', e => {
  if (!g || e.pointerId !== g.id) return; const s = g; g = null; clearTimeout(s.hold); if (!s.on) return;
  const v = e.timeStamp - (s.pt ?? 0) > 80 ? 0 : s.v || 0, right = s.dx > 90 || (v > .4 && s.dx > 24), leftward = s.dx < -90 || (v < -.4 && s.dx < -24), i = ORDER.indexOf(tab);
  if (s.kind === 'bar') { body.remove('drag'); return ORDER[s.to] === tab ? setTab() : ACT.tab(ORDER[s.to]); }
  if (s.kind === 'open') return right ? openDrawer() : closeDrawer(); if (s.kind === 'drawer') return leftward ? closeDrawer() : openDrawer();
  if (s.kind === 'tabs') { const to = ORDER[i + (right ? -1 : leftward ? 1 : 0)]; if (!to || to === tab) return settle(s); $('#page').style.transition = $('#page').style.transform = ''; return ACT.tab(to); }
  if (!right) return settle(s); slide(s.el, '100%', s.kind === 'sheet' ? close : () => { if (canBack()) ACT.back(); });
});
document.addEventListener('contextmenu', e => { const b = e.target.closest('#tabs [data-a=tab]'); if (e.target.closest('#tabs')) e.preventDefault(); if (b && !body.contains('menu')) { clearTimeout(g?.hold); g = null; eat = true; openMenu(b.dataset.v); } });
document.addEventListener('click', e => { if (eat && e.detail) { eat = false; return; } if (live) sound(); if (e.target.id === 'veil') { closeMenu(); return closeDrawer(); } const b = e.target.closest('[data-a]'); if (b && !b.disabled && b.dataset.a !== 'plus') { closeMenu(); if (b.closest('#drawer') && b.dataset.a !== 'units') closeDrawer(b.dataset.a === 'list'); } if (b && !b.disabled) ACT[b.dataset.a](b.dataset.v); else if (e.target.id === 'shade' && !$('#prog')) close(); });
document.addEventListener('pointerdown', e => {
  if (e.target.closest('#dock')) touching = true;
  if (e.target.closest('#prof')) { scrub(e); const mv = scrub, up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); }; addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up); }
  if (e.target.closest('#pocket')) { $('#pocket').classList.add('hold'); hold = setTimeout(() => { $('#pocket').hidden = true; $('#pocket').classList.remove('hold'); }, 1200); }
});
for (const n of ['pointerup', 'pointercancel']) document.addEventListener(n, () => { touching = false; clearTimeout(hold); $('#pocket').classList.remove('hold'); });
document.addEventListener('contextmenu', e => { if (e.target.closest('#pocket,#prof')) e.preventDefault(); });
document.addEventListener('input', e => { if (e.target.id === 'q') { shown = 40; query = e.target.value; places = null; $('#hero').classList.toggle('slim', !!query); relist(); } if (e.target.id === 'sort') { sort = e.target.value; relist(); if (sort === 'near' && !db.loc) toast('Tap Near me to sort by distance.'); } if (e.target.id === 'hard') { hard = e.target.value; shown = 40; relist(); } if (e.target.id === 'feat') { feat = e.target.value; shown = 40; relist(); } });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (!$('#sheet').hidden) close(); else { closeMenu(true); if (!$('#drawer').hidden) { closeDrawer(); $('[data-a=drawer]')?.focus(); } } } if (e.key === 'Enter' && e.target.id === 'q' && query.trim()) { e.target.blur(); findPlaces(); } });
$('#file').addEventListener('change', e => { const f = e.target.files[0]; if (f) readFile(f).catch(() => toast('Could not read that file.')); });
document.addEventListener('visibilitychange', () => {
  if (!live) return;
  if (document.visibilityState === 'hidden') put('live', live).catch(() => {});
  else { awake(); if (watch != null) navigator.geolocation.clearWatch(watch); watch = null; startGPS(); }
});

// ---------- start ----------
try { custom = await get('trails') || []; hikes = await get('hikes') || []; live = await get('live') || null; } catch { toast('Your saved hikes could not be opened. Close the app and try again.', 8000); }
try { builtin = await getJSON('data/trails.json'); } catch { toast('The built-in hikes did not load. Check your signal.', 6000); }
page();
if (live) resume();
try { const own = new Set(builtin.filter(t => t.group === 'Bay Area').map(t => t.name)); bay = (await getJSON('data/bay.json')).map(fromBay).filter(t => !own.has(t.name)); relist(); if (mode === 'browse') paint(); } catch { toast('The Bay Area trail list did not load. Check your signal.', 6000); }
T.trim().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
