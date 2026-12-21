/* Crusaders Dugout — Insights tab: a coach's dashboard over box scores, season stats and ratings. */
(function () {
  "use strict";
  const { useState, useMemo } = React;
  const html = htm.bind(React.createElement);
  const C = window.CRU, A = window.CRU_AN;
  const US = "#338ced", THEM = "#e76624";            // validated dark-surface categorical slots 1 and 2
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
            <rect x=${x} y=${top} width=${bw} height=${h} rx="3" fill=${m >= 0 ? US : THEM} opacity=${sel == null || sel === i ? 1 : 0.35} />
          </g>`;
        })}
        <polyline points=${roll.map((v, i) => `${pad + i * step + step / 2},${y(v)}`).join(" ")} fill="none" stroke="#e9ecf2" strokeWidth="2" strokeLinejoin="round" opacity=".8" />
      </svg>
      <div className="ins-legend"><span><i style=${{ background: US }}></i>Win margin</span><span><i style=${{ background: THEM }}></i>Loss margin</span><span><i className="line"></i>5-game average</span></div>
      ${s ? html`<div className="ins-tip">
        <b className=${s.us > s.them ? "wtxt" : "ltxt"}>${s.us > s.them ? "W" : s.us < s.them ? "L" : "T"} ${s.us}-${s.them}</b> ${s.home === false ? "@" : "vs."} ${s.opp} · ${md(s.date)}${s.kind === "tournament" ? " · T" : ""}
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
  function Hitters({ H, nameOf, ratings, seasonsShown }) {
    const [met, setMet] = useState("rv");
    const [open, setOpen] = useState(null);
    const M = HMET.find((m) => m[0] === met);
    const list = H.list.filter((x) => x.pa >= 5).sort((a, b) => (M[4] ? M[2](b) - M[2](a) : M[2](a) - M[2](b)));
    const vals = list.map(M[2]), mx = Math.max(...vals, 0.0001), avg = A.mean(vals);
    const base = met === "rv" ? Math.min(60, ...vals) - 5 : 0;
    const w = (v) => Math.max(2, ((v - base) / (mx - base)) * 100);
    return html`<div>
      <${Seg} value=${met} options=${HMET.map((m) => [m[0], m[1]])} onChange=${(v) => { setMet(v); setOpen(null); }} />
      <div className="ins-bars">
        ${list.map((x) => html`<div key=${x.id}>
          <button className=${"ins-bar" + (open === x.id ? " on" : "")} onClick=${() => setOpen(open === x.id ? null : x.id)}>
            <span className="nm">${nameOf(x.id)}</span>
            <span className="track"><i style=${{ width: w(M[2](x)) + "%", background: US }}></i><em style=${{ left: w(avg) + "%" }}></em></span>
            <b>${M[3](M[2](x))}</b>
          </button>
          ${open === x.id ? html`<${HitterCard} x=${x} nameOf=${nameOf} H=${H} ratings=${ratings} seasonsShown=${seasonsShown} />` : null}
        </div>`)}
      </div>
      <div className="dim small" style=${{ marginTop: 6 }}>White tick = team average. ${met === "rv" ? "Run value+ scores every walk, hit, extra base and steal by how many runs it's worth; 100 is team average. Kids with few plate appearances are pulled toward 100 until they've earned it." : ""} Tap a kid for his full card.</div>
    </div>`;
  }
  function HitterCard({ x, nameOf, H, ratings, seasonsShown }) {
    const tc = A.traitCompare(H, ratings, x.id);
    const adv = C.sumBatting(seasonsShown.map((se) => (se.show || {})[x.id]));
    const trend = x.last5.obp != null && x.prior.obp != null && x.prior.pa >= 8 ? x.last5.obp - x.prior.obp : null;
    const spark = x.log.map((q) => ((q.ab + q.bb) ? (q.h + q.bb) / (q.ab + q.bb) : 0));
    const SW = 200, SH = 34;
    return html`<div className="ins-pcard">
      <div className="ins-line">
        ${[["PA", x.pa], ["AVG", fmt3(x.avg)], ["OBP", fmt3(x.obp)], ["SLG", fmt3(x.slg)], ["K%", pct(x.kPct)], ["BB%", pct(x.bbPct)], ["SB", x.sb], ["RV+", Math.round(x.rv)]].map(([k, v]) => html`<div key=${k}><small>${k}</small><b>${v}</b></div>`)}
      </div>
      <div className="ins-row2">
        <div><small>Avg lineup spot</small><b>${f1(x.slot)}</b><span className="dim small"> · production ranks ${x.rk && x.rk.rv ? ord(x.rk.rv) : "–"}</span></div>
        <div><small>Last 5 games</small><b>${fmt3(x.last5.obp)} OBP</b>${trend != null ? html`<span className=${trend >= 0.1 ? "wtxt small" : trend <= -0.1 ? "ltxt small" : "dim small"}> ${trend >= 0 ? "▲" : "▼"} ${fmt3(Math.abs(trend))} vs before</span>` : null}</div>
      </div>
      ${spark.length > 2 ? html`<div><small className="dim">On-base by game</small>
        <svg viewBox=${`0 0 ${SW} ${SH}`} className="ins-spark">
          <line x1="0" x2=${SW} y1=${SH - 2 - (SH - 6) * 0.5} y2=${SH - 2 - (SH - 6) * 0.5} className="grid" />
          ${spark.map((v, i) => html`<circle key=${i} cx=${4 + i * ((SW - 8) / Math.max(1, spark.length - 1))} cy=${SH - 3 - (SH - 6) * v} r="3" fill=${x.log[i].res === "W" ? US : THEM} />`)}
        </svg><small className="dim">Each dot is a game (blue win, orange loss); higher = on base more. Middle line = .500.</small></div>` : null}
      ${adv ? html`<div className="ins-adv">${[["QAB%", adv["QAB%"] != null ? Math.round(parseFloat(adv["QAB%"])) + "%" : null], ["Contact%", adv["C%"] != null ? Math.round(parseFloat(adv["C%"])) + "%" : null], ["Pitches/PA", adv["PS/PA"]], ["2-strike battles", adv["2S+3%"] != null ? Math.round(parseFloat(adv["2S+3%"])) + "%" : null], ["AVG w/ RISP", adv["BA/RISP"]]].filter((q) => q[1] != null && q[1] !== "-" && q[1] !== "").map(([k, v]) => html`<span key=${k}><small>${k}</small> <b>${v}</b></span>`)}<small className="dim"> (GameChanger season export)</small></div>` : null}
      ${tc.length ? html`<div className="ins-eye"><small className="dim">Your rating vs what the numbers say</small>
        ${tc.map((t) => html`<div key=${t.trait} className="ins-eyerow">
          <span>${t.label}</span>
          <span className="ins-dots">${[1, 2, 3, 4, 5].map((v) => html`<i key=${v} className=${(t.rating === v ? "r" : "") + (Math.round(t.implied) === v ? " d" : "")}></i>`)}</span>
          <span className="small">${t.rating ? `You ${t.rating}` : "No rating"} · Data ${t.implied.toFixed(1)}</span>
        </div>`)}
        <small className="dim">Ring = your rating. Filled = where his numbers rank on this team. Two or more apart? Worth a second look.</small>
      </div>` : null}
    </div>`;
  }

  /* ---------- lineup check & eye test ---------- */
  function BiasChecks({ H, nameOf, ratings }) {
    const lc = A.lineupCheck(H), eye = A.eyeTest(H, ratings);
    return html`<div>
      <div className="ins-sub">Lineup spot vs production</div>
      ${lc.length ? lc.map((x) => html`<div key=${x.id} className="ins-bias">
        <span className=${"ins-arrow " + (x.gap > 0 ? "up" : "down")}>${x.gap > 0 ? "▲" : "▼"}</span>
        <div><b>${nameOf(x.id)}</b> <span className="dim small">${x.gap > 0 ? "move up" : "move down"}</span><br/><span className="small">Produces like the ${ord(x.prodRank)}-best hitter, has batted ${f1(x.slot)} on average (${ord(x.slotRank)} highest).</span></div>
      </div>`) : html`<div className="dim small">Lineup spots line up with production. Nothing off by 3+ places.</div>`}
      <div className="ins-sub" style=${{ marginTop: 12 }}>Your ratings vs the numbers</div>
      ${eye.length ? eye.slice(0, 8).map((x, i) => html`<div key=${i} className="ins-bias">
        <span className=${"ins-arrow " + (x.diff > 0 ? "down" : "up")}>${x.diff > 0 ? "▼" : "▲"}</span>
        <div><b>${nameOf(x.id)}</b> <span className="dim small">${x.label}</span><br/><span className="small">You: ${x.rating} · Data: ${x.implied.toFixed(1)} (${x.what}${x.value ? ` ${x.value}` : ""}, ${x.rankText} on the team)</span></div>
      </div>`) : html`<div className="dim small">Your ratings match the numbers within a point and a half for every kid with 20+ plate appearances.</div>`}
      <div className="dim small" style=${{ marginTop: 6 }}>The data side ranks each kid against his own teammates, so it always spreads 1–5. Use it to question a rating, not to replace your eye. ${H.list.length ? "" : ""}</div>
    </div>`;
  }

  /* ---------- pitching ---------- */
  const PCOLS = [
    ["ipN", "IP", (x) => x.ip, false],
    ["r6", "R/6", (x) => f1(x.raInn * 6), true],
    ["era", "ERA", (x) => f1(x.era), true],
    ["whip", "WHIP", (x) => (x.whip == null ? "–" : x.whip.toFixed(2)), true],
    ["bbInn", "BB/inn", (x) => (x.bbInn == null ? "–" : x.bbInn.toFixed(2)), true],
    ["sPct", "Strike%", (x) => pct(x.sPct), false],
    ["pInn", "P/inn", (x) => f1(x.pInn), true],
    ["gs", "GS", (x) => x.gs, false],
  ];
  function Pitching({ P, nameOf, seasonsShown }) {
    const [sort, setSort] = useState("ipN");
    const [sel, setSel] = useState(null);
    const val = (x, k) => (k === "r6" ? x.raInn : x[k]);
    const col = PCOLS.find((c) => c[0] === sort);
    const list = P.list.filter((x) => x.outs >= 3).sort((a, b) => { const va = val(a, sort), vb = val(b, sort); if (va == null) return 1; if (vb == null) return -1; return col[3] ? va - vb : vb - va; });
    // scatter: strike% vs runs per inning, one dot per outing
    const W = 340, H = 180, L = 30, B = 22, ymax = 6;
    const X = (s) => L + ((s - 0.3) / 0.5) * (W - L - 8), Y = (r) => H - B - (Math.min(r, ymax) / ymax) * (H - B - 8);
    const apps = P.apps.filter((a) => a.sPct >= 0.3 && a.sPct <= 0.8);
    const s = sel != null ? apps[sel] : null;
    const fps = (id) => { const p = C.sumPitching(seasonsShown.map((se) => (se.pitch || {})[id])); return p ? p["FPS%"] : null; };
    return html`<div>
      <div className="stwrap"><table className="stbl">
        <thead><tr><th className="stick">Pitcher</th>${PCOLS.map(([k, l]) => html`<th key=${k} className=${sort === k ? "on" : ""} onClick=${() => setSort(k)}>${l}</th>`)}<th>1st-pitch strike%</th></tr></thead>
        <tbody>${list.map((x) => html`<tr key=${x.id}><td className="stick">${nameOf(x.id)}</td>${PCOLS.map(([k, , f]) => html`<td key=${k}>${f(x)}</td>`)}<td>${fps(x.id) || "–"}</td></tr>`)}</tbody>
      </table></div>
      <div className="dim small" style=${{ margin: "4px 0 10px" }}>R/6 = runs allowed per 6 innings (earned or not; youth defense matters). Tap a column to sort; lower is better for R/6, ERA, WHIP, BB/inn, P/inn.</div>
      <div className="ins-sub">Every outing: strikes vs runs</div>
      <svg viewBox=${`0 0 ${W} ${H}`} className="ins-svg" role="img" aria-label="Strike percentage versus runs per inning for each outing">
        ${[0, 2, 4, 6].map((v) => html`<g key=${v}><line x1=${L} x2=${W - 8} y1=${Y(v)} y2=${Y(v)} className="grid" /><text x=${L - 4} y=${Y(v) + 3} className="tick" textAnchor="end">${v}${v === 6 ? "+" : ""}</text></g>`)}
        ${[0.4, 0.5, 0.6, 0.7].map((v) => html`<g key=${v}><line x1=${X(v)} x2=${X(v)} y1=${8} y2=${H - B} className=${v === 0.6 ? "ax0" : "grid"} /><text x=${X(v)} y=${H - 6} className="tick" textAnchor="middle">${Math.round(v * 100)}%</text></g>`)}
        ${apps.map((a, i) => html`<g key=${i} onClick=${() => setSel(sel === i ? null : i)} style=${{ cursor: "pointer" }}>
          <circle cx=${X(a.sPct)} cy=${Y(a.rPerInn == null ? ymax : a.rPerInn)} r="11" fill="transparent" />
          <circle cx=${X(a.sPct)} cy=${Y(a.rPerInn == null ? ymax : a.rPerInn)} r="5" fill=${US} stroke="#141922" strokeWidth="2" opacity=${sel == null || sel === i ? 0.95 : 0.3} />
        </g>`)}
      </svg>
      <div className="ins-legend"><span>Across: strike %</span><span>Up: runs allowed per inning</span></div>
      ${s ? html`<div className="ins-tip"><b>${nameOf(s.id)}</b> · ${md(s.date)} ${s.opp} · ${A.ipText(s.outs)} IP, ${s.r} R, ${s.bb} BB, ${s.pitches} pitches (${pct(s.sPct)} strikes)</div>` : html`<div className="dim small">Tap a dot for that outing. Most dots right of the 60% line sit low.</div>`}
      ${P.strikeSplit.hi.n && P.strikeSplit.lo.n ? html`<div className="ins-split">
        <div><small>60%+ strikes</small><b>${f1(P.strikeSplit.hi.rpi)}</b><small>runs/inning · ${P.strikeSplit.hi.n} outings</small></div>
        <div><small>Under 50%</small><b>${f1(P.strikeSplit.lo.rpi)}</b><small>runs/inning · ${P.strikeSplit.lo.n} outings</small></div>
      </div>` : null}
    </div>`;
  }

  /* ---------- the tab ---------- */
  function InsightsTab(props) {
    const { ctx, Splits } = props;
    const { team, games, stats, ratings } = ctx;
    const [season, setSeason] = useState("all");
    const [kind, setKind] = useState("all");
    const labels = C.seasonLabels(games, stats);
    const all = C.allResults(games, stats);
    const list = all.filter((g) => (season === "all" || g.season === season) && (kind === "all" || g.kind === kind));
    const boxed = list.filter((g) => g.box && g.box.batting && g.box.batting.length);
    const seasonsShown = ((stats && stats.seasons) || []).filter((se) => season === "all" || se.label === season);
    const tc = (t) => String(t).replace(/\b(\w)(\w*)/g, (w, a, b) => (w.length <= 2 ? w.toUpperCase() : a + b.toLowerCase()));
    const nameOf = (id) => { if (String(id).startsWith("guest:")) return tc(String(id).slice(6)) + " (guest)"; const p = team.roster.find((x) => x.id === id); return p ? tc(String(p.name).replace(/\s*[-#]\s*\d+\s*$/, "").trim()) : "?"; };
    const R = ratings || {};
    const data = useMemo(() => ({
      T: A.team(list), take: A.takeaways(list, nameOf, R), wl: A.winsVsLosses(boxed), inn: A.byInning(boxed),
      H: A.hitterLines(boxed), P: A.pitcherLines(list),
    }), [JSON.stringify(list.map((g) => [g.date, g.us, g.them, g.kind, !!g.box])), JSON.stringify(R), team.roster.length]); // eslint-disable-line
    const scope = (season === "all" ? "All seasons" : season) + (kind === "all" ? "" : kind === "league" ? " · League" : " · Tournament");
    return html`<div className="season ins">
      <div className="fbar">
        <div className="row" style=${{ gap: 4, flexWrap: "wrap" }}>
          ${[["all", "All seasons"], ...labels.map((l) => [l, l])].map(([v, l]) => html`<button key=${v} className=${"chip sm" + (season === v ? " on" : "")} onClick=${() => setSeason(v)}>${l}</button>`)}
        </div>
        <div className="row" style=${{ gap: 4, marginTop: 6 }}>
          ${[["all", "All games"], ["league", "League"], ["tournament", "Tournament"]].map(([v, l]) => html`<button key=${v} className=${"chip sm" + (kind === v ? " on" : "")} onClick=${() => setKind(v)}>${l}</button>`)}
        </div>
      </div>
      ${!list.length ? html`<div className="panel" style=${{ marginTop: 12 }}><b>No games yet for ${scope}.</b><div className="dim small" style=${{ marginTop: 4 }}>Insights fill in as games are marked final. Import each game's box score (Stats tab → 📄 Box score) for hitting, pitching and inning detail.</div></div>` : html`
        <${Kpis} T=${data.T} />
        <${Section} title="What the data says" sub=${`${scope} · ${list.length} games${boxed.length < list.length ? `, ${boxed.length} with box scores` : ""}`}><${Takeaways} items=${data.take} /><//>
        <${Section} title="Game by game" sub="Margin of each game, oldest to newest"><${GameFlow} games=${list} onOpen=${(g) => ctx.setSheet({ game: g })} /><//>
        ${data.wl.length ? html`<${Section} title="What wins games" sub="Per-game averages, ranked by how much they differ between wins and losses"><${WinsLosses} rows=${data.wl} /><//>` : null}
        ${data.inn.length ? html`<${Section} title="Inning by inning" sub="Where runs are scored and allowed"><${Innings} rows=${data.inn} /><//>` : null}
        ${data.H.list.length ? html`<${Section} title="Hitters" sub="From the box scores, so every filter applies"><${Hitters} H=${data.H} nameOf=${nameOf} ratings=${R} seasonsShown=${seasonsShown} /><//>` : null}
        ${data.H.list.length ? html`<${Section} title="Bias check" sub="Where your lineup and ratings disagree with the numbers"><${BiasChecks} H=${data.H} nameOf=${nameOf} ratings=${R} /><//>` : null}
        ${data.P.list.length ? html`<${Section} title="Pitching" sub="Every outing from the box scores"><${Pitching} P=${data.P} nameOf=${nameOf} seasonsShown=${seasonsShown} /><//>` : null}
        ${Splits ? html`<section className="ins-sec ins-splits"><${Splits} ...${ctx} list=${list} scope=${scope} nameFmt=${nameOf} /></section>` : null}
        <details className="ins-how"><summary>How these numbers work</summary>
          <p><b>Expected record</b> uses the run-differential (Pythagorean) formula: teams that outscore opponents by this much usually win this share of games. A gap means close-game luck or close-game execution.</p>
          <p><b>Run value+</b> weights each outcome by the runs it's typically worth (walk .69, single .89, double 1.27, triple 1.62, HR 2.10, steal .20), per plate appearance, vs the team. 100 = team average. Small samples are pulled toward 100 (30 plate appearances of "average" are mixed in).</p>
          <p><b>What wins games</b> compares averages in wins vs losses and ranks them by effect size (difference ÷ typical game-to-game spread).</p>
          <p><b>Bias check</b> ranks each kid against his teammates in the stat that measures a rated trait (contact rate, walks vs strikeouts, ISO, steals per time on base) and turns that rank into a 1–5. Kids need 20+ plate appearances. Lineup flags need a 3+ place gap.</p>
          <p>Box-score numbers can differ slightly from GameChanger's season totals (scoring corrections). Season-export stats (QAB%, contact %, first-pitch strikes) can't be split league vs tournament.</p>
        </details>`}
    </div>`;
  }

  window.CRU_INSIGHTS = { InsightsTab };
})();
