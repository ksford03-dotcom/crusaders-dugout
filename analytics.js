/* Dugout Manager — analytics for the Insights tab.
   Pure functions over the game list (box scores), season exports and coach ratings.
   window.CRU_AN in the browser; module.exports in node (for tests). */
(function (root) {
  "use strict";
  // innings that runs-allowed rates are quoted over (youth 6, high school 7)
  const PER = ((typeof globalThis !== "undefined" && globalThis.DM_TEAM) || {}).innings || 6;
  const NINE = ((typeof globalThis !== "undefined" && globalThis.DM_TEAM) || {}).lineupSize || 0;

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
    chron.forEach((g, gi) => { let spot = 0; ((g.box && g.box.batting) || []).forEach((b) => {
      if (!b.sub && b.pos !== "CR") spot++;          // a sub bats in the spot of the player above him; a courtesy runner has none
      if (isGuest(b.id)) return;
      const h = (by[b.id] = by[b.id] || { id: b.id, g: 0, ab: 0, r: 0, h: 0, rbi: 0, bb: 0, hbp: 0, so: 0, d2: 0, d3: 0, hr: 0, sb: 0, slots: [], log: [] });
      h.g++; ["ab", "r", "h", "rbi", "bb", "hbp", "so", "d2", "d3", "hr", "sb"].forEach((k) => { h[k] += b[k] || 0; }); if (b.sf) h.sf = (h.sf || 0) + b.sf;
      if (b.pos !== "CR" && !(NINE && spot > NINE)) h.slots.push(spot);   // below the ninth spot: a pitcher who didn't bat, or a late sub
      h.log.push({ date: g.date, opp: g.opp, res: result(g), ab: b.ab, h: b.h, bb: (b.bb || 0) + (b.hbp || 0), so: b.so, sb: b.sb || 0, xbh: (b.d2 || 0) + (b.d3 || 0) + (b.hr || 0), r: b.r, rbi: b.rbi });
    }); });
    const list = Object.values(by).map((h) => {
      const pa = h.ab + h.bb + h.hbp, s1 = h.h - h.d2 - h.d3 - h.hr, tb = s1 + 2 * h.d2 + 3 * h.d3 + 4 * h.hr;
      const lw = (LW.bb * (h.bb + h.hbp) + LW.s1 * s1 + LW.s2 * h.d2 + LW.s3 * h.d3 + LW.hr * h.hr + LW.sb * h.sb);
      return { ...h, pa, s1, tb,
        avg: h.ab ? h.h / h.ab : 0, obp: pa ? (h.h + h.bb + h.hbp) / (pa + (h.sf || 0)) : 0, slg: h.ab ? tb / h.ab : 0,
        iso: h.ab ? (tb - h.h) / h.ab : 0, kPct: pa ? h.so / pa : 0, bbPct: pa ? (h.bb + h.hbp) / pa : 0,
        cPct: h.ab ? (h.ab - h.so) / h.ab : 0, sbRate: (s1 + h.bb + h.hbp) ? h.sb / (s1 + h.bb + h.hbp) : 0,
        lwPA: pa ? lw / pa : 0, slot: mean(h.slots) };
    }).filter((h) => h.pa > 0);                      // runners who never batted aren't hitters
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
    const pas = hit.list.map((x) => x.pa).sort((a, b) => a - b), med = pas.length ? pas[Math.floor(pas.length / 2)] : 0;
    const regs = hit.list.filter((x) => x.pa >= 10 && x.pa >= med * 0.6 && x.rk);   // skip kids with too few trips to judge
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
      if (i === 0 && !g.exhibition) { if (g.us > g.them) x.w++; else if (g.us < g.them) x.l++; }
      if (p.pitches) apps.push({ id: p.id, date: g.date, opp: g.opp, outs: o, r: p.r || 0, bb: p.bb || 0, pitches: p.pitches, sPct: (p.strikes || 0) / p.pitches, rPerInn: o ? (p.r || 0) / (o / 3) : null });
    }));
    const list = Object.values(by).map((x) => {
      const ip = x.outs / 3;
      return { ...x, ip: ipText(x.outs), ipN: ip, era: ip ? (x.er * PER) / ip : null, raInn: ip ? x.r / ip : null, whip: ip ? (x.h + x.bb) / ip : null,
        bbInn: ip ? x.bb / ip : null, kbb: x.bb ? x.so / x.bb : null, sPct: x.pitches ? x.strikes / x.pitches : null,
        pInn: x.pk ? x.pitches / (x.pk / 3) : null };
    }).sort((a, b) => b.outs - a.outs);
    // does throwing strikes matter for us? split appearances by strike %
    const hi = apps.filter((a) => a.sPct >= 0.6), lo = apps.filter((a) => a.sPct < 0.5);
    const rpi = (A) => { const o = sum(A, (a) => a.outs), r = sum(A, (a) => a.r); return o ? r / (o / 3) : null; };
    return { list, apps, strikeSplit: { hi: { n: hi.length, rpi: rpi(hi) }, lo: { n: lo.length, rpi: rpi(lo) }, mid: { n: apps.length - hi.length - lo.length } } };
  }


  /* ---------------- player development: what to work on ---------------- */
  // adv: GameChanger season-export row (strings) for the kid, already combined across the seasons in view
  const pctRank = (vals, v, hi) => { const a = vals.filter((x) => x != null && isFinite(x)); if (a.length < 2 || v == null) return 0.5; const below = a.filter((x) => (hi ? x < v : x > v)).length, eq = a.filter((x) => x === v).length; return (below + (eq - 1) / 2) / (a.length - 1); };
  const zOf = (vals, v) => { const a = vals.filter((x) => x != null && isFinite(x)); const m = mean(a), s = sd(a) || 1; return v == null ? 0 : (v - m) / s; };
  const P0 = (x) => `${Math.round(x * 100)}%`;

  function hitterMetrics(h, adv) {
    const n = (k) => (adv ? num(adv[k]) : null);
    const pa = n("PA") || h.pa || 0;
    const so = adv ? n("SO") : h.so, bb = adv ? (n("BB") || 0) + (n("HBP") || 0) : h.bb + h.hbp;
    const ab = adv ? n("AB") : h.ab, hits = adv ? n("H") : h.h, tb = adv ? n("TB") : h.tb, s1 = adv ? n("1B") : h.s1;
    return {
      pa, so, kPct: pa ? so / pa : null, kLook: adv && so >= 4 ? (n("K-L") || 0) / so : null, kLookN: adv ? n("K-L") : null,
      cPct: adv && n("C%") != null ? n("C%") / 100 : (ab ? (ab - so) / ab : null),
      bbPct: pa ? bb / pa : null, obp: adv ? n("OBP") : h.obp, avg: adv ? n("AVG") : h.avg,
      iso: ab ? (tb - hits) / ab : null, xbh: adv ? n("XBH") : h.d2 + h.d3 + h.hr,
      qab: adv && n("QAB%") != null ? n("QAB%") / 100 : null, pspa: adv ? n("PS/PA") : null,
      twoS: adv && n("2S+3%") != null ? n("2S+3%") / 100 : null, six: adv && n("6+%") != null ? n("6+%") / 100 : null,
      risp: adv ? n("BA/RISP") : null, sb: adv ? n("SB") : h.sb, caught: adv ? (n("CS") || 0) + (n("PIK") || 0) : 0,
      sbRate: (s1 + bb) ? (adv ? n("SB") : h.sb) / (s1 + bb) : null,
    };
  }

  /* For each hitter: strengths, 1–3 things to work on (with how), and area meters.
     Everything is relative to his own teammates with 15+ plate appearances. */
  function hitterDevelopment(H, advById) {
    const ids = H.list.map((x) => x.id);
    const M = {}; H.list.forEach((h) => { M[h.id] = hitterMetrics(h, advById[h.id]); });
    const regs = ids.filter((id) => M[id].pa >= 15);
    const col = (k) => regs.map((id) => M[id][k]);
    const avgOf = (k) => mean(col(k).filter((x) => x != null && isFinite(x)));
    const out = {};
    ids.forEach((id) => {
      const m = M[id], z = (k) => zOf(col(k), m[k]), pr = (k, hi = true) => pctRank(col(k), m[k], hi);
      const focus = [], strengths = [];
      const small = m.pa < 15;
      // strikeouts
      const zk = z("kPct");
      if (m.kPct != null && (zk >= 0.6 || m.kPct >= avgOf("kPct") + 0.07)) {
        let how;
        if (m.kLook != null && m.kLook >= 0.35) how = `${m.kLookN} of his ${m.so} strikeouts were looking. With two strikes, widen the zone and protect the plate: choke up, shorten up, foul off anything close.`;
        else if (m.cPct != null && z("cPct") <= -0.6) how = `Mostly swing-and-miss (contact ${P0(m.cPct)} vs team ${P0(avgOf("cPct"))}). A shorter, quicker path to the ball: tee and short-toss work, barrel to ball out front.`;
        else how = "Shorten up with two strikes and put the ball in play; at this level a ball in play reaches base far more often than a strikeout.";
        if (m.pspa != null && z("pspa") >= 0.6) how += ` He sees a lot of pitches (${m.pspa.toFixed(1)} per trip, among the most on the team), so counts get deep: be ready to swing at a good strike one or two instead of falling behind.`;
        focus.push({ key: "k", sev: Math.max(zk, 0.6), title: "Cut down the strikeouts", detail: `Strikes out in ${P0(m.kPct)} of trips to the plate (team ${P0(avgOf("kPct"))}).`, how });
      }
      // two-strike battles
      if (m.twoS != null && z("twoS") <= -0.7) focus.push({ key: "2s", sev: -z("twoS"), title: "Battle with two strikes",
        detail: `Extends the at-bat after two strikes (3+ more pitches) in ${P0(m.twoS)} of trips (team ${P0(avgOf("twoS"))}).`,
        how: "Two-strike drill: two-strike count every rep, he has to foul it off or put it in play. Choke up, spread out, and react rather than swing big." });
      // patience
      if (m.pspa != null && z("pspa") <= -0.7 && z("bbPct") <= 0) focus.push({ key: "pat", sev: -z("pspa"), title: "Make the pitcher work",
        detail: `Sees ${m.pspa.toFixed(1)} pitches per trip (team ${avgOf("pspa").toFixed(1)}) and walks in ${P0(m.bbPct)} (team ${P0(avgOf("bbPct"))}).`,
        how: "Know the zone before the pitch: take anything not clearly a strike early in the count. Youth pitchers walk a lot of hitters who make them throw strikes." });
      // quality at-bats
      if (m.qab != null && z("qab") <= -0.8) focus.push({ key: "qab", sev: -z("qab"), title: "More quality at-bats",
        detail: `${P0(m.qab)} of his trips were quality at-bats (team ${P0(avgOf("qab"))}).`,
        how: "Win the at-bat even without a hit: work a walk, see 6+ pitches, hit it hard, or move the runner. Track it in practice at-bats." });
      // runners in scoring position
      if (m.risp != null && m.avg != null && m.avg - m.risp >= 0.08 && !small) focus.push({ key: "risp", sev: (m.avg - m.risp) * 8, title: "Deliver with runners on 2nd and 3rd",
        detail: `Hits ${fmt3(m.risp)} with runners in scoring position vs ${fmt3(m.avg)} overall.`,
        how: "Same swing, smaller goal: hit it hard somewhere. Run situational rounds in practice (runner on 2nd, 1 out) so it feels normal." });
      // power
      if (m.iso != null && z("iso") <= -0.8 && (m.cPct == null || z("cPct") > -0.5)) focus.push({ key: "pow", sev: -z("iso"), title: "Drive the ball",
        detail: `${m.xbh || 0} extra-base hit${m.xbh === 1 ? "" : "s"}; ISO ${fmt3(m.iso)} (team ${fmt3(avgOf("iso"))}). He makes contact, so the next step is hitting it harder.`,
        how: "Line drives into the gaps: hips and legs into the swing, finish high. Medicine-ball rotational throws and gap-to-gap tee work." });
      // baserunning
      if (m.caught >= 3) focus.push({ key: "run", sev: 0.7 + 0.1 * m.caught, title: "Sharper baserunning",
        detail: `Caught stealing or picked off ${m.caught} times.`,
        how: "Read the pitcher before going: get back on any look or step toward the bag, and go on first movement to the plate, not on a guess." });
      else if (m.sbRate != null && z("sbRate") <= -0.9 && m.obp != null && z("obp") > -0.5) focus.push({ key: "go", sev: -z("sbRate") * 0.8, title: "Take more bases",
        detail: `Steals in ${P0(m.sbRate)} of his times on first (team ${P0(avgOf("sbRate"))}).`,
        how: "With steals and leadoffs allowed, every base counts: work on jumps and reading the catcher's throw." });
      // general on-base, only if nothing more specific came up
      if (!focus.length && m.obp != null && z("obp") <= -0.8) focus.push({ key: "obp", sev: -z("obp"), title: "Get on base more",
        detail: `On base ${fmt3(m.obp)} (team ${fmt3(avgOf("obp"))}).`, how: "Pick one: fewer chases, more two-strike fight, or more hard contact. A walk counts the same as a single here." });
      focus.sort((a, b) => b.sev - a.sev);
      // strengths
      const st = (cond, sev, title, detail) => { if (cond) strengths.push({ sev, title, detail }); };
      st(m.obp != null && z("obp") >= 0.6, z("obp"), "Gets on base", `${fmt3(m.obp)} on-base, ${m.obp >= Math.max(...col("obp").filter(isFinite)) ? "best on the team" : "well above the team"}.`);
      st(m.kPct != null && zk <= -0.7, -zk, "Tough to strike out", `Strikes out in only ${P0(m.kPct)} of trips.`);
      st(m.iso != null && z("iso") >= 0.7, z("iso"), "Hits for power", `${m.xbh} extra-base hits, ISO ${fmt3(m.iso)}.`);
      st(m.bbPct != null && z("bbPct") >= 0.7, z("bbPct"), "Draws walks", `Walks or gets hit in ${P0(m.bbPct)} of trips.`);
      st(m.pspa != null && z("pspa") >= 0.8 && zk < 0.6, z("pspa"), "Works the count", `Sees ${(m.pspa || 0).toFixed(1)} pitches per trip.`);
      st(m.qab != null && z("qab") >= 0.8, z("qab"), "Quality at-bats", `${P0(m.qab)} quality at-bats.`);
      st(m.sbRate != null && z("sbRate") >= 0.7 && m.caught <= 1, z("sbRate"), "Pressure on the bases", `${m.sb} steals${m.caught ? `, caught ${m.caught}` : ", never caught"}.`);
      st(m.risp != null && m.avg != null && m.risp - m.avg >= 0.08 && m.risp >= 0.4, (m.risp - m.avg) * 6, "Clutch with runners on", `Hits ${fmt3(m.risp)} with runners in scoring position.`);
      strengths.sort((a, b) => b.sev - a.sev);
      // area meters for report cards (0 = lowest on team, 1 = highest)
      const disc = [pr("bbPct"), m.pspa != null ? pr("pspa") : null, m.qab != null ? pr("qab") : null].filter((x) => x != null);
      const runV = m.sbRate != null ? Math.max(0, pr("sbRate") - 0.12 * Math.max(0, m.caught - 1)) : null;
      const areas = [
        ["Getting on base", pr("obp")], ["Making contact", m.cPct != null ? pr("cPct") : pr("kPct", false)], ["Power", pr("iso")],
        ["Plate discipline", disc.length ? mean(disc) : null], ["Baserunning", runV],
      ].filter((a) => a[1] != null).map(([label, v]) => ({ label, v, word: v >= 0.67 ? "Strength" : v >= 0.34 ? "Solid" : "Growth area" }));
      // every kid gets at least one thing to work on: his lowest area, framed as the next step
      if (!focus.length && areas.length) {
        const low = [...areas].sort((a, b) => a.v - b.v)[0];
        const NEXT = {
          "Getting on base": () => ({ title: "Next step: get on base even more", detail: `On base ${fmt3(m.obp)}; the team's best is ${fmt3(Math.max(...col("obp").filter(isFinite)))}.`, how: "Pick the at-bats that got away (chases, early weak contact) and turn them into walks or hard contact." }),
          "Making contact": () => ({ title: "Next step: fewer strikeouts", detail: `Strikes out in ${P0(m.kPct)} of trips (team ${P0(avgOf("kPct"))}).`, how: "Shorten up with two strikes; put the ball in play and make the defense work." }),
          "Power": () => ({ title: "Next step: drive the ball", detail: `${m.xbh || 0} extra-base hits, ISO ${fmt3(m.iso)} (team ${fmt3(avgOf("iso"))}).`, how: "Line drives into the gaps: legs and hips into the swing. Gap-to-gap tee work and rotational med-ball throws." }),
          "Plate discipline": () => ({ title: "Next step: make the pitcher work", detail: `Walks in ${P0(m.bbPct)} of trips (team ${P0(avgOf("bbPct"))})${m.pspa != null ? `, sees ${m.pspa.toFixed(1)} pitches per trip (team ${avgOf("pspa").toFixed(1)})` : ""}.`, how: "Take early pitches that aren't clearly strikes. Youth pitchers walk hitters who make them throw strikes." }),
          "Baserunning": () => (m.caught >= 2 ? { title: "Next step: sharper reads on the bases", detail: `Caught or picked off ${m.caught} times with ${m.sb} steals.`, how: "Read the pitcher before going: go on first movement to the plate." }
            : { title: "Next step: take more bases", detail: `${m.sb} steals; steals in ${P0(m.sbRate)} of times on first (team ${P0(avgOf("sbRate"))}).`, how: "Better jumps: watch the pitcher's front foot and go on first move to the plate." }),
        };
        if (NEXT[low.label]) focus.push({ key: "next", sev: 0, ...NEXT[low.label]() });
      }
      out[id] = { m, focus: focus.slice(0, 3), strengths: strengths.slice(0, 3), areas, small };
    });
    return out;
  }

  /* Pitchers: lines from the box scores (P) plus the export (strike %, first-pitch strikes…) */
  function pitcherDevelopment(P, advById) {
    const L = P.list.filter((x) => !isGuest(x.id));
    const M = {};
    L.forEach((x) => {
      const a = advById[x.id] || {}, n = (k) => num(a[k]);
      M[x.id] = { ip: x.ipN, sPct: x.sPct != null ? x.sPct : (n("S%") != null ? n("S%") / 100 : null), fps: n("FPS%") != null ? n("FPS%") / 100 : null,
        bbInn: x.bbInn, pInn: x.pInn, r6: x.raInn != null ? x.raInn * PER : null, kbb: x.kbb, so: x.so, bb: x.bb,
        sbInn: n("SB") != null && x.ipN ? n("SB") / x.ipN : null, sbN: n("SB"), hbp: n("HBP"), wp: n("WP"), baa: n("BAA"),
        clean: n("123INN"), zeroBB: n("0BBINN"), loo: n("LOO") };
    });
    const regs = L.filter((x) => x.ipN >= 3).map((x) => x.id);
    const col = (k) => regs.map((id) => M[id][k]);
    const avgOf = (k) => mean(col(k).filter((v) => v != null && isFinite(v)));
    const out = {};
    L.forEach((x) => {
      const m = M[x.id], pr = (k, hi = true) => pctRank(col(k), m[k], hi), focus = [], strengths = [];
      const small = x.ipN < 3;
      if (m.sPct != null && m.sPct < 0.55) focus.push({ sev: (0.6 - m.sPct) * 10, title: "Throw more strikes",
        detail: `${P0(m.sPct)} strikes (staff ${P0(avgOf("sPct"))}). Our outings at 60%+ strikes gave up about half the runs of outings under 50%.`,
        how: "Bullpens with a strike goal (6 of 10), pitch to a target, and trust the defense: let them hit it." });
      if (m.fps != null && m.fps < 0.5) focus.push({ sev: (0.55 - m.fps) * 8, title: "Win the first pitch",
        detail: `First-pitch strikes ${P0(m.fps)} (staff ${P0(avgOf("fps"))}).`,
        how: "Strike one is the most important pitch: start every bullpen hitter with a fastball for a strike, middle of the zone." });
      if (m.bbInn != null && m.bbInn > 1 && !(m.sPct != null && m.sPct < 0.55)) focus.push({ sev: m.bbInn, title: "Fewer walks",
        detail: `${m.bbInn.toFixed(1)} walks per inning.`, how: "When behind in the count, take a little off and throw it over: a ball in play beats a walk." });
      if (m.sbInn != null && m.sbInn >= 2) focus.push({ sev: m.sbInn / 2, title: "Control the running game",
        detail: `${m.sbN} steals allowed in ${x.ip} innings.`, how: "Quicker to the plate from the stretch, vary how long he holds the ball, and look runners back." });
      if (m.pInn != null && m.pInn > 24 && !focus.length) focus.push({ sev: (m.pInn - 20) / 5, title: "Be more efficient",
        detail: `${Math.round(m.pInn)} pitches per inning (staff ${Math.round(avgOf("pInn"))}).`, how: "Attack hitters early in the count; aim for outs in three pitches or fewer." });
      if ((m.hbp || 0) >= 3 && focus.length < 3) focus.push({ sev: 0.5, title: "Command inside", detail: `Hit ${m.hbp} batters.`, how: "Work both sides of the plate in bullpens with a hitter standing in." });
      focus.sort((a, b) => b.sev - a.sev);
      if (m.sPct != null && m.sPct >= 0.6) strengths.push({ sev: m.sPct, title: "Throws strikes", detail: `${P0(m.sPct)} strikes.` });
      if (m.fps != null && m.fps >= 0.6) strengths.push({ sev: m.fps, title: "Gets ahead", detail: `First-pitch strikes ${P0(m.fps)}.` });
      if (m.bbInn != null && m.bbInn <= 0.5 && x.ipN >= 3) strengths.push({ sev: 1 - m.bbInn, title: "Doesn't walk hitters", detail: `${m.bbInn.toFixed(2)} walks per inning.` });
      if (m.r6 != null && regs.length > 1 && pr("r6", false) >= 0.67 && x.ipN >= 4) strengths.push({ sev: 1, title: "Keeps runs off the board", detail: `${m.r6.toFixed(1)} runs per ${PER} innings.` });
      if ((m.clean || 0) >= 3) strengths.push({ sev: 0.5, title: "Quick innings", detail: `${m.clean} 1-2-3 innings.` });
      strengths.sort((a, b) => b.sev - a.sev);
      const areas = [
        ["Throwing strikes", m.sPct != null ? pr("sPct") : null], ["Getting ahead", m.fps != null ? pr("fps") : null],
        ["Limiting walks", m.bbInn != null ? pr("bbInn", false) : null], ["Efficiency", m.pInn != null ? pr("pInn", false) : null],
        ["Keeping runs off", m.r6 != null ? pr("r6", false) : null],
      ].filter((a) => a[1] != null).map(([label, v]) => ({ label, v, word: v >= 0.67 ? "Strength" : v >= 0.34 ? "Solid" : "Growth area" }));
      out[x.id] = { m, focus: focus.slice(0, 3), strengths: strengths.slice(0, 3), areas, small, line: x };
    });
    return out;
  }

  /* ---------------- takeaways: the few things a coach should act on ---------------- */
  function takeaways(games, nameOf, ratings, gone, forRecord) {   // forRecord: the games that count in wins and losses
    const here = (id) => !(gone && gone(id));   // advice is only for kids still on the team
    const rec = forRecord || games, T = team(rec), out = [];
    if (games.length < 3) return out;
    const f1 = (x) => x.toFixed(1), pct = (x) => `${Math.round(x * 100)}%`;
    // 1. luck
    if (rec.length >= 3 && Math.abs(T.luck) >= 1) {
      const pw = Math.round(T.pythW), pl = T.n - pw;
      out.push({ tag: "Record", tone: T.luck < 0 ? "bad" : "good",
        title: T.luck < 0 ? `Better than ${T.w}-${T.l}` : `Record is ahead of the runs`,
        text: `Outscoring teams ${T.rf}–${T.ra} usually produces about ${pw}-${pl}. ${T.oneRun.w + T.oneRun.l ? `One-run games: ${T.oneRun.w}-${T.oneRun.l}. ` : ""}${T.luck < 0 ? "Close games, not talent, are what's missing: late-inning pitching, defense and situational at-bats are where those wins are." : "Expect some regression; close games have broken your way."}` });
    }
    // 2. what separates W from L
    const wl = winsVsLosses(rec);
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
    const pq = P.list.filter((x) => !isGuest(x.id) && here(x.id) && x.ipN >= 3 && x.era != null);
    if (pq.length >= 2) {
      // regress to the staff rate with 6 innings of "average" so a short hot streak doesn't win
      const staff = sum(P.list, (x) => x.r) / Math.max(1, sum(P.list, (x) => x.ipN));
      const adj = (x) => (x.r + staff * 6) / (x.ipN + 6);
      const best = [...pq].sort((a, b) => adj(a) - adj(b))[0];
      out.push({ tag: "Pitching", tone: "good", title: `${nameOf(best.id)} is your most reliable arm`,
        text: `${best.ip} IP, ${f1(best.raInn * PER)} runs per ${PER} innings, ${f1(best.bbInn)} walks/inning${best.pInn ? `, ${Math.round(best.pInn)} pitches/inning` : ""}. Use him in the biggest innings.` });
    }
    // 5. lineup bias
    const H = hitterLines(games), lc = lineupCheck(H);
    lc.filter((x) => here(x.id)).slice(0, 2).forEach((x) => out.push({ tag: "Lineup", tone: "bias", title: x.gap > 0 ? `${nameOf(x.id)} should bat higher` : `${nameOf(x.id)} is batting above his production`,
      text: `Ranks ${ord(x.prodRank)} in run value but has batted ${f1(x.slot)} on average (${ord(x.slotRank)} highest of the regulars).` }));
    // 6. eye test vs data
    eyeTest(H, ratings).slice(0, 2).forEach((x) => out.push({ tag: "Eye test", tone: "bias",
      title: x.diff > 0 ? `${nameOf(x.id)}'s ${x.label.toLowerCase()} may be rated high` : `${nameOf(x.id)}'s ${x.label.toLowerCase()} may be underrated`,
      text: `You rate it ${x.rating}; by ${x.what}${x.value ? ` (${x.value})` : ""} he ranks ${x.rankText} on the team, closer to a ${x.implied.toFixed(1)}. Worth a second look.` }));
    // 7. hot / cold
    H.list.filter((x) => here(x.id) && x.last5.pa >= 8 && x.prior.pa >= 10 && x.last5.obp != null && x.prior.obp != null)
      .map((x) => ({ x, d: x.last5.obp - x.prior.obp })).filter((o) => Math.abs(o.d) >= 0.2)
      .sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 1)
      .forEach(({ x, d }) => out.push({ tag: "Trend", tone: d > 0 ? "good" : "bad", title: `${nameOf(x.id)} is ${d > 0 ? "hot" : "cold"}`,
        text: `On base ${fmt3(x.last5.obp)} over his last 5 games vs ${fmt3(x.prior.obp)} before (${x.last5.h}-for-${x.last5.ab}).` }));
    return out;
  }
  const ord = (n) => { n = Math.round(n); const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
  const fmt3 = (x) => (x == null || !isFinite(x) ? "–" : x >= 1 ? x.toFixed(3) : x.toFixed(3).replace(/^0/, ""));

  const api = { hitterDevelopment, pitcherDevelopment, team, gameLine, winsVsLosses, byInning, hitterLines, lineupCheck, eyeTest, traitCompare, pitcherLines, takeaways, outsOf, ipText, fmt3, ord, mean, LINE_METRICS };
  root.CRU_AN = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
