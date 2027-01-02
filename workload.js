/* Dugout Manager — pitching workload, rest and the pitching plan. Pure functions, no screens.
   Limits are MLB / USA Baseball "Pitch Smart": ages 9-10, and the ages 7-8 numbers as the tighter option.
   Teams with pitchRules "uil" get the Texas high school chart instead.
   https://www.mlb.com/pitch-smart/pitching-guidelines */
(function (root) {
  "use strict";
  // rest: [most pitches in the day, days off needed]
  const SETS = {
    youth: {
      std: { max: 75, rest: [[20, 0], [35, 1], [50, 2], [65, 3], [Infinity, 4]] },
      tight: { max: 50, rest: [[20, 0], [35, 1], [50, 2], [Infinity, 3]] },
      year: 80, thirdDayOff: true, maxStint: 3, longStint: 3, tiring: 65, rpi: 2, ppi: 22,
    },
    // Texas high school: https://www.uiltexas.org/baseball/manual/baseball-pitch-count-implementation
    // tight = Pitch Smart ages 15-16
    uil: {
      std: { max: 110, rest: [[30, 0], [45, 1], [65, 2], [85, 3], [Infinity, 4]] },
      tight: { max: 95, rest: [[30, 0], [45, 1], [60, 2], [75, 3], [Infinity, 4]] },
      year: 100, thirdDayOff: false, maxStint: 7, longStint: null, tiring: 90, rpi: 0.75, ppi: 17,
    },
  };
  const KIND = ((typeof globalThis !== "undefined" && globalThis.DM_TEAM) || {}).pitchRules === "uil" ? "uil" : "youth";
  const RULES = SETS[KIND];
  const YEAR_INNINGS = RULES.year;
  const isGuest = (id) => String(id).startsWith("guest:");
  const add = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const outs = (ip) => { const [a, b] = String(ip || "0").split("."); return (Number(a) || 0) * 3 + (Number(b) || 0); };
  const ruleFor = (arms, id) => ((arms && arms.tight) || {})[id] ? RULES.tight : RULES.std;
  const restFor = (n, rule) => (n > 0 ? rule.rest.find(([hi]) => n <= hi)[1] : 0);

  // stored per team: who uses the tighter limit, and which picks are locked. The pitchers themselves
  // live in each game's plan (the P spots), so the Plan and Arms tabs can't disagree.
  function normalizeArms(a) {
    const o = a && typeof a === "object" ? a : {}, p = o.plan && typeof o.plan === "object" ? o.plan : {}, locks = {};
    Object.keys(p.locks && typeof p.locks === "object" ? p.locks : {}).forEach((gid) => { if (Array.isArray(p.locks[gid])) locks[gid] = p.locks[gid].filter((s) => s && s.pid).map((s) => ({ pid: s.pid })); });
    return { tight: o.tight && typeof o.tight === "object" ? o.tight : {}, plan: { mode: p.mode === "last" ? "last" : "even", locks } };
  }
  const isLocked = (arms, gid, pid) => (arms.plan.locks[gid] || []).some((s) => s.pid === pid);
  function setLock(arms, gid, pid, on) {
    const L = (arms.plan.locks[gid] || []).filter((s) => s.pid !== pid);
    return { ...arms, plan: { ...arms.plan, locks: { ...arms.plan.locks, [gid]: on ? [...L, { pid }] : L } } };
  }
  // stints back to one pitcher per inning, in order from the first
  const lineOf = (slots, n) => { const L = slots.flatMap((s) => Array(s.inn).fill(s.pid)).slice(0, n); while (L.length < n) L.push(null); return L; };
  // locked pitchers keep their innings; the others fill the rest, unbroken when there's an order that allows it
  function arrange(locked, others, n) {
    const base = Array(n).fill(null); locked.forEach((s) => { for (let i = s.at; i < s.at + s.inn && i < n; i++) base[i] = s.pid; });
    const perms = (a) => (a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])));
    let best = null, bc = Infinity;
    (others.length > 5 ? [others] : perms(others)).forEach((o) => {
      const q = o.flatMap((s) => Array(s.inn).fill(s.pid)), L = base.map((x) => x || q.shift() || null);
      const c = L.filter((x, i) => x && x !== L[i - 1]).length; if (c < bc) { bc = c; best = L; }
    });
    return best;
  }

  /* pitches per kid per day, straight from the box scores */
  function dayTotals(results) {
    const by = {};
    results.forEach((g) => (g.pitchers || []).forEach((p) => {
      if (isGuest(p.id) || !g.date) return;
      const k = (by[p.id] = by[p.id] || {}), x = (k[g.date] = k[g.date] || { n: 0, games: 0, outs: 0, unknown: false });
      x.games++; x.outs += outs(p.ip);
      if (p.pitches) x.n += p.pitches; else if (outs(p.ip) > 0) x.unknown = true;
    }));
    return by;
  }
  // real counts plus the estimates for games already planned, so Saturday respects Thursday's plan
  function withPlanned(totals, games, slots, rt) {
    const out = {}; Object.keys(totals).forEach((id) => { out[id] = { ...totals[id] }; });
    games.forEach((g) => (slots[g.id] || []).forEach((s) => { if (!rt[s.pid]) return;
      const k = (out[s.pid] = out[s.pid] || {}), x = k[g.date] || { n: 0, games: 0, outs: 0, unknown: false };
      k[g.date] = { ...x, n: x.n + estimate(rt[s.pid], s.inn), games: x.games + 1 }; }));
    return out;
  }
  // scheduled games in sets: days that touch belong together (Sat + Sun), a midweek game stands alone
  function gameSets(games) {
    const out = [];
    games.forEach((g) => { const L = out[out.length - 1], last = L && L[L.length - 1]; if (last && g.date <= add(last.date, 1)) L.push(g); else out.push([g]); });
    return out;
  }

  function status(id, date, totals, arms) {
    const rule = ruleFor(arms, id), days = totals[id] || {}, past = Object.keys(days).filter((d) => d < date && days[d].n > 0).sort();
    let free = date, why = null;
    past.forEach((d) => { const f = add(d, restFor(days[d].n, rule) + 1); if (f > free) { free = f; why = { d, n: days[d].n }; } });
    const thrown = (d) => !!(days[d] && (days[d].n > 0 || days[d].unknown));
    let third = false;
    if (thrown(add(date, -1)) && thrown(add(date, -2)) && free <= date) { third = true; if (RULES.thirdDayOff) free = add(date, 1); }
    const today = days[date] ? days[date].n : 0, last = past[past.length - 1] || null;
    const since = (n) => Object.keys(days).filter((d) => d > add(date, -n) && d <= date);
    return {
      id, rule, max: rule.max, today, left: Math.max(0, rule.max - today), free, why, third,
      state: today > 0 ? "today" : free > date ? "rest" : "ready",
      last: last ? { d: last, n: days[last].n } : null,
      week: since(7).reduce((s, d) => s + days[d].n, 0),
      yearInn: since(365).reduce((s, d) => s + days[d].outs, 0) / 3,
      unknown: since(6).filter((d) => days[d].unknown),
      nextIfDone: today > 0 ? add(date, restFor(today, rule) + 1) : null,
    };
  }

  // looking back: days over the limit, and days pitched before the rest was up
  function history(totals, arms, ids) {
    const over = [], short = [];
    ids.forEach((id) => {
      const rule = ruleFor(arms, id), days = totals[id] || {}, ds = Object.keys(days).filter((d) => days[d].n > 0).sort();
      ds.forEach((d) => {
        if (days[d].n > rule.max) over.push({ id, d, n: days[d].n, max: rule.max });
        const bad = ds.filter((p) => p < d && add(p, restFor(days[p].n, rule) + 1) > d).pop();
        if (bad) short.push({ id, d, n: days[d].n, prev: bad, prevN: days[bad].n, need: restFor(days[bad].n, rule) });
      });
    });
    const byDate = (a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0);
    return { over: over.sort(byDate), short: short.sort(byDate) };
  }

  /* expected runs and pitches per inning. Few innings say little, so each kid starts at the staff
     average (6 innings' worth for runs, 4 for pitches) and his own numbers take over from there. */
  function rates(results, ids, seasonLines) {
    const by = {}; let R = 0, O = 0, P = 0, PO = 0;
    // seasonLines: season totals from a stats export, for seasons with no box scores loaded
    [...results, { pitchers: seasonLines || [] }].forEach((g) => (g.pitchers || []).forEach((p) => {
      if (isGuest(p.id) || p.r == null) return;
      const o = outs(p.ip), x = (by[p.id] = by[p.id] || { r: 0, o: 0, p: 0 });
      x.r += p.r; x.o += o; x.p += p.pitches || 0; R += p.r; O += o; P += p.pitches || 0; PO += p.pitches ? o : 0;
    }));
    const tr = O ? R / (O / 3) : RULES.rpi, tp = PO ? P / (PO / 3) : RULES.ppi, out = {};
    ids.forEach((id) => {
      const x = by[id] || { r: 0, o: 0, p: 0 }, i = x.o / 3;
      out[id] = { rpi: (x.r + tr * 6) / (i + 6), ppi: Math.max(12, (x.p + tp * 4) / (i + 4)), inn: i };
    });
    return { by: out, rpi: tr, ppi: tp };
  }

  const estimate = (rt, inn) => Math.round(rt.ppi * inn);
  // the pitch count to stop at: the end of the rest band the estimate falls in
  function stopAt(est, rule) { const b = rule.rest.map((r) => r[0]).filter(isFinite).concat(rule.max).sort((a, c) => a - c).find((x) => x >= est); return Math.min(rule.max, b || rule.max); }

  /* every problem with a plan, slot by slot */
  function checkPlan(games, ctx) {
    const issues = {}, put = (gi, si, t) => { (issues[gi + ":" + si] = issues[gi + ":" + si] || []).push(t); };
    const use = {};
    games.forEach((g, gi) => (g.slots || []).forEach((s, si) => { if (s.pid && ctx.rates[s.pid]) (use[s.pid] = use[s.pid] || []).push({ gi, si, d: g.date, n: estimate(ctx.rates[s.pid], s.inn) }); }));
    Object.keys(use).forEach((id) => {
      const rule = ruleFor(ctx.arms, id), L = use[id].sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.gi - b.gi));
      L.forEach((u, k) => {
        const st = status(id, u.d, ctx.totals, ctx.arms);
        if (st.state === "rest") put(u.gi, u.si, st.third ? "would be his third day in a row" : `resting until ${st.free}`);
        const n = L.slice(0, k + 1).filter((v) => v.gi === u.gi).reduce((s, v) => s + v.n, 0);   // two stints in a game add up
        if (n > rule.max) put(u.gi, u.si, `about ${n} pitches, over his ${rule.max} limit`);
        L.slice(0, k).forEach((v) => {
          if (v.gi === u.gi) put(u.gi, u.si, "comes back to pitch after leaving the mound, which most leagues don't allow");
          else if (v.d === u.d) put(u.gi, u.si, "already pitching that day");
          else { const need = restFor(v.n, rule); if (add(v.d, need + 1) > u.d) put(u.gi, u.si, `needs ${need} day${need === 1 ? "" : "s"} off after his earlier game`); }
        });
      });
    });
    return issues;
  }

  /* Fill a set of games. Each kid pitches in one game (youth: 1-3 innings), inside his limit and rest.
     mode "even" spreads the good arms out; "last" saves them for the final day. */
  function suggest(games, ids, ctx, mode) {
    const lastDay = games.reduce((m, g) => (g.date > m ? g.date : m), "");
    const locked = games.map((g) => (g.slots || []).filter((s) => s.lock && s.pid));
    const need = games.map((g, i) => Math.max(0, g.inn - locked[i].reduce((s, x) => s + x.inn, 0)));
    const taken = new Set(locked.flat().map((s) => s.pid));
    const free = ids.filter((id) => !taken.has(id));
    const opts = free.map((id) => {
      const rule = ruleFor(ctx.arms, id), o = [null];
      games.forEach((g, gi) => { if (!need[gi] || (g.out && g.out[id])) return; if (status(id, g.date, ctx.totals, ctx.arms).state !== "ready") return;
        for (let inn = 1; inn <= RULES.maxStint; inn++) if (estimate(ctx.rates[id], inn) <= rule.max) o.push([gi, inn]); });
      return o;
    });
    const base = locked.map((L) => L.reduce((s, x) => s + (ctx.rates[x.pid] ? ctx.rates[x.pid].rpi * x.inn : 0), 0));
    const cost = (pick) => {
      const runs = base.slice(), inn = games.map(() => 0); let c = 0;
      pick.forEach((p, i) => { if (!p) return; runs[p[0]] += ctx.rates[free[i]].rpi * p[1]; inn[p[0]] += p[1]; c += 0.6 + (p[1] === RULES.longStint ? 25 : 0) + (estimate(ctx.rates[free[i]], p[1]) > RULES.tiring ? 15 : 0); });
      games.forEach((g, i) => { const gap = need[i] - inn[i]; c += gap > 0 ? gap * 400 : -gap * 60; const w = mode === "last" && g.date === lastDay ? 2.2 : 1; c += w * runs[i] * runs[i]; });
      return c;
    };
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let best = free.map(() => null), bc = cost(best);
    for (let r = 0; r < 60; r++) {
      const p = opts.map((o) => o[Math.floor(rnd() * o.length)]); let c = cost(p), moved = true;
      while (moved) {
        moved = false;
        for (let i = 0; i < p.length; i++) opts[i].forEach((o) => { const was = p[i]; p[i] = o; const n = cost(p); if (n < c - 1e-9) { c = n; moved = true; } else p[i] = was; });
        for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {   // trade jobs
          const a = p[i], b = p[j], fits = (k, x) => opts[k].some((o) => (o === null ? x === null : x !== null && o[0] === x[0] && o[1] === x[1]));
          if (!fits(i, b) || !fits(j, a)) continue;
          p[i] = b; p[j] = a; const n = cost(p); if (n < c - 1e-9) { c = n; moved = true; } else { p[i] = a; p[j] = b; }
        }
      }
      if (c < bc - 1e-9) { bc = c; best = p.slice(); }
    }
    return games.map((g, gi) => {
      const mine = best.map((p, i) => (p && p[0] === gi ? { pid: free[i], inn: p[1] } : null)).filter(Boolean)
        .sort((a, b) => ctx.rates[a.pid].rpi - ctx.rates[b.pid].rpi);   // best arm starts: the first inning decides games
      return { ...g, slots: [...locked[gi], ...mine] };
    });
  }

  const api = { KIND, RULES, YEAR_INNINGS, add, ruleFor, restFor, normalizeArms, isLocked, setLock, lineOf, arrange, dayTotals, withPlanned, gameSets, status, history, rates, estimate, stopAt, checkPlan, suggest };
  root.CRU_ARMS = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
