// 程式檔：優先取用伺服器最新版，離線時改用快取。AI 模型檔案大且固定：優先取用快取。
const CACHE = 'clinic-align-v3';
const CORE = ['./', 'index.html', 'css/style.css', 'js/main.js', 'js/geometry.js', 'js/camera.js', 'js/detector.js', 'js/render.js', 'js/db.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('clinic-align-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const store = (r) => { if (r.status === 200) e.waitUntil(cache.put(e.request, r.clone()).catch(() => {})); return r; };
    if (/\/(vendor|models)\//.test(url.pathname)) return (await cache.match(e.request)) ?? store(await fetch(e.request));
    // 向伺服器確認是否有新版，避免新舊檔案混用
    try { return store(await fetch(e.request, { cache: 'no-cache' })); } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
