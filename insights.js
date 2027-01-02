/* Dugout Manager — Insights tab: a coach's dashboard over box scores and GameChanger stats. */
(function () {
  "use strict";
  const { useState, useMemo } = React;
  const html = htm.bind(React.createElement);
  const C = window.CRU, A = window.CRU_AN;
  const { US, THEM, WIN, LOSS } = window.DM_TEAM.chart;            // validated dark-surface categorical slots 1 and 2
  const f1 = (x) => (x == null || !isFinite(x) ? "–" : x.toFixed(1));
  const pct = (x) => (x == null || !isFinite(x) ? "–" : `${Math.round(x * 100)}%`);
  const fmt3 = A.fmt3, ord = A.ord;
  const md = (d) => { const [, m, dd] = String(d).split("-").map(Number); return m ? `${m}/${dd}` : d; };

  function Section({ title, sub, children, right }) {
    return html`<section className="ins-sec">
      <div className="ins-h"><div><h3>${title}</h3>${sub ? html`<p>${sub}</p>` : null}</div>${right || null}</div>
      ${children}
    </section>`;
  }
  const Seg = ({ value, options, onChange }) => html`<div className="ins-seg">${options.map(([v, l]) => html`<button key=${v} className=${value === v ? "on" : ""} onClick=${() => onChange(v)}>${l}</button>`)}</div>`;

  function DevList({ d, compact }) {
    if (!d) return null;
    return html`<div className="ins-dev">
      ${d.strengths.length ? html`<div><small className="ins-dev-h">Strengths</small>${d.strengths.map((x, i) => html`<div key=${i} className="ins-dev-s"><b>✓ ${x.title}</b> <span>${x.detail}</span></div>`)}</div>` : null}
      ${d.focus.length ? html`<div><small className="ins-dev-h">Work on${d.small ? " (small sample)" : ""}</small>${d.focus.map((x, i) => html`<div key=${i} className="ins-dev-f">
        <b>${i + 1}. ${x.title}</b> <span>${x.detail}</span>${compact ? null : html`<div className="ins-how2"><em>How:</em> ${x.how}</div>`}
      </div>`)}</div>` : null}
    </div>`;
  }

  /* ---------- KPI tiles ---------- */
  function Kpis({ T }) {
    const diff = T.rf - T.ra;
    const tiles = [
      ["Record", `${T.w}-${T.l}${T.t ? "-" + T.t : ""}`, `${T.n} games`],
      ["Run diff", `${diff >= 0 ? "+" : ""}${diff}`, `${f1(T.rpg)} scored · ${f1(T.rapg)} allowed`],
      ["Expected", `${Math.round(T.pythW)}-${T.n - Math.round(T.pythW)}`, T.luck <= -1 ? `${f1(-T.luck)} wins short` : T.luck >= 1 ? `${f1(T.luck)} wins lucky` : "right on track"],
      ["1-run games", `${T.oneRun.w}-${T.oneRun.l}`, "decided by one"],
    ];
    return html`<div className="ins-kpis">${tiles.map(([k, v, s]) => html`<div key=${k} className="ins-kpi"><span>${k}</span><b>${v}</b><small>${s}</small></div>`)}</div>`;
  }

  /* ---------- takeaways ---------- */
  const TONE = { good: "✓", bad: "!", info: "i", bias: "◎" };
  function Takeaways({ items }) {
    if (!items.length) return html`<div className="dim small">Not enough games yet for takeaways.</div>`;
    return html`<div className="ins-take">${items.map((t, i) => html`<div key=${i} className=${"ins-card tone-" + t.tone}>
      <div className="ins-card-h"><span className="ins-ic">${TONE[t.tone] || "i"}</span><span className="ins-tag">${t.tag}</span></div>
      <b>${t.title}</b><p>${t.text}</p>
    </div>`)}</div>`;
  }

  /* ---------- game flow: margin of every game ---------- */
  function GameFlow({ games, onOpen }) {
    const [sel, setSel] = useState(null);
    const G = [...games].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const W = 340, H = 150, pad = 28, mid = H / 2;
    const max = Math.max(4, ...G.map((g) => Math.abs(g.us - g.them)));
    const bw = Math.max(4, Math.min(16, (W - pad * 2) / G.length - 3));
    const step = (W - pad * 2) / Math.max(1, G.length);
    const s = sel != null ? G[sel] : null;
    // 5-game rolling run differential
    const roll = G.map((_, i) => { const w = G.slice(Math.max(0, i - 4), i + 1); return w.reduce((t, g) => t + g.us - g.them, 0) / w.length; });
    const y = (v) => mid - (v / max) * (mid - 10);
    return html`<div>
      <svg viewBox=${`0 0 ${W} ${H}`} className="ins-svg" role="img" aria-label="Run margin of each game">
        ${[max, Math.round(max / 2), 0, -Math.round(max / 2), -max].map((v) => html`<g key=${v}><line x1=${pad} x2=${W - 4} y1=${y(v)} y2=${y(v)} className=${v === 0 ? "ax0" : "grid"} /><text x=${pad - 5} y=${y(v) + 3} className="tick" textAnchor="end">${v > 0 ? "+" + v : v}</text></g>`)}
        ${G.map((g, i) => {
          const m = g.us - g.them, x = pad + i * step + (step - bw) / 2, top = m >= 0 ? y(m) : mid, h = Math.max(2, Math.abs(y(m) - mid));
          return html`<g key=${i} onClick=${() => setSel(sel === i ? null : i)} style=${{ cursor: "pointer" }}>
            <rect x=${pad + i * step} y=${0} width=${step} height=${H} fill="transparent" />
            <rect x=${x} y=${top} width=${bw} height=${h} rx="3" fill=${m >= 0 ? WIN : LOSS} opacity=${sel == null || sel === i ? 1 : 0.35} />
          </g>`;
        })}
        <polyline points=${roll.map((v, i) => `${pad + i * step + step / 2},${y(v)}`).join(" ")} fill="none" stroke="#e9ecf2" strokeWidth="2" strokeLinejoin="round" opacity=".8" />
      </svg>
      <div className="ins-legend"><span><i style=${{ background: WIN }}></i>Win margin</span><span><i style=${{ background: LOSS }}></i>Loss margin</span><span><i className="line"></i>5-game average</span></div>
      ${s ? html`<div className="ins-tip">
        <b className=${s.us > s.them ? "wtxt" : "ltxt"}>${s.us > s.them ? "W" : s.us < s.them ? "L" : "T"} ${s.us}-${s.them}</b> ${s.home === false ? "@" : "vs."} ${s.opp} · ${md(s.date)}${C.OWN_KINDS ? (C.kindLabel(s.kind) ? " · " + C.kindLabel(s.kind) : "") : s.kind === "tournament" ? " · T" : ""}
        ${s.box || (s.pitchers && s.pitchers.length) ? html`<button className="chip sm" onClick=${() => onOpen(s)}>Box score</button>` : null}
      </div>` : html`<div className="dim small" style=${{ marginTop: 4 }}>Tap a bar for that game.</div>`}
    </div>`;
  }

  /* ---------- wins vs losses ---------- */
  function WinsLosses({ rows }) {
    const [all, setAll] = useState(false);
    const shown = all ? rows : rows.slice(0, 6);
    const fmt = (r, v) => (r.fmt === "%" ? pct(v) : r.fmt === "0" ? Math.round(v) : f1(v));
    const strength = (d) => (Math.abs(d) >= 1.2 ? "huge" : Math.abs(d) >= 0.8 ? "big" : Math.abs(d) >= 0.5 ? "medium" : "small");
    return html`<div>
      <div className="ins-wl ins-wl-h"><span></span><span>Wins</span><span>Losses</span><span>Gap</span></div>
      ${shown.map((r) => html`<div key=${r.key} className="ins-wl">
        <span className="nm">${r.label}</span><b>${fmt(r, r.win)}</b><b className="dim">${fmt(r, r.loss)}</b>
        <span className="ins-gap"><i style=${{ width: Math.min(100, Math.abs(r.d) / 1.8 * 100) + "%" }}></i><small>${strength(r.d)}</small></span>
      </div>`)}
      ${rows.length > 6 ? html`<button className="chip sm" style=${{ marginTop: 6 }} onClick=${() => setAll(!all)}>${all ? "Show fewer" : `Show all ${rows.length}`}</button>` : null}
      <div className="dim small" style=${{ marginTop: 6 }}>Gap = how far apart wins and losses are, in standard deviations. "Big" or "huge" means this really changes between a win and a loss, not just noise.</div>
    </div>`;
  }

  /* ---------- by inning ---------- */
  function Innings({ rows }) {
    const R = rows.filter((x) => x.nFor >= 3 || x.nAgainst >= 3);
    const mx = Math.max(1, ...R.map((x) => Math.max(x.forAvg || 0, x.againstAvg || 0)));
    const cell = (v, color, n) => html`<td style=${{ background: v == null || !isFinite(v) ? "transparent" : `color-mix(in oklab, ${color} ${Math.round(15 + 70 * (v / mx))}%, #141922)` }}>${f1(v)}${n < 6 ? html`<sup>${n}</sup>` : null}</td>`;
    return html`<div className="stwrap"><table className="stbl ins-inn">
      <thead><tr><th className="stick">Inning</th>${R.map((x) => html`<th key=${x.inning}>${x.inning}</th>`)}</tr></thead>
      <tbody>
        <tr><td className="stick">Scored</td>${R.map((x) => html`<${React.Fragment} key=${x.inning}>${cell(x.forAvg, US, x.nFor)}<//>`)}</tr>
        <tr><td className="stick">Allowed</td>${R.map((x) => html`<${React.Fragment} key=${x.inning}>${cell(x.againstAvg, THEM, x.nAgainst)}<//>`)}</tr>
        <tr><td className="stick dim">Allowed 4+</td>${R.map((x) => html`<td key=${x.inning} className="dim">${x.bigAgainst}</td>`)}</tr>
      </tbody>
    </table><div className="dim small" style=${{ padding: "6px 8px" }}>Average runs per inning. A small number means only that many games reached that inning.</div></div>`;
  }

  /* ---------- hitters ---------- */
  const HMET = [
    ["rv", "Run value+", (x) => x.rv, (v) => Math.round(v), true],
    ["obp", "OBP", (x) => x.obp, fmt3, true],
    ["slg", "SLG", (x) => x.slg, fmt3, true],
    ["kPct", "K%", (x) => x.kPct, pct, false],
    ["bbPct", "BB%", (x) => x.bbPct, pct, true],
    ["sb", "Steals", (x) => x.sb, (v) => v, true],
  ];
  function Hitters({ qabOf, H, nameOf, ratings, seasonsShown, D, onReport }) {
    const [met, setMet] = useState("rv");
    const [open, setOpen] = useState(null);
    const M = HMET.find((m) => m[0] === met);
    const list = H.list.filter((x) => x.pa >= 5).sort((a, b) => (M[4] ? M[2](b) - M[2](a) : M[2](a) - M[2](b)));
    const vals = list.map(M[2]), mx = Math.max(...vals, 0.0001), avg = A.mean(vals);
    const base = met === "rv" ? Math.min(60, ...vals) - 5 : 0;
    const pas = H.list.map((x) => x.pa).sort((a, b) => a - b), medPA = pas.length ? pas[Math.floor(pas.length / 2)] : 0;
    const w = (v) => Math.max(2, ((v - base) / (mx - base)) * 100);
    return html`<div>
      <${Seg} value=${met} options=${HMET.map((m) => [m[0], m[1]])} onChange=${(v) => { setMet(v); setOpen(null); }} />
      <div className="ins-bars">
        ${list.map((x) => html`<div key=${x.id}>
          <button className=${"ins-bar" + (open === x.id ? " on" : "")} onClick=${() => setOpen(open === x.id ? null : x.id)}>
            <span className="nm">${nameOf(x.id)}${x.pa < medPA * 0.6 ? html`<small className="ins-small"> ${x.g} G</small>` : null}</span>
            <span className="track"><i style=${{ width: w(M[2](x)) + "%", background: US }}></i><em style=${{ left: w(avg) + "%" }}></em></span>
            <b>${M[3](M[2](x))}</b>
          </button>
          ${open === x.id ? html`<${HitterCard} qabOf=${qabOf} x=${x} nameOf=${nameOf} H=${H} seasonsShown=${seasonsShown} d=${D[x.id]} onReport=${onReport} />` : null}
        </div>`)}
      </div>
      <div className="dim small" style=${{ marginTop: 6 }}>White tick = team average. ${met === "rv" ? "Run value+ scores every walk, hit, extra base and steal by how many runs it's worth; 100 is team average. Kids with few plate appearances are pulled toward 100 until they've earned it." : ""}${list.some((x) => x.pa < medPA * 0.6) ? " Orange game count = played much less than the rest (small sample; ranked in the lower middle for lineups)." : ""} Tap a kid for his full card.</div>
    </div>`;
  }
  function HitterCard({ qabOf, x, nameOf, H, seasonsShown, d, onReport }) {
    const adv = C.sumBatting(seasonsShown.map((se) => (se.show || {})[x.id]));
    const trend = x.last5.obp != null && x.prior.obp != null && x.prior.pa >= 8 ? x.last5.obp - x.prior.obp : null;
    const spark = x.log.map((q) => ((q.ab + q.bb) ? (q.h + q.bb) / (q.ab + q.bb) : 0));
    const SW = 200, SH = 34;
    return html`<div className="ins-pcard">
      <div className="ins-line">
        ${[["PA", x.pa], ["AVG", fmt3(x.avg)], ["OBP", fmt3(x.obp)], ["SLG", fmt3(x.slg)], ["K%", pct(x.kPct)], ["BB%", pct(x.bbPct)], ["SB", x.sb], ["RV+", Math.round(x.rv)]].map(([k, v]) => html`<div key=${k}><small>${k}</small><b>${v}</b></div>`)}
      </div>
      <${DevList} d=${d} />
      <div className="ins-row2">
        <div><small>Avg lineup spot</small><b>${f1(x.slot)}</b><span className="dim small"> · production ranks ${x.rk && x.rk.rv ? ord(x.rk.rv) : "–"}</span></div>
        <div><small>Last 5 games</small><b>${fmt3(x.last5.obp)} OBP</b>${trend != null ? html`<span className=${trend >= 0.1 ? "wtxt small" : trend <= -0.1 ? "ltxt small" : "dim small"}> ${trend >= 0 ? "▲" : "▼"} ${fmt3(Math.abs(trend))} vs before</span>` : null}</div>
      </div>
      ${spark.length > 2 ? html`<div><small className="dim">On-base by game</small>
        <svg viewBox=${`0 0 ${SW} ${SH}`} className="ins-spark">
          <line x1="0" x2=${SW} y1=${SH - 2 - (SH - 6) * 0.5} y2=${SH - 2 - (SH - 6) * 0.5} className="grid" />
          ${spark.map((v, i) => html`<circle key=${i} cx=${4 + i * ((SW - 8) / Math.max(1, spark.length - 1))} cy=${SH - 3 - (SH - 6) * v} r="3" fill=${x.log[i].res === "W" ? WIN : LOSS} />`)}
        </svg><small className="dim">Each dot is a game (blue win, orange loss); higher = on base more. Middle line = .500.</small></div>` : null}
      ${adv ? html`<div className="ins-adv">${[[qabOf ? "GC QAB%" : "QAB%", adv["QAB%"] != null ? Math.round(parseFloat(adv["QAB%"])) + "%" : null], ["Contact%", adv["C%"] != null ? Math.round(parseFloat(adv["C%"])) + "%" : null], ["Pitches/PA", adv["PS/PA"]], ["2-strike battles", adv["2S+3%"] != null ? Math.round(parseFloat(adv["2S+3%"])) + "%" : null], ["AVG w/ RISP", adv["BA/RISP"]]].filter((q) => q[1] != null && q[1] !== "-" && q[1] !== "").map(([k, v]) => html`<span key=${k}><small>${k}</small> <b>${v}</b></span>`)}<small className="dim"> (GameChanger season export)</small></div>` : null}
      <button className="chip sm" onClick=${() => onReport(x.id)}>📋 Report card</button>

    </div>`;
  }

  /* ---------- lineup check & eye test ---------- */
  function BiasChecks({ H, nameOf, ratings, gone }) {
    const lc = A.lineupCheck(H).filter((x) => !gone(x.id));
    return html`<div>
      <div className="ins-sub">Lineup spot vs production</div>
      ${lc.length ? lc.map((x) => html`<div key=${x.id} className="ins-bias">
        <span className=${"ins-arrow " + (x.gap > 0 ? "up" : "down")}>${x.gap > 0 ? "▲" : "▼"}</span>
        <div><b>${nameOf(x.id)}</b> <span className="dim small">${x.gap > 0 ? "move up" : "move down"}</span><br/><span className="small">Produces like the ${ord(x.prodRank)}-best hitter, has batted ${f1(x.slot)} on average (${ord(x.slotRank)} highest).</span></div>
      </div>`) : html`<div className="dim small">Lineup spots line up with production. Nothing off by 3+ places.</div>`}

    </div>`;
  }

  /* ---------- pitching ---------- */
  const PCOLS = [
    ["ipN", "IP", (x) => x.ip, false],
    ["r6", "R/" + C.PER, (x) => f1(x.raInn * C.PER), true],
    ["era", "ERA", (x) => f1(x.era), true],
    ["whip", "WHIP", (x) => (x.whip == null ? "–" : x.whip.toFixed(2)), true],
    ["bbInn", "BB/inn", (x) => (x.bbInn == null ? "–" : x.bbInn.toFixed(2)), true],
    ["sPct", "Strike%", (x) => pct(x.sPct), false],
    ["pInn", "P/inn", (x) => f1(x.pInn), true],
    ["gs", "GS", (x) => x.gs, false],
  ];
  function Pitching({ P, nameOf, seasonsShown, PD, onReport }) {
    const [sort, setSort] = useState("ipN");
    const [who, setWho] = useState("");          // selected pitcher (table row or dropdown)
    const [sel, setSel] = useState(null);        // selected dot
    const val = (x, k) => (k === "r6" ? x.raInn : x[k]);
    const col = PCOLS.find((c) => c[0] === sort);
    const list = P.list.filter((x) => x.outs >= 3).sort((a, b) => { const va = val(a, sort), vb = val(b, sort); if (va == null) return 1; if (vb == null) return -1; return col[3] ? va - vb : vb - va; });
    const W = 340, H = 180, L = 30, B = 22, ymax = 6;
    // strike % axis runs 30%–100%; anything lower sits on the left edge
    const X = (s) => L + ((Math.max(0.3, Math.min(1, s)) - 0.3) / 0.7) * (W - L - 20), Y = (r) => H - B - (Math.min(r, ymax) / ymax) * (H - B - 8);
    const apps = P.apps;
    const mine = who ? apps.filter((a) => a.id === who) : apps;
    const s = sel != null ? apps[sel] : null;
    const adv = (id) => C.sumPitching(seasonsShown.map((se) => (se.pitch || {})[id]));
    const fps = (id) => { const p = adv(id); return p ? p["FPS%"] : null; };
    const pick = (id) => { setWho(who === id ? "" : id); setSel(null); };
    const split = (A) => { const o = A.reduce((t, a) => t + a.outs, 0), r = A.reduce((t, a) => t + a.r, 0); return o ? r / (o / 3) : null; };
    const hi = mine.filter((a) => a.sPct >= 0.6), lo = mine.filter((a) => a.sPct < 0.5);
    return html`<div>
      <div className="stwrap"><table className="stbl">
        <thead><tr><th className="stick">Pitcher</th>${PCOLS.map(([k, l]) => html`<th key=${k} className=${sort === k ? "on" : ""} onClick=${() => setSort(k)}>${l}</th>`)}<th>1st-pitch strike%</th></tr></thead>
        <tbody>${list.map((x) => html`<tr key=${x.id} onClick=${() => pick(x.id)} className=${who === x.id ? "sel" : ""}><td className="stick">${nameOf(x.id)}</td>${PCOLS.map(([k, , f]) => html`<td key=${k}>${f(x)}</td>`)}<td>${fps(x.id) || "–"}</td></tr>`)}</tbody>
      </table></div>
      <div className="dim small" style=${{ margin: "4px 0 10px" }}>R/${C.PER} = runs allowed per ${C.PER} innings (earned or not; ${C.PER === 6 ? "youth defense" : "defense"} matters). Tap a column to sort; tap a pitcher for his card.</div>
      ${who ? html`<${PitcherCard} id=${who} P=${P} PD=${PD} adv=${adv(who)} nameOf=${nameOf} onReport=${onReport} />` : null}
      <div className="row" style=${{ justifyContent: "space-between", alignItems: "center", margin: "12px 0 6px", gap: 8 }}>
        <div className="ins-sub" style=${{ margin: 0 }}>Every outing: strikes vs runs</div>
        <select className="ins-select" value=${who} onChange=${(e) => { setWho(e.target.value); setSel(null); }}>
          <option value="">All pitchers</option>
          ${list.map((x) => html`<option key=${x.id} value=${x.id}>${nameOf(x.id)}</option>`)}
        </select>
      </div>
      <svg viewBox=${`0 0 ${W} ${H}`} className="ins-svg" role="img" aria-label="Strike percentage versus runs per inning for each outing">
        ${[0, 2, 4, 6].map((v) => html`<g key=${v}><line x1=${L} x2=${W - 8} y1=${Y(v)} y2=${Y(v)} className="grid" /><text x=${L - 4} y=${Y(v) + 3} className="tick" textAnchor="end">${v}${v === 6 ? "+" : ""}</text></g>`)}
        ${[0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map((v) => html`<g key=${v}><line x1=${X(v)} x2=${X(v)} y1=${8} y2=${H - B} className=${v === 0.6 ? "ax0" : "grid"} /><text x=${X(v)} y=${H - 6} className="tick" textAnchor="middle">${Math.round(v * 100)}%</text></g>`)}
        ${apps.map((a, i) => {
          const on = !who || a.id === who;
          return html`<g key=${i} onClick=${() => setSel(sel === i ? null : i)} style=${{ cursor: "pointer" }}>
            <circle cx=${X(a.sPct)} cy=${Y(a.rPerInn == null ? ymax : a.rPerInn)} r="11" fill="transparent" />
            <circle cx=${X(a.sPct)} cy=${Y(a.rPerInn == null ? ymax : a.rPerInn)} r=${on && who ? 6 : 5} fill=${on ? US : "#5b6270"} stroke="#141922" strokeWidth="2" opacity=${on ? (sel == null || sel === i ? 0.95 : 0.35) : 0.25} />
          </g>`;
        })}
      </svg>
      <div className="ins-legend"><span>Across: strike %</span><span>Up: runs allowed per inning</span>${who ? html`<span><i style=${{ background: US }}></i>${nameOf(who)}</span><span><i style=${{ background: "#5b6270" }}></i>rest of staff</span>` : null}</div>
      ${s ? html`<div className="ins-tip"><b>${nameOf(s.id)}</b> · ${md(s.date)} ${s.opp} · ${A.ipText(s.outs)} IP, ${s.r} R, ${s.bb} BB, ${s.pitches} pitches (${pct(s.sPct)} strikes)</div>` : html`<div className="dim small">Tap a dot for that outing. Pick a pitcher above or in the table to see just his.</div>`}
      ${hi.length && lo.length ? html`<div className="ins-split">
        <div><small>${who ? nameOf(who) + ": " : ""}60%+ strikes</small><b>${f1(split(hi))}</b><small>runs/inning · ${hi.length} outing${hi.length === 1 ? "" : "s"}</small></div>
        <div><small>Under 50%</small><b>${f1(split(lo))}</b><small>runs/inning · ${lo.length} outing${lo.length === 1 ? "" : "s"}</small></div>
      </div>` : who && mine.length ? (() => {
        const midN = mine.length - hi.length - lo.length;
        const part = (A, label) => (A.length ? `${A.length} ${label} (${f1(split(A))} runs/inning)` : null);
        return html`<div className="dim small" style=${{ marginTop: 6 }}>${nameOf(who)}: ${[part(hi, "at 60%+ strikes"), midN ? `${midN} at 50–60% (${f1(split(mine.filter((a) => a.sPct >= 0.5 && a.sPct < 0.6)))} runs/inning)` : null, part(lo, "under 50%")].filter(Boolean).join(" · ")}.</div>`;
      })() : null}
    </div>`;
  }

  function PitcherCard({ id, P, PD, adv, nameOf, onReport }) {
    const x = P.list.find((q) => q.id === id), d = PD[id];
    if (!x) return null;
    const outs = P.apps.filter((a) => a.id === id);
    const longest = outs.reduce((m, a) => Math.max(m, a.pitches), 0), avgP = outs.length ? Math.round(outs.reduce((t, a) => t + a.pitches, 0) / outs.length) : null;
    const g = (k) => (adv && adv[k] != null && adv[k] !== "" && adv[k] !== "-" ? adv[k] : null);
    return html`<div className="ins-pcard">
      <div className="row" style=${{ justifyContent: "space-between", alignItems: "baseline" }}><b style=${{ fontSize: 16 }}>${nameOf(id)}</b><span className="dim small">${x.app} outings · ${x.gs} starts${x.gs ? ` (${x.w}-${x.l})` : ""}</span></div>
      <div className="ins-line">
        ${[["IP", x.ip], ["R/" + C.PER, f1(x.raInn * C.PER)], ["ERA", f1(x.era)], ["WHIP", x.whip == null ? "–" : x.whip.toFixed(2)], ["Strike%", pct(x.sPct)], ["BB/inn", x.bbInn == null ? "–" : x.bbInn.toFixed(2)], ["K", x.so], ["P/inn", f1(x.pInn)]].map(([k, v]) => html`<div key=${k}><small>${k}</small><b>${v}</b></div>`)}
      </div>
      ${adv ? html`<div className="ins-adv">${[["1st-pitch strikes", g("FPS%") && Math.round(parseFloat(g("FPS%"))) + "%"], ["Opp. AVG", g("BAA")], ["1-2-3 innings", g("123INN")], ["Leadoff outs", g("LOO")], ["No-walk innings", g("0BBINN")], ["Steals allowed", g("SB")], ["HBP", g("HBP")], ["Wild pitches", g("WP")]].filter((q) => q[1] != null).map(([k, v]) => html`<span key=${k}><small>${k}</small> <b>${v}</b></span>`)}</div>` : null}
      ${outs.length ? html`<div className="dim small">Pitch counts: ${avgP} per outing on average, longest ${longest}.</div>` : null}
      <${DevList} d=${d} />
      ${outs.length ? html`<div><small className="ins-dev-h">Outings</small>
        <div className="stwrap"><table className="stbl"><thead><tr><th className="stick">Date</th><th>Opp</th><th>IP</th><th>R</th><th>BB</th><th>Pitches</th><th>Strike%</th></tr></thead>
          <tbody>${outs.map((a, i) => html`<tr key=${i}><td className="stick">${md(a.date)}</td><td style=${{ textAlign: "left", maxWidth: 110, overflow: "hidden", textOverflow: "ellipsis" }}>${a.opp}</td><td>${A.ipText(a.outs)}</td><td>${a.r}</td><td>${a.bb}</td><td>${a.pitches}</td><td>${pct(a.sPct)}</td></tr>`)}</tbody></table></div>
      </div>` : null}
      ${!String(id).startsWith("guest:") ? html`<button className="chip sm" onClick=${() => onReport(id)}>📋 Report card</button>` : null}
    </div>`;
  }

  /* ---------- report cards (shareable) ---------- */
  const H2C = "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js";
  let h2cLoading = null;
  const loadH2C = () => window.html2canvas ? Promise.resolve(window.html2canvas) : (h2cLoading = h2cLoading || new Promise((res, rej) => {
    const sc = document.createElement("script"); sc.src = H2C; sc.onload = () => res(window.html2canvas); sc.onerror = () => { h2cLoading = null; rej(new Error("Couldn't load the image maker. Check your connection.")); }; document.head.appendChild(sc);
  }));
  const JSPDF = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
  let pdfLoading = null;
  const loadPDF = () => (window.jspdf ? Promise.resolve(window.jspdf) : (pdfLoading = pdfLoading || new Promise((res, rej) => {
    const sc = document.createElement("script"); sc.src = JSPDF; sc.onload = () => res(window.jspdf); sc.onerror = () => { pdfLoading = null; rej(new Error("Couldn't load the PDF maker. Check your connection.")); }; document.head.appendChild(sc);
  })));
  const WORD_CLASS = { Strength: "rc-good", Solid: "rc-mid", "Growth area": "rc-grow" };
  function Meters({ areas }) {
    return html`<div className="rc-meters">${areas.map((a) => html`<div key=${a.label} className="rc-meter">
      <span className="rc-ml">${a.label}</span>
      <span className="rc-track"><i style=${{ left: `calc(${Math.round(a.v * 100)}% - 6px)` }}></i></span>
      <span className=${"rc-word " + WORD_CLASS[a.word]}>${a.word}</span>
    </div>`)}</div>`;
  }
  function ReportCard({ Sheet, id, nameOf, team, H, D, P, PD, seasonsShown, scope, games, onClose }) {
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState("");
    const h = H.list.find((x) => x.id === id), d = D[id], pd = PD[id], pl = P.list.find((x) => x.id === id);
    const advB = C.sumBatting(seasonsShown.map((se) => (se.show || {})[id]));
    const num = advB && advB.Number ? advB.Number : (String((team.roster.find((p) => p.id === id) || {}).name || "").match(/(\d+)\s*$/) || [])[1];
    const m = d ? d.m : null;
    const card = React.useRef(null);
    const [preview, setPreview] = useState(null);   // image shown in place when the phone can't share a file
    // the phone's back button / swipe closes the report instead of leaving the app
    React.useEffect(() => {
      history.pushState({ cruReport: true }, "");
      const onPop = () => onClose();
      addEventListener("popstate", onPop);
      return () => removeEventListener("popstate", onPop);
    }, []); // eslint-disable-line
    const close = () => { if (history.state && history.state.cruReport) history.back(); else onClose(); };
    const fname = nameOf(id).replace(/[^A-Za-z0-9]+/g, "_") + "_report_card";
    const make = async (kind) => {
      setBusy(kind); setMsg(""); setPreview(null);
      try {
        const h2c = await loadH2C();
        const canvas = await h2c(card.current, { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false });
        let file;
        if (kind === "pdf") {
          const { jsPDF } = await loadPDF();
          const w = 612, h = Math.round((canvas.height / canvas.width) * w);   // letter width, height to fit the card
          const doc = new jsPDF({ unit: "pt", format: [w, Math.max(h, 400)] });
          doc.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, w, h);
          file = new File([doc.output("blob")], fname + ".pdf", { type: "application/pdf" });
        } else {
          const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
          file = new File([blob], fname + ".png", { type: "image/png" });
        }
        if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: `${nameOf(id)} report card` });
        else if (kind === "img") setPreview(canvas.toDataURL("image/png"));
        else { setPreview(canvas.toDataURL("image/png")); setMsg("This phone can't share a PDF from here, so here's the image instead."); }
      } catch (e) { if (e && e.name !== "AbortError") setMsg(e.message || "Couldn't make the file."); }
      setBusy(false);
    };
    return html`<${Sheet} title="Report card" onClose=${close} tall>
        <div className="row rc-actions" style=${{ gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
          <button className="chip sm" onClick=${close}>← Back</button>
          <button className="chip sm on" onClick=${() => make("img")} disabled=${!!busy}>${busy === "img" ? "Making image…" : "Share image"}</button>
          <button className="chip sm on" onClick=${() => make("pdf")} disabled=${!!busy}>${busy === "pdf" ? "Making PDF…" : "Share PDF"}</button>
        </div>
        ${preview ? html`<div className="rc-preview"><div className="small" style=${{ marginBottom: 6 }}>Press and hold the image to save or share it.</div><img src=${preview} alt="Report card" /><button className="chip sm" onClick=${() => setPreview(null)}>Close image</button></div>` : null}
        ${msg ? html`<div className="small" style=${{ marginBottom: 6 }}>${msg}</div>` : null}
        <textarea className="notes" rows="2" value=${note} onChange=${(e) => setNote(e.target.value)} placeholder="Optional coach's note to include (not saved)"></textarea>
        <div className="rc" ref=${card}>
          <div className="rc-head">
            <img src=${window.CRU_LOGO} alt="" />
            <div><div className="rc-team">${String(team.name || window.DM_TEAM.label).toUpperCase()} BASEBALL</div><div className="rc-kind">Player report · Spring 2027</div></div>
          </div>
          <div className="rc-name">${nameOf(id)}${num ? html` <span>#${num}</span>` : null}</div>
          <div className="rc-basis">Based on ${scope} · ${h ? `${h.g} games, ${h.pa} trips to the plate` : "no hitting games"}${pl ? ` · ${pl.ip} innings pitched` : ""}</div>
          ${h && m ? html`<div className="rc-sec">
            <div className="rc-st">At the plate</div>
            <div className="rc-stats">${[["AVG", fmt3(m.avg)], ["OBP", fmt3(m.obp)], ["XBH", m.xbh || 0], ["Walks", P0w(m.bbPct)], ["K%", P0w(m.kPct)], ["SB", m.sb || 0]].map(([k, v]) => html`<div key=${k}><b>${v}</b><small>${k}</small></div>`)}</div>
            <${Meters} areas=${d.areas} />
          </div>` : null}
          ${pd && pl && pl.outs >= 3 ? html`<div className="rc-sec">
            <div className="rc-st">On the mound</div>
            <div className="rc-stats">${[["IP", pl.ip], ["Strike%", pct(pd.m.sPct)], ["1st strike", pd.m.fps != null ? pct(pd.m.fps) : "–"], ["BB/inn", pl.bbInn == null ? "–" : pl.bbInn.toFixed(1)], ["K", pl.so], ["R/6", f1(pl.raInn * 6)]].map(([k, v]) => html`<div key=${k}><b>${v}</b><small>${k}</small></div>`)}</div>
            <${Meters} areas=${pd.areas} />
          </div>` : null}
          ${(d && d.strengths.length) || (pd && pd.strengths.length) ? html`<div className="rc-sec">
            <div className="rc-st">Strengths</div>
            ${[...(d ? d.strengths : []), ...(pd && pl && pl.outs >= 3 ? pd.strengths.map((x) => ({ ...x, title: x.title + " (pitching)" })) : [])].slice(0, 4).map((x, i) => html`<div key=${i} className="rc-li"><span className="rc-ck">✓</span><div><b>${x.title}.</b> ${x.detail}</div></div>`)}
          </div>` : null}
          <div className="rc-sec">
            <div className="rc-st">Spring focus</div>
            ${[...(d ? d.focus.slice(0, 2) : []), ...(pd && pl && pl.outs >= 3 ? pd.focus.slice(0, 1).map((x) => ({ ...x, title: x.title + " (pitching)" })) : [])].slice(0, 3).map((x, i) => html`<div key=${i} className="rc-li"><span className="rc-n">${i + 1}</span><div><b>${x.title}.</b> ${x.detail}<div className="rc-how">How: ${x.how}</div></div></div>`)}
          </div>
          ${note.trim() ? html`<div className="rc-sec rc-note"><div className="rc-st">Coach's note</div><div>${note}</div></div>` : null}
          <div className="rc-foot">Measured against ${window.DM_TEAM.label} teammates · built from GameChanger stats and box scores</div>
        </div>
        <button className="chip rc-back" onClick=${close}>← Back to Insights</button>
    <//>`;
  }
  const P0w = (x) => (x == null || !isFinite(x) ? "–" : `${Math.round(x * 100)}%`);

  function ReportPicker({ ids, nameOf, onPick }) {
    return html`<div className="ins-rcgrid">${ids.map((id) => html`<button key=${id} className="chip sm" onClick=${() => onPick(id)}>${nameOf(id)}</button>`)}</div>`;
  }

  /* ---------- the tab ---------- */
  function InsightsTab(props) {
    const { ctx, Splits, Sheet } = props;
    const { team, games, stats, ratings } = ctx;
    const [season, setSeason] = useState("all");
    const [kind, setKind] = useState("all");
    const labels = C.seasonLabels(games, stats);
    const all = C.allResults(games, stats);
    const list = all.filter((g) => (season === "all" || g.season === season) && (kind === "all" || g.kind === kind));
    const rec = C.counted(list, kind), skipped = list.length - rec.length;
    const boxed = list.filter((g) => g.box && g.box.batting && g.box.batting.length);
    const seasonsShown = ((stats && stats.seasons) || []).filter((se) => season === "all" || se.label === season);
    const tc = (t) => String(t).replace(/\b(\w)(\w*)/g, (w, a, b) => (w.length <= 2 ? w.toUpperCase() : a + b.toLowerCase()));
    const nameOf = (id) => { if (String(id).startsWith("guest:")) return tc(String(id).slice(6)) + " (guest)"; return tc(C.playerName(team, stats, id).replace(/\s*[-#]\s*\d+\s*$/, "").trim()); };
    const gone = (id) => C.hasLeft(team, id);
    const nameTag = (id) => nameOf(id) + (gone(id) ? " (left)" : "");
    const R = {};
    const [report, setReport] = useState(null);
    // the coach's own quality at-bat count, where there is one, in place of GameChanger's
    const qabOf = window.DM_TEAM.relentless ? window.CRU_REL.qabOf(ctx, season, kind) : null;
    const withQab = (line, id) => (line && qabOf && qabOf[id] != null ? { ...line, "QAB%": (qabOf[id] * 100).toFixed(2) } : line);
    const data = useMemo(() => {
      const H = A.hitterLines(boxed), P = A.pitcherLines(list);
      const advB = {}, advP = {};
      H.list.forEach((h) => { advB[h.id] = withQab(C.sumBatting(seasonsShown.map((se) => (se.show || {})[h.id])), h.id); });
      P.list.forEach((x) => { advP[x.id] = C.sumPitching(seasonsShown.map((se) => (se.pitch || {})[x.id])); });
      return { T: A.team(rec), take: A.takeaways(list, nameOf, R, gone, rec), wl: A.winsVsLosses(boxed.filter((g) => rec.includes(g))), inn: A.byInning(boxed),
        H, P, D: A.hitterDevelopment(H, advB), PD: A.pitcherDevelopment(P, advP) };
    }, [JSON.stringify(list.map((g) => [g.date, g.us, g.them, g.kind, !!g.box])), JSON.stringify(R), JSON.stringify([team.roster, team.former]), JSON.stringify(qabOf)]); // eslint-disable-line
    const scope = (season === "all" ? "All seasons" : season) + (kind === "all" ? "" : " · " + C.kindLabel(kind));
    return html`<div className="season ins">
      <div className="fbar">
        <div className="row" style=${{ gap: 4, flexWrap: "wrap" }}>
          ${[["all", "All seasons"], ...labels.map((l) => [l, l])].map(([v, l]) => html`<button key=${v} className=${"chip sm" + (season === v ? " on" : "")} onClick=${() => setSeason(v)}>${l}</button>`)}
        </div>
        <div className="row" style=${{ gap: 4, marginTop: 6, flexWrap: "wrap" }}>
          ${[["all", "All games"], ...C.KINDS].map(([v, l]) => html`<button key=${v} className=${"chip sm" + (kind === v ? " on" : "")} onClick=${() => setKind(v)}>${l}</button>`)}
        </div>
      </div>
      ${!list.length ? html`<div className="panel" style=${{ marginTop: 12 }}><b>No games yet for ${scope}.</b><div className="dim small" style=${{ marginTop: 4 }}>Insights fill in as games are marked final. Import each game's box score (Stats tab → 📄 Box score) for hitting, pitching and inning detail.</div></div>` : html`
        <${Kpis} T=${data.T} />
        ${skipped ? html`<div className="dim small" style=${{ margin: "6px 2px 0" }}>${skipped} scrimmage${skipped === 1 ? " isn't" : "s aren't"} counted in the record. Player stats below include ${skipped === 1 ? "it" : "them"}.</div>` : null}
        <${Section} title="What the data says" sub=${`${scope} · ${list.length} games${boxed.length < list.length ? `, ${boxed.length} with box scores` : ""}`}><${Takeaways} items=${data.take} /><//>
        <${Section} title="Game by game" sub="Margin of each game, oldest to newest"><${GameFlow} games=${list} onOpen=${(g) => ctx.setSheet({ game: g })} /><//>
        ${data.wl.length ? html`<${Section} title="What wins games" sub="Per-game averages, ranked by how much they differ between wins and losses"><${WinsLosses} rows=${data.wl} /><//>` : null}
        ${window.DM_TEAM.relentless ? html`<${Section} title="Relentless Scoring" sub="How the scoring lines up with winning, and where points come and go"><${window.CRU_REL.InsightsBlock} ...${ctx} season=${season} kind=${kind} nameOf=${nameOf} gone=${gone} WinsLosses=${WinsLosses} /><//><${Section} title="Quality at-bats" sub="The coach's own count: how it lines up with winning, and who's trending"><${window.CRU_REL.QabInsights} ...${ctx} season=${season} kind=${kind} nameOf=${nameOf} gone=${gone} /><//>` : null}
        ${data.inn.length ? html`<${Section} title="Inning by inning" sub="Where runs are scored and allowed"><${Innings} rows=${data.inn} /><//>` : null}
        ${data.H.list.length ? html`<${Section} title="Hitters" sub="Tap a kid for his card: strengths, what to work on, and how"><${Hitters} qabOf=${qabOf} H=${data.H} nameOf=${nameTag} seasonsShown=${seasonsShown} D=${data.D} onReport=${setReport} /><//>` : null}
        ${data.H.list.length ? html`<${Section} title="Player trends" sub="How each kid is moving through the season"><${window.CRU_EXTRAS.Trends} games=${list} nameOf=${nameOf} gone=${gone} /><//>` : null}
        ${data.H.list.length ? html`<${Section} title=${window.DM_TEAM.leadersOnly ? "Team leaders" : "Season awards"} sub=${`${scope} · current players only`}><${window.CRU_EXTRAS.SeasonAwards} games=${list} H=${data.H} P=${data.P} adv=${kind === "all" ? (id) => withQab(C.sumBatting(seasonsShown.map((se) => (se.show || {})[id])), id) : () => null} nameOf=${nameOf} gone=${gone} scope=${scope} say=${ctx.say} /><//>` : null}
        ${data.H.list.length ? html`<${Section} title="Lineup check" sub="Where kids have batted vs how they've produced"><${BiasChecks} H=${data.H} gone=${gone} nameOf=${nameOf} ratings=${R} /><//>` : null}
        ${data.P.list.length ? html`<${Section} title="Pitching" sub="Tap a pitcher for his card; pick one to filter the chart"><${Pitching} P=${data.P} nameOf=${nameTag} seasonsShown=${seasonsShown} PD=${data.PD} onReport=${setReport} /><//>` : null}
        ${data.H.list.length ? html`<${Section} title="Player report cards" sub="Hitting and pitching in one page per kid: strengths, spring focus, and how. Share as an image or PDF."><${ReportPicker} ids=${team.roster.map((p) => p.id).filter((id) => data.D[id] || data.PD[id])} nameOf=${nameOf} onPick=${setReport} /><//>` : null}
        ${report ? html`<${ReportCard} key=${report} Sheet=${Sheet} id=${report} nameOf=${nameOf} team=${team} H=${data.H} D=${data.D} P=${data.P} PD=${data.PD} seasonsShown=${seasonsShown} scope=${seasonsShown.length ? seasonsShown.map((x) => x.label).join(" + ") : scope} games=${list} onClose=${() => setReport(null)} />` : null}
        ${Splits ? html`<section className="ins-sec ins-splits"><${Splits} ...${ctx} list=${rec} scope=${scope} nameFmt=${nameTag} /></section>` : null}
        <details className="ins-how"><summary>How these numbers work</summary>
          <p><b>Expected record</b> uses the run-differential (Pythagorean) formula: teams that outscore opponents by this much usually win this share of games. A gap means close-game luck or close-game execution.</p>
          <p><b>Run value+</b> weights each outcome by the runs it's typically worth (walk .69, single .89, double 1.27, triple 1.62, HR 2.10, steal .20), per plate appearance, vs the team. 100 = team average. Small samples are pulled toward 100 (30 plate appearances of "average" are mixed in).</p>
          <p><b>What wins games</b> compares averages in wins vs losses and ranks them by effect size (difference ÷ typical game-to-game spread).</p>
          <p><b>Lineup check</b> compares each regular's average batting spot with his Run value+ rank and flags gaps of 3+ places.</p>
          <p>Box-score numbers can differ slightly from GameChanger's season totals (scoring corrections). Season-export stats (QAB%, contact %, first-pitch strikes) can't be split ${C.OWN_KINDS ? "by game type" : "league vs tournament"}.</p>
        </details>`}
    </div>`;
  }

  window.CRU_INSIGHTS = { InsightsTab };
})();
