// The build fills in the version and the file list (vite.config.ts).
const VERSION = "dab88231c0af";
const FILES = ["assets/ai.worker-CQrzPTmH.js","assets/backgammon-DA1c0uwu.js","assets/index-CZ0XVcSo.css","assets/index-jGZnnN4G.js","assets/manrope-cyrillic-ext-wght-normal-5wSNVURq.woff2","assets/manrope-cyrillic-wght-normal-CxyjsQmI.woff2","assets/manrope-extra-wght-normal-3zZWPSWo.woff2","assets/manrope-greek-wght-normal-v5EedjdI.woff2","assets/manrope-latin-ext-wght-normal-pZew50i2.woff2","assets/manrope-latin-wght-normal-DJf-PKTH.woff2","assets/manrope-vietnamese-wght-normal-DbIfQeFN.woff2","assets/skins/classic-wood/board-bg.png","assets/skins/classic-wood/checker-dark.png","assets/skins/classic-wood/checker-light.png","assets/skins/classic-wood/dice-1.png","assets/skins/classic-wood/dice-2.png","assets/skins/classic-wood/dice-3.png","assets/skins/classic-wood/dice-4.png","assets/skins/classic-wood/dice-5.png","assets/skins/classic-wood/dice-6.png","assets/skins/classic-wood/frame.png","assets/skins/classic-wood/preview.png","assets/skins/classic-wood/spin-1.png","assets/skins/classic-wood/spin-2.png","assets/skins/classic-wood/spin-3.png","assets/skins/classic-wood/spin-4.png","assets/skins/ember-arena/board-bg.png","assets/skins/ember-arena/checker-dark.png","assets/skins/ember-arena/checker-light.png","assets/skins/ember-arena/dice-1.png","assets/skins/ember-arena/dice-2.png","assets/skins/ember-arena/dice-3.png","assets/skins/ember-arena/dice-4.png","assets/skins/ember-arena/dice-5.png","assets/skins/ember-arena/dice-6.png","assets/skins/ember-arena/frame.png","assets/skins/ember-arena/preview.png","assets/skins/neon-cyber/board-bg.png","assets/skins/neon-cyber/checker-dark.png","assets/skins/neon-cyber/checker-light.png","assets/skins/neon-cyber/dice-1.png","assets/skins/neon-cyber/dice-2.png","assets/skins/neon-cyber/dice-3.png","assets/skins/neon-cyber/dice-4.png","assets/skins/neon-cyber/dice-5.png","assets/skins/neon-cyber/dice-6.png","assets/skins/neon-cyber/frame.png","assets/skins/neon-cyber/preview.png","assets/skins/obsidian-minimal/board-bg.png","assets/skins/obsidian-minimal/checker-dark.png","assets/skins/obsidian-minimal/checker-light.png","assets/skins/obsidian-minimal/dice-1.png","assets/skins/obsidian-minimal/dice-2.png","assets/skins/obsidian-minimal/dice-3.png","assets/skins/obsidian-minimal/dice-4.png","assets/skins/obsidian-minimal/dice-5.png","assets/skins/obsidian-minimal/dice-6.png","assets/skins/obsidian-minimal/frame.png","assets/skins/obsidian-minimal/preview.png","assets/skins/skins.json","icon-192.png","icon-512.png","index.html","manifest.webmanifest"];
const CACHE = `tabla-${VERSION}`;
const HOME = new URL('./', self.location).href;

self.addEventListener('install', (e) => {
  // The first skin and all miniatures are stored at once; the others when they are first chosen.
  const wanted = FILES.filter((f) => f !== 'index.html' && (!f.startsWith('assets/skins/') || f.startsWith('assets/skins/classic-wood/') || /(skins\.json|preview\.png)$/.test(f)));
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([HOME, ...wanted.map((f) => new URL(f, HOME).href)])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('tabla-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || !u.href.startsWith(HOME)) return;
  if (e.request.mode === 'navigate') { // newest page when online, stored one otherwise
    e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const x = r.clone(); caches.open(CACHE).then((c) => c.put(HOME, x)); } return r; }).catch(() => caches.match(HOME)));
    return;
  }
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    try { const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r; }
    catch (err) { return Response.error(); }
  }));
});
