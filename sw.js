// Service worker: uloží soubory aplikace do cache, aby se spustila i bez internetu.
// Data z API (předpověď, kurty) sem nepatří – ta si aplikace ukládá sama do localStorage.

const CACHE = 'dsdh-v2'; // při změně seznamu souborů zvýšit verzi, staré cache se smažou

// Relativní cesty – fungují na localhostu i na GitHub Pages v podsložce /da-se-dneska-hrat/
const APP_FILES = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './js/api.js',
  './js/storage.js',
  './js/match.js',
];
const ICONS_URL = 'https://unpkg.com/lucide@0.469.0/dist/umd/lucide.min.js';

// Instalace: stáhne a uloží soubory aplikace
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(APP_FILES);
    // Ikony jsou z cizího serveru; když se nestáhnou, aplikace funguje dál bez nich
    await cache.add(ICONS_URL).catch(() => {});
  })());
  self.skipWaiting(); // nová verze se aktivuje hned
});

// Aktivace: smaže cache starších verzí
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.href === ICONS_URL) {
    // Ikony mají pevnou verzi, nemění se: nejdřív cache, pak síť
    event.respondWith(caches.match(request).then((cached) => cached || fetch(request)));
  } else if (url.origin === self.location.origin) {
    // Soubory aplikace: nejdřív síť (vždy nejnovější verze), offline z cache
    event.respondWith(networkFirst(request));
  }
  // Ostatní požadavky (REST API) service worker nechává být
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    // "no-cache": vždy se zeptat serveru na novou verzi (jinak by prohlížeč
    // mohl až 10 minut použít starý soubor ze své HTTP mezipaměti).
    // Předáváme jen adresu – navigační požadavek nejde s dalšími volbami kopírovat.
    const response = await fetch(request.url, { cache: 'no-cache' });
    if (response.ok) cache.put(request, response.clone()); // průběžně aktualizujeme cache
    return response;
  } catch {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    // Při otevření stránky offline vrátíme aspoň index.html
    if (request.mode === 'navigate') return cache.match('./index.html');
    return Response.error();
  }
}
