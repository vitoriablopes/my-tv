/* My TV — service worker: permite instalar como app e abrir rápido.
   Arquivos do próprio site: tenta a rede primeiro (para pegar atualizações) e usa a cópia guardada se estiver sem internet.
   YouTube, Firebase e fontes passam direto, sem cache aqui. */
const CACHE = 'mytv-v1';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'config.js', 'canais.json', 'manifest.webmanifest', 'icon.svg',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(url.pathname.endsWith('canais.json') ? new Request(url.origin + url.pathname) : req, res.clone());
      return res;
    } catch {
      return (await cache.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? cache.match('index.html') : Response.error());
    }
  })());
});
