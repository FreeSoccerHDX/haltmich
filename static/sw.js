// Nimmt Push-Nachrichten an und hält die App auch ohne Netz startbar.
const CACHE = "haltmich";
const SHELL = ["/", "/style.css", "/app.js", "/art.js", "/alive.js", "/hold.js", "/vendor/qrcode.js", "/vendor/gabarito.woff2", "/icons/icon.svg"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)));
  self.skipWaiting();
});
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api")) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(e.request);
      if (res.ok) (await caches.open(CACHE)).put(url.pathname, res.clone());
      return res;
    } catch (err) {
      const hit = await caches.match(url.pathname);
      if (hit) return hit;
      throw err;
    }
  })());
});

self.addEventListener("push", e => {
  let d = {};
  try { d = e.data.json(); } catch { /* iOS verlangt trotzdem eine sichtbare Nachricht */ }
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || "Halt mich", {
      body: d.body || "Es gibt etwas Neues.",
      tag: d.tag || "neu", renotify: true,
      icon: "/icons/icon-192.png", badge: "/icons/badge.png",
    }),
    self.navigator.setAppBadge?.().catch(() => {}),
  ]));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (open.length) return open[0].focus();
    return self.clients.openWindow("/");
  })());
});
