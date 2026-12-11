// Nativo 360 Gestão — service worker mínimo pra instalar como app (PWA).
// Não guarda dados do Firebase em cache: só o esqueleto do app, sempre buscando a versão nova primeiro.
const CACHE = "nativo360-v1";
self.addEventListener("install", (e) => { self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(clients.claim()); });
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
