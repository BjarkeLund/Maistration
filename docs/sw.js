// Service worker: shows push notifications and keeps the app working offline.
const CACHE = "pill-v3";
const ASSETS = [
  "./",
  "./index.html",
  "./app.js",
  "./i18n.js",
  "./wheel.js",
  "./config.js",
  "./style.css",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Network first, so updates published to GitHub show up straight away;
// the cache is only used when offline.
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(request, copy));
        return res;
      })
      .catch(() => caches.match(request, { ignoreSearch: true })),
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data?.text() };
  }
  const title = data.title || "Pill reminder";
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body: data.body || "Open the app to mark your pill as taken.",
        icon: "icons/icon-192.png",
        badge: "icons/icon-192.png",
        tag: data.tag,
        data: { url: self.registration.scope },
      }),
      data.tag === "test" ? null : self.navigator.setAppBadge?.(1)?.catch(() => {}),
    ]),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || self.registration.scope;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) if ("focus" in w) return w.focus();
      return self.clients.openWindow(url);
    }),
  );
});
