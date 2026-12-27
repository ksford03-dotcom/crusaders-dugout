/* Offline helper shared by every team page. Network first, last good copy when there's no signal. */
const CACHE = "dm-" + self.DM_APP + "-" + self.DM_VERSION;
const SHELL = ["./", "index.html", "manifest.webmanifest", "icon-192.png", "apple-touch-icon.png", self.DM_BASE + "boot.js", ...self.DM_FILES];
const mine = (k) => k.startsWith("dm-" + self.DM_APP + "-") || k.startsWith(self.DM_OLD);   // never another team's copy
self.addEventListener("install", (e) => {
  // cache: "reload" skips the browser's own HTTP cache (GitHub Pages lets it keep files 10 minutes)
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => mine(k) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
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
      .catch(() => caches.open(CACHE).then((c) => c.match(req).then((hit) => hit || (req.mode === "navigate" ? c.match("index.html") : Response.error()))))
  );
});
