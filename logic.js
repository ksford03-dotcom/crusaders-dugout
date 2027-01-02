/* Dugout Manager — pure game logic. No DOM, no React.
   Loaded by the page as a plain script (window.CRU) and by tests via require(). */
(function (root) {
  "use strict";

  const BENCH = "BENCH";
  const INFIELD = ["P", "C", "1ST", "2ND", "3RD", "SS"];
  const OUTFIELD = ["LF", "CF", "RF"];
  const POSITIONS = [...INFIELD, ...OUTFIELD];
  const OUT_REASONS = ["Can't make it", "Injured", "Sick", "Suspended"];

  const TEAM = (typeof globalThis !== "undefined" && globalThis.DM_TEAM) || {};
  const TEAM_NAME = TEAM.name || "TEAM";
  const LEAGUE_LIMIT = TEAM.leagueLimit == null ? null : TEAM.leagueLimit;
  const INNINGS = TEAM.innings || 4;            // a planned game
  const PER = TEAM.innings || 6;                // innings that ERA and runs-allowed rates are quoted over
  const LINEUP = TEAM.lineupSize || null;       // null = everyone bats
  // game types. Teams with their own list start each game unmarked (null) until a coach picks one.
  const OWN_KINDS = !!TEAM.kinds;
  const KINDS = TEAM.kinds || [["league", "League"], ["tournament", "Tournament"]];
  const kindLabel = (k) => (KINDS.find((x) => x[0] === k) || [])[1] || "";
  // only when the calendar entry says so outright
  function kindFromTitle(t) {
    if (!OWN_KINDS) return null;
    const s = String(t || ""), has = (k) => (KINDS.some((x) => x[0] === k) ? k : null);
    return /\bscrimmage\b/i.test(s) ? has("scrimmage") : /\bplayoffs?\b|\bbi-?district\b/i.test(s) ? has("playoff") : /\bnon[\s-]?district\b/i.test(s) ? has("nondistrict") : /\bdistrict\b/i.test(s) ? has("district") : null;
  }
  const DEFAULT_NAMES = Array.from({ length: 10 }, (_, i) => `PLAYER ${i + 1}`);

  const uid = () => Math.random().toString(36).slice(2, 10);
  const todayISO = () => {
    const d = new Date();
    const z = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
  };
  const addDays = (iso, n) => {
    const d = new Date(iso + "T12:00:00");
    d.setDate(d.getDate() + n);
    const z = (k) => String(k).padStart(2, "0");
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
  };
  const pretty = (iso) => {
    if (!iso) return "";
    const [, m, d] = iso.split("-");
    return `${Number(m)}/${Number(d)}`;
  };

  const posKind = (p) => (!p || p === BENCH ? "bench" : INFIELD.includes(p) ? "infield" : "outfield");

  /* ------------------------------------------------------------ */
  /*  Builders                                                     */
  /* ------------------------------------------------------------ */
  function makeGame(o) {
    o = o || {};
    return {
      id: o.id || uid(),
      opponent: o.opponent || "",
      date: o.date || todayISO(),
      innings: o.innings || INNINGS,
      plan: o.plan || {},              // { playerId: [pos per inning] }
      battingOrder: o.battingOrder || [],
      out: o.out || {},                // { playerId: reason }
      inning: o.inning || 0,
      status: o.status || "planned",   // planned | final
      us: o.us == null ? null : o.us,
      them: o.them == null ? null : o.them,
      time: o.time || null,           // "15:00", from the GameChanger calendar
      location: o.location || "",
      home: o.home == null ? null : o.home,
      gcUid: o.gcUid || null,         // ties the game to its calendar entry
      runLimit: o.runLimit === undefined ? LEAGUE_LIMIT : o.runLimit,   // runs per inning; null = no limit
      slowPitcher: !!o.slowPitcher,   // facing a slow pitcher: dings hitters flagged for it
      kind: o.kind || null,           // "league" | "tournament"; null = see kindOf
      ...(o.dh && o.dh.id && o.dh.forId ? { dh: { id: o.dh.id, forId: o.dh.forId } } : {}),
    };
  }

  function defaultDepth(roster) {
    const d = {};
    POSITIONS.forEach((pos) => (d[pos] = roster.map((p) => p.id)));
    return d;
  }

  function makeTeam(o) {
    o = o || {};
    const roster = o.roster || DEFAULT_NAMES.map((name) => ({ id: uid(), name }));
    return {
      name: o.name || TEAM_NAME,
      roster,
      depth: o.depth || defaultDepth(roster),
      order: o.order || [],            // schedule order of game ids
      activeId: o.activeId || null,
    };
  }

  /* fill gaps a partial or older document may have */
  function normalizeTeam(t) {
    if (!t || typeof t !== "object") return null;
    const roster = Array.isArray(t.roster) ? t.roster.filter((p) => p && p.id && p.name) : [];
    const depth = {};
    POSITIONS.forEach((pos) => {
      const list = (t.depth && Array.isArray(t.depth[pos])) ? t.depth[pos] : roster.map((p) => p.id);
      depth[pos] = list.filter((id) => roster.some((p) => p.id === id));
    });
    const former = Array.isArray(t.former) ? t.former.filter((p) => p && p.id && p.name && !roster.some((x) => x.id === p.id)) : [];
    return {
      name: t.name || TEAM_NAME,
      roster,
      former,
      depth,
      order: Array.isArray(t.order) ? t.order : [],
      activeId: t.activeId || null,
      gcCalendarUrl: t.gcCalendarUrl || "",
    };
  }
  /* ---- kids who left the team ----
     team.roster is the current team, so lineups never see anyone else. team.former keeps
     the names of kids who left. Anyone with saved stats who is on neither list still gets
     his name from the stats, so a player can't turn into "?". */
  const isGuestId = (id) => String(id).startsWith("guest:");
  function formerPlayers(team, stats) {
    const out = [...(team.former || [])], seen = new Set([...team.roster, ...out].map((p) => p.id));
    ((stats && stats.seasons) || []).forEach((se) => Object.keys(se.show || {}).forEach((id) => {
      const s = se.show[id];
      if (seen.has(id) || isGuestId(id) || !s || !s.Name) return;
      seen.add(id); out.push({ id, name: `${String(s.Name).trim().split(/\s+/)[0].toUpperCase()}${s.Number ? " - " + s.Number : ""}` });
    }));
    return out;
  }
  const everyone = (team, stats) => [...team.roster, ...formerPlayers(team, stats)];
  const hasLeft = (team, id) => !isGuestId(id) && !team.roster.some((p) => p.id === id);
  const playerName = (team, stats, id) => (everyone(team, stats).find((p) => p.id === id) || {}).name || "Former player";
  function leaveTeam(t, id) {
    const p = t.roster.find((x) => x.id === id);
    if (!p) return t;
    const depth = {}, pos = [];
    POSITIONS.forEach((q) => { const l = t.depth[q] || []; if (l.includes(id)) pos.push(q); depth[q] = l.filter((x) => x !== id); });
    return { ...t, roster: t.roster.filter((x) => x.id !== id), former: [...(t.former || []).filter((x) => x.id !== id), { id, name: p.name, pos }], depth };
  }
  function rejoinTeam(t, p) {
    if (t.roster.some((x) => x.id === p.id)) return t;
    const depth = {};
    POSITIONS.forEach((q) => { const l = t.depth[q] || []; depth[q] = !p.pos || p.pos.includes(q) ? [...l.filter((x) => x !== p.id), p.id] : l; });
    return { ...t, roster: [...t.roster, { id: p.id, name: p.name }], former: (t.former || []).filter((x) => x.id !== p.id), depth };
  }

  function normalizeGame(g) {
    if (!g || !g.id) return null;
    const out = makeGame({ ...g, plan: g.plan || {}, out: g.out || {}, battingOrder: g.battingOrder || [] });
    // an imported box score lives on the game: keep it when the game is read back, or the next edit would erase it
    ["starter", "pitchers", "box"].forEach((k) => { if (g[k] != null) out[k] = g[k]; });
    return out;
  }

  /* ------------------------------------------------------------ */
  /*  Eligibility and depth                                        */
  /* ------------------------------------------------------------ */
  const canPlay = (team, pid, pos) => pos === BENCH || (team.depth[pos] || []).includes(pid);
  const depthRank = (team, pid, pos) => {
    const i = (team.depth[pos] || []).indexOf(pid);
    return i < 0 ? 999 : i;
  };
  const isOut = (gm, pid) => !!(gm.out && gm.out[pid]);
  const available = (team, gm) => team.roster.filter((p) => !isOut(gm, p.id));
  const posOf = (gm, pid, inn) => ((gm.plan || {})[pid] || [])[inn] || "";
  const benchIn = (gm, pid) =>
    ((gm.plan || {})[pid] || []).slice(0, gm.innings).filter((x, i) => x === BENCH && !(gm.dh && isDH(gm, pid, i))).length;

  /* ------------------------------------------------------------ */
  /*  Designated hitter (high school rule 3-1-4)                   */
  /*  gm.dh = { id, forId }. id bats for forId; the same kid in    */
  /*  both means a fielder who is his own DH ("player/DH").        */
  /* ------------------------------------------------------------ */
  const fields = (pos) => !!pos && pos !== BENCH;
  const ownDH = (gm) => !!gm.dh && gm.dh.id === gm.dh.forId;
  // a regular DH's role is over from the inning he takes a position
  function dhEnds(gm) {
    if (!gm.dh || ownDH(gm)) return null;
    for (let i = 0; i < gm.innings; i++) if (fields(posOf(gm, gm.dh.id, i))) return i;
    return null;
  }
  function isDH(gm, pid, inn) {
    if (!gm.dh || gm.dh.id !== pid || fields(posOf(gm, pid, inn))) return false;
    const end = dhEnds(gm);
    return end == null || inn < end;
  }
  // what to show for a kid in an inning: his position, DH, or the bench
  const spotOf = (gm, pid, inn) => (isDH(gm, pid, inn) ? "DH" : posOf(gm, pid, inn));
  const dropDH = (gm, pid) => { if (!gm.dh || (pid && gm.dh.id !== pid && gm.dh.forId !== pid)) return gm; const { dh, ...rest } = gm; return rest; };
  const activeOrder = (team, gm) => orderedRoster(team, gm).filter((p) => !isOut(gm, p.id)).map((p) => p.id);
  const withOrder = (team, gm, ids) => ({ ...gm, battingOrder: [...ids, ...orderedRoster(team, gm).map((p) => p.id).filter((id) => !ids.includes(id))] });

  // name the DH: he takes the batting spot of the player he bats for, and comes out of the field
  function setDH(team, gm, id, forId) {
    if (!id || !forId) return dropDH(gm);
    let next = { ...dropDH(gm), dh: { id, forId } };
    if (id === forId) return next;
    const ids = activeOrder(team, gm), n = LINEUP || ids.length;
    const a = ids.indexOf(id), b = ids.indexOf(forId);
    if (b >= 0 && b < n) { if (a >= n) { ids[b] = id; ids[a] = forId; } else { ids.splice(b, 1); ids.splice(n - 1, 0, forId); } }
    else if (a >= n) { ids.splice(a, 1); ids.splice(n - 1, 0, id); }
    next = withOrder(team, next, ids);
    const plan = clonePlan(next.plan), was = (plan[id] || []).slice();
    plan[id] = Array(gm.innings).fill(BENCH);
    next = { ...next, plan };
    for (let i = 0; i < gm.innings; i++) if (fields(was[i])) next = coverSpot(team, next, i, was[i], [id]).gm;
    return enforceUniqueGame(team, next);
  }

  /* does the starting nine that bats fit the nine in the field in the 1st? */
  function lineupCheck(team, gm) {
    const out = { problems: [], notes: [], suggest: null, canMatch: false };
    if (!LINEUP) return out;
    const nm = (id) => firstName(nameOf(team, id)), dh = gm.dh, own = ownDH(gm), ids = activeOrder(team, gm), nine = ids.slice(0, LINEUP);
    const start = ids.filter((id) => fields(posOf(gm, id, 0))), set = start.length === POSITIONS.length;
    const end = dhEnds(gm), list = (L) => L.map(nm).join(", ");
    if (dh) {
      if (end === 0) out.problems.push(`${nm(dh.id)} starts in the field, so he can't also be the DH for ${nm(dh.forId)}.`);
      if (!nine.includes(dh.id)) out.problems.push(`${nm(dh.id)} is the DH but isn't in the first ${LINEUP}.`);
      if (!own && nine.includes(dh.forId)) out.problems.push(`${nm(dh.forId)} can't bat too. ${nm(dh.id)} is hitting for him.`);
      if (set && !start.includes(dh.forId)) out.problems.push(own ? `${nm(dh.id)} has to start in the field to be his own DH.` : `${nm(dh.forId)} isn't in the field in the 1st, so there's nobody to DH for.`);
      if (end > 0) {
        out.notes.push(`The DH ends in inning ${end + 1}, when ${nm(dh.id)} takes the field. He keeps his batting spot.`);
        for (let i = end; i < gm.innings; i++) if (fields(posOf(gm, dh.id, i)) && fields(posOf(gm, dh.forId, i))) { out.problems.push(`${nm(dh.id)} and ${nm(dh.forId)} share a batting spot, so they can't both be in the field (inning ${i + 1}).`); break; }
      }
    }
    if (set) {
      const extra = nine.filter((id) => !start.includes(id) && !(dh && dh.id === id)), missing = start.filter((id) => !nine.includes(id) && !(dh && !own && dh.forId === id));
      if (extra.length) out.problems.push(`Batting but not in the field: ${list(extra)}`);
      if (missing.length) out.problems.push(`In the field but not batting: ${list(missing)}`);
      if (!dh && extra.length === 1 && missing.length === 1) out.suggest = { id: extra[0], forId: missing[0] };
      out.canMatch = !!(extra.length || missing.length || (dh && !own && nine.includes(dh.forId)) || (dh && !nine.includes(dh.id))) && end !== 0 && !(dh && !start.includes(dh.forId));
    }
    return out;
  }
  // put exactly the right nine in the order; kids already in it keep their spots
  function matchOrder(team, gm) {
    const ids = activeOrder(team, gm), dh = gm.dh && !ownDH(gm) ? gm.dh : null;
    const want = ids.filter((id) => (fields(posOf(gm, id, 0)) && !(dh && dh.forId === id)) || (dh && dh.id === id)).slice(0, LINEUP);
    const nine = ids.slice(0, LINEUP), coming = want.filter((id) => !nine.includes(id));
    const fixed = nine.map((id) => (want.includes(id) ? id : coming.shift())).filter(Boolean);
    return withOrder(team, gm, [...fixed, ...coming, ...ids.filter((id) => !want.includes(id))]);
  }
  // "LUKE G. - 22" → "LUKE G." so two Lukes stay apart; "RYDER - 13" → "RYDER"
  const firstName = (name) => { const m = String(name || "").match(/^\S+\s+[A-Z]\.(?=\s|$)/); return m ? m[0] : String(name || "").split(" ")[0]; };
  const nameOf = (team, pid) => ((team.roster.find((p) => p.id === pid) || {}).name) || "";

  const clonePlan = (plan) => {
    const out = {};
    Object.keys(plan || {}).forEach((k) => (out[k] = (plan[k] || []).slice()));
    return out;
  };

  /* ------------------------------------------------------------ */
  /*  The net: one kid per position, out kids on the bench          */
  /* ------------------------------------------------------------ */
  function enforceUniqueGame(team, gm) {
    const plan = clonePlan(gm.plan);
    const here = available(team, gm);
    for (let i = 0; i < gm.innings; i++) {
      const held = {};
      here.forEach((p) => {
        const pos = (plan[p.id] || [])[i];
        if (!pos || pos === BENCH) return;
        if (!held[pos]) { held[pos] = p.id; return; }
        const taken = (q) => here.some((x) => (plan[x.id] || [])[i] === q);
        const open = POSITIONS.filter((q) => !taken(q));
        if (!plan[p.id]) plan[p.id] = [];
        plan[p.id][i] = open.find((q) => canPlay(team, p.id, q)) || open[0] || BENCH;
      });
      team.roster.forEach((p) => {
        if (isOut(gm, p.id) && plan[p.id] && plan[p.id][i] && plan[p.id][i] !== BENCH) plan[p.id][i] = BENCH;
      });
    }
    return { ...gm, plan };
  }
  const enforceUnique = (team, games) => games.map((g) => enforceUniqueGame(team, g));

  /* ------------------------------------------------------------ */
  /*  Moves                                                        */
  /* ------------------------------------------------------------ */
  /* put pid at pos for inning inn (and later innings when carry); whoever held
     that spot in each inning takes the spot pid vacated there */
  function setPosIn(team, gm, pid, inn, pos, carry) {
    const plan = clonePlan(gm.plan);
    if (!plan[pid]) plan[pid] = [];
    const here = available(team, gm).map((p) => p.id);
    const last = carry ? gm.innings - 1 : inn;
    for (let i = inn; i <= last; i++) {
      const vacated = plan[pid][i];
      if (pos !== BENCH) {
        const holder = here.find((q) => q !== pid && (plan[q] || [])[i] === pos);
        if (holder) { if (!plan[holder]) plan[holder] = []; plan[holder][i] = vacated || BENCH; }
      }
      plan[pid][i] = pos;
    }
    return enforceUniqueGame(team, { ...gm, plan });
  }

  function copyInning(gm, from, to) {
    const plan = clonePlan(gm.plan);
    Object.keys(plan).forEach((k) => (plan[k][to] = plan[k][from]));
    return { ...gm, plan };
  }
  function copyForward(gm, from) {
    const plan = clonePlan(gm.plan);
    Object.keys(plan).forEach((k) => { for (let t = from + 1; t < gm.innings; t++) plan[k][t] = plan[k][from]; });
    return { ...gm, plan };
  }
  function addInningCopy(gm) {
    const i = gm.innings;
    const plan = clonePlan(gm.plan);
    Object.keys(plan).forEach((k) => (plan[k][i] = plan[k][i - 1]));
    return { ...gm, plan, innings: i + 1 };
  }
  function dropInning(gm) {
    if (gm.innings <= 1) return gm;
    const n = gm.innings - 1;
    const plan = clonePlan(gm.plan);
    Object.keys(plan).forEach((k) => (plan[k] = plan[k].slice(0, n)));
    return { ...gm, plan, innings: n, inning: Math.min(gm.inning, n - 1) };
  }

  /* ------------------------------------------------------------ */
  /*  Auto-fill: fair bench, depth-ordered field                   */
  /* ------------------------------------------------------------ */
  // a pitcher already set for the inning stays on the mound; everyone else is filled in around him
  /* fillByDepth teams: the nine that best follow the depth chart (lowest total of squared ranks), no bench sharing */
  function fillByDepth(team, gm, inn) {
    const list = available(team, gm).filter((p) => !(gm.dh && !ownDH(gm) && isDH(gm, p.id, inn))), plan = clonePlan(gm.plan);   // a DH stays out of the field
    if (gm.dh && !ownDH(gm) && !list.some((p) => p.id === gm.dh.id)) { if (!plan[gm.dh.id]) plan[gm.dh.id] = []; plan[gm.dh.id][inn] = BENCH; }
    const starts = gm.dh && inn === 0 ? gm.dh.forId : null;        // whoever has a DH is a starter
    const arm = list.find((p) => (plan[p.id] || [])[inn] === "P" && canPlay(team, p.id, "P"));
    const N = POSITIONS.length, full = 1 << N, OPEN = 1e6;
    let best = Array(full).fill(Infinity), pick = Array(full).fill(null);
    best[0] = 0;
    list.forEach((p) => {
      const nb = best.slice(), np = pick.slice();
      POSITIONS.forEach((pos, k) => {
        if (arm && (pos === "P") !== (p === arm)) return;
        if (!canPlay(team, p.id, pos)) return;
        const r = depthRank(team, p.id, pos), c = p === arm ? 0 : p.id === starts ? r - 500 : (r + 1) * (r + 1);
        for (let m = 0; m < full; m++) if (!(m & (1 << k)) && best[m] + c < nb[m | (1 << k)]) { nb[m | (1 << k)] = best[m] + c; np[m | (1 << k)] = { id: p.id, pos, prev: pick[m] }; }
      });
      best = nb; pick = np;
    });
    let top = 0, cost = Infinity;
    for (let m = 0; m < full; m++) { let gaps = 0; for (let k = 0; k < N; k++) if (!(m & (1 << k))) gaps++; if (best[m] + gaps * OPEN < cost) { cost = best[m] + gaps * OPEN; top = m; } }
    list.forEach((p) => { if (!plan[p.id]) plan[p.id] = []; plan[p.id][inn] = BENCH; });
    for (let x = pick[top]; x; x = x.prev) plan[x.id][inn] = x.pos;
    return { ...gm, plan };
  }
  function fillInning(team, gm, inn, seed) {
    if (TEAM.fillByDepth) return fillByDepth(team, gm, inn);
    const list = available(team, gm);
    const plan = clonePlan(gm.plan);
    const arm = list.find((p) => (plan[p.id] || [])[inn] === "P" && canPlay(team, p.id, "P"));
    const prior = {};
    list.forEach((p) => {
      prior[p.id] = (seed && seed[p.id]) || 0;
      for (let i = 0; i < inn; i++) if ((plan[p.id] || [])[i] === BENCH) prior[p.id] += 1;
    });
    const benchNeeded = Math.max(0, list.length - POSITIONS.length);
    const byBench = list.filter((p) => p !== arm).sort((a, b) => prior[b.id] - prior[a.id]);
    const sitters = byBench.slice(byBench.length - benchNeeded).map((p) => p.id);
    const fielders = list.filter((p) => !sitters.includes(p.id));

    const order = POSITIONS.filter((q) => !(arm && q === "P")).sort(
      (a, b) => fielders.filter((p) => canPlay(team, p.id, a)).length - fielders.filter((p) => canPlay(team, p.id, b)).length
    );
    const used = new Set(arm ? [arm.id] : []);
    order.forEach((pos) => {
      const timesHere = (p) => { let n = 0; for (let i = 0; i < inn; i++) if ((plan[p.id] || [])[i] === pos) n += 1; return n; };
      const pick = fielders
        .filter((p) => !used.has(p.id) && canPlay(team, p.id, pos))
        .sort((a, b) => timesHere(a) - timesHere(b) || depthRank(team, a.id, pos) - depthRank(team, b.id, pos))[0];
      if (pick) { used.add(pick.id); if (!plan[pick.id]) plan[pick.id] = []; plan[pick.id][inn] = pos; }
    });
    list.forEach((p) => { if (!used.has(p.id)) { if (!plan[p.id]) plan[p.id] = []; plan[p.id][inn] = BENCH; } });
    // a spot left open: shuffle a few kids over if that fills it
    let next = { ...gm, plan };
    const gaps = (g) => inningAudit(team, g, inn).empty;
    if (list.length >= POSITIONS.length) gaps(next).forEach((pos) => { const t = coverSpot(team, next, inn, pos, arm ? [arm.id] : []).gm; if (gaps(t).length < gaps(next).length) next = t; });
    return next;
  }
  function autoRotate(team, gm, seed) {
    const arms = pitchersOf(team, gm);
    let next = { ...gm, plan: {} };
    team.roster.forEach((p) => (next.plan[p.id] = []));
    arms.forEach((id, i) => { if (id) next.plan[id][i] = "P"; });
    for (let i = 0; i < gm.innings; i++) next = fillInning(team, next, i, seed);
    return enforceUniqueGame(team, next);
  }
  const addInning = (team, gm) => fillInning(team, { ...gm, innings: gm.innings + 1 }, gm.innings);

  /* ------------------------------------------------------------ */
  /*  Pitchers: the plan's P spots are the one pitching plan.      */
  /*  The Arms tab reads and writes them here.                     */
  /* ------------------------------------------------------------ */
  // who's at P each inning, null where it's open
  function pitchersOf(team, gm) {
    const here = available(team, gm);
    return [...Array(gm.innings).keys()].map((i) => { const p = here.find((x) => posOf(gm, x.id, i) === "P"); return p ? p.id : null; });
  }
  // the same thing as stints: { pid, inn: how many innings, at: first inning }
  function stintsOf(team, gm) {
    const out = []; let prev = null;
    pitchersOf(team, gm).forEach((pid, i) => { if (pid) { if (pid === prev) out[out.length - 1].inn++; else out.push({ pid, inn: 1, at: i }); } prev = pid; });
    return out;
  }
  /* put these pitchers in, inning by inning. The old pitcher takes the new one's spot when he can
     play it; otherwise the next guy up covers. Innings whose pitcher doesn't change are left alone. */
  function setPitchers(team, gm, list) {
    let next = { ...gm, plan: clonePlan(gm.plan) };
    const now = pitchersOf(team, gm), holes = (g, i) => inningAudit(team, g, i).empty.length;
    for (let i = 0; i < gm.innings; i++) {
      const want = list[i] && available(team, gm).some((p) => p.id === list[i]) ? list[i] : null, old = now[i];
      if (want === old) continue;
      const put = (g, id, pos) => { const plan = clonePlan(g.plan); if (!plan[id]) plan[id] = []; plan[id][i] = pos; return { ...g, plan }; };
      const blank = !available(team, gm).some((p) => p.id !== old && posOf(next, p.id, i));   // nobody else placed yet
      const from = want ? posOf(next, want, i) : "";
      const fielding = from && from !== BENCH;
      if (want && old && fielding && !canPlay(team, old, from)) {
        const plain = put(put(next, want, "P"), old, from);
        const covered = coverSpot(team, put(put(next, want, "P"), old, BENCH), i, from, [want]).gm;
        next = holes(covered, i) > holes(plain, i) ? plain : covered;
        continue;
      }
      if (old) next = put(next, old, want && fielding ? from : blank ? "" : BENCH);
      if (want) { next = put(next, want, "P"); if (!old && fielding) next = coverSpot(team, next, i, from, [want]).gm; }
    }
    return enforceUniqueGame(team, next);
  }

  /* ------------------------------------------------------------ */
  /*  Next guy up                                                  */
  /* ------------------------------------------------------------ */
  /* candidates for pos in inning inn, best first: on the bench beats in the
     field, then depth order. Each carries where he is now. */
  function candidates(team, gm, inn, pos) {
    return available(team, gm)
      .filter((p) => canPlay(team, p.id, pos))
      .map((p) => {
        const cur = posOf(gm, p.id, inn);
        if (gm.dh && !ownDH(gm) && isDH(gm, p.id, inn)) return { id: p.id, name: p.name, cur: "DH", free: false, dh: true, rank: depthRank(team, p.id, pos) };   // using him ends the DH, so he's the last resort
        return { id: p.id, name: p.name, cur, free: !cur || cur === BENCH, rank: depthRank(team, p.id, pos) };
      })
      .filter((c) => c.cur !== pos)
      .sort((a, b) => (a.dh ? 1 : 0) - (b.dh ? 1 : 0) || (a.free === b.free ? a.rank - b.rank : a.free ? -1 : 1));
  }
  function nextUp(team, gm, inn, pos) {
    return candidates(team, gm, inn, pos)[0] || null;
  }

  /* cover an open spot in inning inn with the next guy up. Prefers someone on
     the bench; otherwise pulls the top depth-chart man off his position and
     covers the hole he leaves the same way, a few links deep. Returns the new
     game and the chain of moves made, e.g. ["ZANDER P→C", "AUGUST BENCH→P"]. */
  function coverSpot(team, gm, inn, pos, exclude, depth) {
    exclude = exclude || [];
    depth = depth == null ? 3 : depth;
    const moves = [];
    if (depth <= 0) return { gm, moves };
    const list = candidates(team, gm, inn, pos).filter((c) => !exclude.includes(c.id));
    const c = list.find((x) => x.free) || list[0];
    if (!c) return { gm, moves };
    const plan = clonePlan(gm.plan);
    if (!plan[c.id]) plan[c.id] = [];
    const from = plan[c.id][inn];
    plan[c.id][inn] = pos;
    let next = { ...gm, plan };
    moves.push(`${c.name} ${from && from !== BENCH ? from : "bench"}→${pos}`);
    if (from && from !== BENCH) {
      const r = coverSpot(team, next, inn, from, [...exclude, c.id], depth - 1);
      next = r.gm; moves.push(...r.moves);
    }
    return { gm: next, moves };
  }

  /* ------------------------------------------------------------ */
  /*  Availability                                                 */
  /* ------------------------------------------------------------ */
  /* mark pid out (reason) or back in (null). Out: bench him and cover each
     spot he held with the next guy up for that position. */
  function setOutIn(team, gm, pid, reason) {
    const out = { ...(gm.out || {}) };
    if (reason) out[pid] = reason; else delete out[pid];
    if (!reason) return { ...gm, out };
    let next = { ...dropDH(gm, pid), out, plan: clonePlan(gm.plan) };   // no DH if either half of the pair is out
    for (let i = 0; i < gm.innings; i++) {
      const vacated = (next.plan[pid] || [])[i];
      if (next.plan[pid]) next.plan[pid][i] = BENCH;
      if (!vacated || vacated === BENCH) continue;
      next = coverSpot(team, next, i, vacated, [pid]).gm;
    }
    return enforceUniqueGame(team, next);
  }

  /* he showed up: clear the flag, sit him for innings already played, and
     work him in from inning fromInn on */
  function bringInTo(team, gm, pid, fromInn) {
    const out = { ...(gm.out || {}) };
    delete out[pid];
    let next = { ...gm, out, plan: clonePlan(gm.plan) };
    if (!next.battingOrder.includes(pid)) next.battingOrder = [...next.battingOrder, pid];
    if (!next.plan[pid]) next.plan[pid] = [];
    for (let i = 0; i < fromInn; i++) next.plan[pid][i] = next.plan[pid][i] || BENCH;
    for (let i = fromInn; i < next.innings; i++) next = fillInning(team, next, i);
    return enforceUniqueGame(team, next);
  }

  /* ------------------------------------------------------------ */
  /*  Reports                                                      */
  /* ------------------------------------------------------------ */
  function inningAudit(team, gm, inn) {
    const taken = {};
    const here = available(team, gm);
    here.forEach((p) => { const pos = posOf(gm, p.id, inn); if (pos && pos !== BENCH) (taken[pos] = taken[pos] || []).push(p); });
    const dupes = Object.entries(taken).filter(([, v]) => v.length > 1);
    const empty = POSITIONS.filter((p) => !taken[p]);
    const unset = here.filter((p) => !posOf(gm, p.id, inn));
    const illegal = [];
    Object.entries(taken).forEach(([pos, ps]) => ps.forEach((p) => { if (!canPlay(team, p.id, pos)) illegal.push(`${p.name} isn't on the ${pos} depth chart`); }));
    return { dupes, empty, unset, illegal, ok: !dupes.length && !empty.length && !unset.length && !illegal.length };
  }
  function gameStatus(team, gm) {
    let holes = 0, unset = 0;
    const here = available(team, gm);
    for (let i = 0; i < gm.innings; i++) {
      const taken = {};
      here.forEach((p) => { const pos = posOf(gm, p.id, i); if (pos && pos !== BENCH) taken[pos] = true; if (!pos) unset += 1; });
      holes += POSITIONS.filter((q) => !taken[q]).length;
    }
    return { holes, unset, ready: holes === 0 && unset === 0, playing: here.length };
  }
  function seasonBenchSeed(team, games, exceptId) {
    const seed = {};
    team.roster.forEach((p) => (seed[p.id] = 0));
    games.forEach((g) => {
      if (g.status !== "final" || g.id === exceptId) return;
      team.roster.forEach((p) => (seed[p.id] += benchIn(g, p.id)));
    });
    return seed;
  }

  const resultOf = (gm) => {
    if (gm.status !== "final" || gm.us == null || gm.them == null) return null;
    return gm.us > gm.them ? "W" : gm.us < gm.them ? "L" : "T";
  };
  function record(games) {
    const r = { w: 0, l: 0, t: 0, rf: 0, ra: 0 };
    games.forEach((g) => {
      const x = resultOf(g);
      if (!x) return;
      if (x === "W") r.w += 1; else if (x === "L") r.l += 1; else r.t += 1;
      r.rf += Number(g.us) || 0; r.ra += Number(g.them) || 0;
    });
    return r;
  }

  function moveInList(arr, from, to) {
    const a = arr.slice();
    if (from < 0 || from >= a.length || to < 0 || to >= a.length || from === to) return a;
    const [x] = a.splice(from, 1);
    a.splice(to, 0, x);
    return a;
  }

  function lineupText(team, gm) {
    const order = gm.battingOrder.filter((id) => !isOut(gm, id) && team.roster.some((p) => p.id === id));
    const L = [];
    L.push(`${team.name}${gm.opponent ? `${gm.home === false ? " @ " : " vs "}${gm.opponent}` : ""} — ${pretty(gm.date)}${gm.time ? " " + fmtTime(gm.time) : ""}`);
    if (gm.location) L.push(gm.location);
    L.push("", "BATTING");
    (LINEUP ? order.slice(0, LINEUP) : order).forEach((id, i) => L.push(`${i + 1}. ${nameOf(team, id)} — ${spotOf(gm, id, 0) || "—"}${gm.dh && !ownDH(gm) && gm.dh.id === id ? ` (for ${nameOf(team, gm.dh.forId)})` : gm.dh && ownDH(gm) && gm.dh.id === id ? "/DH" : ""}`));
    if (gm.dh && !ownDH(gm)) L.push(`Fields only: ${nameOf(team, gm.dh.forId)} — ${posOf(gm, gm.dh.forId, 0) || "—"}`);
    L.push("", "BY INNING");
    order.filter((id, k) => !LINEUP || k < LINEUP || [...Array(gm.innings).keys()].some((i) => { const q = posOf(gm, id, i); return q && q !== BENCH; })).forEach((id) => L.push(`${nameOf(team, id)}: ${[...Array(gm.innings).keys()].map((i) => spotOf(gm, id, i) || "—").join(" / ")}`));
    const out = Object.entries(gm.out || {}).map(([id, r]) => `${nameOf(team, id)} (${r})`);
    if (out.length) L.push("", `Out: ${out.join(", ")}`);
    return L.join("\n");
  }

  /* players in batting order, then anyone missing from it */
  function orderedRoster(team, gm) {
    const seen = new Set();
    const out = [];
    (gm.battingOrder || []).forEach((id) => { const p = team.roster.find((x) => x.id === id); if (p && !seen.has(id)) { seen.add(id); out.push(p); } });
    team.roster.forEach((p) => { if (!seen.has(p.id)) out.push(p); });
    return out;
  }

  /* ------------------------------------------------------------ */
  /*  GameChanger schedule (calendar feed, .ics)                    */
  /* ------------------------------------------------------------ */
  const TZ = "America/Chicago";
  const pad2 = (n) => String(n).padStart(2, "0");

  /* "20270306T150000Z" | "20270306T090000" | "20270306" -> {date, time} in TZ */
  function icsDate(value, params) {
    const v = String(value || "").trim();
    const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
    if (!m) return null;
    const [, y, mo, d, hh, mm, , z] = m;
    if (!hh || /VALUE=DATE(?!-)/i.test(params || "")) return { date: `${y}-${mo}-${d}`, time: null };
    if (!z) return { date: `${y}-${mo}-${d}`, time: `${hh}:${mm}` }; // already local (TZID or floating)
    const t = new Date(Date.UTC(+y, +mo - 1, +d, +hh, +mm));
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        .formatToParts(t).map((p) => [p.type, p.value])
    );
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
  }

  const icsText = (s) => String(s || "").replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").replace(/\s+/g, " ").trim();

  function parseICS(text) {
    const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
    const unfolded = [];
    lines.forEach((l) => { if (/^[ \t]/.test(l) && unfolded.length) unfolded[unfolded.length - 1] += l.slice(1); else unfolded.push(l); });
    const events = [];
    let cur = null;
    unfolded.forEach((line) => {
      if (/^BEGIN:VEVENT/i.test(line)) { cur = {}; return; }
      if (/^END:VEVENT/i.test(line)) { if (cur) events.push(cur); cur = null; return; }
      if (!cur) return;
      const i = line.indexOf(":"); if (i < 0) return;
      const head = line.slice(0, i), value = line.slice(i + 1);
      const [name, ...params] = head.split(";");
      const key = name.toUpperCase(), p = params.join(";");
      if (key === "UID") cur.uid = value.trim();
      else if (key === "SUMMARY") cur.summary = icsText(value);
      else if (key === "LOCATION") cur.location = icsText(value);
      else if (key === "STATUS") cur.status = value.trim().toUpperCase();
      else if (key === "DTSTART") { const d = icsDate(value, p); if (d) { cur.date = d.date; cur.time = d.time; } }
    });
    return events.filter((e) => e.date);
  }

  const NOT_GAME = /\b(practice|practices|meeting|pictures?|photos?|party|fundrais\w*|banquet|tryouts?|evaluations?|workouts?|cages?|clinics?|bp|batting practice|team\s+(dinner|bonding))\b/i;

  /* what is this calendar entry? {kind: game|other|skip, opponent, home} */
  function classifyEvent(ev, teamName) {
    const s = (ev.summary || "").trim();
    if (ev.status === "CANCELLED") return { kind: "skip", why: "cancelled" };
    if (NOT_GAME.test(s)) return { kind: "skip", why: "practice/other" };
    const ours = new RegExp(`\\b(${[...[teamName || ""].filter(Boolean).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), ...(TEAM.ours || [])].join("|")})\\b`, "i");
    const clean = (x) => (x || "").replace(ours, "").replace(/\((home|away)\)/i, "").replace(/^[\s\-–:|,]+|[\s\-–:|,]+$/g, "").trim();
    const m = s.match(/^(.*?)\s*(?:\b(vs\.?|v\.)|(@)|\b(at)\b)\s*(.*)$/i);
    if (m) {
      const left = m[1], sep = (m[2] || m[3] || m[4] || "").toLowerCase(), right = m[5];
      const away = sep === "@" || sep === "at";
      const leftOurs = !clean(left) || ours.test(left);
      if (leftOurs) return { kind: "game", opponent: clean(right), home: !away };
      if (ours.test(right)) return { kind: "game", opponent: clean(left), home: away };
      return { kind: "game", opponent: clean(right) || clean(left), home: !away };
    }
    if (/\b(game|scrimmage|tournament|tourney|playoff|championship)\b/i.test(s)) return { kind: "game", opponent: clean(s), home: null };
    return { kind: "other", opponent: clean(s), home: null };
  }

  /* compare the feed with the games already in the app */
  function planImport(team, games, events) {
    const rows = [];
    const seen = new Set();
    events.forEach((ev) => {
      const c = classifyEvent(ev, team && team.name);
      const match = games.find((g) => g.gcUid && g.gcUid === ev.uid)
        || games.find((g) => !g.gcUid && g.date === ev.date && c.opponent && (g.opponent || "").toLowerCase() === c.opponent.toLowerCase());
      if (match) seen.add(match.id);
      const incoming = { opponent: c.opponent || ev.summary || "", date: ev.date, time: ev.time || null, location: ev.location || "", home: c.home, gcUid: ev.uid || null };
      let action;
      if (c.kind === "skip") action = match && c.why === "cancelled" && match.status !== "final" ? "cancelled" : "skip";
      else if (!match) action = c.kind === "game" ? "add" : "maybe";
      else if (match.status === "final") action = "same";
      else {
        const changed = ["date", "time", "location", "opponent"].filter((k) => (match[k] || "") !== (incoming[k] || ""));
        action = changed.length ? "update" : "same";
        incoming.changed = changed;
      }
      rows.push({ key: ev.uid || `${ev.date}|${ev.summary}`, summary: ev.summary || "", why: c.why, action, matchId: match ? match.id : null, ...incoming });
    });
    const gone = games.filter((g) => g.gcUid && g.status !== "final" && !seen.has(g.id));
    rows.sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
    return { rows, gone };
  }

  /* ------------------------------------------------------------ */
  /*  GameChanger season stats (CSV export)                         */
  /* ------------------------------------------------------------ */
  function parseCSV(text) {
    const rows = []; let row = [], cell = "", q = false;
    const t = String(text || "").replace(/^\uFEFF/, "");
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (q) {
        if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === ",") { row.push(cell); cell = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && t[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += ch;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  /* the export's columns kept for display, in the order the stats screen shows them */
  const SHOW_COLS = ["GP", "PA", "AB", "H", "1B", "2B", "3B", "HR", "R", "RBI", "BB", "HBP", "SO", "K-L", "SB", "CS", "PIK",
    "AVG", "OBP", "SLG", "OPS", "QAB", "QAB%", "C%", "BB/K", "PS/PA", "2S+3%", "6+%", "BA/RISP", "LOB", "2OUTRBI", "XBH", "TB", "SAC", "ROE"];

  /* → {players: [{number, first, last, counts, show}], roeTracked, team} or {error} */
  const PITCH_COLS = ["GP","GS","IP","BF","#P","W","L","SV","H","R","ER","BB","SO","K-L","HBP","WP","BK","ERA","WHIP","BAA",
    "S%","FPS%","BB/INN","0BBINN","123INN","<13","P/IP","P/BF","K/BF","K/BB","LOO","1ST2OUT","SB","CS","PIK","LOB","FIP"];
  function parseGcStats(text) {
    const rows = parseCSV(text);
    const hi = rows.findIndex((r) => r.includes("PA") && r.includes("AB") && r.includes("First"));
    if (hi < 0) return { error: "That doesn't look like a GameChanger stats export (no PA / AB / First columns)." };
    const hdr = rows[hi];
    const sec = hi > 0 ? rows[hi - 1] : [];
    const pitch = sec.findIndex((x) => /pitching/i.test(x || ""));
    const end = pitch > 0 ? pitch : hdr.length;
    const col = {};
    hdr.slice(0, end).forEach((h, i) => { if (h && col[h] == null) col[h] = i; });
    // pitching block: from the "Pitching" label to the next section label
    const pcol = {};
    if (pitch > 0) {
      let pend = sec.findIndex((x, i) => i > pitch && x && x.trim());
      if (pend < 0) pend = hdr.length;
      for (let i = pitch; i < pend; i++) if (hdr[i] && pcol[hdr[i]] == null) pcol[hdr[i]] = i;
    }
    const need = ["PA", "BB", "SO", "1B", "2B", "3B", "HR"];
    const miss = need.filter((h) => col[h] == null);
    if (miss.length) return { error: `The export is missing ${miss.join(", ")}. Export the season batting stats.` };
    const n = (r, h) => { const v = parseFloat(String(r[col[h]] == null ? "" : r[col[h]]).replace(/[^0-9.\-]/g, "")); return isFinite(v) ? v : 0; };
    const players = [];
    let teamRoe = 0;
    for (let i = hi + 1; i < rows.length; i++) {
      const r = rows[i];
      const first = (r[col.First] || "").trim(), last = (r[col.Last] || "").trim(), num0 = (r[col.Number] || "").trim();
      if (/^totals$/i.test(num0) || /^glossary/i.test(num0)) break;
      if (!first && !last) continue;
      const counts = {
        pa: n(r, "PA"), bb: n(r, "BB") + n(r, "HBP"), k: n(r, "SO"),
        s1: n(r, "1B"), s2: n(r, "2B"), s3: n(r, "3B"), hr: n(r, "HR"), roe: n(r, "ROE"),
        sb: n(r, "SB"), cs: n(r, "CS") + n(r, "PIK"),
      };
      counts.onFirst = counts.s1 + counts.bb + counts.roe + n(r, "FC");
      teamRoe += counts.roe + n(r, "FC");
      const show = {};
      SHOW_COLS.forEach((h) => { if (col[h] != null && r[col[h]] !== "") show[h] = r[col[h]]; });
      let pitching = null;
      const ip = String(r[pcol.IP] == null ? "" : r[pcol.IP]).trim();
      if (pcol.IP != null && ip && parseFloat(ip) > 0 || (pcol.BF != null && parseFloat(r[pcol.BF]) > 0)) {
        pitching = {};
        PITCH_COLS.forEach((h) => { if (pcol[h] != null && r[pcol[h]] !== "") pitching[h] = r[pcol[h]]; });
      }
      if (counts.pa > 0 || pitching) players.push({ number: num0, first, last, counts, show, pitching, fc: n(r, "FC") });
    }
    if (!players.length) return { error: "No players with plate appearances in that file." };
    // Some scorers never use ROE and log every no-hit reach as FC: count those as reaching base
    if (TEAM.fcAsReach && !players.some((p) => p.counts.roe > 0)) players.forEach((p) => { p.counts.roe = n0(p.fc); });
    players.forEach((p) => delete p.fc);
    return { players, roeTracked: teamRoe > 0 };
  }


  /* ---------- season insights: records split by what happened ---------- */
  // games: [{ date, opp, home, us, them, starter }]
  function insights(games) {
    const fin = games.filter((g) => g.us != null && g.them != null);
    const rec = (list) => {
      const r = { w: 0, l: 0, t: 0, n: list.length, rf: 0, ra: 0 };
      list.forEach((g) => { r.rf += g.us; r.ra += g.them; if (g.us > g.them) r.w++; else if (g.us < g.them) r.l++; else r.t++; });
      return r;
    };
    const bucket = (key, ranges) => ranges.map(([lo, hi, label]) => ({ label, ...rec(fin.filter((g) => g[key] >= lo && g[key] <= hi)) })).filter((x) => x.n);
    const out = { all: rec(fin), groups: [] };
    if (!fin.length) return out;
    out.groups.push({ title: "When we score", rows: bucket("us", [[0, 4, "0–4 runs"], [5, 7, "5–7 runs"], [8, 10, "8–10 runs"], [11, 99, "11+ runs"]]) });
    out.groups.push({ title: "When they score", rows: bucket("them", [[0, 3, "0–3 runs"], [4, 6, "4–6 runs"], [7, 9, "7–9 runs"], [10, 99, "10+ runs"]]) });
    const margin = (g) => Math.abs(g.us - g.them);
    out.groups.push({ title: "Game type", rows: [
      { label: "One-run games", ...rec(fin.filter((g) => margin(g) === 1)) },
      { label: "Decided by 2–4", ...rec(fin.filter((g) => margin(g) >= 2 && margin(g) <= 4)) },
      { label: "Decided by 5+", ...rec(fin.filter((g) => margin(g) >= 5)) },
      { label: "Home (vs.)", ...rec(fin.filter((g) => g.home === true)) },
      { label: "Away (@)", ...rec(fin.filter((g) => g.home === false)) },
    ].filter((x) => x.n) });
    const months = {};
    fin.forEach((g) => { const m = String(g.date || "").slice(0, 7); if (m) (months[m] = months[m] || []).push(g); });
    const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    out.groups.push({ title: "By month", rows: Object.keys(months).sort().map((m) => ({ label: MON[Number(m.slice(5, 7)) - 1], ...rec(months[m]) })) });
    const st = {};
    fin.forEach((g) => { if (g.starter) (st[g.starter] = st[g.starter] || []).push(g); });
    const srows = Object.keys(st).map((id) => ({ id, ...rec(st[id]) })).sort((a, b) => b.n - a.n || (b.w / b.n) - (a.w / a.n));
    out.starters = srows;
    out.noStarter = fin.filter((g) => !g.starter).length;
    // every pitcher who threw in a game: record in those games, plus his own line across them
    const ap = {};
    fin.forEach((g) => (g.pitchers || []).forEach((pl) => {
      const a = (ap[pl.id] = ap[pl.id] || { id: pl.id, games: [], outs: 0, r: 0, er: 0, erKnown: true, starts: 0 });
      a.games.push(g);
      const [w, f] = String(pl.ip == null ? "" : pl.ip).split(".");
      a.outs += (Number(w) || 0) * 3 + (Number(f) || 0);
      a.r += Number(pl.r) || 0;
      if (pl.er == null) a.erKnown = false; else a.er += Number(pl.er) || 0;
      if (g.starter === pl.id) a.starts++;
    }));
    out.appearances = Object.values(ap).map((a) => {
      const ip = a.outs / 3;
      return { id: a.id, ...rec(a.games), starts: a.starts, ip: `${Math.floor(a.outs / 3)}.${a.outs % 3}`,
        era: a.erKnown && ip ? (a.er * PER / ip) : null, ra6: ip ? (a.r * PER / ip) : null };
    }).sort((x, y) => y.n - x.n || (y.w / y.n) - (x.w / x.n));
    return out;
  }
  // a game from this app → insights shape; the starter is whoever plays P in the 1st inning
  function gameForInsights(g) {
    if (g.pitchers && g.pitchers.length) {   // from an imported box score: the real lines
      return { date: g.date, opp: g.opponent, home: g.home == null ? null : !!g.home, us: g.us, them: g.them, starter: g.starter || g.pitchers[0].id, pitchers: g.pitchers, ...(g.box ? { box: g.box } : {}) };
    }
    const plan = g.plan || {};
    const starter = Object.keys(plan).find((id) => (plan[id] || [])[0] === "P") || g.starter || null;
    // innings at P from the plan; runs aren't tracked per pitcher here
    const pitchers = Object.keys(plan).map((id) => ({ id, ip: `${(plan[id] || []).filter((x) => x === "P").length}.0`, r: null, er: null }))
      .filter((x) => x.ip !== "0.0").sort((a, b) => (a.id === starter ? -1 : b.id === starter ? 1 : 0));
    return { date: g.date, opp: g.opponent, home: g.home == null ? null : !!g.home, us: g.us, them: g.them, starter, pitchers };
  }


  /* ---------- seasons, game types, and all-seasons stat totals ---------- */
  // Aug–Dec = Fall, Jan–Jul = Spring
  function seasonOf(dateISO) {
    const y = Number(String(dateISO || "").slice(0, 4)), m = Number(String(dateISO || "").slice(5, 7));
    if (!y || !m) return "";
    if (TEAM.springOnly) return `Spring ${m >= 8 ? y + 1 : y}`;   // fall ball counts toward the spring ahead
    return `${m >= 8 ? "Fall" : "Spring"} ${y}`;
  }
  const seasonSortKey = (label) => { const m = String(label).match(/(spring|summer|fall|winter)\s+(\d{4})/i); if (!m) return label; return m[2] + ({ winter: 0, spring: 1, summer: 2, fall: 3 })[m[1].toLowerCase()]; };
  function kindOf(g) { if (OWN_KINDS) return kindLabel(g.kind) ? g.kind : null; return g.kind || (LEAGUE_LIMIT != null && g.runLimit === null ? "tournament" : "league"); }

  // every game we know a result for: this app's final games plus imported seasons' results
  function allResults(games, stats) {
    const out = [];
    (games || []).forEach((g) => {
      if (g.status !== "final" || g.us == null || g.them == null) return;
      out.push({ ...gameForInsights(g), season: seasonOf(g.date), kind: kindOf(g), src: "app", ref: g.id });
    });
    ((stats && stats.seasons) || []).forEach((se) => (se.games || []).forEach((g, i) => {
      out.push({ ...g, season: se.label || seasonOf(g.date), kind: OWN_KINDS ? kindOf(g) : g.kind || "league", src: "hist", ref: se.id, idx: i });
    }));
    if (TEAM.noRecord) out.forEach((g) => { if (TEAM.noRecord.includes(g.kind)) g.exhibition = true; });
    return out.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }
  // the games that count in the record. Looking at scrimmages alone still shows how they went.
  const counted = (list, kind) => (kind && (TEAM.noRecord || []).includes(kind) ? list : list.filter((g) => !g.exhibition));
  function seasonLabels(games, stats) {
    const set = new Set();
    allResults(games, stats).forEach((g) => g.season && set.add(g.season));
    (games || []).forEach((g) => { const s = seasonOf(g.date); if (s) set.add(s); });
    ((stats && stats.seasons) || []).forEach((se) => se.label && set.add(se.label));
    // always offer the season we're in and the next one, so a new season has a chip before its first game
    const today = new Date().toISOString().slice(0, 10), cur = seasonOf(today);
    set.add(cur);
    const y = Number(today.slice(0, 4));
    if (!TEAM.springOnly) set.add(/^Fall/.test(cur) ? `Spring ${y + 1}` : `Fall ${y}`);
    return [...set].sort((a, b) => String(seasonSortKey(a)).localeCompare(String(seasonSortKey(b))));
  }

  const n0 = (v) => { const x = parseFloat(String(v == null ? "" : v).replace(/[^0-9.\-]/g, "")); return isFinite(x) ? x : 0; };
  const f3 = (x) => (isFinite(x) ? (x >= 1 ? x.toFixed(3) : x.toFixed(3).replace(/^0/, "")) : "-");
  const f2 = (x) => (isFinite(x) ? x.toFixed(2) : "-");
  const BAT_SUM = ["GP","PA","AB","H","1B","2B","3B","HR","R","RBI","BB","HBP","SO","K-L","SB","CS","PIK","QAB","LOB","2OUTRBI","XBH","TB","SAC","ROE"];
  // add up hitting lines from several seasons; rates are recomputed from the totals
  function sumBatting(rows) {
    rows = rows.filter(Boolean);
    if (!rows.length) return null;
    if (rows.length === 1) return rows[0];
    const t = {};
    BAT_SUM.forEach((k) => { t[k] = rows.reduce((a, r) => a + n0(r[k]), 0); });
    const pa = t.PA, ab = t.AB;
    const wavg = (k) => { const w = rows.reduce((a, r) => a + n0(r.PA), 0); return w ? rows.reduce((a, r) => a + n0(r[k]) * n0(r.PA), 0) / w : NaN; };
    const out = {};
    BAT_SUM.forEach((k) => { out[k] = String(t[k]); });
    const obp = (t.H + t.BB + t.HBP) / (ab + t.BB + t.HBP), slg = t.TB / ab;
    Object.assign(out, {
      AVG: f3(t.H / ab), OBP: f3(obp), SLG: f3(slg), OPS: f3(obp + slg),
      "QAB%": f2(t.QAB / pa * 100), "C%": f2((ab - t.SO) / ab * 100), "BB/K": f3(t.BB / t.SO),
      "PS/PA": f3(wavg("PS/PA")), "2S+3%": f2(wavg("2S+3%")), "6+%": f2(wavg("6+%")),
    });
    return out;
  }
  /* hitting and pitching lines added up from box scores, in the same shape as a GameChanger export, so a stats table
     can show any group of games. A season export only comes as one total. */
  function boxBatting(games, id) {
    const t = {}; let gp = 0;
    games.forEach((g) => ((g.box && g.box.batting) || []).filter((b) => b.id === id).forEach((b) => { gp++; ["ab", "r", "h", "rbi", "bb", "so", "d2", "d3", "hr", "sb", "hbp", "sac", "sf"].forEach((k) => { t[k] = (t[k] || 0) + (b[k] || 0); }); }));
    if (!gp) return null;
    const pa = t.ab + t.bb + t.hbp + t.sac + t.sf, xbh = t.d2 + t.d3 + t.hr, tb = t.h + t.d2 + 2 * t.d3 + 3 * t.hr;
    const obp = (t.h + t.bb + t.hbp) / (t.ab + t.bb + t.hbp + t.sf), slg = tb / t.ab;
    const o = { GP: gp, PA: pa, AB: t.ab, H: t.h, "1B": t.h - xbh, "2B": t.d2, "3B": t.d3, HR: t.hr, R: t.r, RBI: t.rbi, BB: t.bb, HBP: t.hbp, SO: t.so, SB: t.sb, XBH: xbh, TB: tb, SAC: t.sac };
    Object.keys(o).forEach((k) => { o[k] = String(o[k]); });
    return { ...o, AVG: f3(t.h / t.ab), OBP: f3(obp), SLG: f3(slg), OPS: f3(obp + slg), "C%": f2((t.ab - t.so) / t.ab * 100), "BB/K": f3(t.bb / t.so) };
  }
  function boxPitching(games, id) {
    const t = { o: 0 }; let gp = 0, gs = 0;
    games.forEach((g) => (g.pitchers || []).forEach((p, i) => { if (p.id !== id || p.r == null) return; gp++; if (i === 0) gs++; t.o += ipToOuts(p.ip); ["h", "r", "er", "bb", "so", "pitches", "strikes"].forEach((k) => { t[k] = (t[k] || 0) + (p[k] || 0); }); }));
    if (!gp) return null;
    const ip = t.o / 3, o = { GP: gp, GS: gs, IP: outsToIp(t.o), H: t.h, R: t.r, ER: t.er, BB: t.bb, SO: t.so, "#P": t.pitches };
    Object.keys(o).forEach((k) => { o[k] = String(o[k]); });
    return { ...o, ERA: f3(t.er * PER / ip), WHIP: f3((t.bb + t.h) / ip), "S%": f2(t.strikes / t.pitches * 100), "BB/INN": f3(t.bb / ip), "P/IP": (t.pitches / ip).toFixed(1) };
  }
  const ipToOuts = (ip) => { const [w, f] = String(ip || "0").split("."); return n0(w) * 3 + n0(f); };
  const outsToIp = (o) => `${Math.floor(o / 3)}.${o % 3}`;
  const PIT_SUM = ["GP","GS","BF","#P","W","L","SV","H","R","ER","BB","SO","K-L","HBP","WP","BK","0BBINN","123INN","<13","LOO","1ST2OUT","SB","CS","PIK","LOB"];
  function sumPitching(rows) {
    rows = rows.filter(Boolean);
    if (!rows.length) return null;
    if (rows.length === 1) return rows[0];
    const t = {};
    PIT_SUM.forEach((k) => { t[k] = rows.reduce((a, r) => a + n0(r[k]), 0); });
    const outs = rows.reduce((a, r) => a + ipToOuts(r.IP), 0), ip = outs / 3;
    const wavg = (k, w) => { const W = rows.reduce((a, r) => a + n0(r[w]), 0); return W ? rows.reduce((a, r) => a + n0(r[k]) * n0(r[w]), 0) / W : NaN; };
    const out = {};
    PIT_SUM.forEach((k) => { out[k] = String(t[k]); });
    Object.assign(out, {
      IP: outsToIp(outs), ERA: f2(t.ER * PER / ip), WHIP: f3(ip ? (t.H + t.BB) / ip : NaN),
      BAA: f3(t.H / (t.BF - t.BB - t.HBP)), "S%": f2(wavg("S%", "#P")), "FPS%": f2(wavg("FPS%", "BF")),
      "BB/INN": f3(t.BB / ip), "P/IP": (t["#P"] / ip).toFixed(1), "P/BF": f3(t["#P"] / t.BF),
      "K/BF": f3(t.SO / t.BF), "K/BB": f3(t.SO / t.BB),
    });
    return out;
  }


  /* ---------- GameChanger box score (PDF) ---------- */
  // words: [{ t, x0, x1, y }] with y growing down the page. Returns teams, score, date and both pitching tables.
  function parseBoxScore(words) {
    const lines = [];
    // GameChanger PDFs carry stray single lowercase letters drawn over names; drop them
    words = words.filter((w) => w.t && w.t.trim() && !/^[a-z]$/.test(w.t.trim()));
    // the page footer isn't part of the last note above it
    const foot = new Set(words.filter((w) => w.t === "Scorekeeping.").map((w) => Math.round(w.y)));
    words = words.filter((w) => !(/^(Scorekeeping\.|Stats\.|Live|Game|Updates\.)$/.test(w.t) && foot.has(Math.round(w.y))));
    [...words].sort((a, b) => a.y - b.y || a.x0 - b.x0).forEach((w) => {
      const L = lines.find((l) => Math.abs(l.y - w.y) < 3);
      if (L) L.w.push(w); else lines.push({ y: w.y, w: [w] });
    });
    // a long team name can run into its first column header ("Ellis 9UAB", "9u-GRIP"): split it off
    lines.forEach((l) => {
      const has = (t) => l.w.some((w) => w.t === t);
      if (!has("H") || !has("R") || !has("BB") || !has("SO")) return;
      l.w = l.w.flatMap((w) => {
        const m = w.t.match(/^(.+)(IP|AB)$/);
        if (!m) return [w];
        const cut = w.x1 - (w.x1 - w.x0) * 2 / w.t.length;
        return [{ ...w, t: m[1], x1: cut }, { ...w, t: m[2], x0: cut }];
      });
    });
    lines.forEach((l) => l.w.sort((a, b) => a.x0 - b.x0));
    const text = (ws) => ws.map((w) => w.t).join(" ").replace(/\s+/g, " ").trim();
    const whole = (n) => n.replace(/\s*(…|\.\.\.)\s*/g, " ").trim();   // "C Cornst …": the dots only mean the name was cut short
    let title = null, date = null, dateY = null;
    for (const l of lines) {
      const t = text(l.w);
      if (!date) {
        const m = t.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{4})/i);
        if (m) { const mo = ["january","february","march","april","may","june","july","august","september","october","november","december"].indexOf(m[1].toLowerCase()) + 1; date = `${m[3]}-${String(mo).padStart(2, "0")}-${String(m[2]).padStart(2, "0")}`; dateY = l.y; }
      }
    }
    // title: "Away N - M Home" at the top; long team names wrap onto extra lines, so split the words by the score's position
    const top = lines.filter((l) => dateY == null ? l.y < (lines[0].y + 40) : l.y < dateY);
    for (const l of top) {
      for (let i = 0; i + 2 < l.w.length && !title; i++) {
        if (/^\d+$/.test(l.w[i].t) && l.w[i + 1].t === "-" && /^\d+$/.test(l.w[i + 2].t)) {
          const x0 = l.w[i].x0, x1 = l.w[i + 2].x1;
          const all = top.flatMap((q) => q.w).filter((w) => w !== l.w[i] && w !== l.w[i + 1] && w !== l.w[i + 2]);
          const away = text(all.filter((w) => w.x1 <= x0 + 1)), home = text(all.filter((w) => w.x0 >= x1 - 1));
          if (away && home) title = { away, awayScore: +l.w[i].t, homeScore: +l.w[i + 2].t, home };
        }
      }
    }
    if (!title) return { error: "Couldn't find the score line. Is this a GameChanger box score PDF?" };
    const pi = lines.findIndex((l) => /^PITCHING\b/i.test(text(l.w)));
    if (pi < 0) return { error: "Couldn't find the pitching table in that PDF." };
    // header: "<Team A> IP H R ER BB SO HR <Team B> IP H R ER BB SO HR" — split after the first HR
    const hl = lines.slice(pi + 1, pi + 5).find((l) => l.w.filter((w) => w.t === "IP").length >= 2);
    if (!hl) return { error: "Couldn't find the pitching table header in that PDF." };
    const hdr = hl.w, hIdx = lines.indexOf(hl);
    const hr = hdr.findIndex((w) => w.t === "HR");
    if (hr < 0 || !hdr[hr + 1]) return { error: "The pitching table didn't look the way I expected." };
    const split = (hdr[hr].x1 + hdr[hr + 1].x0) / 2;
    const leftName = text(hdr.slice(0, hdr.findIndex((w) => w.t === "IP")));
    const rightName = text(hdr.slice(hr + 1, hdr.findIndex((w, i) => i > hr && w.t === "IP")));
    const row = /^(.*?)\s*(?:#\s?(\d+))?\s+(\d+\.\d)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/;
    const sides = { left: { name: leftName, pitchers: [] }, right: { name: rightName, pitchers: [] } };
    const done = { left: false, right: false };
    for (let i = hIdx + 1; i < lines.length; i++) {
      const all = text(lines[i].w);
      if (/^P-S\b|^BATTING\b/i.test(all)) break;
      ["left", "right"].forEach((side) => {
        if (done[side]) return;
        const t = text(lines[i].w.filter((w) => (side === "left" ? w.x0 < split : w.x0 >= split)));
        if (!t) return;
        if (/^Totals\b/i.test(t)) { done[side] = true; return; }
        const m = t.match(row);
        if (m) sides[side].pitchers.push({ name: whole(m[1]), num: m[2] || null, ip: m[3], h: +m[4], r: +m[5], er: +m[6], bb: +m[7], so: +m[8] });
      });
    }
    // ---- batting ----
    const bi = lines.findIndex((l) => /^BATTING\b/i.test(text(l.w)));
    if (bi >= 0) {
      const bl = lines.slice(bi + 1, bi + 5).find((l) => l.w.filter((w) => w.t === "AB").length >= 2);
      if (bl) {
        const so = bl.w.findIndex((w) => w.t === "SO");
        const bsplit = so >= 0 && bl.w[so + 1] ? (bl.w[so].x1 + bl.w[so + 1].x0) / 2 : split;
        const brow = /^(.*?)\s*(?:#\s?(\d+)\s*)?(?:\(([^)]*?)\)?)?\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/;
        const st = { left: 0, right: 0 };   // 0 rows, 1 extras
        sides.left.batting = []; sides.right.batting = []; sides.left.extras = ""; sides.right.extras = "";
        for (let i = lines.indexOf(bl) + 1; i < lines.length; i++) {
          if (/^PITCHING\b/i.test(text(lines[i].w))) break;
          ["left", "right"].forEach((side) => {
            const t = text(lines[i].w.filter((w) => (side === "left" ? w.x0 < bsplit : w.x0 >= bsplit)));
            if (!t) return;
            if (st[side] === 0) {
              const x0 = lines[i].w.filter((w) => (side === "left" ? w.x0 < bsplit : w.x0 >= bsplit))[0].x0;
              if (/^Totals\b/i.test(t)) { st[side] = 1; return; }
              const m = t.match(brow);
              const cr = m && /^CR:\s*/.test(m[1]);   // courtesy runner
              if (m) sides[side].batting.push({ name: whole(m[1].replace(/^CR:\s*/, "")), num: m[2] || null, x0, pos: cr ? "CR" : (m[3] || "").trim(), ab: +m[4], r: +m[5], h: +m[6], rbi: +m[7], bb: +m[8], so: +m[9] });
            } else sides[side].extras += (sides[side].extras ? " " : "") + t;
          });
        }
      }
    }
    // substitutes are printed slightly indented under the player they came in for
    ["left", "right"].forEach((side) => {
      const B = sides[side].batting || [], edge = Math.min(...B.map((b) => b.x0));
      B.forEach((b) => { if (b.x0 - edge > 2 && b.pos !== "CR") b.sub = 1; delete b.x0; });
    });
    // ---- pitch counts (P-S: Name pitches-strikes, BF: Name n) ----
    // each side's notes start under its own Totals row, and may open with the winning or losing pitcher
    const pe = { left: "", right: "" }, tot = { left: false, right: false };
    for (let i = hIdx + 1; i < lines.length; i++) {
      ["left", "right"].forEach((side) => {
        const t = text(lines[i].w.filter((w) => (side === "left" ? w.x0 < split : w.x0 >= split)));
        if (!t) return;
        if (!tot[side] && /^Totals\b/i.test(t)) { tot[side] = true; return; }
        if (tot[side] || /^(?:[WLS]|SV):\s|^P-S\b/.test(t)) { tot[side] = true; pe[side] += " " + t; }
      });
    }
    ["left", "right"].forEach((side) => {
      const ex = parseExtras(pe[side]);
      sides[side].errors = (ex.E || []).filter((x) => x.name).map((x) => ({ name: x.name, n: +x.v || 1 }));
      sides[side].pitchers.forEach((p) => {
        const k = findExtra(ex["P-S"], p.name);
        if (k) { const m = String(k.v).match(/(\d+)-(\d+)/); if (m) { p.pitches = +m[1]; p.strikes = +m[2]; } }
        const b = findExtra(ex.BF, p.name);
        if (b) p.bf = +b.v || null;
      });
    });
    // ---- line score: header "1 2 3 ... R H E", then away row, home row ----
    let linescore = null;
    const lh = lines.findIndex((l, i) => i < (bi < 0 ? lines.length : bi) && /(^|\s)R H E$/.test(text(l.w)) && /^1\b/.test(text(l.w)));
    if (lh >= 0) {
      const rowOf = (l) => { const t = text(l.w).split(" "); const nums = t.slice(1); if (nums.length < 4) return null; return { abbr: t[0], inn: nums.slice(0, -3), r: +nums[nums.length - 3], h: +nums[nums.length - 2], e: +nums[nums.length - 1] }; };
      const a1 = lines[lh + 1] && rowOf(lines[lh + 1]), h1 = lines[lh + 2] && rowOf(lines[lh + 2]);
      if (a1 && h1) linescore = { away: a1, home: h1 };
    }
    return { ...title, date, sides, linescore };
  }
  // "2B: Z Araujo, A Burr, TB: E Wild 2, Z Araujo 5, SB: ..." → { "2B": [{ name, v }], ... }
  function parseExtras(t) {
    const out = {};
    const re = /(?:^|,\s*|\s)([A-Z0-9][A-Z0-9/%+-]{0,6}):\s*/g;
    const marks = [];
    let m;
    while ((m = re.exec(t))) marks.push({ key: m[1], at: m.index, from: re.lastIndex });
    marks.forEach((mk, i) => {
      const body = t.slice(mk.from, i + 1 < marks.length ? marks[i + 1].at : t.length).trim().replace(/,\s*$/, "");
      if (/^(LOB)$/.test(mk.key)) { out[mk.key] = [{ name: "", v: body }]; return; }
      out[mk.key] = body.split(/\s*,\s*/).filter(Boolean).map((x) => { const q = x.match(/^(.*?)(?:\s+(\d+(?:-\d+)?))?$/); return { name: q[1].trim(), v: q[2] || "1" }; });
    });
    return out;
  }
  // box score names get truncated ("D Andri" / "D Andriani"): match on initial + the shorter last name as a prefix
  function sameName(a, b) {
    const pa = String(a).trim().split(/\s+/), pb = String(b).trim().split(/\s+/);
    if (!pa[0] || !pb[0]) return false;
    if (pa.length < 2 || pb.length < 2) return pa.join(" ").toLowerCase() === pb.join(" ").toLowerCase();
    const [f1, l1] = [pa[0].toLowerCase(), pa.slice(1).join(" ").toLowerCase()], [f2, l2] = [pb[0].toLowerCase(), pb.slice(1).join(" ").toLowerCase()];
    return f1 === f2 && (l1.startsWith(l2) || l2.startsWith(l1));
  }
  function findExtra(list, name) { return (list || []).find((x) => sameName(x.name, name)); }
  // our hitters' lines for one game, with extra-base hits, steals and HBP folded in
  function battingLines(side) {
    const ex = parseExtras(side.extras || "");
    const n = (k, nm) => { const x = findExtra(ex[k], nm); return x ? (+x.v || 1) : 0; };
    return (side.batting || []).map((b) => ({ ...b, d2: n("2B", b.name), d3: n("3B", b.name), hr: n("HR", b.name), sb: n("SB", b.name), cs: n("CS", b.name), hbp: n("HBP", b.name), tb: n("TB", b.name), ...(TEAM.statsByType ? { sac: n("SAC", b.name), sf: n("SF", b.name) } : {}) }));
  }

  // pdf.js gives text runs ({ str, x, w, y }); split them into words with x spread by character count
  function splitRuns(runs) {
    const out = [];
    runs.forEach((r) => {
      const str = String(r.str || "");
      if (!str.trim()) return;
      const per = str.length ? r.w / str.length : 0;
      let i = 0;
      str.split(/(\s+)/).forEach((part) => {
        if (part && !/^\s+$/.test(part)) out.push({ t: part, x0: r.x + i * per, x1: r.x + (i + part.length) * per, y: r.y });
        i += part.length;
      });
    });
    return out;
  }
  // which side is us, and the result from our point of view
  function boxForUs(box, teamName) {
    const key = String(teamName || TEAM_NAME).split(/\s+/)[0].toLowerCase();
    const isUs = (n) => String(n || "").toLowerCase().includes(key);
    const weHome = isUs(box.home) && !isUs(box.away);
    const side = isUs(box.sides.left.name) ? "left" : isUs(box.sides.right.name) ? "right" : (weHome ? "right" : "left");
    return {
      date: box.date, home: weHome, opponent: weHome ? box.away : box.home,
      us: weHome ? box.homeScore : box.awayScore, them: weHome ? box.awayScore : box.homeScore,
      pitchers: box.sides[side].pitchers,
      errors: box.sides[side].errors || [],
      batting: battingLines(box.sides[side]),
      linescore: box.linescore, weHome,
    };
  }
  // who made the errors, as roster ids. The notes carry no numbers, so look for the name in the same box score first.
  function errorIds(roster, show, u) {
    const seen = [...(u.batting || []), ...(u.pitchers || [])];
    return (u.errors || []).map((e) => { const b = seen.find((x) => x.num && sameName(x.name, e.name)); return { id: b ? matchPitcher(roster, show, b) : matchPitcher(roster, show, { name: e.name }), n: e.n }; }).filter((e) => !String(e.id).startsWith("guest:"));
  }
  // "Ryder Pier" / "R Pier" → "RP"
  function initials(name) {
    const w = String(name || "").toUpperCase().replace(/[^A-Z\s]/g, "").trim().split(/\s+/).filter(Boolean);
    return w.length ? w[0][0] + (w.length > 1 ? w[w.length - 1][0] : "") : "";
  }
  // With a jersey number: number + first initial. Without one (this team's PDFs):
  // both initials, from the stats import; failing that, a first initial only one kid has.
  // Anyone else is a guest.
  function matchPitcher(roster, show, p) {
    const numOf = (pl) => { const m = String(pl.name).match(/(\d+)\s*$/); return (show && show[pl.id] && show[pl.id].Number) || (m ? m[1] : null); };
    const ini = initials(p.name), first = (pl) => String(pl.name).trim()[0].toUpperCase();
    const iniOf = (pl) => (show && show[pl.id] && show[pl.id].Ini) || "";
    const guest = `guest:${ini.length > 1 ? ini.split("").join(". ") + "." : p.name}`;
    let hits;
    if (p.num) hits = roster.filter((pl) => String(numOf(pl)) === String(p.num) && (!ini || first(pl) === ini[0]));
    else {
      hits = roster.filter((pl) => iniOf(pl) && iniOf(pl) === ini);
      if (!hits.length) hits = roster.filter((pl) => !iniOf(pl) && first(pl) === ini[0]);
    }
    if (hits.length > 1 && !p.num) {             // two kids share initials: the last name settles it when we have it
      const full = (pl) => (show && show[pl.id] && show[pl.id].Name) || "", brief = (x) => x.trim().replace(/^(\S)\S*/, "$1");
      hits = hits.filter((pl) => full(pl) && sameName(brief(full(pl)), brief(String(p.name))));
    }
    return hits.length === 1 ? hits[0].id : guest;
  }

  /* pair export rows with roster players: first name (either way round, so
     ALEX matches Alexander), jersey number breaks ties */
  function matchStatsToRoster(roster, rows) {
    const norm = (x) => String(x || "").toUpperCase().replace(/[^A-Z]/g, "");
    const firstOf = (name) => norm(String(name).split(/[\s\-–#]+/)[0]);
    const numOf = (name) => { const m = String(name).match(/(\d+)\s*$/); return m ? m[1] : null; };
    const taken = new Set();
    return rows.map((row) => {
      const f = norm(row.first);
      const cands = roster.filter((p) => {
        if (taken.has(p.id)) return false;
        const pf = firstOf(p.name);
        return pf && f && (pf === f || (pf.length >= 3 && f.startsWith(pf)) || (f.length >= 3 && pf.startsWith(f)));
      });
      let pick = cands.length === 1 ? cands[0] : cands.find((p) => numOf(p.name) === String(row.number)) || null;
      if (!pick && cands.length > 1) pick = cands.find((p) => { const m = String(p.name).match(/^\S+\s+([A-Z])\./); return m && m[1] === norm(row.last)[0]; }) || null;
      if (!pick && cands.length > 1) pick = cands.find((p) => firstOf(p.name) === f) || null;
      if (pick) taken.add(pick.id);
      return { row, playerId: pick ? pick.id : null };
    });
  }

  const fmtTime = (t) => {
    if (!t) return "";
    const [h, m] = t.split(":").map(Number);
    return `${((h + 11) % 12) + 1}:${pad2(m)}${h < 12 ? "a" : "p"}`;
  };

  const api = {
    boxBatting, boxPitching, errorIds, DH_ON: !!TEAM.dh, ownDH, dhEnds, isDH, spotOf, dropDH, setDH, lineupCheck, matchOrder, counted, KINDS, OWN_KINDS, kindLabel, kindFromTitle, INNINGS, PER, LINEUP, firstName, BENCH, INFIELD, OUTFIELD, POSITIONS, OUT_REASONS, DEFAULT_NAMES,
    uid, todayISO, addDays, pretty, posKind,
    makeGame, makeTeam, defaultDepth, normalizeTeam, normalizeGame,
    canPlay, depthRank, isOut, available, posOf, benchIn, nameOf,
    enforceUnique, enforceUniqueGame, setPosIn, copyInning, copyForward, addInningCopy, dropInning,
    fillInning, autoRotate, pitchersOf, stintsOf, setPitchers, addInning, candidates, nextUp, coverSpot, setOutIn, bringInTo,
    inningAudit, gameStatus, seasonBenchSeed, resultOf, record, moveInList, lineupText, orderedRoster,
    parseICS, classifyEvent, planImport, fmtTime, parseCSV, parseGcStats, matchStatsToRoster, SHOW_COLS, PITCH_COLS, insights, gameForInsights, seasonOf, kindOf, allResults, seasonLabels, sumBatting, sumPitching, parseBoxScore, boxForUs, LEAGUE_LIMIT, initials, formerPlayers, everyone, hasLeft, playerName, leaveTeam, rejoinTeam, matchPitcher, splitRuns, parseExtras, battingLines,
  };
  root.CRU = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
