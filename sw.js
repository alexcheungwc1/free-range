// Keeps the app itself working without signal. Files are fetched fresh when possible,
// so updates arrive, with a saved copy as backup. Map tiles are saved by tiles.js instead.
const APP = 'fr-app-v6';
const FILES = ['./', 'index.html', 'app.js', 'core.js', 'tiles.js', 'info.js', 'style.css', 'data/trails.json', 'data/bay.json', 'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'manifest.webmanifest', 'icon-180.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('fr-app-') && k !== APP).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).host === 'upload.wikimedia.org') return e.respondWith(photo(e.request)); // keep photos once seen
  if (new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(APP), hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request.url, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (!hit) return net;
    return Promise.race([net.catch(() => hit), new Promise(ok => setTimeout(ok, 2500, hit))]);
  })());
});
async function photo(req) {
  const c = await caches.open('fr-photos'), hit = await c.match(req.url); if (hit) return hit;
  const r = await fetch(req); if (r.ok && r.type === 'cors') { await c.put(req.url, r.clone()).catch(() => {}); const ks = await c.keys(); if (ks.length > 400) await Promise.all(ks.slice(0, 60).map(k => c.delete(k))); }
  return r;
}
