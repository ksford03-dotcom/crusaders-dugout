/* Crusaders Dugout — analytics for the Insights tab.
   Pure functions over the game list (box scores), season exports and coach ratings.
   window.CRU_AN in the browser; module.exports in node (for tests). */
(function (root) {
  "use strict";

  const sum = (a, f) => a.reduce((t, x) => t + (f ? f(x) : x), 0);
  const mean = (a) => (a.length ? sum(a) / a.length : NaN);
  const sd = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(sum(a, (x) => (x - m) * (x - m)) / (a.length - 1)); };
  const num = (v) => { const n = parseFloat(String(v == null ? "" : v).replace(/[^0-9.\-]/g, "")); return isFinite(n) ? n : null; };
  const outsOf = (ip) => { const [w, f] = String(ip == null ? "0" : ip).split("."); return (Number(w) || 0) * 3 + (Number(f) || 0); };
  const ipText = (outs) => `${Math.floor(outs / 3)}.${outs % 3}`;
  const result = (g) => (g.us > g.them ? "W" : g.us < g.them ? "L" : "T");
  const isGuest = (id) => String(id).startsWith("guest:");

  /* ---------------- team ---------------- */
  // run-differential ("Pythagorean") expectation; 1.83 is the standard baseball exponent
  function team(games) {
    const n = games.length, w = games.filter((g) => g.us > g.them).length, l = games.filter((g) => g.us < g.them).length;
    const rf = sum(games, (g) => g.us), ra = sum(games, (g) => g.them);
    const e = 1.83, pct = rf + ra ? Math.pow(rf, e) / (Math.pow(rf, e) + Math.pow(ra, e)) : 0.5;
    const one = games.filter((g) => Math.abs(g.us - g.them) === 1);
    return {
      n, w, l, t: n - w - l, rf, ra, rpg: n ? rf / n : 0, rapg: n ? ra / n : 0,
      pythW: pct * n, pythL: (1 - pct) * n, luck: w + (n - w - l) / 2 - pct * n,
      oneRun: { w: one.filter((g) => g.us > g.them).length, l: one.filter((g) => g.us < g.them).length },
    };
  }

  /* ---------------- per-game team lines from the box score ---------------- */
  function gameLine(g) {
    const b = g.box || {}, bat = b.batting || [], ls = b.linescore;
    const ours = ls ? (b.weHome ? ls.home : ls.away) : null, theirs = ls ? (b.weHome ? ls.away : ls.home) : null;
    const P = g.pitchers || [];
    const pitches = sum(P, (p) => p.pitches || 0), strikes = sum(P, (p) => p.strikes || 0);
    const innNum = (r, i) => (r && r.inn[i] != null && /^\d+$/.test(String(r.inn[i])) ? Number(r.inn[i]) : null);
    const innAllowed = theirs ? theirs.inn.map((_, i) => innNum(theirs, i)).filter((x) => x != null) : [];
    return {
      hits: bat.length ? sum(bat, (x) => x.h) : null,
      walks: bat.length ? sum(bat, (x) => (x.bb || 0) + (x.hbp || 0)) : null,
      ks: bat.length ? sum(bat, (x) => x.so) : null,
      sb: bat.length ? sum(bat, (x) => x.sb || 0) : null,
      xbh: bat.length ? sum(bat, (x) => (x.d2 || 0) + (x.d3 || 0) + (x.hr || 0)) : null,
      ourErr: ours ? ours.e : null, theirErr: theirs ? theirs.e : null,
      hitsAllowed: theirs ? theirs.h : (P.length && P.every((p) => p.h != null) ? sum(P, (p) => p.h) : null),
      walksIssued: P.length && P.every((p) => p.bb != null) ? sum(P, (p) => p.bb) : null,
      pitches: pitches || null, strikePct: pitches ? strikes / pitches : null,
      first4: ours ? innNum(ours, 0) : null, firstA: theirs ? innNum(theirs, 0) : null,
      bigInnA: innAllowed.length ? Math.max(...innAllowed) : null,
    };
  }
  const LINE_METRICS = [
    // key, label, higherIsBetter, format
    ["walksIssued", "Walks our pitchers issued", false, "1"],
    ["strikePct", "Strike % (our pitchers)", true, "%"],
    ["hitsAllowed", "Hits allowed", false, "1"],
    ["bigInnA", "Biggest inning allowed", false, "1"],
    ["firstA", "1st-inning runs allowed", false, "1"],
    ["hits", "Our hits", true, "1"],
    ["walks", "Our walks + HBP", true, "1"],
    ["ks", "Our strikeouts", false, "1"],
    ["sb", "Our steals", true, "1"],
    ["xbh", "Our extra-base hits", true, "1"],
    ["ourErr", "Errors we made", false, "1"],
    ["theirErr", "Errors they made", true, "1"],
    ["first4", "1st-inning runs scored", true, "1"],
    ["pitches", "Pitches we threw", false, "0"],
  ];
  // what separates wins from losses: mean in each, and the gap in standard deviations (effect size)
  function winsVsLosses(games) {
    const W = games.filter((g) => g.us > g.them).map(gameLine), L = games.filter((g) => g.us < g.them).map(gameLine);
    return LINE_METRICS.map(([key, label, up, fmt]) => {
      const a = W.map((x) => x[key]).filter((x) => x != null), b = L.map((x) => x[key]).filter((x) => x != null);
      if (a.length < 2 || b.length < 2) return null;
      const pooled = Math.sqrt(((a.length - 1) * sd(a) ** 2 + (b.length - 1) * sd(b) ** 2) / (a.length + b.length - 2)) || 1;
      const d = (mean(a) - mean(b)) / pooled;
      return { key, label, up, fmt, win: mean(a), loss: mean(b), d, nW: a.length, nL: b.length, good: up ? d > 0 : d < 0 };
    }).filter(Boolean).sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
  }

  /* ---------------- by inning ---------------- */
  function byInning(games) {
    const rows = { for: [], against: [] };
    games.forEach((g) => {
      const b = g.box || {}, ls = b.linescore;
      if (!ls) return;
      const ours = b.weHome ? ls.home : ls.away, theirs = b.weHome ? ls.away : ls.home;
      [["for", ours], ["against", theirs]].forEach(([k, r]) => r.inn.forEach((v, i) => {
        if (!/^\d+$/.test(String(v))) return;
        (rows[k][i] = rows[k][i] || []).push(Number(v));
      }));
    });
    const cols = Math.max(rows.for.length, rows.against.length);
    const out = [];
    for (let i = 0; i < cols; i++) {
      const f = rows.for[i] || [], a = rows.against[i] || [];
      out.push({ inning: i + 1, forAvg: mean(f), againstAvg: mean(a), nFor: f.length, nAgainst: a.length,
        bigAgainst: a.filter((x) => x >= 4).length });
    }
    return out;
  }

  /* ---------------- hitters (from the box scores, so every filter works) ---------------- */
  // linear weights (runs per event) — the backbone of modern hitter value stats
  const LW = { bb: 0.69, s1: 0.89, s2: 1.27, s3: 1.62, hr: 2.1, sb: 0.2 };
  function hitterLines(games) {
    const by = {};
    const chron = [...games].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    chron.forEach((g, gi) => ((g.box && g.box.batting) || []).forEach((b, slot) => {
      if (isGuest(b.id)) return;
      const h = (by[b.id] = by[b.id] || { id: b.id, g: 0, ab: 0, r: 0, h: 0, rbi: 0, bb: 0, hbp: 0, so: 0, d2: 0, d3: 0, hr: 0, sb: 0, slots: [], log: [] });
      h.g++; ["ab", "r", "h", "rbi", "bb", "hbp", "so", "d2", "d3", "hr", "sb"].forEach((k) => { h[k] += b[k] || 0; });
      h.slots.push(slot + 1);
      h.log.push({ date: g.date, opp: g.opp, res: result(g), ab: b.ab, h: b.h, bb: (b.bb || 0) + (b.hbp || 0), so: b.so, sb: b.sb || 0, xbh: (b.d2 || 0) + (b.d3 || 0) + (b.hr || 0), r: b.r, rbi: b.rbi });
    }));
    const list = Object.values(by).map((h) => {
      const pa = h.ab + h.bb + h.hbp, s1 = h.h - h.d2 - h.d3 - h.hr, tb = s1 + 2 * h.d2 + 3 * h.d3 + 4 * h.hr;
      const lw = (LW.bb * (h.bb + h.hbp) + LW.s1 * s1 + LW.s2 * h.d2 + LW.s3 * h.d3 + LW.hr * h.hr + LW.sb * h.sb);
      return { ...h, pa, s1, tb,
        avg: h.ab ? h.h / h.ab : 0, obp: pa ? (h.h + h.bb + h.hbp) / pa : 0, slg: h.ab ? tb / h.ab : 0,
        iso: h.ab ? (tb - h.h) / h.ab : 0, kPct: pa ? h.so / pa : 0, bbPct: pa ? (h.bb + h.hbp) / pa : 0,
        cPct: h.ab ? (h.ab - h.so) / h.ab : 0, sbRate: (s1 + h.bb + h.hbp) ? h.sb / (s1 + h.bb + h.hbp) : 0,
        lwPA: pa ? lw / pa : 0, slot: mean(h.slots) };
    });
    // Run Value+: linear-weight value per PA vs the team, 100 = average; regressed toward 100 by sample size
    const tPA = sum(list, (x) => x.pa), tLW = sum(list, (x) => x.lwPA * x.pa), lg = tPA ? tLW / tPA : 1;
    list.forEach((x) => {
      const raw = lg ? (x.lwPA / lg) * 100 : 100, k = x.pa / (x.pa + 30);
      x.rvRaw = raw; x.rv = 100 + (raw - 100) * k;
      // last 5 games vs before
      const last = x.log.slice(-5), prior = x.log.slice(0, -5);
      const obpOf = (L) => { const pa = sum(L, (q) => q.ab + q.bb), on = sum(L, (q) => q.h + q.bb); return pa ? on / pa : null; };
      x.last5 = { obp: obpOf(last), pa: sum(last, (q) => q.ab + q.bb), h: sum(last, (q) => q.h), ab: sum(last, (q) => q.ab) };
      x.prior = { obp: obpOf(prior), pa: sum(prior, (q) => q.ab + q.bb) };
    });
    // ranks (1 = best) among regulars
    const regs = list.filter((x) => x.pa >= 10);
    const rank = (key, hi) => { const s = [...regs].sort((a, b) => (hi ? b[key] - a[key] : a[key] - b[key])); s.forEach((x, i) => { x.rk = x.rk || {}; x.rk[key] = i + 1; }); };
    ["rv", "obp", "avg", "slg", "iso", "cPct", "bbPct", "sbRate"].forEach((k) => rank(k, true));
    rank("kPct", false); rank("slot", false);
    return { list: list.sort((a, b) => b.rv - a.rv), regulars: regs.length, teamLW: lg };
  }

  // lineup check: where a kid has batted vs where his production ranks
  function lineupCheck(hit) {
    const regs = hit.list.filter((x) => x.pa >= 10 && x.rk);
    return regs.map((x) => ({ id: x.id, slot: x.slot, slotRank: x.rk.slot, prodRank: x.rk.rv, gap: x.rk.slot - x.rk.rv, rv: x.rv }))
      .filter((x) => Math.abs(x.gap) >= 3).sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
  }

  /* ---------------- eye test vs data ---------------- */
  // each rated trait is compared with the stat that measures it; the stat's team percentile becomes an implied 1–5
  const TRAIT_STATS = [
    ["contact", "Contact", (x) => x.cPct, "contact rate", (v) => `${Math.round(v * 100)}%`],
    ["disc", "Plate discipline", (x) => x.bbPct - x.kPct * 0.5, "walks vs strikeouts", null],
    ["power", "Power", (x) => x.iso, "extra bases per AB (ISO)", (v) => v.toFixed(3).replace(/^0/, "")],
    ["speed", "Speed", (x) => x.sbRate, "steals per time on base", (v) => v.toFixed(2)],
  ];
  function eyeTest(hit, ratings) {
    const regs = hit.list.filter((x) => x.pa >= 20);
    const out = [];
    TRAIT_STATS.forEach(([trait, label, f, what, fmt]) => {
      const vals = regs.map((x) => ({ x, v: f(x) })).sort((a, b) => a.v - b.v);
      vals.forEach((o, i) => {
        const pct = vals.length > 1 ? i / (vals.length - 1) : 0.5;
        const implied = 1 + 4 * pct;
        const r = Number((ratings[o.x.id] || {})[trait]);
        if (!(r >= 1 && r <= 5)) return;
        const diff = r - implied;
        if (Math.abs(diff) >= 1.6) out.push({ id: o.x.id, trait, label, rating: r, implied, diff, rankText: `${vals.length - i} of ${vals.length}`, what, value: fmt ? fmt(o.v) : null, pa: o.x.pa });
      });
    });
    return out.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  }

  // every rated trait for one kid next to what the numbers imply
  function traitCompare(hit, ratings, id) {
    const regs = hit.list.filter((x) => x.pa >= 20);
    return TRAIT_STATS.map(([trait, label, f, what, fmt]) => {
      const vals = regs.map((x) => ({ x, v: f(x) })).sort((a, b) => a.v - b.v);
      const i = vals.findIndex((o) => o.x.id === id);
      if (i < 0) return null;
      const pct = vals.length > 1 ? i / (vals.length - 1) : 0.5;
      const r = Number((ratings[id] || {})[trait]);
      return { trait, label, what, rating: r >= 1 && r <= 5 ? r : null, implied: 1 + 4 * pct, rank: vals.length - i, of: vals.length, value: fmt ? fmt(vals[i].v) : null };
    }).filter(Boolean);
  }

  /* ---------------- pitchers ---------------- */
  function pitcherLines(games) {
    const by = {}, apps = [];
    games.forEach((g) => (g.pitchers || []).forEach((p, i) => {
      const o = outsOf(p.ip);
      const x = (by[p.id] = by[p.id] || { id: p.id, app: 0, gs: 0, outs: 0, h: 0, r: 0, er: 0, bb: 0, so: 0, pitches: 0, strikes: 0, pk: 0, w: 0, l: 0 });
      x.app++; if (i === 0) x.gs++;
      x.outs += o; x.h += p.h || 0; x.r += p.r || 0; x.er += p.er || 0; x.bb += p.bb || 0; x.so += p.so || 0;
      if (p.pitches) { x.pitches += p.pitches; x.strikes += p.strikes || 0; x.pk += o; }
      if (i === 0) { if (g.us > g.them) x.w++; else if (g.us < g.them) x.l++; }
      if (p.pitches && p.pitches >= 10) apps.push({ id: p.id, date: g.date, opp: g.opp, outs: o, r: p.r || 0, bb: p.bb || 0, pitches: p.pitches, sPct: (p.strikes || 0) / p.pitches, rPerInn: o ? (p.r || 0) / (o / 3) : null });
    }));
    const list = Object.values(by).map((x) => {
      const ip = x.outs / 3;
      return { ...x, ip: ipText(x.outs), ipN: ip, era: ip ? (x.er * 6) / ip : null, raInn: ip ? x.r / ip : null, whip: ip ? (x.h + x.bb) / ip : null,
        bbInn: ip ? x.bb / ip : null, kbb: x.bb ? x.so / x.bb : null, sPct: x.pitches ? x.strikes / x.pitches : null,
        pInn: x.pk ? x.pitches / (x.pk / 3) : null };
    }).sort((a, b) => b.outs - a.outs);
    // does throwing strikes matter for us? split appearances by strike %
    const hi = apps.filter((a) => a.sPct >= 0.6), lo = apps.filter((a) => a.sPct < 0.5);
    const rpi = (A) => { const o = sum(A, (a) => a.outs), r = sum(A, (a) => a.r); return o ? r / (o / 3) : null; };
    return { list, apps, strikeSplit: { hi: { n: hi.length, rpi: rpi(hi) }, lo: { n: lo.length, rpi: rpi(lo) }, mid: { n: apps.length - hi.length - lo.length } } };
  }

  /* ---------------- takeaways: the few things a coach should act on ---------------- */
  function takeaways(games, nameOf, ratings) {
    const T = team(games), out = [];
    if (games.length < 3) return out;
    const f1 = (x) => x.toFixed(1), pct = (x) => `${Math.round(x * 100)}%`;
    // 1. luck
    if (Math.abs(T.luck) >= 1) {
      const pw = Math.round(T.pythW), pl = T.n - pw;
      out.push({ tag: "Record", tone: T.luck < 0 ? "bad" : "good",
        title: T.luck < 0 ? `Better than ${T.w}-${T.l}` : `Record is ahead of the runs`,
        text: `Outscoring teams ${T.rf}–${T.ra} usually produces about ${pw}-${pl}. ${T.oneRun.w + T.oneRun.l ? `One-run games: ${T.oneRun.w}-${T.oneRun.l}. ` : ""}${T.luck < 0 ? "Close games, not talent, are what's missing: late-inning pitching, defense and situational at-bats are where those wins are." : "Expect some regression; close games have broken your way."}` });
    }
    // 2. what separates W from L
    const wl = winsVsLosses(games);
    if (wl.length) {
      const top = wl[0];
      const fmt = (v) => (top.fmt === "%" ? pct(v) : top.fmt === "0" ? Math.round(v) : f1(v));
      out.push({ tag: "Wins vs losses", tone: "info", title: `${top.label}: the biggest difference`,
        text: `${fmt(top.win)} per game in wins vs ${fmt(top.loss)} in losses (${top.nW} W, ${top.nL} L). ${wl[1] ? `Next: ${wl[1].label} (${(wl[1].fmt === "%" ? pct(wl[1].win) : f1(wl[1].win))} vs ${(wl[1].fmt === "%" ? pct(wl[1].loss) : f1(wl[1].loss))}).` : ""}` });
    }
    // 3. innings
    const inn = byInning(games).filter((x) => x.nAgainst >= 4);
    if (inn.length) {
      const worst = [...inn].sort((a, b) => b.againstAvg - a.againstAvg)[0], avg = mean(inn.map((x) => x.againstAvg));
      if (worst.againstAvg > avg * 1.3) out.push({ tag: "Innings", tone: "bad", title: `The ${ord(worst.inning)} inning is where it gets away`,
        text: `${f1(worst.againstAvg)} runs allowed per game in the ${ord(worst.inning)} vs ${f1(avg)} in a typical inning; ${worst.bigAgainst} time${worst.bigAgainst === 1 ? "" : "s"} 4+. Have a reliever warm and a quick hook ready that inning.` });
    }
    // 4. pitching command
    const P = pitcherLines(games), ss = P.strikeSplit;
    if (ss.hi.n >= 3 && ss.lo.n >= 3 && ss.hi.rpi != null && ss.lo.rpi != null) {
      out.push({ tag: "Pitching", tone: "info", title: "Strikes decide outings",
        text: `When our pitcher threw 60%+ strikes: ${f1(ss.hi.rpi)} runs per inning (${ss.hi.n} outings). Under 50%: ${f1(ss.lo.rpi)} (${ss.lo.n} outings). Pull or don't start kids who can't find the zone, even if their stuff is better.` });
    }
    const pq = P.list.filter((x) => !isGuest(x.id) && x.ipN >= 3 && x.era != null);
    if (pq.length >= 2) {
      // regress to the staff rate with 6 innings of "average" so a short hot streak doesn't win
      const staff = sum(P.list, (x) => x.r) / Math.max(1, sum(P.list, (x) => x.ipN));
      const adj = (x) => (x.r + staff * 6) / (x.ipN + 6);
      const best = [...pq].sort((a, b) => adj(a) - adj(b))[0];
      out.push({ tag: "Pitching", tone: "good", title: `${nameOf(best.id)} is your most reliable arm`,
        text: `${best.ip} IP, ${f1(best.raInn * 6)} runs per 6 innings, ${f1(best.bbInn)} walks/inning${best.pInn ? `, ${Math.round(best.pInn)} pitches/inning` : ""}. Use him in the biggest innings.` });
    }
    // 5. lineup bias
    const H = hitterLines(games), lc = lineupCheck(H);
    lc.slice(0, 2).forEach((x) => out.push({ tag: "Lineup", tone: "bias", title: x.gap > 0 ? `${nameOf(x.id)} should bat higher` : `${nameOf(x.id)} is batting above his production`,
      text: `Ranks ${ord(x.prodRank)} in run value but has batted ${f1(x.slot)} on average (${ord(x.slotRank)} highest of the regulars).` }));
    // 6. eye test vs data
    eyeTest(H, ratings).slice(0, 2).forEach((x) => out.push({ tag: "Eye test", tone: "bias",
      title: x.diff > 0 ? `${nameOf(x.id)}'s ${x.label.toLowerCase()} may be rated high` : `${nameOf(x.id)}'s ${x.label.toLowerCase()} may be underrated`,
      text: `You rate it ${x.rating}; by ${x.what}${x.value ? ` (${x.value})` : ""} he ranks ${x.rankText} on the team, closer to a ${x.implied.toFixed(1)}. Worth a second look.` }));
    // 7. hot / cold
    H.list.filter((x) => x.last5.pa >= 8 && x.prior.pa >= 10 && x.last5.obp != null && x.prior.obp != null)
      .map((x) => ({ x, d: x.last5.obp - x.prior.obp })).filter((o) => Math.abs(o.d) >= 0.2)
      .sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 1)
      .forEach(({ x, d }) => out.push({ tag: "Trend", tone: d > 0 ? "good" : "bad", title: `${nameOf(x.id)} is ${d > 0 ? "hot" : "cold"}`,
        text: `On base ${fmt3(x.last5.obp)} over his last 5 games vs ${fmt3(x.prior.obp)} before (${x.last5.h}-for-${x.last5.ab}).` }));
    return out;
  }
  const ord = (n) => { n = Math.round(n); const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
  const fmt3 = (x) => (x == null || !isFinite(x) ? "–" : x >= 1 ? x.toFixed(3) : x.toFixed(3).replace(/^0/, ""));

  const api = { team, gameLine, winsVsLosses, byInning, hitterLines, lineupCheck, eyeTest, traitCompare, pitcherLines, takeaways, outsOf, ipText, fmt3, ord, mean, LINE_METRICS };
  root.CRU_AN = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
