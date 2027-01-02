/* Dugout Manager — batting order engine.
   GameChanger stats (regressed to the team average) → each hitter's odds per plate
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
  /* ratings are relative to the team, so measure each kid against the team's
     own average for that trait (a coach who rates generously shifts nobody) */
  const zAt = (r, k, center) => {
    if (!center || center[k] == null) return z(r && r[k]);
    const v = num(r && r[k]);
    return v == null ? 0 : (v - center[k]) / 2;
  };
  function centers(ratingsList) {
    const c = {};
    TRAITS.forEach(([k]) => {
      const vals = ratingsList.map((r) => num(r && r[k])).filter((v) => v != null);
      c[k] = vals.length >= 3 ? vals.reduce((a, b) => a + b, 0) / vals.length : 3;
    });
    return c;
  }

  /* Team-average odds for one plate appearance. Fallback until 100 PA are loaded: a 10U team's
     Fall 2026 season (417 PA). Reached-on-error wasn't scored that season, so
     errors sit inside s1; the split here only steers how runners advance. */
  const BASE = { bb: 0.168, k: 0.177, roe: 0.08, s1: 0.215, s2: 0.041, s3: 0.026, hr: 0.005, out: 0.288 };
  const KEYS = ["bb", "k", "roe", "s1", "s2", "s3", "hr"];
  const BASE_DEFAULT = BASE;

  /* pooled counts → team-average odds (falls back to BASE) */
  function teamBase(counts) {
    const pa = counts && counts.pa;
    if (!pa || pa < 100) return BASE;
    const b = {};
    KEYS.forEach((k) => (b[k] = (counts[k] || 0) / pa));
    if (!counts.roeTracked) {                         // split reaches by BASE's error share
      const reach = b.s1 + b.roe, errShare = BASE.roe / (BASE.roe + BASE.s1);
      b.roe = reach * errShare; b.s1 = reach - b.roe;
    }
    b.out = Math.max(0.05, 1 - KEYS.reduce((t, k) => t + b[k], 0));
    return b;
  }

  const clampM = (x, lo) => Math.max(lo == null ? 0.15 : lo, x);
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  /* one hitter's odds from his ratings; game.slowPitcher hurts vsSlow kids */
  function profileFromRatings(r, game, base, center) {
    r = r || {};
    const BASE = base || BASE_DEFAULT;
    let zc = zAt(r, "contact", center), zp = zAt(r, "power", center);
    if (game && game.slowPitcher && r.vsSlow) { zc -= 0.5; zp -= 0.5; }
    const zd = zAt(r, "disc", center), zs = zAt(r, "speed", center);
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

  /* Blend real stats into the ratings-based odds. Each outcome gets its own
     "prior weight" in plate appearances: walk and strikeout rates show a
     kid's true level quickly, extra-base and home-run rates take far longer.
     stats = {pa, bb, k, roe, s1, s2, s3, hr, roeTracked} (already season-weighted). */
  const TRUST = { bb: 30, k: 25, roe: 80, s1: 60, s2: 90, s3: 120, hr: 200 };
  function blendStats(prior, stats) {
    if (!stats || !stats.pa) return prior;
    const n = stats.pa, out = {};
    const c = { ...stats };
    if (!stats.roeTracked) {                          // reaches were all scored as hits
      const reach = (c.s1 || 0) + (c.roe || 0), errShare = prior.roe / (prior.roe + prior.s1);
      c.roe = reach * errShare; c.s1 = reach - c.roe;
    }
    KEYS.forEach((k) => (out[k] = (prior[k] * TRUST[k] + (c[k] || 0)) / (TRUST[k] + n)));
    const sum = KEYS.reduce((t, k) => t + out[k], 0);
    if (sum > 0.95) KEYS.forEach((k) => (out[k] *= 0.95 / sum));
    out.out = 1 - KEYS.reduce((t, k) => t + out[k], 0);
    return out;
  }

  /* add seasons together, weighting older ones less: [{weight, players: {id: counts}}] */
  function combineSeasons(seasons, id) {
    const acc = { pa: 0, bb: 0, k: 0, roe: 0, s1: 0, s2: 0, s3: 0, hr: 0, sb: 0, cs: 0, onFirst: 0, roeTracked: false };
    let any = false;
    (seasons || []).forEach((se) => {
      const c = se.players && se.players[id];
      if (!c) return;
      any = true;
      const w = se.weight == null ? 1 : se.weight;
      Object.keys(acc).forEach((k) => { if (k !== "roeTracked") acc[k] += (c[k] || 0) * w; });
      if (se.roeTracked) acc.roeTracked = true;
    });
    return any ? acc : null;
  }

  function pooledCounts(seasons) {
    const acc = { pa: 0, bb: 0, k: 0, roe: 0, s1: 0, s2: 0, s3: 0, hr: 0, sb: 0, cs: 0, onFirst: 0, roeTracked: false };
    (seasons || []).forEach((se) => {
      const w = se.weight == null ? 1 : se.weight;
      Object.values(se.players || {}).forEach((c) => Object.keys(acc).forEach((k) => { if (k !== "roeTracked") acc[k] += (c[k] || 0) * w; }));
      if (se.roeTracked) acc.roeTracked = true;
    });
    return acc;
  }

  /* a hitter who struggles against slow pitching, facing one today */
  function slowDent(p) {
    const q = { ...p };
    const moved = q.s2 * 0.3 + q.s3 * 0.3 + q.hr * 0.4 + q.s1 * 0.1;
    q.s2 *= 0.7; q.s3 *= 0.7; q.hr *= 0.6; q.s1 *= 0.9;
    q.k += moved * 0.5; q.out += moved * 0.5;
    return q;
  }

  function runner(r, stats, team, center) {
    r = r || {};
    const out = { zs: zAt(r, "speed", center), zm: zAt(r, "smarts", center), ag: r.aggressive ? 1 : 0, goMult: 1, okAdj: 0 };
    if (stats && stats.onFirst > 0 && team && team.onFirst > 0) {
      // how often he runs compared with the team, trusting ~12 times on base of evidence
      const teamRate = (team.sb + team.cs) / team.onFirst;
      const his = (stats.sb + stats.cs + 12 * teamRate) / (stats.onFirst + 12);
      out.goMult = clamp(his / teamRate, 0.5, 1.6);
      const teamOk = team.sb / Math.max(1, team.sb + team.cs);
      const hisOk = (stats.sb + 15 * teamOk) / (stats.sb + stats.cs + 15);
      out.okAdj = clamp(hisOk - teamOk, -0.15, 0.08);
    }
    return out;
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

  /* Running constants, tuned so an average 10U lineup reproduces the
     Fall 2026 season: ~7.9 runs, ~23 PA, ~7.8 steals, ~0.9 caught/picked off
     per 4-inning game. */
  const RUN = { go2: 1.0, ok2: 0.90, go3: 0.50, ok3: 0.87, wp: 0.26, over: 0.15, ...(((typeof globalThis !== "undefined" && globalThis.DM_TEAM) || {}).run || {}) };   // a team can bring its own

  /* a uniform number fixed by (seed, game, hitter, his Nth trip): each kid gets
     the same at-bats whatever the order, so two orders are compared on equal luck */
  function hashU(seed, a, b, c) {
    let h = (seed ^ Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca6b) ^ Math.imul(c + 1, 0xc2b2ae35)) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d); h = Math.imul(h ^ (h >>> 15), 0x846ca68b); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  /* compile hitters into flat arrays for speed */
  function compile(hitters, tune) {
    const T = { ...RUN, ...(tune || {}) };
    return hitters.map((h) => {
      const p = h.p, c = [];
      let acc = 0;
      KEYS.forEach((key) => { acc += p[key]; c.push(acc); });
      const R = h.run, g = R.goMult || 1, ok = R.okAdj || 0;
      return {
        cum: c,
        steal2: clamp((T.go2 + 0.22 * R.zs + 0.10 * R.zm + 0.15 * R.ag) * g, 0.03, 0.9),
        steal2ok: clamp(T.ok2 + 0.04 * R.zs + 0.03 * R.zm - 0.05 * R.ag + ok, 0.5, 0.98),
        steal3: clamp((T.go3 + 0.15 * R.zs + 0.08 * R.zm + 0.12 * R.ag) * g, 0.01, 0.75),
        steal3ok: clamp(T.ok3 + 0.05 * R.zs + 0.04 * R.zm - 0.05 * R.ag + ok, 0.45, 0.97),
        adv: clamp(1 + 0.35 * R.zs + 0.20 * R.zm + 0.10 * R.ag, 0.4, 1.7),
        thrownOut: clamp(0.05 + 0.06 * R.ag - 0.03 * R.zm, 0.01, 0.2),
        wp: clamp(0.80 + 0.15 * R.zm, 0.5, 0.98),
        WP: T.wp,
        OVER: T.over,
      };
    });
  }

  /* average runs per game for `order` (indexes into compiled hitters) */
  function simulate(H, order, opt) {
    const games = opt.games || 2000, innings = opt.innings || 4, cap = opt.runLimit || 0;
    const rand = rng(opt.seed || 12345);
    const WP = H[0].WP;                              // a wild pitch / passed ball per PA with runners on
    const track = opt.track || null;
    const n = order.length;
    const seed = (opt.seed || 12345) >>> 0;
    const trips = new Int32Array(H.length);
    let total = 0;
    for (let gme = 0; gme < games; gme++) {
      let up = 0, runs = 0;
      trips.fill(0);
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
            if (rand() < H[b2].steal3ok) {
              if (track) track.sb++;
              if (rand() < H[0].OVER) score(); else b3 = b2;           // throw gets away: he scores
            } else { outs++; if (track) track.cs++; }
            b2 = -1;
            if (outs >= 3) break;
          } else if (b1 >= 0 && b2 < 0 && rand() < H[b1].steal2) {
            if (rand() < H[b1].steal2ok) {
              if (track) track.sb++;
              if (b3 < 0 && rand() < H[0].OVER) b3 = b1; else b2 = b1;   // throw gets away: on to third
            } else { outs++; if (track) track.cs++; }
            b1 = -1;
            if (outs >= 3) break;
          }
          // --- the plate appearance ---
          const bi = order[up % n]; up++;
          if (track) track.pa++;
          const h = H[bi], x = hashU(seed, gme, bi, trips[bi]++), c = h.cum;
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
    return !rules.bal || balancedOk(order, rules.bal);
  }
  /* "Strength throughout": the order is a circle (it keeps wrapping), so
     - every stretch of (gap + 1) hitters includes one of the top-tier bats, and
     - no two bottom-tier bats hit back to back. */
  function balancedOk(order, bal) {
    const n = order.length;
    for (let s = 0; s < n; s++) {
      if (bal.C.has(order[s]) && bal.C.has(order[(s + 1) % n])) return false;
    }
    let run = 0, worst = 0;
    for (let k = 0; k < 2 * n; k++) { if (bal.A.has(order[k % n])) run = 0; else { run++; worst = Math.max(worst, run); } }
    return worst <= bal.gap;
  }

  /* best-first fill that respects the rules: backtracks if a greedy pick
     would leave someone with no legal slot */
  function seedOrder(values, rules, n) {
    const slots = new Array(n).fill(-1);
    const used = new Set();
    Object.entries(rules.pins).forEach(([s, p]) => { slots[+s] = p; used.add(p); });
    const byValue = values.map((v, i) => i).filter((i) => !used.has(i)).sort((a, b) => values[b] - values[a]);
    const ok = (p, s) => {
      if (s >= n - 3 && rules.bottomBan.has(p)) return false;
      if (s >= 2 && s <= 4 && rules.heartBan.has(p)) return false;
      const bal = rules.bal;
      if (bal) {
        if (s > 0 && bal.C.has(p) && bal.C.has(slots[s - 1])) return false;
        if (!bal.A.has(p)) { let run = 1; for (let k = s - 1; k >= 0 && slots[k] >= 0 && !bal.A.has(slots[k]); k--) run++; if (run > bal.gap) return false; }
      }
      return true;
    };
    const fill = (s, left) => {
      if (s === n) return !rules.bal || balancedOk(slots, rules.bal);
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

  /* The Book (Tango, Lichtman & Dolphin): best three hitters bat 1, 2 and 4 — the on-base
     specialist leads off, the most power hits 4th, the other goes 2nd; the 4th-best bats 5th,
     the 5th-best bats 3rd; the rest in descending order. Pins and rotation are honored by
     the search afterwards. */
  function bookOrder(H) {
    const n = H.length;
    const rank = H.map((h, i) => i).sort((a, b) => H[b].rankValue - H[a].rankValue);
    const top = rank.slice(0, Math.min(3, n));
    const obpOf = (i) => H[i].obp, powOf = (i) => H[i].pow;
    const lead = [...top].sort((a, b) => obpOf(b) - obpOf(a))[0];
    const clean = top.filter((i) => i !== lead).sort((a, b) => powOf(b) - powOf(a))[0];
    const two = top.find((i) => i !== lead && i !== clean);
    const order = new Array(n).fill(-1);
    const put = (slot, i) => { if (i != null && slot < n) order[slot] = i; };
    put(0, lead); put(1, two); put(3, clean); put(4, rank[3]); put(2, rank[4]);
    const rest = rank.filter((i) => !order.includes(i));
    for (let s = 0; s < n; s++) if (order[s] < 0) order[s] = rest.shift();
    return order;
  }

  const tick = () => new Promise((r) => setTimeout(r, 0));

  /* hill-climb on swaps with common random numbers; yields to the page */
  async function search(H, rules, opt, seed0) {
    const n = H.length;
    const values = H.map((h) => h.value);
    // research-based starting order when one is given (and legal); otherwise best-first under the rules
    let seedOrd = rules.seed && feasible(rules.seed, rules) ? rules.seed.slice() : seedOrder(values, rules, n);
    // a coach's pins always win: if they make the strength-throughout rules impossible, drop those rules (keep pins)
    if (!feasible(seedOrd, rules) && rules.bal) { rules = { ...rules, bal: null }; seedOrd = seedOrder(values, rules, n); }
    let best = seedOrd.slice();
    const seedOk = feasible(best, rules);
    const evalOpts = { ...opt, games: opt.searchGames || 2500, seed: seed0 };
    const minGain = opt.minGain == null ? 0.02 : opt.minGain;   // smaller gains are simulation noise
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
    // keep the research-based order unless a long run says the change is clearly better than noise
    if (best.join() !== seedOrd.join()) {
      const big = { ...opt, games: opt.confirmGames || 20000, seed: seed0 + 99 };
      if (simulate(H, best, big) < simulate(H, seedOrd, big) + (opt.confirmGain == null ? 0.05 : opt.confirmGain)) best = seedOrd;
    }
    return best;
  }

  /* ------------------------------------------------------------ */
  /*  Public: recommend                                             */
  /* ------------------------------------------------------------ */
  /* players: [{id, name}] available for this game, in the current order.
     ratings: {id: {...}}. game: {innings, runLimit, slowPitcher}.
     settings: {pins: {id: slotIndex}, rotate: bool, protect: bool, pastGames: [...]} */
  async function recommend(players, _ratingsIgnored, game, settings, opt) {
    opt = opt || {};
    settings = settings || {};
    game = game || {};
    const n = players.length;
    if (n < 2) return null;
    const seasons = settings.seasons || [];
    const pooled = pooledCounts(seasons);
    const base = teamBase(pooled);
    // stats only: every kid starts at the team average and his own numbers take over as he piles up plate appearances
    // playing time: compare each kid's plate appearances with the team's typical (median) number
    const rawPA = players.map((pl) => { const r = combineSeasons(seasons.map((x) => ({ ...x, weight: 1 })), pl.id); return r ? r.pa : 0; });
    const sortedPA = rawPA.filter((x) => x > 0).sort((a, b) => a - b);
    const typicalPA = sortedPA.length ? sortedPA[Math.floor(sortedPA.length / 2)] : 0;
    const H = players.map((pl, k) => {
      let st = combineSeasons(seasons, pl.id);
      // a kid who played far fewer games gets his numbers discounted further (fewer games, less practice):
      // his counts are scaled by his share of the typical sample before they're blended with the team average
      const share = typicalPA ? Math.min(1, rawPA[k] / typicalPA) : 1;
      if (st && share < 1) { const t = {}; Object.keys(st).forEach((key) => { t[key] = typeof st[key] === "number" ? st[key] * share : st[key]; }); st = t; }
      const p = blendStats(profileFromRatings({}, {}, base, {}), st);
      const raw = combineSeasons(seasons.map((x) => ({ ...x, weight: 1 })), pl.id);   // real counts, for display
      const run = runner({}, st, pooled, {});
      return { id: pl.id, name: pl.name, r: {}, st, raw, p, run, value: wobaLike(p) + 0.03 * ((run.goMult || 1) - 1),
        obp: p.bb + p.roe + p.s1 + p.s2 + p.s3 + p.hr, pow: p.s2 + 2 * p.s3 + 3 * p.hr };
    });
    // confidence: a kid with far fewer plate appearances than his teammates is ranked closer to average,
    // so a hot week in a few games doesn't make him a top-third bat (playing time / attendance matters)
    const paOf = (h) => (h.raw ? h.raw.pa : 0);
    const pas = H.map(paOf).filter((x) => x > 0).sort((a, b) => a - b);
    const medPA = pas.length ? pas[Math.floor(pas.length / 2)] : 0;
    const teamVal = H.reduce((t, h) => t + h.value, 0) / n;
    H.forEach((h) => {
      h.conf = medPA ? Math.min(1, paOf(h) / medPA) : 1;
      h.rankValue = teamVal + (h.value - teamVal) * h.conf * h.conf;   // squared: half the sample, a quarter of the credit
    });
    // unproven: under 60% of the typical sample (missed games) → ranked in the lower middle of the team until he has played enough
    const proven = H.filter((h) => h.conf >= 0.6).map((h) => h.rankValue).sort((a, b) => a - b);
    const mid = proven.length ? proven[Math.floor(proven.length * 0.35)] : teamVal;   // lower-middle of the proven hitters
    H.forEach((h) => { if (h.raw && h.raw.pa >= 8 && h.conf < 0.6) { h.unproven = true; h.rankValue = Math.min(h.rankValue, mid - 1e-6); } });
    const Cc = compile(H.map((h) => ({ p: h.p, run: h.run })));
    Cc.forEach((c, i) => (c.value = H[i].rankValue));   // the search fills slots by confidence-weighted value
    const idx = Object.fromEntries(players.map((p, i) => [p.id, i]));

    const pins = {};
    Object.entries(settings.pins || {}).forEach(([id, slot]) => { if (idx[id] != null && slot >= 0 && slot < n) pins[slot] = idx[id]; });
    const due = settings.rotate ? dueForRotation(players, settings.pastGames || []) : new Set();
    const bottomBan = new Set([...due].map((id) => idx[id]).filter((x) => x != null));
    if (bottomBan.size > n - 3) bottomBan.clear();

    // tiers by projected value: top third, bottom quarter
    const ranked = H.map((h, i) => i).sort((a, b) => H[b].rankValue - H[a].rankValue);
    const kA = Math.max(2, Math.round(n / 3)), kC = Math.max(1, Math.floor(n / 4));
    const bal = { A: new Set(ranked.slice(0, kA)), C: new Set(ranked.slice(n - kC)), gap: Math.ceil((n - kA) / kA) };
    const style = settings.style === "max" ? "max" : "balanced";

    const sim = { innings: game.innings || 4, runLimit: game.runLimit || 0, searchGames: opt.searchGames, passes: opt.passes, minGain: opt.minGain, yieldEvery: opt.yieldEvery, onProgress: opt.onProgress };
    const seed = opt.seed || 20270306;
    const rulesMax = { pins, bottomBan, heartBan: new Set(), seed: bookOrder(H) };
    const rulesBal = { pins, bottomBan, heartBan: new Set(), bal };

    const best = await search(Cc, style === "max" ? rulesMax : rulesBal, sim, seed);
    const other = await search(Cc, style === "max" ? rulesBal : rulesMax, { ...sim, onProgress: null }, seed);
    const finalGames = opt.finalGames || 12000;
    const fin = (order) => simulate(Cc, order, { ...sim, games: finalGames, seed: seed + 7 });
    const current = players.map((p, i) => i);
    const runs = { suggested: fin(best), current: fin(current), other: fin(other), otherStyle: style === "max" ? "balanced" : "max" };
    runs.noise = 0.05;   // differences smaller than this are a toss-up

    const reach = (p) => p.bb + p.roe + p.s1 + p.s2 + p.s3 + p.hr;
    const xbh = (p) => p.s2 + p.s3 + p.hr;
    const avg = (f) => H.reduce((s, h) => s + f(h.p), 0) / n;
    const teamReach = avg(reach), teamXbh = avg(xbh);
    const tierOf = (i) => (bal.A.has(i) ? "A" : bal.C.has(i) ? "C" : "B");
    const toRows = (ord) => ord.map((i, slot) => {
      const h = H[i];
      const why = [];
      if (pins[slot] === i) why.push("pinned here");
      const rr = reach(h.p), xx = xbh(h.p);
      const real = h.raw && h.raw.pa >= 8 ? ` · reached ${Math.round(((h.raw.bb + h.raw.roe + h.raw.s1 + h.raw.s2 + h.raw.s3 + h.raw.hr) / h.raw.pa) * 100)}% in ${Math.round(h.raw.pa)} PA` : "";
      if (rr >= teamReach * 1.06) why.push(`gets on base a lot (${Math.round(rr * 100)}% projected${real})`);
      else if (rr <= teamReach * 0.94) why.push(`gets on base less (${Math.round(rr * 100)}% projected${real})`);
      else if (real) why.push(real.slice(3));
      if (h.raw && h.raw.sb >= 10 && h.run.goMult >= 1.1) why.push(`runs a lot (${Math.round(h.raw.sb)} steals)`);
      if (xx >= teamXbh * 1.25) why.push("extra-base power");
      if (style === "balanced" && tierOf(i) === "A" && slot >= Math.ceil(n / 3)) why.push("anchors a later stretch of the order");
      if (bottomBan.has(i) && slot < n - 3) why.push("due a turn out of the bottom three");
      if (!h.raw || h.raw.pa < 8) why.push("little or no stats yet, counted as team average");
      else if (h.unproven) why.push(`played less: ${Math.round(h.raw.pa)} PA vs ${medPA} typical, so ranked in the lower middle until he has played more`);
      else if (h.conf < 0.75) why.push(`smaller sample (${Math.round(h.raw.pa)} PA vs ${medPA} typical), ranked closer to average`);
      return { id: h.id, name: h.name, slot, reach: rr, xbh: xx, tier: tierOf(i), why };
    });
    return { order: toRows(best), otherOrder: toRows(other), style, runs, due: [...due], games: finalGames, usedStats: H.filter((h) => h.st).length, tiers: { A: kA, C: kC, gap: bal.gap } };
  }

  const api = { balancedOk, TRAITS, num, z, zAt, centers, BASE, RUN, KEYS, teamBase, profileFromRatings, blendStats, slowDent, combineSeasons, pooledCounts, runner, compile, simulate, dueForRotation, recommend, wobaLike };
  root.CRU_LINEUP = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
