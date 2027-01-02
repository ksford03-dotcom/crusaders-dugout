/* Dugout Manager — the Relentless Chart: plus and minus points for effort and execution.
   Logic first (window.CRU_REL, also used by tests), then the Chart tab.
   Stored in team_docs: one "rel/g-<game id>" document per game, and "rel/a-<season>" for a season
   brought over from the coach's spreadsheet (read only here). */
(function (root) {
  "use strict";
  // key, button label, full name, sign, points each, from the box score?
  const CATS = [
    ["Hitting", [
      ["hit", "Single", "Single", 1, 1, true], ["big", "Big hit", "Extra-base hit (2 points)", 1, 2, true], ["bb", "BB / HBP", "Walk or hit by pitch", 1, 1, true], ["rbi", "RBI", "RBI", 1, 1, true], ["run", "Run", "Run scored", 1, 1, true],
      ["hard", "Hard contact", "Hard contact", 1, 1], ["adv", "Advance runner", "Advanced a runner", 1, 1], ["qab", "Quality AB", "Quality at-bat", 1, 1], ["exec", "Executed", "Situational hitting: bunt, slash, hit-and-run, squeeze", 1, 1], ["roe", "Reach on error", "Reached on an error", 1, 1],
      ["k", "Strikeout", "Strikeout", -1, 1, true], ["wkout", "Weak out", "Weak out", -1, 1], ["wkcon", "Weak contact", "Weak contact", -1, 1], ["norbi", "No RBI, <2 outs", "Didn't drive in the run with less than 2 outs", -1, 1], ["noadv", "No advance", "Didn't advance the runner", -1, 1],
      ["noexec", "Didn't execute", "Didn't execute", -1, 1], ["sign", "Missed sign", "Missed sign", -1, 1], ["nocomp", "Not competitive", "Not a competitive at-bat", -1, 1]]],
    ["Baserunning", [["sb", "Stolen base", "Stolen base", 1, 1, true], ["hustle", "Hustle play", "Hustle play", 1, 1], ["brnoadv", "Didn't advance", "Didn't advance on the bases", -1, 1], ["nohust", "No hustle", "No hustle", -1, 1], ["bone", "Bonehead", "Bonehead mistake", -1, 1]]],
    ["Defense", [["special", "Special play", "Special play: tip of the cap", 1, 1], ["heads", "Heads-up play", "Heads-up play", 1, 1], ["phye", "Physical error", "Physical error", -1, 1, true], ["mente", "Mental error", "Mental error", -1, 1]]],
  ].map(([title, list]) => ({ title, list: list.map(([key, label, full, sign, pts, auto]) => ({ key, label, full, sign, pts, auto: !!auto })) }));
  const ALL = CATS.flatMap((g) => g.list), BY = Object.fromEntries(ALL.map((c) => [c.key, c])), AUTO = ALL.filter((c) => c.auto).map((c) => c.key);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  // what one game's box score says, per player
  function fromBox(g) {
    if (!g || !g.box || !(g.box.batting || []).length) return null;
    const by = {}, put = (id, k, n) => { if (!n || String(id).startsWith("guest:")) return; const r = (by[id] = by[id] || {}); r[k] = (r[k] || 0) + n; };
    g.box.batting.forEach((b) => {
      const xb = (b.d2 || 0) + (b.d3 || 0) + (b.hr || 0);
      put(b.id, "hit", Math.max(0, (b.h || 0) - xb)); put(b.id, "big", xb); put(b.id, "bb", (b.bb || 0) + (b.hbp || 0)); put(b.id, "rbi", b.rbi); put(b.id, "run", b.r); put(b.id, "sb", b.sb); put(b.id, "k", b.so);
    });
    (g.box.errors || []).forEach((e) => put(e.id, "phye", e.n));
    return by;
  }
  /* A coach's row holds the things he tapped. For the box score categories:
       plain key     = his correction to a loaded box score (wins over it)
       "h:" + key    = counted by hand because there was no box score; ignored once one is loaded */
  const canHand = (doc, box) => !box && !!(doc && doc.byHand);
  function counts(doc, box, pid) {
    const row = ((doc && doc.players) || {})[pid] || {}, out = {};
    ALL.forEach((c) => {
      let n;
      if (!c.auto) n = row[c.key] || 0;
      else if (box) n = own(row, c.key) ? row[c.key] : ((box[pid] || {})[c.key] || 0);
      else n = doc && doc.byHand ? row["h:" + c.key] || 0 : 0;
      if (n) out[c.key] = n;
    });
    return out;
  }
  const points = (row) => { let pos = 0, neg = 0; Object.keys(row || {}).forEach((k) => { const c = BY[k]; if (!c) return; if (c.sign > 0) pos += row[k] * c.pts; else neg += row[k] * c.pts; }); return { pos, neg, net: pos - neg }; };
  // set one count; returns the player's new row
  function setCount(doc, box, pid, key, n) {
    const row = { ...(((doc && doc.players) || {})[pid] || {}) }, c = BY[key];
    n = Math.max(0, n);
    if (!c.auto) { if (n) row[key] = n; else delete row[key]; return row; }
    if (box) { if (n === ((box[pid] || {})[key] || 0)) delete row[key]; else row[key] = n; return row; }
    if (doc && doc.byHand) { if (n) row["h:" + key] = n; else delete row["h:" + key]; }
    return row;
  }

  // every charted game: the spreadsheet seasons, then this app's games, oldest first
  function events(C, docs, games) {
    const out = [];
    Object.keys(docs || {}).filter((p) => p.startsWith("rel/a-")).sort().forEach((p) => (docs[p].events || []).forEach((e, i) => out.push({
      id: p + "#" + i, old: true, season: docs[p].season, date: e.date || null, label: e.label, kind: e.kind || null, home: e.home, us: e.us, them: e.them, notDistrict: !!e.notDistrict, rows: e.players || {} })));
    (games || []).map((g) => ({ g, doc: (docs || {})["rel/g-" + g.id] || null, box: fromBox(g) })).forEach(({ g, doc, box }) => {
      const rows = {};
      new Set([...Object.keys((doc && doc.players) || {}), ...Object.keys(box || {})]).forEach((pid) => { const r = counts(doc, box, pid); if (Object.keys(r).length) rows[pid] = r; });
      if (!Object.keys(rows).length) return;
      out.push({ id: g.id, season: C.seasonOf(g.date), date: g.date, time: g.time || "", label: g.opponent || "Unnamed opponent", kind: C.kindOf(g), home: g.home, us: g.status === "final" ? g.us : null, them: g.status === "final" ? g.them : null, rows, boxed: !!box, byHand: !!(doc && doc.byHand), boxOnly: !doc || !Object.keys(doc.players || {}).length });
    });
    const olds = out.filter((e) => e.old), news = out.filter((e) => !e.old).sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
    return [...olds, ...news];
  }
  // view: all | last5 | last10 | a game type. Scrimmages only count when they're what you asked for.
  function pick(list, season, view) {
    const S = list.filter((e) => e.season === season);
    if (view === "scrimmage") return S.filter((e) => e.kind === "scrimmage");
    const real = S.filter((e) => e.kind !== "scrimmage");
    if (view === "last5") return real.slice(-5);
    if (view === "last10") return real.slice(-10);
    if (view === "district") return real.filter((e) => e.kind === "district" && !e.notDistrict);
    return view === "all" ? real : real.filter((e) => e.kind === view);
  }
  function totals(list) {
    const by = {};
    list.forEach((e) => Object.keys(e.rows).forEach((pid) => { const t = (by[pid] = by[pid] || { id: pid, games: 0, row: {} }); t.games++; Object.keys(e.rows[pid]).forEach((k) => { t.row[k] = (t.row[k] || 0) + e.rows[pid][k]; }); }));
    const L = Object.values(by).map((t) => ({ ...t, ...points(t.row) })).map((t) => ({ ...t, share: t.pos + t.neg ? t.pos / (t.pos + t.neg) : null }));
    L.sort((a, b) => b.net - a.net || b.pos - a.pos);
    L.forEach((t) => { t.rank = 1 + L.filter((x) => x.net > t.net).length; });
    return L;
  }
  const api = { CATS, ALL, BY, AUTO, fromBox, canHand, counts, points, setCount, events, pick, totals };
  root.CRU_REL = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof React === "undefined" || typeof htm === "undefined") return;

  /* ============================================================ */
  /*  The Chart tab                                                */
  /* ============================================================ */
  const { useState, useMemo } = React;
  const html = htm.bind(React.createElement), C = root.CRU;
  const sgn = (n) => (n > 0 ? "+" + n : String(n)), tone = (n) => (n > 0 ? "wtxt" : n < 0 ? "ltxt" : "dim");
  const where = (e) => `${e.home == null ? "" : e.home === false ? "@ " : "vs. "}${e.label}`;

  function ChartTab(ctx) {
    const { team, stats, games, ordered, g, S, canEdit } = ctx;
    const [mode, setMode] = useState("rank");
    const ev = useMemo(() => events(C, S.rel, games), [S.rel, games]);
    const nm = (id) => C.firstName(C.playerName(team, stats, id));
    const full = (id) => C.playerName(team, stats, id);
    const p = { ...ctx, ev, nm, full };
    return html`<div className="season rel">
      <div className="seg" style=${{ marginBottom: 10 }}>${[["rank", "Rankings"], ["score", "Score a game"]].map(([v, l]) => html`<button key=${v} className=${"segb" + (mode === v ? " on" : "")} style=${{ flex: 1 }} onClick=${() => setMode(v)}>${l}</button>`)}</div>
      ${mode === "rank" ? html`<${Rankings} ...${p} />` : html`<${ScoreGame} ...${p} />`}
    </div>`;
  }

  function Rankings({ ev, nm, team, setSheet }) {
    const seasons = [...new Set(ev.map((e) => e.season))], now = C.seasonOf(C.todayISO());
    const [season, setSeason] = useState(seasons.includes(now) ? now : seasons[seasons.length - 1] || now), [view, setView] = useState("all");
    const list = pick(ev, season, view), T = totals(list), scrim = pick(ev, season, "scrimmage").length, skipped = ev.filter((e) => e.season === season && e.notDistrict);
    const views = [["all", "Season"], ["last5", "Last 5"], ["last10", "Last 10"], ...C.KINDS.filter(([v]) => v !== "scrimmage"), ["scrimmage", "Scrimmages"]];
    return html`<div>
      <div className="row" style=${{ gap: 4, flexWrap: "wrap" }}>${[...new Set([...seasons, now])].map((s) => html`<button key=${s} className=${"chip sm" + (s === season ? " on" : "")} onClick=${() => setSeason(s)}>${s}</button>`)}</div>
      <div className="row" style=${{ gap: 4, marginTop: 6, flexWrap: "wrap" }}>${views.map(([v, l]) => html`<button key=${v} className=${"chip sm" + (v === view ? " on" : "")} onClick=${() => setView(v)}>${l}</button>`)}</div>
      ${!list.length ? html`<div className="panel" style=${{ marginTop: 12 }}><b>Nothing charted here yet.</b><div className="dim small" style=${{ marginTop: 4 }}>Tap <b>Score a game</b> to start one.</div></div>` : html`
      <div className="dim small" style=${{ margin: "9px 2px 6px", lineHeight: 1.4 }}>${list.length} game${list.length === 1 ? "" : "s"}.${view !== "scrimmage" && scrim ? ` ${scrim} scrimmage${scrim === 1 ? "" : "s"} tracked but not counted.` : ""}${view === "district" ? skipped.map((e) => ` The ${C.pretty(e.date)} ${e.label} game is left out, as on the coach's sheet.`).join("") : ""}</div>
      <table className="stbl reltbl"><thead><tr><th style=${{ textAlign: "left" }}>#</th><th style=${{ textAlign: "left" }}>Player</th><th>Plus</th><th>Minus</th><th>Plus %</th><th>Overall</th></tr></thead>
        <tbody>${T.map((t) => html`<tr key=${t.id} onClick=${() => setSheet({ relPlayer: t.id, relList: list.map((e) => e.id), relTitle: `${season}, ${views.find((x) => x[0] === view)[1].toLowerCase()}` })}>
          <td style=${{ textAlign: "left" }} className="dim">${t.rank}</td><td style=${{ textAlign: "left", fontWeight: 800 }}>${nm(t.id)}${C.hasLeft(team, t.id) ? html` <span className="dim small">left</span>` : null}</td><td>${t.pos}</td><td>${t.neg}</td><td className="dim">${t.share == null ? "–" : Math.round(t.share * 100) + "%"}</td><td><b className=${tone(t.net)}>${sgn(t.net)}</b></td></tr>`)}</tbody></table>
      <div className="sec-t">Game by game</div>
      <div className="list">${[...list].reverse().map((e) => { const L = totals([e]), sum = L.reduce((a, t) => a + t.net, 0); return html`<button key=${e.id} className="relgame" onClick=${() => setSheet({ relGame: e.id })}>
        <span className="grow"><b>${where(e)}</b><small>${e.date ? C.pretty(e.date) : "No date"}${e.kind ? " · " + C.kindLabel(e.kind) : ""}${e.us != null && e.them != null ? ` · ${e.us > e.them ? "W" : e.us < e.them ? "L" : "T"} ${e.us}-${e.them}` : ""}${!e.old && !e.boxed && !e.byHand ? " · needs box score" : e.boxOnly ? " · box score only" : ""}</small></span>
        <span className="small dim">${L[0] ? `${nm(L[0].id)} ${sgn(L[0].net)}` : ""}</span><b className=${tone(sum)} style=${{ minWidth: 40, textAlign: "right" }}>${sgn(sum)}</b></button>`; })}</div>
      <div className="dim small" style=${{ marginTop: 8 }}>The number on the right is the team's total. Next to it is the game's top score.</div>`}
    </div>`;
  }

  function ScoreGame({ S, ordered, g, team, stats, canEdit, nm, setSheet, setRel, say }) {
    const today = C.todayISO(), byDate = [...ordered].sort((a, b) => (a.date + (a.time || "") < b.date + (b.time || "") ? -1 : 1));
    const [gid, setGid] = useState((byDate.find((x) => x.date === today) || g || byDate[0] || {}).id), [pid, setPid] = useState(null), [last, setLast] = useState(null);
    const gm = byDate.find((x) => x.id === gid);
    if (!gm) return html`<div className="panel">Add a game on the Schedule tab first.</div>`;
    const doc = (S.rel || {})["rel/g-" + gm.id] || null, box = fromBox(gm), hand = canHand(doc, box);
    const here = C.orderedRoster(team, gm).filter((p) => !C.isOut(gm, p.id)), p = here.find((x) => x.id === pid) || null, row = p ? counts(doc, box, p.id) : {}, pt = points(row);
    const bump = (key, by) => {
      if (!p) return;
      const was = row[key] || 0, n = Math.max(0, was + by); if (n === was) return;
      setRel(gm.id, p.id, (d) => setCount(d, box, p.id, key, (counts(d, box, p.id)[key] || 0) + by));
      setLast({ pid: p.id, key, by });
    };
    const undo = () => { const u = last; setRel(gm.id, u.pid, (d) => setCount(d, box, u.pid, u.key, (counts(d, box, u.pid)[u.key] || 0) - u.by)); setLast(null); };
    const fixed = (c) => p && box && (((doc || {}).players || {})[p.id] || {})[c.key] != null;
    return html`<div>
      <select aria-label="Game" value=${gid} onChange=${(e) => { setGid(e.target.value); setLast(null); }} style=${{ width: "100%" }}>${byDate.map((x) => html`<option key=${x.id} value=${x.id}>${C.pretty(x.date)} ${x.home === false ? "@" : "vs."} ${x.opponent || "Unnamed"}${C.kindOf(x) ? " (" + C.kindLabel(C.kindOf(x)) + ")" : ""}</option>`)}</select>
      <div className=${"relbox" + (box ? " ok" : "")}>${box ? "✓ Box score loaded. Hits, walks, RBI, runs, steals, strikeouts and errors are filled in. Change one only if it's wrong."
        : hand ? html`Counting everything by hand. If you load a box score later, it takes over the hits, walks, RBI, runs, steals, strikeouts and errors. ${canEdit ? html`<button className="lnk" onClick=${() => setRel(gm.id, null, { byHand: false })}>Use a box score instead</button>` : null}`
        : html`Tap what GameChanger can't see. Hits, walks, RBI, runs, steals, strikeouts and errors fill in when you load the box score. ${canEdit ? html`<button className="lnk" onClick=${() => setRel(gm.id, null, { byHand: true })}>No box score for this game? Count it all by hand</button>` : null}`}</div>
      <div className=${"relpl" + (p ? " strip" : "")}>${p ? html`<button className="relp all" onClick=${() => setPid(null)}>All</button>` : null}${here.map((x) => { const t = points(counts(doc, box, x.id)); return html`<button key=${x.id} className=${"relp" + (x.id === pid ? " on" : "")} onClick=${() => setPid(x.id)}><span>${nm(x.id)}</span><b className=${x.id === pid ? "" : tone(t.net)}>${t.pos || t.neg ? sgn(t.net) : "·"}</b></button>`; })}</div>
      ${!p ? html`<div className="dim" style=${{ textAlign: "center", padding: "16px 0" }}>Tap a player to score him.</div>` : html`
      <div className="relhd"><b style=${{ fontSize: 18 }}>${nm(p.id)}</b><span className="dim small grow">+${pt.pos} / −${pt.neg}</span>${last ? html`<button className="chip sm" onClick=${undo}>Undo</button>` : null}<b className=${tone(pt.net)} style=${{ fontSize: 22 }}>${sgn(pt.net)}</b></div>
      ${CATS.map((grp) => html`<div key=${grp.title}><div className="relgrp">${grp.title}</div><div className="relcols">${[1, -1].map((sg) => html`<div key=${sg} className="relcol">${grp.list.filter((c) => c.sign === sg && (!c.auto || box || hand)).map((c) => { const n = row[c.key] || 0; return html`<div key=${c.key} className=${"relbtn " + (sg > 0 ? "plus" : "minus") + (n ? " has" : "") + (c.auto && box ? " auto" : "")}>
          <button className="relmain" disabled=${!canEdit} aria-label=${"Add " + c.full} onClick=${() => bump(c.key, 1)}><span>${c.label}${fixed(c) ? html` <i>edited</i>` : null}</span>${n ? html`<b>${n}</b>` : html`<b className="zero">+</b>`}</button>
          ${n && canEdit ? html`<button className="relless" aria-label=${"Remove one " + c.full} onClick=${() => bump(c.key, -1)}>−</button>` : null}</div>`; })}</div>`)}</div></div>`)}`}
    </div>`;
  }

  // one player: where his points come from, then each game
  function PlayerSheet({ sheet, ev, nm, full, Sheet, setSheet, onClose }) {
    const list = ev.filter((e) => sheet.relList.includes(e.id)), t = totals(list).find((x) => x.id === sheet.relPlayer) || { row: {}, pos: 0, neg: 0, net: 0 };
    return html`<${Sheet} title=${full(sheet.relPlayer)} onClose=${onClose} tall>
      <div className="row" style=${{ alignItems: "baseline", marginBottom: 6 }}><b className=${tone(t.net)} style=${{ fontSize: 26 }}>${sgn(t.net)}</b><span className="dim small grow">+${t.pos} / −${t.neg}${t.rank ? ` · ranked ${t.rank}` : ""} · ${sheet.relTitle}</span></div>
      <${Breakdown} row=${t.row} />
      <div className="sec-t">Game by game</div>
      <div className="list">${[...list].reverse().filter((e) => e.rows[sheet.relPlayer]).map((e) => { const q = points(e.rows[sheet.relPlayer]); return html`<button key=${e.id} className="relgame" onClick=${() => setSheet({ relGame: e.id })}><span className="grow"><b>${where(e)}</b><small>${e.date ? C.pretty(e.date) : "No date"}${e.kind ? " · " + C.kindLabel(e.kind) : ""}</small></span><span className="small dim">+${q.pos} / −${q.neg}</span><b className=${tone(q.net)} style=${{ minWidth: 36, textAlign: "right" }}>${sgn(q.net)}</b></button>`; })}</div>
    <//>`;
  }
  const Breakdown = ({ row }) => html`<div className="relcols">${[1, -1].map((sg) => html`<div key=${sg} className="relcol">${ALL.filter((c) => c.sign === sg && row[c.key]).sort((a, b) => row[b.key] * b.pts - row[a.key] * a.pts).map((c) => html`<div key=${c.key} className="relline"><span>${c.label}${c.pts > 1 ? html`<span className="dim small"> ×${c.pts}</span>` : null}</span><b className=${sg > 0 ? "wtxt" : "ltxt"}>${row[c.key]}</b></div>`)}</div>`)}</div>`;
  function GameSheet({ sheet, ev, nm, Sheet, onClose }) {
    const e = ev.find((x) => x.id === sheet.relGame), [open, setOpen] = useState(null);
    if (!e) return null;
    const T = totals([e]);
    return html`<${Sheet} title=${where(e)} onClose=${onClose} tall>
      <div className="dim small" style=${{ marginBottom: 8 }}>${e.date ? C.pretty(e.date) : "No date"}${e.kind ? " · " + C.kindLabel(e.kind) : ""}${e.us != null && e.them != null ? ` · ${e.us > e.them ? "W" : e.us < e.them ? "L" : "T"} ${e.us}-${e.them}` : ""}${e.old ? " · from the 2026 spreadsheet" : ""}. Tap a player for the details.</div>
      ${T.map((t) => html`<div key=${t.id}><button className="relgame" onClick=${() => setOpen(open === t.id ? null : t.id)}><span className="dim small" style=${{ width: 18 }}>${t.rank}</span><b className="grow">${nm(t.id)}</b><span className="small dim">+${t.pos} / −${t.neg}</span><b className=${tone(t.net)} style=${{ minWidth: 36, textAlign: "right" }}>${sgn(t.net)}</b></button>${open === t.id ? html`<div style=${{ padding: "2px 4px 10px" }}><${Breakdown} row=${t.row} /></div>` : null}</div>`)}
    <//>`;
  }
  function Sheets(ctx) {
    const ev = useMemo(() => events(C, ctx.S.rel, ctx.games), [ctx.S.rel, ctx.games]);
    const full = (id) => C.playerName(ctx.team, ctx.stats, id), p = { ...ctx, ev, full, nm: (id) => C.firstName(full(id)) };
    return ctx.sheet.relPlayer ? html`<${PlayerSheet} ...${p} />` : html`<${GameSheet} ...${p} />`;
  }
  Object.assign(api, { ChartTab, Sheets });
})(typeof globalThis !== "undefined" ? globalThis : this);
