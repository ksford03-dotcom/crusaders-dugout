/* Crusaders Dugout Manager — batting order engine.
   Coach ratings (and, later, GameChanger stats) → each hitter's odds per plate
   appearance → simulate thousands of games → search for the order that scores
   the most, inside the coach's rules (pins, rotation, protecting nervous hitters).
   Pure logic: no DOM. Loaded as window.CRU_LINEUP and by tests via require(). */
(function (root) {
  "use strict";

  /* ------------------------------------------------------------ */
  /*  Ratings                                                      */
  /* ------------------------------------------------------------ */
  const TRAITS = [
    ["speed", "Speed"], ["smarts", "Running smarts"], ["disc", "Discipline"],
    ["contact", "Contact"], ["power", "Power"], ["comfort", "Big-spot comfort"],
  ];
  const num = (v) => { const n = Number(String(v == null ? "" : v).replace(/[^0-9.]/g, "")); return n >= 1 && n <= 5 ? n : null; };
  const z = (v) => ((num(v) || 3) - 3) / 2;          // 1..5 → -1..1, blank = 3

  /* Team-average odds for one plate appearance, kid-pitch 10–12U with
     leadoffs: lots of walks, strikeouts and reached-on-errors. */
  const BASE = { bb: 0.15, k: 0.20, roe: 0.10, s1: 0.17, s2: 0.05, s3: 0.015, hr: 0.01, out: 0.305 };
  const clampM = (x, lo) => Math.max(lo == null ? 0.15 : lo, x);
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  /* one hitter's odds from his ratings; game.slowPitcher hurts vsSlow kids */
  function profileFromRatings(r, game) {
    r = r || {};
    let zc = z(r.contact), zp = z(r.power);
    if (game && game.slowPitcher && r.vsSlow) { zc -= 0.5; zp -= 0.5; }
    const zd = z(r.disc), zs = z(r.speed);
    const bb = BASE.bb * clampM(1 + 0.55 * zd);
    const k = BASE.k * clampM(1 - 0.30 * zd) * clampM(1 - 0.45 * zc);
    const bip = 1 - bb - k;
    const w = {
      roe: BASE.roe * clampM(1 + 0.25 * zs + 0.10 * zc),
      s1: BASE.s1 * clampM(1 + 0.12 * zc + 0.12 * zs),
      s2: BASE.s2 * clampM(1 + 0.70 * zp),
      s3: BASE.s3 * clampM(1 + 0.70 * zp + 0.50 * zs),
      hr: BASE.hr * clampM(1 + 1.20 * zp, 0.1),
      out: BASE.out * clampM(1 - 0.15 * zp - 0.10 * zc),
    };
    const tot = w.roe + w.s1 + w.s2 + w.s3 + w.hr + w.out;
    const p = { bb, k };
    Object.keys(w).forEach((key) => (p[key] = (w[key] / tot) * bip));
    return p;
  }

  /* Later: blend real stats in, trusting them more as plate appearances grow.
     stats = {pa, bb, k, roe, s1, s2, s3, hr} counts. prior weight in PA. */
  function blendStats(prior, stats, priorPA) {
    if (!stats || !stats.pa) return prior;
    const n = stats.pa, w0 = priorPA == null ? 40 : priorPA;
    const out = {};
    const keys = ["bb", "k", "roe", "s1", "s2", "s3", "hr"];
    keys.forEach((key) => (out[key] = (prior[key] * w0 + (stats[key] || 0)) / (w0 + n)));
    out.out = Math.max(0, 1 - keys.reduce((s, key) => s + out[key], 0));
    return out;
  }

  function runner(r) {
    r = r || {};
    return { zs: z(r.speed), zm: z(r.smarts), ag: r.aggressive ? 1 : 0 };
  }

  /* ------------------------------------------------------------ */
  /*  Game simulator                                               */
  /* ------------------------------------------------------------ */
  function rng(seed) {                               // mulberry32
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* compile hitters into flat arrays for speed */
  function compile(hitters) {
    return hitters.map((h) => {
      const p = h.p, c = [];
      let acc = 0;
      ["bb", "k", "roe", "s1", "s2", "s3", "hr"].forEach((key) => { acc += p[key]; c.push(acc); });
      const R = h.run;
      return {
        cum: c,
        steal2: clamp(0.40 + 0.25 * R.zs + 0.12 * R.zm + 0.18 * R.ag, 0.03, 0.85),
        steal2ok: clamp(0.80 + 0.10 * R.zs + 0.06 * R.zm - 0.06 * R.ag, 0.45, 0.95),
        steal3: clamp(0.20 + 0.18 * R.zs + 0.10 * R.zm + 0.15 * R.ag, 0.01, 0.65),
        steal3ok: clamp(0.70 + 0.12 * R.zs + 0.08 * R.zm - 0.06 * R.ag, 0.40, 0.92),
        adv: clamp(1 + 0.35 * R.zs + 0.20 * R.zm + 0.10 * R.ag, 0.4, 1.7),   // extra-base factor
        thrownOut: clamp(0.05 + 0.06 * R.ag - 0.03 * R.zm, 0.01, 0.2),       // risk when stretching
        wp: clamp(0.80 + 0.15 * R.zm, 0.5, 0.98),                             // takes the base on a wild pitch
      };
    });
  }

  /* average runs per game for `order` (indexes into compiled hitters) */
  function simulate(H, order, opt) {
    const games = opt.games || 2000, innings = opt.innings || 4, cap = opt.runLimit || 0;
    const rand = rng(opt.seed || 12345);
    const WP = 0.16;                                 // a wild pitch / passed ball per PA with runners on
    const n = order.length;
    let total = 0;
    for (let gme = 0; gme < games; gme++) {
      let up = 0, runs = 0;
      for (let inn = 0; inn < innings; inn++) {
        let outs = 0, inRuns = 0, b1 = -1, b2 = -1, b3 = -1;
        const score = () => { inRuns++; };
        while (outs < 3 && !(cap && inRuns >= cap)) {
          // --- before the pitch: wild pitches and steals ---
          if ((b1 >= 0 || b2 >= 0 || b3 >= 0) && rand() < WP) {
            if (b3 >= 0 && rand() < H[b3].wp) { score(); b3 = -1; }
            if (b2 >= 0 && b3 < 0 && rand() < H[b2].wp) { b3 = b2; b2 = -1; }
            if (b1 >= 0 && b2 < 0 && rand() < H[b1].wp) { b2 = b1; b1 = -1; }
            if (cap && inRuns >= cap) break;
          }
          if (b2 >= 0 && b3 < 0 && rand() < H[b2].steal3) {
            if (rand() < H[b2].steal3ok) { b3 = b2; } else { outs++; }
            b2 = -1;
            if (outs >= 3) break;
          } else if (b1 >= 0 && b2 < 0 && rand() < H[b1].steal2) {
            if (rand() < H[b1].steal2ok) { b2 = b1; } else { outs++; }
            b1 = -1;
            if (outs >= 3) break;
          }
          // --- the plate appearance ---
          const bi = order[up % n]; up++;
          const h = H[bi], x = rand(), c = h.cum;
          if (x < c[0]) {                            // walk / HBP: forces only
            if (b1 >= 0) { if (b2 >= 0) { if (b3 >= 0) score(); b3 = b2; } b2 = b1; }
            b1 = bi;
          } else if (x < c[1]) {                     // strikeout
            outs++;
          } else if (x < c[3]) {                     // error or single
            const err = x < c[2];
            if (b3 >= 0) { score(); b3 = -1; }
            if (b2 >= 0) {
              if (rand() < (err ? 0.85 : 0.62) * H[b2].adv) score();
              else if (rand() < H[b2].thrownOut * 0.5) outs++;
              else b3 = b2;
              b2 = -1;
            }
            if (b1 >= 0) {
              if (b3 < 0 && rand() < (err ? 0.55 : 0.30) * H[b1].adv) {
                if (rand() < H[b1].thrownOut) outs++; else b3 = b1;
              } else b2 = b1;
              b1 = -1;
            }
            b1 = bi;
          } else if (x < c[4]) {                     // double
            if (b3 >= 0) score(); if (b2 >= 0) score();
            b3 = -1; b2 = -1;
            if (b1 >= 0) {
              if (rand() < 0.50 * H[b1].adv) { if (rand() < H[b1].thrownOut) outs++; else score(); }
              else b3 = b1;
              b1 = -1;
            }
            b2 = bi;
          } else if (x < c[5]) {                     // triple
            if (b3 >= 0) score(); if (b2 >= 0) score(); if (b1 >= 0) score();
            b1 = -1; b2 = -1; b3 = bi;
          } else if (x < c[6]) {                     // home run
            if (b3 >= 0) score(); if (b2 >= 0) score(); if (b1 >= 0) score();
            score(); b1 = -1; b2 = -1; b3 = -1;
          } else {                                   // ball in play, out
            if (b1 >= 0 && outs < 2 && rand() < 0.06) { outs += 2; b1 = -1; }   // double play
            else {
              outs++;
              if (outs < 3) {
                if (b3 >= 0 && rand() < 0.40 * (1 + 0.2 * (H[b3].adv - 1))) { score(); b3 = -1; }
                if (b2 >= 0 && b3 < 0 && rand() < 0.45) { b3 = b2; b2 = -1; }
              }
            }
          }
          if (cap && inRuns > cap) inRuns = cap;
        }
        runs += cap ? Math.min(inRuns, cap) : inRuns;
      }
      total += runs;
    }
    return total / games;
  }

  /* ------------------------------------------------------------ */
  /*  Who's due a turn higher in the order                          */
  /* ------------------------------------------------------------ */
  /* A kid is "due" if he batted in the bottom 3 in each of the last two
     earlier games he played. */
  function dueForRotation(players, pastGames) {
    const recent = pastGames.slice(-6);
    const due = new Set();
    players.forEach((p) => {
      const mine = recent.filter((gm) => (gm.battingOrder || []).includes(p.id) && !(gm.out || {})[p.id]).slice(-2);
      if (mine.length < 2) return;
      const bottom = mine.every((gm) => {
        const order = gm.battingOrder.filter((id) => !(gm.out || {})[id]);
        const i = order.indexOf(p.id);
        return i >= order.length - 3;
      });
      if (bottom) due.add(p.id);
    });
    return due;
  }

  /* ------------------------------------------------------------ */
  /*  Search                                                       */
  /* ------------------------------------------------------------ */
  const wobaLike = (p) => 0.70 * p.bb + 0.75 * p.roe + 0.90 * p.s1 + 1.25 * p.s2 + 1.60 * p.s3 + 2.00 * p.hr;

  /* rules: {pins: {slot: playerIndex}, bottomBan: Set(playerIndex), heartBan: Set(playerIndex)} */
  function feasible(order, rules) {
    const n = order.length;
    for (const s in rules.pins) if (order[s] !== rules.pins[s]) return false;
    for (let s = 0; s < n; s++) {
      const p = order[s];
      if (s >= n - 3 && rules.bottomBan.has(p)) return false;
      if (s >= 2 && s <= 4 && rules.heartBan.has(p)) return false;
    }
    return true;
  }

  /* best-first fill that respects the rules: backtracks if a greedy pick
     would leave someone with no legal slot */
  function seedOrder(values, rules, n) {
    const slots = new Array(n).fill(-1);
    const used = new Set();
    Object.entries(rules.pins).forEach(([s, p]) => { slots[+s] = p; used.add(p); });
    const byValue = values.map((v, i) => i).filter((i) => !used.has(i)).sort((a, b) => values[b] - values[a]);
    const ok = (p, s) => !(s >= n - 3 && rules.bottomBan.has(p)) && !(s >= 2 && s <= 4 && rules.heartBan.has(p));
    const fill = (s, left) => {
      if (s === n) return true;
      if (slots[s] >= 0) return fill(s + 1, left);
      for (const p of left) {
        if (!ok(p, s)) continue;
        slots[s] = p;
        if (fill(s + 1, left.filter((x) => x !== p))) return true;
        slots[s] = -1;
      }
      return false;
    };
    if (fill(0, byValue)) return slots;
    // rules can't all be met (too many pins): fall back to value order around the pins
    let k = 0;
    for (let s = 0; s < n; s++) if (!Object.prototype.hasOwnProperty.call(rules.pins, s)) slots[s] = byValue[k++];
    return slots;
  }

  const tick = () => new Promise((r) => setTimeout(r, 0));

  /* hill-climb on swaps with common random numbers; yields to the page */
  async function search(H, rules, opt, seed0) {
    const n = H.length;
    const values = H.map((h) => h.value);
    let best = seedOrder(values, rules, n);
    const seedOk = feasible(best, rules);
    const evalOpts = { ...opt, games: opt.searchGames || 2500, seed: seed0 };
    const minGain = opt.minGain == null ? 0.04 : opt.minGain;   // smaller gains are simulation noise
    let bestRuns = simulate(H, best, evalOpts);
    for (let pass = 0; pass < (opt.passes || 4); pass++) {
      let improved = false;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const cand = best.slice(); [cand[i], cand[j]] = [cand[j], cand[i]];
          if (seedOk && !feasible(cand, rules)) continue;
          const r = simulate(H, cand, evalOpts);
          if (r > bestRuns + minGain) { best = cand; bestRuns = r; improved = true; }
        }
        if (opt.yieldEvery !== 0) await tick();
        if (opt.onProgress) opt.onProgress((pass * n + i + 1) / ((opt.passes || 4) * n));
      }
      if (!improved) break;
    }
    return best;
  }

  /* ------------------------------------------------------------ */
  /*  Public: recommend                                             */
  /* ------------------------------------------------------------ */
  /* players: [{id, name}] available for this game, in the current order.
     ratings: {id: {...}}. game: {innings, runLimit, slowPitcher}.
     settings: {pins: {id: slotIndex}, rotate: bool, protect: bool, pastGames: [...]} */
  async function recommend(players, ratings, game, settings, opt) {
    opt = opt || {};
    settings = settings || {};
    const n = players.length;
    if (n < 2) return null;
    const H = players.map((pl) => {
      const r = (ratings && ratings[pl.id]) || {};
      const p = blendStats(profileFromRatings(r, game), pl.stats, 40);
      return { id: pl.id, name: pl.name, r, p, run: runner(r), value: wobaLike(p) + 0.03 * z(r.speed) + 0.02 * z(r.smarts) };
    });
    const C = compile(H.map((h) => ({ p: h.p, run: h.run })));
    C.forEach((c, i) => (c.value = H[i].value));
    const idx = Object.fromEntries(players.map((p, i) => [p.id, i]));

    const pins = {};
    Object.entries(settings.pins || {}).forEach(([id, slot]) => { if (idx[id] != null && slot >= 0 && slot < n) pins[slot] = idx[id]; });
    const due = settings.rotate ? dueForRotation(players, settings.pastGames || []) : new Set();
    const bottomBan = new Set([...due].map((id) => idx[id]).filter((x) => x != null));
    const heartBan = new Set(settings.protect ? H.map((h, i) => (num(h.r.comfort) != null && num(h.r.comfort) <= 2 ? i : -1)).filter((i) => i >= 0) : []);
    // never ask for more than the order can give
    if (heartBan.size > n - 3) heartBan.clear();
    if (bottomBan.size > n - 3) bottomBan.clear();

    const sim = { innings: game.innings || 4, runLimit: game.runLimit || 0, searchGames: opt.searchGames, passes: opt.passes, minGain: opt.minGain, yieldEvery: opt.yieldEvery, onProgress: opt.onProgress };
    const seed = opt.seed || 20270306;
    const ruled = { pins, bottomBan, heartBan };
    const free = { pins, bottomBan: new Set(), heartBan: new Set() };

    const best = await search(C, ruled, sim, seed);
    const hasRules = bottomBan.size || heartBan.size;
    const bestFree = hasRules ? await search(C, free, sim, seed) : best;

    const finalGames = opt.finalGames || 12000;
    const fin = (order) => simulate(C, order, { ...sim, games: finalGames, seed: seed + 7 });
    const current = players.map((p, i) => i);
    const runs = { suggested: fin(best), current: fin(current), unconstrained: hasRules ? fin(bestFree) : null };
    // the rules can't help scoring; a negative cost is noise
    if (runs.unconstrained != null && runs.unconstrained < runs.suggested) runs.unconstrained = runs.suggested;
    runs.noise = 0.05;   // differences smaller than this are a toss-up

    const reach = (p) => p.bb + p.roe + p.s1 + p.s2 + p.s3 + p.hr;
    const xbh = (p) => p.s2 + p.s3 + p.hr;
    const avg = (f) => H.reduce((s, h) => s + f(h.p), 0) / n;
    const teamReach = avg(reach), teamXbh = avg(xbh);
    const order = best.map((i, slot) => {
      const h = H[i];
      const why = [];
      const pinnedHere = pins[slot] === i;
      if (pinnedHere) why.push("pinned here");
      const rr = reach(h.p), xx = xbh(h.p);
      if (rr >= teamReach * 1.06) why.push(`gets on base a lot (${Math.round(rr * 100)}%)`);
      else if (rr <= teamReach * 0.94) why.push(`gets on base less (${Math.round(rr * 100)}%)`);
      if (xx >= teamXbh * 1.25) why.push("extra-base power");
      if (z(h.r.speed) >= 0.5) why.push("speed on the bases");
      if (num(h.r.speed) === 1) why.push("slow, so better with hitters behind him who drive the ball");
      if (h.r.aggressive) why.push("aggressive runner");
      if (bottomBan.has(i) && slot < n - 3) why.push("due a turn out of the bottom three");
      if (heartBan.has(i)) why.push("kept out of 3-4-5 (big-spot comfort)");
      if (game.slowPitcher && h.r.vsSlow) why.push("dinged for today's slow pitcher");
      return { id: h.id, name: h.name, slot, reach: rr, xbh: xx, why };
    });
    return { order, runs, due: [...due], protectedIds: [...heartBan].map((i) => H[i].id), games: finalGames };
  }

  const api = { TRAITS, num, z, BASE, profileFromRatings, blendStats, runner, compile, simulate, dueForRotation, recommend, wobaLike };
  root.CRU_LINEUP = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
