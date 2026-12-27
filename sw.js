/* FocusForge service worker: offline shell + persistent notifications. */
"use strict";

const CACHE = "focusforge-v16";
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
  "locale-en.js",
  "manifest.webmanifest",
];
const OPTIONAL_SHELL = [
  "icon.svg",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "apple-touch-icon.png",
  "favicon.ico",
  "arj-home.webp",
  "arj-donate.webp",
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
      // Caches are origin-wide, and other A.R.J apps share this origin:
      // only ever delete FocusForge's own old caches.
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith("focusforge-") && key !== CACHE)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

const SHELL_FILES = new Set([...REQUIRED_SHELL, ...OPTIONAL_SHELL]);
function isShellRequest(url) {
  const file = url.pathname.split("/").pop() || "index.html";
  return SHELL_FILES.has(file);
}
function cachePut(request, response) {
  if (!response || !response.ok || response.type !== "basic") return Promise.resolve();
  const copy = response.clone();
  return caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
}
async function cacheMatch(request) {
  // Match only inside FocusForge's own cache, never another app's.
  const cache = await caches.open(CACHE);
  return cache.match(request, { ignoreSearch: true });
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
          const cached = await cacheMatch("index.html");
          return cached || new Response("FocusForge is offline and the app shell is not cached yet.", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        })
    );
    return;
  }

  // Only the known shell is cached/served from cache; anything else on
  // this origin passes through untouched.
  if (!isShellRequest(url)) return;
  // Network-first for the small static shell so HTML/JS/CSS never
  // version-skew after a deploy; cache is the offline fallback.
  const network = fetch(request).then((response) => {
    event.waitUntil(cachePut(request, response));
    return response;
  }).catch(async () => {
    const cached = await cacheMatch(request);
    return cached || new Response("", { status: 504, statusText: "Offline" });
  });
  event.waitUntil(network.catch(() => {}));
  event.respondWith(network);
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
