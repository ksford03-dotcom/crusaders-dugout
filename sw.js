/* Keeps the app opening at a field with no signal. Always tries the network
   first, so updates show up as soon as you're online; falls back to the last
   copy it saw. Never touches the database requests. */
const CACHE = "cru-shell-v16";
const SHELL = ["./", "index.html", "app.js?v=16", "logic.js?v=16", "lineup.js?v=16", "analytics.js?v=16", "insights.js?v=16", "logo.js?v=16", "config.js?v=16", "manifest.webmanifest", "icon-192.png", "apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  // cache: "reload" skips the browser's own HTTP cache (GitHub Pages lets it keep files 10 minutes)
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname.endsWith("supabase.co")) return;          // live data: never cached here
  e.respondWith(
    fetch(url.origin === location.origin ? new Request(req, { cache: "no-cache" }) : req)
      .then((res) => {
        if (res && (res.ok || res.type === "opaque")) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match("index.html")))
  );
});
