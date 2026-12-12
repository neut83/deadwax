// Deadwax · service worker. Bewaart de app zelf, zodat hij snel en ook offline opstart.
// Verhoog VERSION bij elke update: de app haalt dan de nieuwe versie op en ververst zichzelf.
const VERSION = 'deadwax-0.2-12';
const COVERS = 'deadwax-covers-v1'; // hoezen: los van app-versies, blijven bewaard bij updates
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/db.js', 'js/mb.js', 'js/ui.js', 'js/genres.js', 'js/icons.js', 'js/config.js', 'js/vendor/supabase.js',
  'img/logo.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png',
  'fonts/archivo-latin-400-normal.woff2', 'fonts/archivo-latin-500-normal.woff2', 'fonts/archivo-latin-600-normal.woff2',
  'fonts/archivo-latin-800-normal.woff2', 'fonts/ibm-plex-mono-latin-500-normal.woff2', 'fonts/ibm-plex-mono-latin-600-normal.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== COVERS).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Hoezen (en andere afbeeldingen van buiten): eerst van het toestel, anders ophalen en bewaren
  if (url.origin !== location.origin && req.destination === 'image') { e.respondWith(coverFetch(req)); return; }
  if (url.origin !== location.origin) return; // Supabase, MusicBrainz: altijd via internet
  // Pagina (ook met ?url=… van delen): de bewaarde index.html
  if (req.mode === 'navigate') { e.respondWith(caches.match('index.html').then(r => r || fetch(req))); return; }
  // Eigen bestanden: uit de cache, anders van internet
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
    return r;
  })));
});

const noCors = new Set(); // bronnen die CORS weigeren: direct ophalen, niet nog eens proberen
async function coverFetch(req) {
  const host = new URL(req.url).host;
  const cache = await caches.open(COVERS);
  const hit = await cache.match(req.url); if (hit) return hit;
  if (noCors.has(host)) return fetch(req);
  let r;
  // Met CORS ophalen, zodat de hoes bewaard kan worden zonder extra opslagruimte te kosten
  try { r = await fetch(req.url, { mode: 'cors', credentials: 'omit' }); }
  catch { noCors.add(host); return fetch(req); } // bron staat CORS niet toe: gewoon tonen, niet bewaren
  if (r.ok) cache.put(req.url, r.clone()).then(() => trim(cache)).catch(() => trim(cache, true));
  return r;
}
let trimming = false;
async function trim(cache, full = false) {
  if (trimming || (!full && Math.random() > 0.05)) return; trimming = true;
  try { const keys = await cache.keys(); const keep = full ? 1000 : 2500; for (const k of keys.slice(0, Math.max(0, keys.length - keep))) await cache.delete(k); } catch {} finally { trimming = false; }
}
