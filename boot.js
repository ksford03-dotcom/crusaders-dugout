/* The one place that lists the app's files and its version. Every team page loads this
   file, and so does the offline helper (sw.js), so a change here reaches every team.
   To release a change: edit the file, then raise DM_VERSION. */
self.DM_VERSION = "38";
self.DM_BASE = "/crusaders-dugout/";
self.DM_FILES = ["app.css", "config.js", "teams.js", "logic.js", "lineup.js", "analytics.js", "workload.js", "awards.js", "relentless.js", "extras.js", "insights.js", "app.js"]
  .map((f) => self.DM_BASE + f + "?v=" + self.DM_VERSION);
if (typeof document !== "undefined") {
  window.CRU_VERSION = self.DM_VERSION;
  const libs = [
    "https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js",
    "https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js",
    "https://cdn.jsdelivr.net/npm/htm@3.1.1/dist/htm.umd.js",
    "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.50.0/dist/umd/supabase.js",
  ];
  document.write(self.DM_FILES.filter((f) => f.includes(".css")).map((f) => `<link rel="stylesheet" href="${f}">`).join("")
    + [...libs, ...self.DM_FILES.filter((f) => f.includes(".js"))].map((f) => `<script defer src="${f}"><\/script>`).join(""));
  if ("serviceWorker" in navigator) {
    // when a new version's helper takes over, reload once so the new screens show right away
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (!reloaded) { reloaded = true; location.reload(); } });
    addEventListener("load", () => navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((r) => r.update()).catch(() => {}));
  }
}
