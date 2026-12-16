/* FocusForge service worker: offline shell + persistent notifications. */
"use strict";

const CACHE = "focusforge-v7";
// Required shell: without these the app cannot run offline, so a failure
// here fails the install and the previous worker keeps serving.
// Optional assets (icons): one missing or renamed icon must never break
// installation or offline use, so each is cached best-effort.
const REQUIRED_SHELL = [
  "./",
  "index.html",
  "style.css",
  "core.js",
  "app.js",
  "guide.js",
  "manifest.webmanifest",
];
const OPTIONAL_SHELL = [
  "icon.svg",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "apple-touch-icon.png",
  "favicon.ico",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then(async (cache) => {
        await cache.addAll(REQUIRED_SHELL);
        await Promise.allSettled(OPTIONAL_SHELL.map((asset) => cache.add(asset)));
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function cachePut(request, response) {
  if (!response || !response.ok || response.type !== "basic") return Promise.resolve();
  const copy = response.clone();
  return caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    // Network-first for documents so deploys are not trapped behind stale HTML.
    event.respondWith(
      fetch(request)
        .then((response) => {
          event.waitUntil(cachePut("index.html", response));
          return response;
        })
        .catch(async () => {
          const cached = await caches.match("index.html", { ignoreSearch: true });
          return cached || new Response("FocusForge is offline and the app shell is not cached yet.", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        })
    );
    return;
  }

  // Stale-while-revalidate for the small static shell.
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      const network = fetch(request).then((response) => {
        event.waitUntil(cachePut(request, response));
        return response;
      }).catch(() => cached || new Response("", { status: 504, statusText: "Offline" }));
      return cached || network;
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) return client.focus();
      }
      return self.clients.openWindow("./");
    })
  );
});
