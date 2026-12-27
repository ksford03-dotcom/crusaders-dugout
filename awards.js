/* Dugout Manager — trends, game awards and season awards. Pure functions, no screens. */
(function (root) {
  "use strict";
  const LW = { bb: 0.69, s1: 0.89, s2: 1.27, s3: 1.62, hr: 2.1, sb: 0.2, out: -0.27 };
  const isGuest = (id) => String(id).startsWith("guest:");
  const outs = (ip) => { const [a, b] = String(ip || "0").split("."); return (Number(a) || 0) * 3 + (Number(b) || 0); };
  const sum = (L, f) => L.reduce((s, x) => s + (f(x) || 0), 0);
  const chron = (games) => [...games].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;

  /* ---------------- trends ---------------- */
  const BAT = {
    obp: { label: "On base", up: true, num: (q) => q.h + q.bb, den: (q) => q.ab + q.bb },
    k: { label: "Strikeouts", up: false, num: (q) => q.so, den: (q) => q.ab + q.bb },
    bb: { label: "Walks", up: true, num: (q) => q.bb, den: (q) => q.ab + q.bb },
  };
  const PIT = { s: { label: "Strike %", up: true, num: (a) => a.strikes, den: (a) => a.pitches } };
  const METRICS = { ...BAT, ...PIT };
  function logs(games) {
    const bat = {}, pit = {};
    chron(games).forEach((g) => {
      ((g.box && g.box.batting) || []).forEach((b) => { if (!isGuest(b.id)) (bat[b.id] = bat[b.id] || []).push({ date: g.date, opp: g.opp, season: g.season, ab: b.ab || 0, h: b.h || 0, bb: (b.bb || 0) + (b.hbp || 0), so: b.so || 0 }); });
      (g.pitchers || []).forEach((p) => { if (!isGuest(p.id) && p.pitches) (pit[p.id] = pit[p.id] || []).push({ date: g.date, opp: g.opp, season: g.season, pitches: p.pitches, strikes: p.strikes || 0 }); });
    });
    return { bat, pit };
  }
  const pool = (L, m) => { const d = sum(L, m.den); return d ? sum(L, m.num) / d : null; };
  // each point pools his last 5 games (3 outings for pitching), so one bad day doesn't swing the line
  function series(L, key) {
    const m = METRICS[key], w = key === "s" ? 3 : 5, A = L.filter((q) => m.den(q) > 0);
    return A.map((q, i) => ({ date: q.date, opp: q.opp, season: q.season, one: pool([q], m), v: pool(A.slice(Math.max(0, i - w + 1), i + 1), m), n: Math.min(w, i + 1) }));
  }
  // first half of his games against the second half
  function movers(set, key, minDen) {
    const m = METRICS[key];
    return Object.keys(set).map((id) => {
      const L = set[id].filter((q) => m.den(q) > 0), cut = Math.floor(L.length / 2), a = L.slice(0, cut), b = L.slice(cut);
      const da = sum(a, m.den), db = sum(b, m.den);
      if (da < minDen || db < minDen) return null;
      const before = pool(a, m), after = pool(b, m);
      return { id, before, after, diff: after - before, better: (after - before) * (m.up ? 1 : -1), da, db };
    }).filter(Boolean).sort((x, y) => y.better - x.better);
  }

  /* ---------------- game awards: one per kid, so the love gets spread around ---------------- */
  const batRuns = (b) => { const s1 = (b.h || 0) - (b.d2 || 0) - (b.d3 || 0) - (b.hr || 0);
    return LW.bb * ((b.bb || 0) + (b.hbp || 0)) + LW.s1 * s1 + LW.s2 * (b.d2 || 0) + LW.s3 * (b.d3 || 0) + LW.hr * (b.hr || 0) + LW.sb * (b.sb || 0) + LW.out * ((b.ab || 0) - (b.h || 0)); };
  const batLine = (b) => [`${b.h}-for-${b.ab}`, b.hr && plural(b.hr, "homer"), b.d3 && plural(b.d3, "triple"), b.d2 && plural(b.d2, "double"), b.bb && plural(b.bb, "walk"), b.hbp && "hit by pitch", b.rbi && `${b.rbi} RBI`, b.r && plural(b.r, "run"), b.sb && plural(b.sb, "steal")].filter(Boolean).join(", ");
  const pitLine = (p) => [`${p.ip} IP`, plural(p.so || 0, "strikeout"), p.r === 0 ? "no runs" : plural(p.r, "run"), plural(p.bb || 0, "walk")].join(", ");
  function gameAwards(g, staffRpi) {
    const bat = ((g.box && g.box.batting) || []).filter((b) => !isGuest(b.id)), pit = (g.pitchers || []).filter((p) => !isGuest(p.id) && p.r != null);
    if (!bat.length) return [];
    const base = staffRpi || 2, P = {}, B = {};
    pit.forEach((p) => { P[p.id] = { p, v: (outs(p.ip) / 3) * base - p.r + 0.1 * (p.so || 0) }; });
    bat.forEach((b) => { B[b.id] = { b, v: batRuns(b) }; });
    const ids = [...new Set([...Object.keys(B), ...Object.keys(P)])], used = new Set(), out = [];
    const give = (title, list, line) => { const c = list.filter((x) => !used.has(x.id)).sort((a, b) => b.v - a.v)[0]; if (c) { used.add(c.id); out.push({ title, id: c.id, line: line(c) }); } };
    give("Game ball", ids.map((id) => ({ id, v: (B[id] ? B[id].v : 0) + (P[id] ? P[id].v : 0) })).filter((x) => x.v > 0),
      ({ id }) => [B[id] && batLine(B[id].b), P[id] && P[id].v > 0 && pitLine(P[id].p)].filter(Boolean).join(" · "));
    give("Big arm", Object.values(P).filter((x) => x.v > 1 && outs(x.p.ip) >= 3).map((x) => ({ id: x.p.id, v: x.v })), ({ id }) => pitLine(P[id].p));
    give("Big bat", Object.values(B).filter((x) => x.b.h >= 1).map((x) => ({ id: x.b.id, v: x.v })), ({ id }) => batLine(B[id].b));
    give("Wheels", bat.filter((b) => (b.sb || 0) >= 2).map((b) => ({ id: b.id, v: b.sb + 0.1 * (b.r || 0) })), ({ id }) => `${plural(B[id].b.sb, "steal")}, ${plural(B[id].b.r || 0, "run")}`);
    give("Good eye", bat.filter((b) => (b.bb || 0) + (b.hbp || 0) >= 2).map((b) => ({ id: b.id, v: (b.bb || 0) + (b.hbp || 0) - 0.5 * (b.so || 0) })), ({ id }) => [B[id].b.bb && plural(B[id].b.bb, "walk"), B[id].b.hbp && "hit by pitch", B[id].b.r && plural(B[id].b.r, "run")].filter(Boolean).join(", "));
    return out;
  }

  /* ---------------- season awards ---------------- */
  const pc = (x) => `${Math.round(x * 100)}%`, f3 = (x) => (x >= 1 ? x.toFixed(3) : x.toFixed(3).replace(/^0/, ""));
  const CATS = [
    ["obp", "On-Base Machine", (x) => x.enough && x.obp, (v) => `${f3(v)} on-base`],
    ["eye", "Best Eye", (x) => x.enough && x.bbPct, (v) => `Walked or got hit ${pc(v)} of the time`],
    ["tough", "Toughest Out", (x) => x.enough && 1 - x.kPct, (v) => `Struck out only ${pc(1 - v)} of the time`],
    ["hits", "Hit Collector", (x) => x.h, (v) => plural(v, "hit")],
    ["power", "Big Stick", (x) => x.xbh, (v) => plural(v, "extra-base hit")],
    ["rbi", "Run Producer", (x) => x.rbi, (v) => `${v} RBI`],
    ["runs", "Always Scoring", (x) => x.r, (v) => plural(v, "run")],
    ["speed", "Speed Demon", (x) => x.sb, (v) => plural(v, "steal")],
    ["grind", "Makes 'Em Work", (x) => x.enough && x.pspa, (v) => `${v.toFixed(1)} pitches seen per trip`],
    ["qab", "Tough At-Bats", (x) => x.enough && x.qab, (v) => `${Math.round(v)}% quality at-bats`],
    ["strikes", "Strike Thrower", (x) => x.ip >= 5 && x.sPct, (v) => `${pc(v)} strikes`],
    ["ks", "Strikeout Artist", (x) => x.pso, (v) => `${plural(v, "strikeout")} pitching`],
    ["work", "Workhorse", (x) => x.ip, (v) => `${Math.floor(v + 0.01)}${["", ".1", ".2"][Math.round((v % 1) * 3) % 3]} innings pitched`],
    ["improve", "Most Improved", (x) => x.improve > 0.04 && x.improve, (v, k) => `On-base up ${Math.round(k.improveReal * 1000)} points from the first half`],
    ["everywhere", "Mr. Everywhere", (x) => x.pos >= 4 && x.pos, (v) => `Played ${v} positions`],
    ["ball", "Game Ball Leader", (x) => x.balls, (v) => plural(v, "game ball")],
  ];
  /* games: the filtered list. adv(id): season-export line, or null when it can't be split that way. */
  function seasonAwards(games, H, P, adv, staffRpi, here) {
    const balls = {}, pos = {};
    games.forEach((g) => { const a = gameAwards(g, staffRpi)[0]; if (a) balls[a.id] = (balls[a.id] || 0) + 1;
      ((g.box && g.box.batting) || []).forEach((b) => String(b.pos || "").split(/[^A-Z0-9]+/).forEach((q) => { if (/^(P|C|1B|2B|3B|SS|LF|CF|RF)$/.test(q)) (pos[b.id] = pos[b.id] || new Set()).add(q); })); });
    const pas = H.list.map((x) => x.pa).sort((a, b) => a - b), med = pas.length ? pas[Math.floor(pas.length / 2)] : 0;
    const mv = Object.fromEntries(movers(logs(games).bat, "obp", 8).map((m) => [m.id, { real: m.diff, v: m.diff * (Math.min(m.da, m.db) / (Math.min(m.da, m.db) + 20)) }]));
    const num = (v) => { const x = parseFloat(v); return isFinite(x) ? x : 0; };
    const kids = H.list.filter((x) => here(x.id)).map((h) => {
      const p = P.list.find((y) => y.id === h.id), a = adv(h.id) || {};
      return { id: h.id, enough: h.pa >= Math.max(5, med * 0.6), obp: h.obp, bbPct: h.bbPct, kPct: h.kPct, h: h.h, xbh: h.d2 + h.d3 + h.hr, rbi: h.rbi, r: h.r, sb: h.sb,
        pspa: num(a["PS/PA"]), qab: num(a["QAB%"]), ip: p ? p.ipN : 0, sPct: p ? p.sPct || 0 : 0, pso: p ? p.so : 0, improve: mv[h.id] ? mv[h.id].v : 0, improveReal: mv[h.id] ? mv[h.id].real : 0, pos: (pos[h.id] || new Set()).size, balls: balls[h.id] || 0 };
    });
    const cats = CATS.map(([key, title, get, say]) => {
      const L = kids.map((k) => ({ id: k.id, k, v: get(k) || 0 })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
      L.forEach((x) => { x.rank = 1 + L.filter((y) => y.v > x.v + 1e-9).length; x.line = say(x.v, x.k); delete x.k; });
      return { key, title, list: L };
    }).filter((c) => c.list.length);
    // one award per kid, no repeats: the set where everybody ranks as high as possible
    const n = cats.length, full = 1 << n; let cur = new Map([[0, { c: 0, pick: [] }]]);
    kids.forEach((k) => {
      const nx = new Map(), put = (m, c, pick) => { const o = nx.get(m); if (!o || c < o.c) nx.set(m, { c, pick }); };
      cur.forEach((st, mask) => { put(mask, st.c + 400, [...st.pick, null]);
        for (let i = 0; i < n; i++) if (!(mask & (1 << i))) { const e = cats[i].list.find((x) => x.id === k.id); if (e) put(mask | (1 << i), st.c + (e.rank - 1) * (e.rank - 1), [...st.pick, { key: cats[i].key, title: cats[i].title, ...e }]); } });
      cur = nx.size > 4000 ? new Map([...nx].sort((a, b) => a[1].c - b[1].c).slice(0, 4000)) : nx;
    });
    let best = null; cur.forEach((s) => { if (!best || s.c < best.c) best = s; });
    return { leaders: cats.map((c) => ({ key: c.key, title: c.title, winners: c.list.filter((x) => x.rank === 1), next: c.list.find((x) => x.rank > 1) || null })),
      each: kids.map((k, i) => ({ id: k.id, award: best ? best.pick[i] : null })), balls: Object.keys(balls).filter(here).map((id) => ({ id, n: balls[id] })).sort((a, b) => b.n - a.n) };
  }

  const api = { METRICS, logs, series, movers, gameAwards, seasonAwards };
  root.CRU_AWARDS = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
