// Deadwax · service worker. Bewaart de app zelf, zodat hij snel en ook offline opstart.
// Verhoog VERSION bij elke update: de app haalt dan de nieuwe versie op en ververst zichzelf.
const VERSION = 'deadwax-0.2-5';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/db.js', 'js/mb.js', 'js/ui.js', 'js/genres.js', 'js/icons.js', 'js/config.js', 'js/vendor/supabase.js',
  'img/logo.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png',
  'fonts/archivo-latin-400-normal.woff2', 'fonts/archivo-latin-500-normal.woff2', 'fonts/archivo-latin-600-normal.woff2',
  'fonts/archivo-latin-800-normal.woff2', 'fonts/ibm-plex-mono-latin-500-normal.woff2', 'fonts/ibm-plex-mono-latin-600-normal.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url); if (url.origin !== location.origin) return; // Supabase, MusicBrainz, hoezen: altijd via internet
  // Pagina (ook met ?url=… van delen): de bewaarde index.html
  if (req.mode === 'navigate') { e.respondWith(caches.match('index.html').then(r => r || fetch(req))); return; }
  // Eigen bestanden: uit de cache, anders van internet
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
    return r;
  })));
});
