/* Dugout Manager — Arms tab (rest from box scores, pitching plan from the schedule), trends and awards. Logic: workload.js, awards.js */
(function () {
  "use strict";
  const { useState, useMemo } = React;
  const html = htm.bind(React.createElement);
  const C = window.CRU, W = window.CRU_ARMS, X = window.CRU_AWARDS, A = window.CRU_AN;
  const { US, THEM } = window.DM_TEAM.chart;
  const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const parts = (iso) => String(iso).split("-").map(Number);
  const dow = (iso) => { const [y, m, d] = parts(iso); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
  const md = (iso) => { const [, m, d] = parts(iso); return `${m}/${d}`; };
  const dmd = (iso) => `${DAY[dow(iso)]} ${md(iso)}`;
  const pct = (x) => (x == null ? "–" : `${Math.round(x * 100)}%`);
  const f3 = (x) => (x == null ? "–" : x >= 1 ? x.toFixed(3) : x.toFixed(3).replace(/^0/, ""));
  const days = (n) => `${n} day${n === 1 ? "" : "s"}`;
  const copy = async (text, say) => { try { await navigator.clipboard.writeText(text); say("Copied — paste it into the team text"); } catch (e) { say("Couldn't copy on this phone", 2600); } };

  /* ============================================================ */
  /*  Arms                                                         */
  /* ============================================================ */
  function ArmsTab({ team, games, ordered, stats, arms, setArms, setTab, setSheet, setGame, setActive, canEdit }) {
    const [view, setView] = useState("today");
    const [date, setDate] = useState(C.todayISO());
    const results = useMemo(() => C.allResults(games, stats), [games, stats]);
    const totals = useMemo(() => W.dayTotals(results), [results]);
    const ids = useMemo(() => {
      const L = (team.depth.P || []).filter((id) => team.roster.some((p) => p.id === id));
      team.roster.forEach((p) => { if (!L.includes(p.id) && totals[p.id]) L.push(p.id); });
      return L;
    }, [team, totals]);
    const nm = (id) => C.playerName(team, stats, id).replace(/\s*[-#]\s*\d+\s*$/, "").trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    const p = { team, games, ordered, stats, arms, setArms, setTab, setSheet, setGame, setActive, canEdit, results, totals, ids, nm, date, setDate };
    return html`<div className="season arms">
      <div className="seg" style=${{ marginBottom: 10 }}>${[["today", "Who can pitch"], ["plan", "Pitching plan"]].map(([v, l]) => html`<button key=${v} className=${"segb" + (view === v ? " on" : "")} style=${{ flex: 1 }} onClick=${() => setView(v)}>${l}</button>`)}</div>
      ${view === "today" ? html`<${Today} ...${p} />` : html`<${PitchingPlan} ...${p} />`}
    </div>`;
  }

  function Today({ games, arms, setArms, setSheet, canEdit, totals, ids, nm, date, setDate }) {
    const [open, setOpen] = useState(null);
    const today = C.todayISO();
    const S = ids.map((id) => W.status(id, date, totals, arms));
    const rank = { ready: 0, today: 1, rest: 2 };
    S.sort((a, b) => rank[a.state] - rank[b.state] || (a.free < b.free ? -1 : a.free > b.free ? 1 : 0));
    const H = W.history(totals, arms, ids), missing = S.filter((s) => s.unknown.length);
    // played in the last week but no box score loaded: the counts below would be too low
    const noBox = games.filter((g) => g.date <= today && g.date > W.add(today, -7) && !(g.pitchers || []).some((p) => p.pitches) && (g.status === "final" || g.date < today));
    const word = (s) => (s.state === "ready" ? `Up to ${s.max}` : s.state === "today" ? `${s.today} thrown` : `Back ${dmd(s.free)}`);
    const why = (s) => (s.state === "today" ? `${s.left} left if he's still in this game. If he's done, he's back ${dmd(s.nextIfDone)}.`
      : s.state === "rest" ? (s.third ? "Pitched the last two days. Nobody should pitch three days in a row." : `Threw ${s.why.n} on ${dmd(s.why.d)}, so he needs ${days(W.restFor(s.why.n, s.rule))} off.`)
      : s.third ? "Pitched the last two days. The rest chart allows it, but think about a day off."
      : s.last ? `Last pitched ${dmd(s.last.d)} (${s.last.n}).` : "No pitches recorded.");
    return html`<div>
      <div className="row" style=${{ gap: 6, marginBottom: 8, alignItems: "center" }}>
        <button className="chip sm" aria-label="Day before" onClick=${() => setDate(W.add(date, -1))}>‹</button>
        <b className="grow" style=${{ textAlign: "center", fontSize: 16 }}>${date === today ? "Today, " : ""}${dmd(date)}</b>
        <button className="chip sm" aria-label="Day after" onClick=${() => setDate(W.add(date, 1))}>›</button>
        ${date !== today ? html`<button className="chip sm" onClick=${() => setDate(today)}>Today</button>` : null}
      </div>
      ${noBox.length || missing.length ? html`<div className="armwarn"><b>Missing a box score:</b> ${[...new Set([...noBox.map((g) => `${md(g.date)}${g.opponent ? " " + g.opponent : ""}`), ...(noBox.length ? [] : missing.flatMap((s) => s.unknown.map(md)))])].join(", ")}. Rest can't be worked out right until it's loaded. If a game wasn't played, delete it from the schedule.${canEdit ? html`<div style=${{ marginTop: 7 }}><button className="chip sm" onClick=${() => setSheet("box")}>Load box score</button></div>` : null}</div>` : null}
      <div className="list">
        ${S.map((s) => html`<div key=${s.id} className=${"armrow st-" + s.state}>
          <button className="armtop" onClick=${() => setOpen(open === s.id ? null : s.id)}>
            <span className="armdot"></span><span className="armnm">${nm(s.id)}</span>
            ${s.max < W.RULES.std.max ? html`<span className="armtag">${s.max} max</span>` : null}
            ${s.unknown.length ? html`<span className="armtag q">count?</span>` : null}
            <span className="armst">${word(s)}</span>
          </button>
          <div className="armwhy">${why(s)}</div>
          ${s.state === "today" ? html`<div className="bar"><div style=${{ width: Math.min(100, (s.today / s.max) * 100) + "%" }}></div></div>` : null}
          ${open === s.id ? html`<div className="armmore">
            <div className="kv"><span>Last 7 days</span><b>${s.week} pitches</b><span>Innings, last 12 months</span><b className=${s.yearInn > W.YEAR_INNINGS - 15 ? "ltxt" : ""}>${s.yearInn.toFixed(1)} of ${W.YEAR_INNINGS}</b></div>
            ${Object.keys(totals[s.id] || {}).filter((d) => d <= date && totals[s.id][d].n > 0).sort().reverse().slice(0, 5).map((d) => html`<div key=${d} className="small dim">${dmd(d)}: ${totals[s.id][d].n} pitches</div>`)}
            <button className=${"chip sm" + (arms.tight[s.id] ? " on" : "")} style=${{ marginTop: 8 }} disabled=${!canEdit} onClick=${() => setArms((a) => { const t = { ...a.tight }; if (t[s.id]) delete t[s.id]; else t[s.id] = true; return { ...a, tight: t }; })}>${arms.tight[s.id] ? "✓ " : ""}Use the tighter limit (${W.RULES.tight.max} max)</button>
          </div>` : null}
        </div>`)}
      </div>
      ${!ids.length ? html`<div className="dim">Add pitchers to the P list on the Depth tab.</div>` : null}
      <div className="sec-t">Where to stop</div>
      <div className="armstop">${W.RULES.std.rest.map(([n, d]) => [String(isFinite(n) ? n : W.RULES.std.max), d === 0 ? "can pitch tomorrow" : days(d) + " off" + (isFinite(n) ? "" : ", day's limit")]).map(([n, t]) => html`<div key=${n}><b>${n}</b><span>${t}</span></div>`)}</div>
      <div className="dim small" style=${{ marginTop: 6, lineHeight: 1.45 }}>${W.KIND === "uil" ? html`UIL limits for grades 9–12. A pitcher who reaches the limit mid at-bat may finish that hitter. In tournaments and playoff series, UIL adds his games together; this tab counts each day on its own, so add those up yourself. Counts come from your box scores. Tap a player to use the Pitch Smart limit for ages 15–16 instead.` : html`MLB and USA Baseball Pitch Smart limits for ages 9–10. They also say one game a day, never three days in a row, and ${W.YEAR_INNINGS} innings a year at most. Counts come from your box scores. Tap a kid to use the ages 7–8 limit instead. Your league or tournament may have its own rules, so check those too.`}</div>
      ${H.over.length || H.short.length ? html`<details className="ins-how"><summary>Looking back: ${H.over.length} over the limit, ${H.short.length} on short rest</summary>
        ${H.over.map((x, i) => html`<div key=${"o" + i} className="small armhist"><b>${nm(x.id)}</b> ${md(x.d)}: ${x.n} pitches (limit ${x.max})</div>`)}
        ${H.short.map((x, i) => html`<div key=${"s" + i} className="small armhist"><b>${nm(x.id)}</b> ${md(x.d)}: threw ${x.n} after ${x.prevN} on ${md(x.prev)}, needed ${days(x.need)} off</div>`)}
      </details>` : null}
    </div>`;
  }

  /* Pitchers come from each game's P spots (the Plan tab) and changes here go straight back to them. */
  function PitchingPlan({ team, games, stats, ordered, arms, setArms, setTab, setSheet, setGame, setActive, canEdit, results, totals, ids, nm }) {
    const today = C.todayISO(), mode = arms.plan.mode;
    const at = Object.fromEntries((ordered || games).map((g, i) => [g.id, i]));
    const key = (g) => g.date + (g.time || "~") + String(at[g.id]).padStart(4, "0");
    const upcoming = games.filter((g) => g.status !== "final" && g.date >= today).sort((a, b) => (key(a) < key(b) ? -1 : 1));
    const sets = W.gameSets(upcoming);
    const chart = ids.filter((id) => C.canPlay(team, id, "P"));
    const slots = Object.fromEntries(upcoming.map((g) => [g.id, C.stintsOf(team, g).map((s) => ({ ...s, lock: W.isLocked(arms, g.id, s.pid) }))]));
    const [pick, setPick] = useState(null);
    const cur = sets.find((L) => L.some((g) => g.id === pick)) || sets[0];
    const rt = useMemo(() => {
      // a season can have box scores, an export's totals, or both: use whichever covers more innings, never the two together
      let use = results; const lines = [], outs = (L) => L.reduce((t, x) => { const [w, f] = String(x.ip || 0).split("."); return t + (Number(w) || 0) * 3 + (Number(f) || 0); }, 0);
      ((stats && stats.seasons) || []).filter((s) => !(s.games || []).length).forEach((s) => {
        const mine = Object.entries(s.pitch || {}).map(([id, x]) => ({ id, ip: x.IP, r: Number(x.R) || 0, pitches: Number(x["#P"]) || 0 }));
        if (!mine.length || outs(mine) < outs(use.filter((g) => g.season === s.label).flatMap((g) => g.pitchers || []))) return;
        use = use.filter((g) => g.season !== s.label); lines.push(...mine);
      });
      return W.rates(use, ids, lines);
    }, [results, ids, stats]);
    const setName = (L) => { const a = L[0].date, z = L[L.length - 1].date; return a === z ? dmd(a) : `${dmd(a)} – ${dmd(z)}`; };
    if (!cur) return html`<div className="panel" style=${{ textAlign: "center", padding: 18 }}>
      <b style=${{ fontSize: 16 }}>No upcoming games on the schedule</b>
      <div className="dim small" style=${{ margin: "6px 0 12px", lineHeight: 1.45 }}>Once your games are on the Schedule tab, they show up here, ready for pitchers.</div>
      <button className="chip blue" style=${{ padding: 11 }} onClick=${() => setTab("sched")}>Go to Schedule</button>
    </div>`;
    const all = upcoming.map((g) => ({ id: g.id, date: g.date, inn: g.innings, out: g.out, slots: slots[g.id] }));   // every planned game, so rest carries across weeks
    const allIssues = W.checkPlan(all, { rates: rt.by, totals, arms });
    const plan = cur.map((g) => ({ g, i: all.findIndex((x) => x.id === g.id) })).map((x) => ({ ...x, slots: all[x.i].slots, inn: all[x.i].inn }));
    const bad = (x, si) => allIssues[x.i + ":" + si];
    const setMode = (v) => setArms((a) => ({ ...a, plan: { ...a.plan, mode: v } }));
    const lock = (gid, pid, on) => setArms((a) => W.setLock(a, gid, pid, on));
    const setLine = (g, line) => setGame(g.id, (gm) => C.setPitchers(team, gm, line));
    const setSlots = (g, L) => setLine(g, W.lineOf(L, g.innings));
    const run = () => {
      const before = upcoming.filter((g) => g.date < cur[0].date);
      const ctx = { rates: rt.by, arms, totals: W.withPlanned(totals, before, slots, rt.by) };
      const kept = plan.map((x) => x.slots.filter((s) => s.lock));
      const out = W.suggest(plan.map((x, i) => ({ id: x.g.id, date: x.g.date, inn: x.inn, out: x.g.out, slots: kept[i] })), chart, ctx, mode);
      setArms((a) => { const locks = {}; upcoming.forEach((g) => { const i = plan.findIndex((x) => x.g.id === g.id), L = i < 0 ? a.plan.locks[g.id] : kept[i].map((s) => ({ pid: s.pid })); if (L && L.length) locks[g.id] = L; }); return { ...a, plan: { ...a.plan, locks } }; });   // drops locks for finished games and kids no longer pitching
      out.forEach((o, i) => setLine(plan[i].g, W.arrange(kept[i], o.slots.slice(kept[i].length), plan[i].inn)));
    };
    const filled = plan.some((x) => x.slots.length), short = plan.reduce((s, x) => s + Math.max(0, x.inn - x.slots.reduce((t, y) => t + y.inn, 0)), 0);
    const nBad = plan.reduce((s, x) => s + x.slots.filter((y, si) => bad(x, si)).length, 0), used = new Set(plan.flatMap((x) => x.slots.map((s) => s.pid)));
    return html`<div>
      ${sets.length > 1 ? html`<div className="armsets">${sets.map((L) => html`<button key=${L[0].id} className=${"chip sm" + (L === cur ? " on" : "")} onClick=${() => setPick(L[0].id)}>${setName(L)}</button>`)}</div>` : null}
      <div className="row" style=${{ alignItems: "baseline", marginBottom: 8 }}><b className="grow" style=${{ fontSize: 17 }}>${setName(cur)}</b><span className="dim small">${cur.length} game${cur.length === 1 ? "" : "s"} from the schedule</span></div>
      ${canEdit ? html`<div>
        ${cur[0].date !== cur[cur.length - 1].date ? html`<div className="seg" style=${{ marginBottom: 8 }}>${[["even", "Spread them out"], ["last", "Save for last day"]].map(([v, l]) => html`<button key=${v} className=${"segb" + (mode === v ? " on" : "")} style=${{ flex: 1 }} onClick=${() => setMode(v)}>${l}</button>`)}</div>` : null}
        <button className="chip blue" style=${{ width: "100%", padding: 11 }} onClick=${run}>${filled ? "Suggest again" : "Suggest pitchers"}</button>
        ${plan.some((x) => x.slots.some((s) => s.lock)) ? html`<div className="dim small" style=${{ marginTop: 6 }}>🔒 picks stay put when you suggest again.</div>` : null}
      </div>` : null}
      ${filled && short ? html`<div className="armwarn"><b>${short} inning${short === 1 ? "" : "s"} not covered.</b> There aren't enough rested arms for this many innings. Bring up another pitcher on the Depth tab, or plan fewer innings.</div>` : null}
      ${nBad ? html`<div className="armwarn"><b>${nBad} pick${nBad === 1 ? " breaks" : "s break"} the rest rules.</b> See the notes below.</div>` : null}
      ${plan.map((x) => { const g = x.g, have = x.slots.reduce((t, s) => t + s.inn, 0), full = have >= x.inn;
        const inGame = (id) => x.slots.some((s) => s.pid === id), canGo = chart.filter((id) => !C.isOut(g, id));
        const spare = (si) => { const o = x.slots.map((s, j) => j); return [...o.slice(si + 1), ...o.slice(0, si).reverse()].find((j) => x.slots[j].inn > 1); };   // who can give up an inning
        const grow = (si) => { const j = full ? spare(si) : -1; setSlots(g, x.slots.map((s, k) => ({ ...s, inn: s.inn + (k === si ? 1 : k === j ? -1 : 0) }))); lock(g.id, x.slots[si].pid, true); };
        const giver = spare(x.slots.length), next = canGo.find((id) => !used.has(id)) || canGo.find((id) => !inGame(id));
        const addArm = () => { setSlots(g, [...x.slots.map((s, k) => ({ ...s, inn: s.inn - (full && k === giver ? 1 : 0) })), { pid: next, inn: 1 }]); lock(g.id, next, true); };
        const swap = (was, id) => { setLine(g, C.pitchersOf(team, g).map((q) => (q === was ? id : q === id ? was : q))); if (!inGame(id)) lock(g.id, was, false); lock(g.id, id, true); };
        const span = (s) => (s.inn > 1 ? `${s.at + 1}–${s.at + s.inn}` : String(s.at + 1));
        return html`<div key=${g.id} className="panel armgame">
        <div className="row"><div className="grow" style=${{ minWidth: 0 }}><b>${g.opponent ? (g.home === false ? "@ " : "vs ") + g.opponent : "No opponent yet"}</b><div className="dim small">${dmd(g.date)}${g.time ? " " + C.fmtTime(g.time) : ""} · ${x.inn} innings</div></div>
          ${canEdit ? html`<button className="chip sm" onClick=${() => setSheet({ editGame: g.id })}>Edit game</button>` : null}</div>
        ${x.slots.map((s, si) => { const r = rt.by[s.pid], rule = W.ruleFor(arms, s.pid), est = r ? W.estimate(r, s.inn) : 0, why = bad(x, si), list = canGo.includes(s.pid) ? canGo : [s.pid, ...canGo];
          return html`<div key=${si} className=${"armslot" + (why ? " bad" : "")}>
            <div className="row" style=${{ gap: 5 }}>
              <span className="dim small" style=${{ width: 44, flex: "none" }} aria-label=${"Innings " + span(s)}>Inn ${span(s)}</span>
              ${canEdit ? html`<select value=${s.pid} aria-label="Pitcher" onChange=${(e) => swap(s.pid, e.target.value)} style=${{ flex: 1, minWidth: 0 }}>${list.map((id) => html`<option key=${id} value=${id}>${nm(id)}</option>`)}</select>
              <button className="chip sm" aria-label="Fewer innings" disabled=${s.inn <= 1} onClick=${() => { setSlots(g, x.slots.map((y, j) => (j === si ? { ...y, inn: y.inn - 1 } : y))); lock(g.id, s.pid, true); }}>−</button><b style=${{ width: 12, textAlign: "center" }}>${s.inn}</b><button className="chip sm" aria-label="More innings" disabled=${s.inn >= x.inn || (full && spare(si) == null)} onClick=${() => grow(si)}>+</button>
              <button className=${"chip sm" + (s.lock ? " on" : "")} aria-label=${s.lock ? "Unlock" : "Lock"} onClick=${() => lock(g.id, s.pid, !s.lock)}>${s.lock ? "🔒" : "🔓"}</button>
              <button className="xb" aria-label="Remove" onClick=${() => { setSlots(g, x.slots.filter((y, j) => j !== si)); lock(g.id, s.pid, false); }}>✕</button>`
              : html`<b className="grow">${nm(s.pid)}</b><span>${s.inn} inn</span>`}
            </div>
            <div className="small dim armest">About ${est} pitches. <b>Pull him at ${W.stopAt(est, rule)}.</b>${r && r.inn < 3 ? " Hardly pitched yet, so this is a guess." : ""}</div>
            ${why ? html`<div className="small armbad">⚠ ${why.map((t) => t.replace(/\d{4}-\d\d-\d\d/, (d) => dmd(d))).join("; ")}</div>` : null}
          </div>`; })}
        ${x.slots.length || canEdit ? html`<div className="row" style=${{ marginTop: 6 }}><span className=${"small grow " + (have === x.inn ? "okay" : "warn")}>${have === x.inn ? "✓ All innings covered" : `${x.inn - have} inning${x.inn - have === 1 ? "" : "s"} open`}</span>
          ${canEdit && x.slots.length ? html`<button className="chip sm" onClick=${() => { setActive(g.id); setTab("plan"); }}>Plan tab ›</button>` : null}
          ${canEdit && next ? html`<button className="chip sm" disabled=${full && giver == null} onClick=${addArm}>+ Pitcher</button>` : null}</div>` : html`<div className="dim small" style=${{ marginTop: 6 }}>No pitchers planned yet.</div>`}
      </div>`; })}
      ${filled ? html`<div className="sec-t">In reserve</div><div>${chart.filter((id) => !used.has(id)).map(nm).join(", ") || html`<span className="dim">Nobody. Every pitcher has a job.</span>`}</div>` : null}
      <div className="dim small" style=${{ marginTop: 10, lineHeight: 1.45 }}>Dates, opponents and innings come from the Schedule tab. Pitchers are the same ones on each game's Plan tab, so a change in either place shows in both. Each kid gets one game, and the steadiest arm starts because the first inning matters most. Picks use runs allowed and pitches per inning; kids who've hardly pitched are treated as about average. It's a starting point, not a forecast.</div>
    </div>`;
  }

  /* ============================================================ */
  /*  Trends                                                       */
  /* ============================================================ */
  function Trends({ games, nameOf, gone }) {
    const [key, setKey] = useState("obp");
    const [who, setWho] = useState(null);
    const L = useMemo(() => X.logs(games), [games]);
    const M = X.METRICS[key], set = key === "s" ? L.pit : L.bat, minDen = key === "s" ? 40 : 8;
    const ids = Object.keys(set).filter((id) => !gone(id) && set[id].filter((q) => M.den(q) > 0).length >= 3).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    const mv = X.movers(set, key, minDen).filter((m) => !gone(m.id));
    const id = ids.includes(who) ? who : (mv[0] && mv[0].id) || ids[0];
    const fmt = key === "obp" ? f3 : pct;
    const pts = id ? X.series(set[id], key) : [];
    const all = Object.keys(set).flatMap((k) => set[k]), den = all.reduce((s, q) => s + M.den(q), 0), avg = den ? all.reduce((s, q) => s + M.num(q), 0) / den : null;
    const w = 340, h = 150, l = 34, r = 8, t = 10, b = 22, xs = (i) => l + (pts.length > 1 ? (i * (w - l - r)) / (pts.length - 1) : (w - l - r) / 2);
    const hi = Math.min(1, Math.max(0.4, ...pts.map((p) => p.v), avg || 0) + 0.08), top = Math.ceil(hi * 5) / 5, ys = (v) => t + (1 - v / top) * (h - t - b);
    const brk = pts.map((p, i) => (i && p.season && pts[i - 1].season && p.season !== pts[i - 1].season ? i : 0)).filter(Boolean);
    const lbl = [...new Set([0, Math.floor((pts.length - 1) / 2), pts.length - 1])];
    const steady = key === "s" ? 0.05 : 0.08, mine = mv.find((m) => m.id === id);
    return html`<div>
      <div className="ins-seg">${Object.keys(X.METRICS).map((k) => html`<button key=${k} className=${key === k ? "on" : ""} onClick=${() => setKey(k)}>${X.METRICS[k].label}</button>`)}</div>
      ${!ids.length ? html`<div className="dim small">Needs at least 3 ${key === "s" ? "outings" : "games"} per kid.</div>` : html`
      <select value=${id} aria-label="Player" onChange=${(e) => setWho(e.target.value)} style=${{ width: "100%", marginBottom: 6 }}>${ids.map((x) => html`<option key=${x} value=${x}>${nameOf(x)}</option>`)}</select>
      <svg viewBox=${`0 0 ${w} ${h}`} className="ins-svg" role="img" aria-label=${`${nameOf(id)}: ${M.label} over the season`}>
        ${[0, top / 2, top].map((v) => html`<g key=${v}><line x1=${l} x2=${w - r} y1=${ys(v)} y2=${ys(v)} className="grid" /><text x=${l - 5} y=${ys(v) + 3} textAnchor="end" className="tick">${fmt(v)}</text></g>`)}
        ${brk.map((i) => html`<line key=${"b" + i} x1=${(xs(i) + xs(i - 1)) / 2} x2=${(xs(i) + xs(i - 1)) / 2} y1=${t} y2=${h - b} className="ax0" strokeDasharray="2 3" />`)}
        ${avg != null ? html`<line x1=${l} x2=${w - r} y1=${ys(avg)} y2=${ys(avg)} stroke="#A9AEB8" strokeWidth="1.5" strokeDasharray="5 4" />` : null}
        <polyline points=${pts.map((p, i) => `${xs(i)},${ys(p.v)}`).join(" ")} fill="none" stroke=${US} strokeWidth="2.5" strokeLinejoin="round" />
        ${pts.map((p, i) => html`<circle key=${i} cx=${xs(i)} cy=${ys(p.v)} r=${i === pts.length - 1 ? 4 : 2.5} fill=${US}><title>${md(p.date)} ${p.opp || ""}: ${fmt(p.v)}</title></circle>`)}
        ${lbl.map((i) => html`<text key=${"d" + i} x=${xs(i)} y=${h - 6} textAnchor=${i === 0 && pts.length > 1 ? "start" : i === pts.length - 1 && pts.length > 1 ? "end" : "middle"} className="tick">${md(pts[i].date)}</text>`)}
      </svg>
      <div className="ins-legend"><span><i style=${{ background: US }}></i>${nameOf(id)}, last ${key === "s" ? "3 outings" : "5 games"}</span><span><i className="line" style=${{ background: "#A9AEB8" }}></i>Team average ${fmt(avg)}</span></div>
      ${mine ? html`<div className="ins-tip"><span><b>${nameOf(id)}</b> went from ${fmt(mine.before)} in the first half of his ${key === "s" ? "outings" : "games"} to ${fmt(mine.after)} in the second${Math.abs(mine.diff) < steady ? ", which is about the same" : mine.better > 0 ? ". Trending up." : ". Trending down."}</span></div>` : null}
      ${mv.length > 1 ? html`<div className="ins-sub" style=${{ marginTop: 10 }}>First half to second half</div>
      ${mv.map((m) => html`<button key=${m.id} className=${"trendrow" + (m.id === id ? " on" : "")} onClick=${() => setWho(m.id)}><span>${nameOf(m.id)}</span><small>${fmt(m.before)} → ${fmt(m.after)}</small><b className=${Math.abs(m.diff) < steady ? "dim" : m.better > 0 ? "wtxt" : "ltxt"}>${Math.abs(m.diff) < steady ? "steady" : m.better > 0 ? "▲ improving" : "▼ dipping"}</b></button>`)}
      <div className="dim small" style=${{ marginTop: 6, lineHeight: 1.45 }}>A half is only about 10 games, so small moves are mostly luck. Look for the big ones.</div>` : null}`}
    </div>`;
  }

  /* ============================================================ */
  /*  Awards                                                       */
  /* ============================================================ */
  const rpiOf = (games) => { let r = 0, o = 0; games.forEach((g) => (g.pitchers || []).forEach((p) => { if (p.r != null) { const [a, b] = String(p.ip).split("."); r += p.r; o += Number(a) * 3 + Number(b || 0); } })); return o ? r / (o / 3) : 2; };

  function GameAwards({ g, games, stats, nameOf, say }) {
    const L = X.gameAwards(g, rpiOf(C.allResults(games, stats)));
    if (!L.length) return null;
    const nm = (id) => nameOf(id).replace(/\s*-\s*\d+\s*/, " ").trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    const text = `${g.us > g.them ? "W" : g.us < g.them ? "L" : "T"} ${g.us}-${g.them} ${g.home === false ? "at" : "vs"} ${g.opp || g.opponent || ""}\n${L.map((a) => `${a.title}: ${nm(a.id)} (${a.line})`).join("\n")}`;
    return html`<div className="panel" style=${{ marginBottom: 10 }}>
      <div className="row"><div className="sec-t grow" style=${{ margin: 0 }}>Game awards</div><button className="chip sm" onClick=${() => copy(text, say)}>Copy for text</button></div>
      ${L.map((a) => html`<div key=${a.title} className="award"><small>${a.title}</small><b>${nm(a.id)}</b><span>${a.line}</span></div>`)}
    </div>`;
  }

  function SeasonAwards({ games, H, P, adv, nameOf, gone, scope, say }) {
    const [mode, setMode] = useState(window.DM_TEAM.leadersOnly ? "top" : "each");
    const S = useMemo(() => X.seasonAwards(games.filter((g) => g.box), H, P, adv, rpiOf(games), (id) => !gone(id)), [games, H, P]); // eslint-disable-line
    const names = (L) => L.map((x) => nameOf(x.id)).join(" and ");
    const text = mode === "each" ? `${scope} awards\n${S.each.filter((e) => e.award).map((e) => `${nameOf(e.id)}: ${e.award.title} (${e.award.line})`).join("\n")}`
      : `${scope} leaders\n${S.leaders.map((l) => `${l.title}: ${names(l.winners)} (${l.winners[0].line})`).join("\n")}`;
    return html`<div>
      ${window.DM_TEAM.leadersOnly ? null : html`<div className="ins-seg"><button className=${mode === "each" ? "on" : ""} onClick=${() => setMode("each")}>One for every kid</button><button className=${mode === "top" ? "on" : ""} onClick=${() => setMode("top")}>Team leaders</button></div>`}
      ${mode === "each" ? S.each.map((e) => html`<div key=${e.id} className="award"><small>${e.award ? e.award.title : "Not enough games yet"}</small><b>${nameOf(e.id)}</b><span>${e.award ? e.award.line : ""}${e.award && e.award.rank > 1 ? ` · ${A.ord(e.award.rank)} on the team` : ""}</span></div>`)
        : S.leaders.map((l) => html`<div key=${l.key} className="award"><small>${l.title}</small><b>${names(l.winners)}</b><span>${l.winners[0].line}${l.next ? ` · next: ${nameOf(l.next.id)}` : ""}</span></div>`)}
      <button className="chip sm" style=${{ marginTop: 10 }} onClick=${() => copy(text, say)}>Copy the list</button>
      <div className="dim small" style=${{ marginTop: 6, lineHeight: 1.45 }}>${mode === "each" ? "Every award is different and based on something he really did well. " : ""}Tap any past game on the Stats tab for that game's awards.</div>
    </div>`;
  }

  window.CRU_EXTRAS = { ArmsTab, Trends, GameAwards, SeasonAwards };
})();
