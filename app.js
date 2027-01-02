/* Dugout Manager — UI. React 18 + htm (no build step). Logic lives in logic.js (window.CRU). */
(function () {
  "use strict";
  const { useState, useEffect, useRef, useMemo, useCallback } = React;
  const html = htm.bind(React.createElement);
  const C = window.CRU, W = window.CRU_ARMS;
  const { BENCH, POSITIONS, OUT_REASONS } = C;

  const TEAM = window.DM_TEAM, TEAMS = window.DM_TEAMS;   // the team on screen; switching teams reloads the page
  const KEY = (id, k) => `dm${window.DM_TEST ? "test" : ""}:${id}:${k}`;
  // tidy up what the old one-team apps left on this phone
  try { Object.keys(localStorage).filter((x) => /^(cru|falcons|dmtest):/.test(x)).forEach((x) => localStorage.removeItem(x)); } catch (e) {}
  const LIMIT = C.LEAGUE_LIMIT;
  const LS = { tab: KEY(TEAM.id, "tab"), view: KEY(TEAM.id, "view") };
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  };

  /* ============================================================ */
  /*  Shared storage (Supabase: one "team_docs" table, every row tagged with its team)    */
  /* ============================================================ */
  const CFG = window.CRU_CONFIG || {};
  const sb = window.supabase && CFG.url && CFG.key
    ? window.supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } })
    : null;
  const CACHE = KEY(TEAM.id, "cache:v1"), WAIT = KEY(TEAM.id, "chart-waiting");

  function splitDocs(rows) {
    let team = null, ratings = null, stats = null, arms = null; const games = [], rel = {};
    rows.forEach((r) => {
      if (r.path === "meta/ratings") ratings = (r.data && r.data.players) || {};
      else if (r.path === "meta/stats") stats = r.data || { seasons: [] };
      else if (r.path === "meta/arms") arms = r.data;
      else if (r.path === "meta/team") team = C.normalizeTeam(r.data);
      else if (r.path.startsWith("games/")) { const g = C.normalizeGame(r.data); if (g) games.push(g); }
      else if (r.path.startsWith("rel/")) rel[r.path] = r.data || {};
    });
    return { team, games, ratings, stats, rel, arms: W.normalizeArms(arms) };
  }

  // chart documents merge player by player
  const mergeRel = (a, b) => ({ ...(a || {}), ...(b || {}), players: { ...((a || {}).players || {}), ...((b || {}).players || {}) } });

  function useSync(auth) {
    const cached = (() => { try { return JSON.parse(localStorage.getItem(CACHE) || "null"); } catch (e) { return null; } })();
    const [phase, setPhase] = useState(sb ? (cached ? "cached" : "loading") : "nodb");
    const [writeBlocked, setWriteBlocked] = useState(false);
    const [team, setTeamRaw] = useState(cached ? C.normalizeTeam(cached.team) : null);
    const [games, setGamesRaw] = useState(cached ? (cached.games || []).map(C.normalizeGame).filter(Boolean) : null);
    const [ratings, setRatingsRaw] = useState({});
    const ratingsRef = useRef({});
    ratingsRef.current = ratings;
    const [stats, setStatsRaw] = useState((cached && cached.stats) || { seasons: [] });
    const statsRef = useRef({ seasons: [] });
    statsRef.current = stats;
    const [arms, setArmsRaw] = useState(W.normalizeArms(cached && cached.arms));   // pitching limits + locked picks
    const armsRef = useRef(null);
    armsRef.current = arms;
    const [rel, setRelRaw] = useState((cached && cached.rel) || {});   // the Relentless Chart, one document per game
    const relRef = useRef({});
    relRef.current = rel;
    const [lastSync, setLastSync] = useState(null);
    const pending = useRef({});
    const timers = useRef({});
    const inflight = useRef({});
    const teamRef = useRef(null); const gamesRef = useRef(null);
    teamRef.current = team; gamesRef.current = games;

    // keep a copy on the phone so the lineup opens with no signal
    useEffect(() => {
      if ((!team && !games) || window.DM_SIGNED_OUT) return;
      try { localStorage.setItem(CACHE, JSON.stringify({ team, games, stats, arms, ...(TEAM.relentless ? { rel } : {}) })); } catch (e) {}   // ratings retired: never cached
    }, [team, games, ratings, stats, arms, rel]);

    const loadAll = useCallback(async () => {
      if (!sb) return;
      const { data, error } = await sb.from("team_docs").select("team_id,path,data").eq("team_id", TEAM.id);
      if (error) { console.warn("load", error); setPhase((p) => (p === "loading" ? "slow" : p)); return; }
      const { team: t, games: gs, ratings: rt, stats: stt, arms: ar, rel: rl } = splitDocs((data || []).filter((r) => r.team_id === TEAM.id));
      if (!pending.current["meta/stats"]) setStatsRaw(stt || { seasons: [] });
      if (!pending.current["meta/arms"]) setArmsRaw(ar);
      Object.keys(pending.current).filter((p) => p.startsWith("rel/")).forEach((p) => { if (pending.current[p] === "__delete__") delete rl[p]; else rl[p] = mergeRel(rl[p], pending.current[p]); });
      setRelRaw(rl);
      setTeamRaw(pending.current["meta/team"] || t);
      if (!pending.current["meta/ratings"]) setRatingsRaw(rt || {});
      const merged = gs.map((g) => pending.current["games/" + g.id] || g);
      Object.keys(pending.current).forEach((k) => {
        const v = pending.current[k];
        if (k.startsWith("games/") && v !== "__delete__" && !merged.some((g) => "games/" + g.id === k)) merged.push(v);
      });
      setGamesRaw(merged.filter((g) => pending.current["games/" + g.id] !== "__delete__"));
      setPhase("live"); setLastSync(Date.now());
    }, []);

    useEffect(() => {
      if (!sb || (TEAM.private && !auth.email)) return;   // a private team has nothing to load until a coach signs in
      let alive = true;
      const slow = setTimeout(() => { if (alive) setPhase((p) => (p === "loading" ? "slow" : p)); }, 10000);
      loadAll().then(() => clearTimeout(slow));
      const ch = sb.channel("docs-" + TEAM.id)
        .on("postgres_changes", { event: "*", schema: "public", table: "team_docs", filter: "team_id=eq." + TEAM.id }, (msg) => {
          const row = msg.eventType === "DELETE" ? msg.old : msg.new;
          if (!row || row.team_id !== TEAM.id) return;   // deletes ignore the filter, so check here too
          const path = (msg.new && msg.new.path) || (msg.old && msg.old.path);
          if (path && path.startsWith("rel/")) {   // two coaches can chart the same game: keep what's waiting here on top of what came in
            setLastSync(Date.now());
            const mine = pending.current[path];
            setRelRaw((r) => { const n = { ...r }; if (msg.eventType === "DELETE") delete n[path]; else n[path] = mine && mine !== "__delete__" ? mergeRel(msg.new.data, mine) : msg.new.data; return n; });
            return;
          }
          if (!path || pending.current[path]) return;
          setLastSync(Date.now());
          if (msg.eventType === "DELETE") {
            if (path.startsWith("games/")) setGamesRaw((gs) => (gs || []).filter((g) => "games/" + g.id !== path));
            return;
          }
          if (path === "meta/team") setTeamRaw(C.normalizeTeam(msg.new.data));
          else if (path === "meta/ratings") setRatingsRaw((msg.new.data && msg.new.data.players) || {});
          else if (path === "meta/arms") setArmsRaw(W.normalizeArms(msg.new.data));
          else if (path === "meta/stats") setStatsRaw(msg.new.data || { seasons: [] });
          else if (path.startsWith("games/")) {
            const g = C.normalizeGame(msg.new.data); if (!g) return;
            setGamesRaw((gs) => { const list = gs || []; return list.some((x) => x.id === g.id) ? list.map((x) => (x.id === g.id ? g : x)) : [...list, g]; });
          }
        })
        .subscribe((status) => { if (status === "SUBSCRIBED") loadAll(); });
      // a phone that slept may have missed changes: catch up when it wakes
      const wake = () => { if (document.visibilityState === "visible") loadAll(); };
      document.addEventListener("visibilitychange", wake);
      window.addEventListener("online", loadAll);
      return () => { alive = false; clearTimeout(slow); sb.removeChannel(ch); document.removeEventListener("visibilitychange", wake); window.removeEventListener("online", loadAll); };
    }, [loadAll, TEAM.private ? auth.email : null]);

    // chart taps not yet saved are kept on the phone too, so closing the app with no signal doesn't lose them
    const holdTaps = () => {
      if (!TEAM.relentless || window.DM_SIGNED_OUT) return;
      const wait = Object.fromEntries(Object.entries(pending.current).filter(([p]) => p.startsWith("rel/")));
      try { if (Object.keys(wait).length) localStorage.setItem(WAIT, JSON.stringify(wait)); else localStorage.removeItem(WAIT); } catch (e) {}
    };
    const flush = useCallback((path) => {
      if (!sb) return;
      const data = pending.current[path];
      const prev = inflight.current[path] || Promise.resolve();
      inflight.current[path] = prev.then(async () => {
        let whole = data;
        if (path.startsWith("rel/") && data && data !== "__delete__") {   // save only my players, on top of the latest copy
          const now = await sb.from("team_docs").select("team_id,path,data").eq("team_id", TEAM.id).eq("path", path);
          if (now.error) { setWriteBlocked("offline"); return false; }   // stays waiting; the next tap or reconnect retries
          whole = mergeRel(((now.data || []).find((r) => r.path === path) || {}).data, data);
        }
        const res = data === "__delete__"
          ? await sb.from("team_docs").delete().eq("team_id", TEAM.id).eq("path", path)
          : await sb.from("team_docs").upsert({ team_id: TEAM.id, path, data: whole, updated_at: new Date().toISOString(), updated_by: auth.emailRef.current || null }, { onConflict: "team_id,path" });
        const keep = res.error && path.startsWith("rel/") && !/row-level|permission|42501|JWT|401|403/i.test(String(res.error.message || "") + " " + String(res.error.code || ""));   // no signal: hold chart taps and try again
        if (pending.current[path] === data && !keep) delete pending.current[path];
        holdTaps();
        if (res.error) {
          console.warn("write failed", path, res.error);
          const m = String(res.error.message || "") + " " + String(res.error.code || "");
          setWriteBlocked(/row-level|permission|42501|JWT|401|403/i.test(m) ? "locked" : "offline");
          loadAll();
          return false;
        }
        setWriteBlocked(false); setLastSync(Date.now());
        return true;
      });
      const mine = inflight.current[path];
      mine.then(() => { if (inflight.current[path] === mine) delete inflight.current[path]; });
      return mine;
    }, [auth.emailRef, loadAll]);
    // save anything still waiting, before leaving for another team; false if a save failed
    const flushAll = useCallback(async () => {
      const paths = Object.keys(pending.current);
      paths.forEach((p) => clearTimeout(timers.current[p]));
      const done = await Promise.all([...paths.map((p) => flush(p)), ...Object.values(inflight.current)]);
      return done.every((x) => x !== false);
    }, [flush]);

    const queue = useCallback((path, data) => {
      pending.current[path] = data;
      if (path.startsWith("rel/")) holdTaps();
      clearTimeout(timers.current[path]);
      timers.current[path] = setTimeout(() => flush(path), 350);
    }, [flush]);

    const setTeam = useCallback((fn) => {
      const next = typeof fn === "function" ? fn(teamRef.current) : fn;
      if (!next) return;
      teamRef.current = next;            // so a second change in the same tap builds on this one
      setTeamRaw(next); queue("meta/team", next);
    }, [queue]);

    const setGame = useCallback((id, fn) => {
      const cur = (gamesRef.current || []).find((g) => g.id === id);
      if (!cur) return;
      let next = typeof fn === "function" ? fn(cur) : fn;
      if (teamRef.current) next = C.enforceUniqueGame(teamRef.current, next);
      gamesRef.current = (gamesRef.current || []).map((g) => (g.id === id ? next : g));
      setGamesRaw((gs) => gs.map((g) => (g.id === id ? next : g)));
      queue("games/" + id, next);
    }, [queue]);

    const addGameDoc = useCallback((gm) => {
      const next = teamRef.current ? C.enforceUniqueGame(teamRef.current, gm) : gm;
      gamesRef.current = [...(gamesRef.current || []), next];
      setGamesRaw((gs) => [...(gs || []), next]);
      queue("games/" + gm.id, next);
    }, [queue]);

    const deleteGameDoc = useCallback((id) => {
      gamesRef.current = (gamesRef.current || []).filter((g) => g.id !== id);
      setGamesRaw((gs) => gs.filter((g) => g.id !== id));
      queue("games/" + id, "__delete__");
    }, [queue]);

    const setRatings = useCallback((fn) => {
      const raw = typeof fn === "function" ? fn(ratingsRef.current) : fn;
      // notes are private now (team_notes table): never write them into the public ratings doc
      const next = {};
      Object.keys(raw || {}).forEach((id) => { const { notes, ...rest } = raw[id] || {}; next[id] = rest; });
      ratingsRef.current = next;
      setRatingsRaw(next); queue("meta/ratings", { players: next });
    }, [queue]);

    const setStats = useCallback((fn) => {
      const next = typeof fn === "function" ? fn(statsRef.current) : fn;
      statsRef.current = next;
      setStatsRaw(next); queue("meta/stats", next);
    }, [queue]);

    // chart: change one player's row in one game (or the game's own settings when pid is null)
    const setRel = useCallback((gid, pid, fn) => {
      const path = "rel/g-" + gid, doc = relRef.current[path] || { players: {} };
      const patch = pid ? { players: { [pid]: fn(doc) } } : fn;
      const next = mergeRel(doc, patch);
      relRef.current = { ...relRef.current, [path]: next };
      setRelRaw(relRef.current);
      const wait = pending.current[path];
      queue(path, mergeRel(wait && wait !== "__delete__" ? wait : {}, patch));
    }, [queue]);
    const dropRel = useCallback((gid) => {
      const path = "rel/g-" + gid; if (!relRef.current[path]) return;
      const n = { ...relRef.current }; delete n[path]; relRef.current = n; setRelRaw(n); queue(path, "__delete__");
    }, [queue]);
    // taps made with no signal go up when it comes back, or the next time the app opens
    useEffect(() => {
      if (!TEAM.relentless || !auth.email) return;
      try { const held = JSON.parse(localStorage.getItem(WAIT) || "{}"); Object.keys(held).forEach((p) => { if (!pending.current[p]) pending.current[p] = held[p]; }); } catch (e) {}
      const again = () => { if (document.visibilityState !== "hidden") Object.keys(pending.current).filter((p) => p.startsWith("rel/")).forEach((p) => flush(p)); };
      again();
      const every = setInterval(again, 20000);
      window.addEventListener("online", again); document.addEventListener("visibilitychange", again);
      return () => { clearInterval(every); window.removeEventListener("online", again); document.removeEventListener("visibilitychange", again); };
    }, [flush, auth.email]);

    const setArms = useCallback((fn) => {
      const next = W.normalizeArms(fn(armsRef.current));
      armsRef.current = next;
      setArmsRaw(next); queue("meta/arms", next);
    }, [queue]);

    return { rel, setRel, dropRel, arms, setArms, flushAll, phase, writeBlocked, team, games, ratings, stats, lastSync, setTeam, setGame, addGameDoc, deleteGameDoc, setRatings, setStats, reload: loadAll };
  }

  /* ============================================================ */
  /*  Sign-in: email + password, checked against the editors list  */
  /* ============================================================ */
  function useAuth() {
    const [email, setEmail] = useState(null);
    const [isEditor, setIsEditor] = useState(false);
    const [teams, setTeams] = useState([]);   // teams this coach can edit
    const [denied, setDenied] = useState(false);   // the database answered: not on this team's list
    const [ready, setReady] = useState(!sb);
    const emailRef = useRef(null);

    const check = useCallback(async (session) => {
      const e = session && session.user ? session.user.email : null;
      setEmail(e); emailRef.current = e;
      if (!e) { setIsEditor(false); setTeams([]); setReady(true); return; }
      const { data, error } = await sb.rpc("my_teams");
      const mine = error ? [] : (data || []).map((t) => t.id);
      setTeams(mine.filter((id) => TEAMS[id]));
      setIsEditor(mine.includes(TEAM.id));
      const no = !error && !mine.includes(TEAM.id);
      setDenied(no);
      if (no && TEAM.private) try { localStorage.removeItem(CACHE); } catch (x) {}
      setReady(true);
    }, []);

    useEffect(() => {
      if (!sb) return;
      sb.auth.getSession().then(({ data }) => check(data.session));
      const { data: sub } = sb.auth.onAuthStateChange((_ev, session) => { setTimeout(() => check(session), 0); });
      return () => sub.subscription.unsubscribe();
    }, [check]);

    const signIn = async (addr, pw) => {
      const { error } = await sb.auth.signInWithPassword({ email: addr.trim(), password: pw });
      return error ? (/invalid/i.test(error.message || "") ? "Email or password doesn't match." : error.message) : null;
    };
    const changePassword = async (pw) => {
      const { error } = await sb.auth.updateUser({ password: pw });
      return error ? error.message : null;
    };
    const signOut = async () => {
      await sb.auth.signOut();
      if (TEAM.private) { try { localStorage.removeItem(CACHE); localStorage.removeItem(WAIT); } catch (x) {} window.DM_SIGNED_OUT = true; location.reload(); }   // leave nothing on the phone
    };
    return { denied, email, isEditor, teams, ready, emailRef, signIn, changePassword, signOut };
  }


  /* Private notes: one row per signed-in coach, readable only by that coach per team (RLS on team_notes) */
  function useNotes(A) {
    const [notes, setNotesRaw] = useState({});
    const [loaded, setLoaded] = useState(false);
    const timer = useRef(null), latest = useRef({});
    useEffect(() => {
      setNotesRaw({}); latest.current = {}; setLoaded(false);
      if (!sb || !A.email) return;
      let off = false;
      sb.from("team_notes").select("data").eq("team_id", TEAM.id).maybeSingle().then(({ data, error }) => {
        if (off || error) return;
        const d = (data && data.data && data.data.players) || {};
        latest.current = d; setNotesRaw(d); setLoaded(true);
      });
      return () => { off = true; };
    }, [A.email]);
    const dirty = useRef(false);
    const saveNow = useCallback(async () => {
      clearTimeout(timer.current);
      if (!dirty.current) return true;
      dirty.current = false;
      const { error } = await sb.from("team_notes").upsert({ team_id: TEAM.id, owner: A.emailRef.current, data: { players: latest.current }, updated_at: new Date().toISOString() }, { onConflict: "team_id,owner" });
      if (error) dirty.current = true;
      return !error;
    }, [A.emailRef]);
    const setNote = useCallback((pid, text) => {
      const next = { ...latest.current, [pid]: text };
      if (!text) delete next[pid];
      latest.current = next; setNotesRaw(next);
      clearTimeout(timer.current);
      dirty.current = true;
      timer.current = setTimeout(saveNow, 700);
    }, [A.emailRef]);
    return { notes, setNote, saveNotes: saveNow, notesOn: !!A.email && loaded };
  }

  /* ============================================================ */
  /*  Pointer drag (works on touch; tap still taps)                */
  /* ============================================================ */
  function useDrag(onDrop) {
    const [drag, setDrag] = useState(null);
    const st = useRef(null);
    const bind = (key, label, onTap) => ({
      onPointerDown: (e) => {
        if (e.button != null && e.button !== 0) return;
        st.current = { key, label, x0: e.clientX, y0: e.clientY, moved: false, id: e.pointerId, el: e.currentTarget };
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
      },
      onPointerMove: (e) => {
        const s = st.current; if (!s || s.id !== e.pointerId) return;
        if (!s.moved && Math.hypot(e.clientX - s.x0, e.clientY - s.y0) < 7) return;
        s.moved = true;
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const t = el && el.closest("[data-drop]");
        setDrag({ key: s.key, label: s.label, x: e.clientX, y: e.clientY, over: t ? t.getAttribute("data-drop") : null });
      },
      onPointerUp: (e) => {
        const s = st.current; if (!s || s.id !== e.pointerId) return;
        st.current = null;
        if (!s.moved) { setDrag(null); if (onTap) onTap(); return; }
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const t = el && el.closest("[data-drop]");
        const to = t ? t.getAttribute("data-drop") : null;
        setDrag(null);
        if (to && to !== s.key) onDrop(s.key, to);
      },
      onPointerCancel: () => { st.current = null; setDrag(null); },
          });
    const ghost = drag ? html`<div className="ghost" style=${{ left: drag.x, top: drag.y }}>${drag.label}</div>` : null;
    return { drag, bind, ghost };
  }

  /* ============================================================ */
  /*  Small pieces                                                 */
  /* ============================================================ */
  const Chip = ({ kind, on, onClick, children, small, style, disabled }) =>
    html`<button className=${"chip " + (kind || "") + (on ? " on" : "") + (small ? " sm" : "")} style=${style} onClick=${onClick} disabled=${disabled}>${children}</button>`;

  const Pos = ({ pos, small, style }) =>
    html`<span className=${"pos " + (pos === "DH" ? "dh" : C.posKind(pos)) + (small ? " sm" : "")} style=${style}>${pos || "—"}</span>`;

  function Sheet({ title, onClose, children, tall }) {
    return html`<div className="scrim" onClick=${onClose}>
      <div className=${"sheet" + (tall ? " tall" : "")} onClick=${(e) => e.stopPropagation()}>
        <div className="sheet-h"><div className="sheet-t">${title}</div><button className="chip ghostb" onClick=${onClose}>Done</button></div>
        <div className="sheet-b">${children}</div>
      </div></div>`;
  }

  const Field = ({ label, children }) => html`<label className="field"><span>${label}</span>${children}</label>`;

  /* ============================================================ */
  /*  App                                                          */
  /* ============================================================ */
  function App() {
    const A = useAuth();
    const N = useNotes(A);
    const S = useSync(A);
    const { team, games } = S;
    const [tab, setTabRaw] = useState(ls.get(LS.tab) || "game");
    const [view, setViewRaw] = useState(ls.get(LS.view) || "field");
    const setTab = (t) => { setTabRaw(t); ls.set(LS.tab, t); };
    const setView = (v) => { setViewRaw(v); ls.set(LS.view, v); };
    const [note, setNote] = useState("");
    const [sheet, setSheet] = useState(null);
    const noteT = useRef(null);


    const say = (m, ms) => { setNote(m); clearTimeout(noteT.current); noteT.current = setTimeout(() => setNote(""), ms || 1800); };
    const canEdit = A.isEditor;
    const guard = (fn) => (...a) => {
      if (!A.email) { say("View only — sign in from Setup to make changes", 2400); return; }
      if (!A.isEditor) { say("View only — this email isn't on the editors list", 2600); return; }
      return fn(...a);
    };
    useEffect(() => {
      if (S.writeBlocked === "locked") say("Change didn't save — the database says you're not an editor", 3500);
      else if (S.writeBlocked === "offline") say("Change didn't save — check your signal", 3000);
    }, [S.writeBlocked]); // eslint-disable-line

    const ordered = useMemo(() => {
      if (!team || !games) return [];
      const byId = Object.fromEntries(games.map((g) => [g.id, g]));
      const out = team.order.map((id) => byId[id]).filter(Boolean);
      games.forEach((g) => { if (!team.order.includes(g.id)) out.push(g); });
      return out;
    }, [team, games]);

    const g = useMemo(() => {
      if (!team || !ordered.length) return null;
      return ordered.find((x) => x.id === team.activeId) || ordered.find((x) => x.status !== "final") || ordered[0];
    }, [team, ordered]);

    /* ---- actions ---- */
    const setGame = guard((id, fn) => S.setGame(id, fn));
    const setTeam = guard((fn) => S.setTeam(fn));
    const setActive = guard((id) => S.setTeam((t) => ({ ...t, activeId: id })));
    const setRatings = guard((fn) => S.setRatings(fn));
    const setStats = guard((fn) => S.setStats(fn));
    const setArms = guard((fn) => S.setArms(fn));
    const setRel = guard((gid, pid, fn) => S.setRel(gid, pid, fn));

    const addGame = guard((o) => {
      const src = o.copyFrom ? games.find((x) => x.id === o.copyFrom) : null;
      const gm = C.makeGame({
        opponent: o.opponent || "",
        date: o.date || (g ? C.addDays(g.date, 7) : C.todayISO()),
        innings: o.innings || (src ? src.innings : g ? g.innings : C.INNINGS),
        battingOrder: src ? src.battingOrder.slice() : g ? g.battingOrder.slice() : team.roster.map((p) => p.id),
        plan: src ? JSON.parse(JSON.stringify(src.plan)) : {},
        out: src ? { ...src.out } : {},
        dh: src ? src.dh : null,
        runLimit: o.runLimit !== undefined ? o.runLimit : src ? src.runLimit : LIMIT,
        kind: o.kind || (!o.fresh && src && src.kind) || null,
      });
      if (o.extra) Object.assign(gm, o.extra);
      S.addGameDoc(gm);
      S.setTeam((t) => ({ ...t, order: [...t.order.filter((x) => x !== gm.id), gm.id], activeId: o.activate === false ? t.activeId : gm.id }));
      return gm.id;
    });
    const removeGame = guard((id) => {
      if (games.length <= 1) return say("Keep at least one game");
      S.deleteGameDoc(id); S.dropRel(id);
      S.setTeam((t) => {
        const order = t.order.filter((x) => x !== id);
        const rest = ordered.filter((x) => x.id !== id);
        return { ...t, order, activeId: t.activeId === id ? (rest[0] ? rest[0].id : null) : t.activeId };
      });
    });
    const moveGame = guard((id, dir) => S.setTeam((t) => {
      const ids = ordered.map((x) => x.id);
      const i = ids.indexOf(id);
      return { ...t, order: C.moveInList(ids, i, i + dir) };
    }));


    // a pitcher put in by hand stays put when the Arms tab suggests again
    const lockArm = (gid, pid, pos) => { if (pos === "P" && canEdit) S.setArms((a) => W.setLock(a, gid, pid, true)); };

    const ctx = { setRel, arms: S.arms, setArms, lockArm, setTab, tab, saveNotes: N.saveNotes, S, A, team, games, ordered, g, canEdit, setGame, setTeam, setActive, addGame, removeGame, moveGame, say, setSheet, view, setView, ratings: {}, setRatings, stats: S.stats || { seasons: [] }, setStats, notes: N.notes, setNote: N.setNote, notesOn: N.notesOn };

    /* ---- screens that replace the app ---- */
    let body;
    // private team: coaches only. With no signal, a phone that was signed in still shows its last copy.
    const locked = TEAM.private && S.phase !== "nodb" && (A.denied || (!A.email && (!A.ready || !team || navigator.onLine !== false)));
    if (locked) body = html`<div className="season"><${Notice} title=${!A.ready ? "Checking sign-in…" : A.denied ? "Not on the coaches list" : `${TEAM.label} coaches only`}>${!A.ready ? null : html`<div style=${{ marginBottom: 12 }}>${A.denied ? "This login works, but it hasn't been added to this team." : "Sign in to see the team."}</div><div style=${{ textAlign: "left" }}><${SignIn} A=${A} /></div>`}<//></div>`;
    else if (S.phase === "nodb") body = html`<${Notice} title="Couldn't start">The database library didn't load. Check your signal and reopen the app. If it keeps happening, the setup in config.js needs a look.<//>`;
    else if (S.phase === "loading") body = html`<${Notice} title="Loading the lineup…">Pulling the shared lineup.<//>`;
    else if (S.phase === "slow" && !team) body = html`<${Notice} title="Still loading">The shared lineup hasn't answered yet. Check your signal and give it a moment.<//>`;
    else if (!team) body = html`<${Notice} title="No roster yet">${!canEdit ? html`<div>An editor needs to set up the roster first.</div><div style=${{ marginTop: 12 }}><${Chip} kind="blue" onClick=${() => setSheet("setup")}>Sign in<//></div>` : html`<${Chip} kind="blue" onClick=${guard(() => { const t = C.makeTeam(); const gm = C.makeGame({ battingOrder: t.roster.map((p) => p.id) }); t.order = [gm.id]; t.activeId = gm.id; S.setTeam(t); S.addGameDoc(gm); })}>Create the ${TEAM.label} roster<//>`}<//>`;
    else if (!g && !["sched", "insights", "season", "stats", "arms", "rel"].includes(tab)) body = html`<${Notice} title="No games scheduled">${html`<${Chip} kind="blue" onClick=${() => addGame({})}>Add the first game<//>`}<//>`;
    else {
      body = tab === "game" ? html`<${Dugout} ...${ctx} />`
        : tab === "plan" ? html`<${Plan} ...${ctx} />`
        : tab === "bat" ? html`<${Batting} ...${ctx} />`
        : tab === "depth" ? html`<${Depth} ...${ctx} />`
        : tab === "sched" ? html`<${Schedule} ...${ctx} />`
        : tab === "rel" && TEAM.relentless ? html`<${window.CRU_REL.ChartTab} ...${ctx} />`
        : tab === "arms" ? html`<${window.CRU_EXTRAS.ArmsTab} ...${ctx} />`
        : tab === "insights" ? (window.CRU_INSIGHTS ? html`<${window.CRU_INSIGHTS.InsightsTab} ctx=${ctx} Splits=${Insights} Sheet=${Sheet} />` : html`<${Notice} title="Insights didn't load">Reopen the app.<//>`)
        : html`<${Season} ...${ctx} />`;
    }

    return html`
      <div className="app">
        <${Header} ...${ctx} g=${locked ? null : g} locked=${locked} note=${note} />
        <main className=${"main" + (tab === "season" || tab === "insights" || tab === "arms" || tab === "rel" ? " scroll" : "")}>${body}</main>
        ${locked ? null : html`<${TabBar} tab=${tab} setTab=${setTab} />`}
        ${sheet === "teams" && html`<${TeamsSheet} ...${ctx} onClose=${() => setSheet(null)} />`}
        ${sheet === "setup" && html`<${SetupSheet} ...${ctx} onClose=${() => setSheet(null)} />`}
        ${sheet === "card" && g && html`<${CardSheet} ...${ctx} onClose=${() => setSheet(null)} />`}
        ${sheet && sheet.avail && html`<${AvailabilitySheet} ...${ctx} gm=${games.find((x) => x.id === sheet.avail)} onClose=${() => setSheet(null)} />`}
        ${sheet && sheet.editGame && html`<${GameEditSheet} ...${ctx} gm=${games.find((x) => x.id === sheet.editGame)} onClose=${() => setSheet(null)} />`}
        ${sheet === "addGames" && html`<${AddGamesSheet} ...${ctx} onClose=${() => setSheet(null)} />`}
        ${sheet && (sheet.relPlayer || sheet.relGame) && team && html`<${window.CRU_REL.Sheets} key=${sheet.relPlayer || sheet.relGame} ...${ctx} sheet=${sheet} Sheet=${Sheet} onClose=${() => setSheet(null)} />`}
        ${sheet === "dh" && g && html`<${DHSheet} ...${ctx} onClose=${() => setSheet(null)} />`}
        ${sheet === "kinds" && html`<${KindsSheet} ...${ctx} onClose=${() => setSheet(null)} />`}
        ${sheet === "gcImport" && html`<${GcImportSheet} ...${ctx} onClose=${() => setSheet(null)} />`}
        ${sheet === "suggest" && g && html`<${SuggestSheet} ...${ctx} onClose=${() => setSheet(null)} />`}
        ${sheet === "stats" && team && html`<${StatsSheet} ...${ctx} onClose=${() => setSheet(null)} />`}
        ${sheet === "box" && team && html`<${BoxScoreSheet} ...${ctx} onClose=${() => setSheet(null)} />`}
        ${sheet && sheet.game && team && html`<${GameStatsSheet} ...${ctx} game=${sheet.game} onClose=${() => setSheet(null)} />`}
        ${sheet && sheet.player && team && html`<${PlayerSheet} ...${ctx} pid=${sheet.player} onClose=${() => setSheet(null)} />`}
      </div>`;
  }

  const Notice = ({ title, children }) => html`<div className="notice"><div className="notice-t">${title}</div><div className="notice-b">${children}</div></div>`;

  /* ============================================================ */
  /*  Header + tabs                                                */
  /* ============================================================ */
  function Header({ team, g, S, A, note, setSheet, locked }) {
    const name = (!locked && team && team.name) || TEAM.name;
    const ago = (t) => { if (!t) return ""; const n = Math.round((Date.now() - t) / 1000); return n < 5 ? "just now" : n < 60 ? n + "s" : Math.round(n / 60) + "m"; };
    return html`<header className="hdr">
      <img src=${window.CRU_LOGO} alt="" className="crest" />
      <div className="hdr-mid">
        <div className="hdr-1">${A.teams.length > 1 ? html`<button className="teambtn" aria-label="Switch team" onClick=${() => setSheet("teams")}><span className="team">${name}</span><span className="caret">▼</span></button>` : html`<span className="team">${name}</span>`}${A.teams.length > 1 ? null : html`<span className="appname">Dugout Manager</span>`}</div>
        <div className="hdr-2">
          ${window.DM_TEST ? html`<span className="testtag">TEST</span>` : null}
          ${g ? html`<span>${g.opponent ? (g.home === false ? "@ " : "vs ") + g.opponent : "No opponent"} · ${C.pretty(g.date)}${g.time ? " " + C.fmtTime(g.time) : ""}${g.status === "final" ? " · final" : ""}</span>` : null}
          ${note ? html`<span className="note">${note}</span>` : html`<span className=${"dot " + S.phase}></span>`}
          ${S.lastSync && !note ? html`<span className="dim">${ago(S.lastSync)}</span>` : null}
          ${!A.ready ? null : !A.email ? html`<span className="lock">${TEAM.private ? "Signed out" : "View only"}</span>` : !A.isEditor ? html`<span className="lock">Not an editor</span>` : null}
        </div>
      </div>
      ${locked ? null : html`<button className="hbtn" onClick=${() => setSheet("card")}>Card</button>
      <button className="hbtn" onClick=${() => setSheet("setup")}>Setup</button>`}
    </header>`;
  }

  function TeamsSheet({ A, S, saveNotes, tab, say, onClose }) {
    const [busy, setBusy] = useState(null);
    const go = async (id) => {
      if (id === TEAM.id) { onClose(); return; }
      setBusy(id);
      const ok = (await Promise.all([S.flushAll(), saveNotes()])).every((x) => x !== false);
      if (!ok) { setBusy(null); say("Your last change didn't save, so you're still on " + TEAM.label + ". Check your signal and try again.", 4000); onClose(); return; }
      ls.set(KEY(id, "tab"), tab);
      // a fresh page per team: nothing from this team stays in memory
      const u = new URL(location.href); u.searchParams.set("team", id); u.hash = "";
      location.replace(u.toString());
    };
    return html`<${Sheet} title="Your teams" onClose=${onClose}>
      ${A.teams.map((id) => html`<button key=${id} className=${"teamrow" + (id === TEAM.id ? " on" : "")} disabled=${!!busy} onClick=${() => go(id)}>
        <img src=${TEAMS[id].logo} alt="" /><span>${TEAMS[id].label}</span><small>${busy === id ? "Opening…" : id === TEAM.id ? "On screen" : ""}</small></button>`)}
    <//>`;
  }

  function TabBar({ tab, setTab }) {
    const tabs = [["game", "Dugout"], ["plan", "Plan"], ["bat", "Batting"], ["depth", "Depth"], ["arms", "Arms"], ["sched", "Schedule"], ...(TEAM.relentless ? [["rel", "Relentless Scoring"]] : []), ["season", "Stats"], ["insights", "Insights"]];
    return html`<nav className=${"tabs" + (tabs.length > 8 ? " nine" : "")}>${tabs.map(([k, l]) => html`<button key=${k} className=${"tab" + (tab === k ? " on" : "") + (k === "rel" ? " two" : "")} onClick=${() => setTab(k)}>${l}</button>`)}</nav>`;
  }

  /* ============================================================ */
  /*  Dugout: field view / lineup view                             */
  /* ============================================================ */
  const SPOTS = { P: [50, 57], C: [50, 86], "1ST": [73, 59], "2ND": [63, 41], SS: [37, 41], "3RD": [27, 59], LF: [19, 20], CF: [50, 10], RF: [81, 20] };

  function Dugout(ctx) {
    const { team, g, setGame, view, setView, say, setSheet, canEdit } = ctx;
    const [carry, setCarry] = useState(true);
    const [pick, setPick] = useState(null); // {pos} or {pid}
    const inn = Math.min(g.inning || 0, g.innings - 1);
    const here = C.available(team, g);
    const out = team.roster.filter((p) => C.isOut(g, p.id));
    const benched = here.filter((p) => { const q = C.posOf(g, p.id, inn); return !q || q === BENCH; });
    const audit = C.inningAudit(team, g, inn);
    const nameAt = (pos) => here.find((p) => C.posOf(g, p.id, inn) === pos);

    const place = (pid, pos) => { setGame(g.id, (gm) => C.setPosIn(team, gm, pid, inn, pos, carry)); ctx.lockArm(g.id, pid, pos); };
    const onDrop = (from, to) => {
      const [fk, fv] = from.split(":"); const [tk, tv] = to.split(":");
      if (fk !== "player") return;
      if (tk === "pos") place(fv, tv);
      else if (tk === "bench") place(fv, BENCH);
      else if (tk === "player") { // dropped on a player: take his spot
        const theirs = C.posOf(g, tv, inn) || BENCH;
        place(fv, theirs);
      }
    };
    const { drag, bind, ghost } = useDrag((a, b) => canEdit ? onDrop(a, b) : say("View only"));

    const short = (n) => n.length > 9 ? C.firstName(n).slice(0, 9) : n;
    const nextUp = (pos) => C.nextUp(team, g, inn, pos);

    return html`<div className="dug">
      <div className=${"row inn-row" + (g.innings >= 6 ? " many" : "")}>
        <div className="seg">
          ${[...Array(g.innings).keys()].map((i) => html`<button key=${i} className=${"segb" + (i === inn ? " on" : "")} onClick=${() => setGame(g.id, (gm) => ({ ...gm, inning: i }))}>${i + 1}</button>`)}
          <button className="segb plus" title="Add an inning" onClick=${() => setGame(g.id, (gm) => C.addInning(team, gm))}>+</button>
        </div>
        <div className="seg">
          <button className=${"segb" + (view === "field" ? " on" : "")} onClick=${() => setView("field")}>Field</button>
          <button className=${"segb" + (view === "lineup" ? " on" : "")} onClick=${() => setView("lineup")}>Lineup</button>
        </div>
      </div>

      ${view === "field" ? html`
        <div className="diamond-wrap">
          <div className="diamond">
            <svg viewBox="0 0 100 100" className="dsvg" aria-hidden="true">
              <path d="M2 32 Q50 -14 98 32 L50 92 Z" className="grass" />
              <path d="M50 92 L78 60 L50 32 L22 60 Z" className="dirt" />
              <circle cx="50" cy="57" r="5" className="dirt" />
              <path d="M50 88 L74 62 L50 36 L26 62 Z" className="inf" />
              <circle cx="50" cy="90" r="4" className="dirt" />
            </svg>
            ${POSITIONS.map((pos) => {
              const p = nameAt(pos);
              const [x, y] = SPOTS[pos];
              const nu = !p ? nextUp(pos) : null;
              const over = drag && drag.over === "pos:" + pos;
              return html`<div key=${pos} className=${"slot " + C.posKind(pos) + (p ? "" : " open") + (over ? " over" : "")}
                  style=${{ left: x + "%", top: y + "%" }} data-drop=${"pos:" + pos}
                  ...${p ? bind("player:" + p.id, p.name, () => setPick({ pos })) : { onClick: () => setPick({ pos }) }}>
                <span className="slot-pos">${pos}</span>
                <span className="slot-name">${p ? short(p.name) : nu ? "next: " + short(nu.name) : "open"}</span>
              </div>`;
            })}
          </div>
        </div>
        <div className=${"benchbar" + (drag && drag.over === "bench" ? " over" : "")} data-drop="bench">
          <span className="bench-l">Bench</span>
          ${benched.length === 0 ? html`<span className="dim">nobody</span>` : null}
          ${benched.map((p) => html`<div key=${p.id} className=${"bchip" + (C.isDH(g, p.id, inn) ? " dh" : "") + (drag && drag.over === "player:" + p.id ? " over" : "")} data-drop=${"player:" + p.id}
              ...${bind("player:" + p.id, p.name, () => setPick({ pid: p.id }))}>${short(p.name)}${C.isDH(g, p.id, inn) ? html`<small>DH</small>` : TEAM.noSits ? null : html`<small>${C.benchIn(g, p.id) + " sat"}</small>`}</div>`)}
        </div>`
      : html`<div className=${"lineup" + (C.LINEUP ? " long" : "")}>
          ${C.orderedRoster(team, g).filter((p) => !C.isOut(g, p.id)).map((p, i) => {
            const pos = C.spotOf(g, p.id, inn);
            const nxt = inn + 1 < g.innings ? C.spotOf(g, p.id, inn + 1) : null;
            return html`<button key=${p.id} className="lrow" onClick=${() => setPick({ pid: p.id })}>
              <span className="num">${C.LINEUP && i >= C.LINEUP ? "–" : i + 1}</span><span className="nm">${p.name}</span>
              ${nxt != null ? html`<span className="nxt">${inn + 2}: ${nxt || "—"}</span>` : null}
              <${Pos} pos=${pos} />
            </button>`;
          })}
        </div>`}

      <div className="row tools">
        ${!audit.ok ? html`<span className="warn">${audit.empty.length ? "Open: " + audit.empty.join(" ") : audit.unset.length ? "No spot: " + audit.unset.map((p) => C.firstName(p.name)).join(", ") : audit.illegal[0] || "Doubled up"}</span>` : html`<span className="okay">Inning ${inn + 1} set</span>`}
        <${Chip} small on=${carry} onClick=${() => setCarry(!carry)}>${carry ? "✓ " : ""}Carry<//>
        ${inn + 1 < g.innings
          ? html`<${Chip} small kind="blue" onClick=${() => setGame(g.id, (gm) => ({ ...C.copyInning(gm, inn, inn + 1), inning: inn + 1 }))}>Repeat → ${inn + 2}<//>`
          : html`<${Chip} small kind="blue" onClick=${() => setGame(g.id, (gm) => ({ ...C.addInningCopy(gm), inning: inn + 1 }))}>Repeat as ${inn + 2}<//>`}
        <${Chip} small onClick=${() => setSheet({ avail: g.id })}>Out${out.length ? " (" + out.length + ")" : ""}<//>
      </div>
      ${ghost}
      ${pick && pick.pos && html`<${WhoPicker} ...${ctx} inn=${inn} pos=${pick.pos} onPick=${(pid) => { place(pid, pick.pos); setPick(null); }} onClose=${() => setPick(null)} />`}
      ${pick && pick.pid && html`<${WherePicker} ...${ctx} inn=${inn} pid=${pick.pid} onPick=${(pos) => { place(pick.pid, pos); setPick(null); }} onClose=${() => setPick(null)} />`}
    </div>`;
  }

  /* who should play pos this inning: next guy up first */
  function WhoPicker({ team, g, inn, pos, onPick, onClose }) {
    const list = C.candidates(team, g, inn, pos);
    const others = C.available(team, g).filter((p) => !C.canPlay(team, p.id, pos) && C.posOf(g, p.id, inn) !== pos);
    const cur = C.available(team, g).find((p) => C.posOf(g, p.id, inn) === pos);
    return html`<${Sheet} title=${"Who plays " + pos + " in inning " + (inn + 1) + "?"} onClose=${onClose}>
      ${cur ? html`<div className="dim small" style=${{ marginBottom: 6 }}>Now: ${cur.name}. Whoever you pick swaps into ${pos}; ${C.firstName(cur.name)} takes their spot.</div>` : null}
      <div className="list">
        ${list.map((c, i) => html`<button key=${c.id} className="prow" onClick=${() => onPick(c.id)}>
          <span className="nm">${c.name}</span>
          ${i === 0 ? html`<span className="badge">Next up</span>` : html`<span className="dim small">#${c.rank + 1} on chart</span>`}
          <${Pos} pos=${c.cur || BENCH} small />
        </button>`)}
        ${others.length ? html`<div className="dim small" style=${{ margin: "8px 0 4px" }}>Not on the ${pos} depth chart</div>` : null}
        ${others.map((p) => html`<button key=${p.id} className="prow faded" onClick=${() => onPick(p.id)}><span className="nm">${p.name}</span><${Pos} pos=${C.posOf(g, p.id, inn) || BENCH} small /></button>`)}
      </div><//>`;
  }

  /* where should pid go this inning */
  function WherePicker({ team, g, inn, pid, onPick, onClose }) {
    const p = team.roster.find((x) => x.id === pid);
    const cur = C.posOf(g, pid, inn);
    return html`<${Sheet} title=${p.name + " → inning " + (inn + 1)} onClose=${onClose}>
      <div className="posgrid">
        ${[...POSITIONS, BENCH].map((pos) => {
          const okp = C.canPlay(team, pid, pos);
          const holder = C.available(team, g).find((x) => x.id !== pid && C.posOf(g, x.id, inn) === pos);
          return html`<button key=${pos} className=${"pbtn " + C.posKind(pos) + (okp ? "" : " off") + (pos === cur ? " cur" : "")} onClick=${() => onPick(pos)}>
            <b>${pos}</b><small>${pos === BENCH ? "" : holder ? "↔ " + C.firstName(holder.name) : "open"}</small>
          </button>`;
        })}
      </div>
      <div className="dim small" style=${{ marginTop: 8 }}>Greyed spots aren't on his depth chart. Tapping one still works; the inning gets flagged.</div><//>`;
  }

  /* ============================================================ */
  /*  Plan grid                                                    */
  /* ============================================================ */
  function Plan(ctx) {
    const { team, g, games, setGame, say } = ctx;
    const [cell, setCell] = useState(null);
    const rows = C.orderedRoster(team, g);
    const N = g.innings;
    const audits = [...Array(N).keys()].map((i) => C.inningAudit(team, g, i));
    return html`<div className="plan">
      <div className="row tools top">
        <${Chip} small kind="blue" onClick=${() => setGame(g.id, (gm) => C.autoRotate(team, gm, C.seasonBenchSeed(team, games, gm.id)))}>${TEAM.fillByDepth ? "Fill from depth" : "Auto-rotate"}<//>
        <${Chip} small onClick=${() => setGame(g.id, (gm) => C.addInning(team, gm))}>+ Inning<//>
        ${N > 1 ? html`<${Chip} small onClick=${() => setGame(g.id, (gm) => C.dropInning(gm))}>− Inning<//>` : null}
        <span className="dim small grow right">rows in batting order</span>
      </div>
      <div className="grid" style=${{ gridTemplateColumns: `minmax(0,1.6fr) repeat(${N}, minmax(0,1fr))${TEAM.noSits ? "" : " 30px"}` }}>
        <div className="gh">Player</div>
        ${[...Array(N).keys()].map((i) => html`<div key=${i} className=${"gh" + (audits[i].ok ? " okh" : " warnh")}>${i + 1}</div>`)}
        ${TEAM.noSits ? null : html`<div className="gh">Sit</div>`}
        <div className="gh rep">Repeat →</div>
        ${[...Array(N).keys()].map((i) => html`<button key=${"r" + i} className="repb" title=${i + 1 < N ? `Copy inning ${i + 1} into ${i + 2}` : `Add inning ${i + 2} as a copy`}
          onClick=${() => setGame(g.id, (gm) => (i + 1 < N ? C.copyInning(gm, i, i + 1) : C.addInningCopy(gm)))}>${i + 1 < N ? "→" : "+→"}</button>`)}
        ${TEAM.noSits ? null : html`<div></div>`}
        ${rows.map((p) => {
          const isOut = C.isOut(g, p.id);
          return html`<${React.Fragment} key=${p.id}>
            <div className=${"gn" + (isOut ? " faded" : "")}>${N >= 6 ? C.firstName(p.name) : p.name}${isOut ? html`<small> out</small>` : null}</div>
            ${[...Array(N).keys()].map((i) => {
              const pos = C.spotOf(g, p.id, i);
              const bad = pos && pos !== BENCH && pos !== "DH" && !C.canPlay(team, p.id, pos);
              return html`<button key=${i} className=${"gc " + (pos === "DH" ? "dh" : C.posKind(pos)) + (pos ? "" : " empty") + (bad ? " bad" : "")} disabled=${isOut} onClick=${() => setCell({ pid: p.id, inn: i })}>${isOut ? "" : pos === BENCH && N >= 6 ? "–" : pos || "+"}</button>`;
            })}
            ${TEAM.noSits ? null : html`<div className=${"gs" + (C.benchIn(g, p.id) === 0 && !isOut ? " zero" : "")}>${isOut ? "" : C.benchIn(g, p.id)}</div>`}
          <//>`;
        })}
      </div>
      <div className="auditline">${audits.map((a, i) => html`<span key=${i} className=${a.ok ? "okay" : "warn"}>${i + 1}${a.ok ? " ✓" : a.empty.length ? " open " + a.empty.join(" ") : a.unset.length ? " unset" : a.dupes.length ? " dup" : " chart"}</span>`)}</div>
      ${cell && html`<${WherePicker} ...${ctx} inn=${cell.inn} pid=${cell.pid} onPick=${(pos) => { setGame(g.id, (gm) => C.setPosIn(team, gm, cell.pid, cell.inn, pos, false)); ctx.lockArm(g.id, cell.pid, pos); setCell(null); }} onClose=${() => setCell(null)} />`}
    </div>`;
  }

  /* ============================================================ */
  /*  Batting order (drag)                                         */
  /* ============================================================ */
  function Batting(ctx) {
    const { team, g, setGame, canEdit, say, setSheet } = ctx;
    const order = C.orderedRoster(team, g);
    const inPlay = order.filter((p) => !C.isOut(g, p.id));
    const outs = order.filter((p) => C.isOut(g, p.id));
    const ids = inPlay.map((p) => p.id);
    const { drag, bind, ghost } = useDrag((from, to) => {
      if (!canEdit) return say("View only");
      const a = ids.indexOf(from.split(":")[1]), b = ids.indexOf(to.split(":")[1]);
      if (a < 0 || b < 0) return;
      const moved = C.moveInList(ids, a, b);
      setGame(g.id, (gm) => ({ ...gm, battingOrder: [...moved, ...outs.map((p) => p.id)] }));
    });
    return html`<div className="bat">
      <div className="row tools top"><span className="dim small grow">${C.LINEUP ? `Drag ⋮⋮ to set the order. First ${C.LINEUP} bat.` : "Drag a name to move him."}</span>
        <${Chip} small kind="blue" onClick=${() => setSheet("suggest")}>Suggest order<//>
        ${C.LINEUP ? null : html`<${Chip} small onClick=${() => setGame(g.id, (gm) => ({ ...gm, battingOrder: [...ids.slice(3), ...ids.slice(0, 3), ...outs.map((p) => p.id)] }))}>Rotate 3<//>`}</div>
      ${C.DH_ON ? html`<${DHPanel} ...${ctx} />` : null}
      <div className=${"blist" + (C.LINEUP ? " long" : "")}>
        ${inPlay.map((p, i) => html`<${React.Fragment} key=${p.id}>${i === C.LINEUP ? html`<div className="dim small" style=${{ margin: "8px 2px 4px" }}>Not in the order</div>` : null}<div className=${"brow" + (C.LINEUP && i >= C.LINEUP ? " faded" : "") + (drag && drag.over === "bat:" + p.id ? " over" : "") + (drag && drag.key === "bat:" + p.id ? " lifting" : "")} data-drop=${"bat:" + p.id} ...${C.LINEUP ? {} : bind("bat:" + p.id, p.name)}>
          <span className="num">${C.LINEUP && i >= C.LINEUP ? "–" : i + 1}</span><span className="nm">${p.name}</span><span className="grip" ...${C.LINEUP ? bind("bat:" + p.id, p.name) : {}}>⋮⋮</span>${g.dh && g.dh.forId === p.id && !C.ownDH(g) ? html`<span className="dim small">DH bats for him</span>` : g.dh && C.ownDH(g) && g.dh.id === p.id ? html`<span className="dim small">own DH</span>` : null}<${Pos} pos=${C.spotOf(g, p.id, 0)} small />
        </div><//>`)}
        ${outs.map((p) => html`<div key=${p.id} className="brow faded"><span className="num">–</span><span className="nm">${p.name}</span><span className="dim small">${g.out[p.id]}</span></div>`)}
      </div>
      ${ghost}
    </div>`;
  }

  /* who the DH is, and whether the batting nine fits the field */
  function DHPanel({ team, g, setGame, canEdit, setSheet }) {
    const nm = (id) => C.firstName((team.roster.find((p) => p.id === id) || {}).name), k = C.lineupCheck(team, g), dh = g.dh;
    return html`<div className=${"dhpanel" + (k.problems.length ? " bad" : "")}>
      <div className="row"><span className="grow"><b>DH:</b> ${!dh ? "none" : C.ownDH(g) ? `${nm(dh.id)}, for himself` : `${nm(dh.id)}, batting for ${nm(dh.forId)}${C.posOf(g, dh.forId, 0) && C.posOf(g, dh.forId, 0) !== BENCH ? ` (${C.posOf(g, dh.forId, 0)})` : ""}`}</span>
        <button className="chip sm" onClick=${() => setSheet("dh")}>${!canEdit ? "DH rules" : dh ? "Change" : "Set DH"}</button></div>
      ${k.problems.map((t) => html`<div key=${t} className="small dhbad">⚠ ${t}</div>`)}
      ${k.notes.map((t) => html`<div key=${t} className="small dim">${t}</div>`)}
      ${canEdit && (k.suggest || k.canMatch) ? html`<div className="row" style=${{ gap: 6, marginTop: 6, flexWrap: "wrap" }}>
        ${k.suggest ? html`<button className="chip sm blue" onClick=${() => setGame(g.id, (gm) => C.setDH(team, gm, k.suggest.id, k.suggest.forId))}>Make ${nm(k.suggest.id)} the DH for ${nm(k.suggest.forId)}</button>` : null}
        ${k.canMatch ? html`<button className="chip sm" onClick=${() => setGame(g.id, (gm) => C.matchOrder(team, gm))}>Match order to the field</button>` : null}</div>` : null}
    </div>`;
  }
  function DHSheet({ team, g, setGame, canEdit, onClose }) {
    const [mode, setMode] = useState(!g.dh ? "none" : C.ownDH(g) ? "own" : "reg");
    const [who, setWho] = useState(g.dh ? g.dh.id : ""), [forId, setFor] = useState(g.dh ? g.dh.forId : "");
    const here = C.orderedRoster(team, g).filter((p) => !C.isOut(g, p.id)), at = (id) => { const q = C.posOf(g, id, 0); return q && q !== BENCH ? q : ""; };
    const inField = here.filter((p) => at(p.id)), starters = inField.length ? inField : here;
    const pool = forId && !starters.some((p) => p.id === forId) ? [...starters, ...here.filter((p) => p.id === forId)] : starters;
    const save = (a, b) => { if (a && b) setGame(g.id, (gm) => C.setDH(team, gm, a, b)); };
    const choose = (m) => { setMode(m); setWho(""); setFor(""); if (g.dh) setGame(g.id, (gm) => C.dropDH(gm)); };
    return html`<${Sheet} title="Designated hitter" onClose=${onClose} tall>
      ${canEdit ? html`<div className="seg" style=${{ marginBottom: 10 }}>${[["none", "No DH"], ["reg", "Bats for a fielder"], ["own", "His own DH"]].map(([v, l]) => html`<button key=${v} className=${"segb sm" + (mode === v ? " on" : "")} style=${{ flex: 1 }} onClick=${() => { if (v !== mode) choose(v); }}>${l}</button>`)}</div>
      ${mode === "reg" ? html`<${Field} label="Who bats for"><select id="dh-for" value=${forId} onChange=${(e) => { const v = e.target.value, w = who === v ? "" : who; setFor(v); setWho(w); save(w, v); }} style=${{ width: "100%" }}><option value="">Pick the fielder who won't bat</option>${pool.map((p) => html`<option key=${p.id} value=${p.id}>${p.name}${at(p.id) ? ` (${at(p.id)})` : ""}</option>`)}</select><//>
        <${Field} label="The DH"><select id="dh-who" value=${who} onChange=${(e) => { setWho(e.target.value); save(e.target.value, forId); }} style=${{ width: "100%" }}><option value="">Pick the hitter</option>${here.filter((p) => p.id !== forId).sort((a, b) => (at(a.id) ? 1 : 0) - (at(b.id) ? 1 : 0)).map((p) => html`<option key=${p.id} value=${p.id}>${p.name}${at(p.id) ? ` (now at ${at(p.id)})` : ""}</option>`)}</select><//>` : null}
      ${mode === "own" ? html`<${Field} label="Starts in the field and bats as the DH"><select id="dh-own" value=${who} onChange=${(e) => { setWho(e.target.value); setFor(e.target.value); save(e.target.value, e.target.value); }} style=${{ width: "100%" }}><option value="">Pick the player</option>${starters.map((p) => html`<option key=${p.id} value=${p.id}>${p.name}${at(p.id) ? ` (${at(p.id)})` : ""}</option>`)}</select><//>` : null}
      ${(mode === "reg" && who && forId) || (mode === "own" && who) ? html`<div className="okay small" style=${{ marginTop: 4 }}>✓ Saved</div>` : null}` : null}
      <div className="sec-t">How the DH works in UIL games</div>
      <div className="small dhrules">
        <p>UIL plays by the national high school (NFHS) rulebook, rule 3-1-4.</p>
        <p><b>Name him before the game.</b> He goes on the lineup card. If you don't list a DH at the start, you can't add one later.</p>
        <p><b>Any position.</b> He can bat for any one starter, not only the pitcher, and for that player's subs. The two share one spot in the order.</p>
        <p><b>Subs for the DH.</b> A pinch-hitter or pinch-runner for him becomes the new DH. The original DH can come back once. A courtesy runner can't be used for a DH.</p>
        <p><b>It ends for the game</b> if the DH takes a position in the field, or if the player he bats for (or that player's sub) hits or runs for him.</p>
        <p><b>His own DH.</b> A starter can play the field and be the DH at once. When you sub for him on defense he keeps batting, and he can go back to the field once. If someone hits or runs for him, the DH is over.</p>
        <p className="dim">This is a summary. The plate umpire goes by the current rulebook.</p>
      </div>
    <//>`;
  }

  /* ============================================================ */
  /*  Depth chart                                                  */
  /* ============================================================ */
  function Depth(ctx) {
    const { team, g, setTeam, canEdit, say } = ctx;
    const [pos, setPos] = useState("P");
    const list = team.depth[pos] || [];
    const on = list.map((id) => team.roster.find((p) => p.id === id)).filter(Boolean);
    const off = team.roster.filter((p) => !list.includes(p.id));
    const { drag, bind, ghost } = useDrag((from, to) => {
      if (!canEdit) return say("View only");
      const a = list.indexOf(from.split(":")[1]), b = list.indexOf(to.split(":")[1]);
      if (a < 0 || b < 0) return;
      setTeam((t) => ({ ...t, depth: { ...t.depth, [pos]: C.moveInList(list, a, b) } }));
    });
    const toggle = (pid) => setTeam((t) => {
      const cur = t.depth[pos] || [];
      const next = cur.includes(pid) ? cur.filter((x) => x !== pid) : [...cur, pid];
      return { ...t, depth: { ...t.depth, [pos]: next } };
    });
    const inn = Math.min(g.inning || 0, g.innings - 1);
    const nu = C.nextUp(team, g, inn, pos);
    return html`<div className="depth">
      <div className="posrow">${POSITIONS.map((q) => html`<button key=${q} className=${"pchip " + C.posKind(q) + (q === pos ? " on" : "")} onClick=${() => setPos(q)}>${q}<small>${(team.depth[q] || []).length}</small></button>`)}</div>
      <div className="row tools top"><span className="dim small">${pos}: drag ${C.LINEUP ? "⋮⋮ " : ""}to rank. ${nu ? `Next up this inning: ${nu.name}` : "Everyone's in or out."}</span></div>
      <div className=${"blist" + (C.LINEUP ? " long" : "")}>
        ${on.map((p, i) => html`<div key=${p.id} className=${"brow" + (drag && drag.over === "d:" + p.id ? " over" : "") + (drag && drag.key === "d:" + p.id ? " lifting" : "")} data-drop=${"d:" + p.id} ...${C.LINEUP ? {} : bind("d:" + p.id, p.name)}>
          <span className="num">${i + 1}</span><span className="nm">${p.name}</span><span className="grip" ...${C.LINEUP ? bind("d:" + p.id, p.name) : {}}>⋮⋮</span>
          <button className="xb" onClick=${(e) => { e.stopPropagation(); toggle(p.id); }} onPointerDown=${(e) => e.stopPropagation()} title="Take off this chart">✕</button>
        </div>`)}
        ${off.length ? html`<div className="dim small" style=${{ margin: "6px 2px 2px" }}>Not on the ${pos} chart</div>` : null}
        ${off.map((p) => html`<div key=${p.id} className="brow faded"><span className="num">·</span><span className="nm">${p.name}</span>
          <button className="xb add" onClick=${() => toggle(p.id)} title="Add to this chart">+</button></div>`)}
      </div>
      ${ghost}
    </div>`;
  }

  /* ============================================================ */
  /*  Schedule                                                     */
  /* ============================================================ */
  function Schedule(ctx) {
    const { team, games, ordered, g, setActive, removeGame, moveGame, setGame, setSheet } = ctx;
    return html`<div className="sched">
      <div className="row tools top"><span className="dim small grow">${C.OWN_KINDS ? "" : "Tap a game to manage it."}</span>${C.OWN_KINDS ? html`<${Chip} small onClick=${() => setSheet("kinds")}>Game types<//>` : null}<${Chip} small onClick=${() => setSheet("gcImport")}>${C.OWN_KINDS ? "GameChanger" : "From GameChanger"}<//><${Chip} small kind="blue" onClick=${() => setSheet("addGames")}>Add games<//></div>
      <div className="glist">
        ${ordered.map((gm, i) => {
          const st = C.gameStatus(team, gm);
          const now = gm.id === g.id;
          const outN = Object.keys(gm.out || {}).length;
          const res = C.resultOf(gm);
          return html`<div key=${gm.id} className=${"gamerow" + (now ? " now" : "")}>
            <button className="gmain" onClick=${() => setActive(gm.id)}>
              <span className="gopp">${gm.opponent || "Unnamed opponent"}</span>
              <span className="gmeta">${C.pretty(gm.date)}${gm.time ? " " + C.fmtTime(gm.time) : ""}${gm.home === true ? " · home" : gm.home === false ? " · away" : ""} · ${gm.innings} inn · ${st.playing} in${outN ? ` · ${outN} out` : ""}</span>
              ${gm.location ? html`<span className="gmeta gloc">${gm.location}</span>` : null}
              ${gm.status === "final"
                ? html`<span className=${"gres " + (res || "")}>${res ? `${res} ${gm.us}–${gm.them}` : "Final"}</span>`
                : html`<span className=${st.ready ? "okay" : "warn"}>${st.ready ? "Plan set" : st.holes + " open"}</span>`}
              ${now ? html`<span className="badge">Managing</span>` : null}
            </button>
            <div className="gbtns">
              <button onClick=${() => setSheet({ editGame: gm.id })}>Edit</button>
              <button onClick=${() => setSheet({ avail: gm.id })}>Out${outN ? ` ${outN}` : ""}</button>
              ${gm.status !== "final" ? html`<button onClick=${() => setGame(gm.id, (x) => C.autoRotate(team, x, C.seasonBenchSeed(team, games, x.id)))}>Build</button>` : null}
              <button onClick=${() => ctx.addGame({ opponent: gm.opponent, date: gm.date, copyFrom: gm.id, activate: false })}>Dup</button>
              <button onClick=${() => moveGame(gm.id, -1)} disabled=${i === 0}>▲</button>
              <button onClick=${() => moveGame(gm.id, 1)} disabled=${i === ordered.length - 1}>▼</button>
              <button className="danger" onClick=${() => removeGame(gm.id)} disabled=${ordered.length <= 1}>✕</button>
            </div>
          </div>`;
        })}
      </div>
    </div>`;
  }

  function GameEditSheet({ gm, setGame, onClose }) {
    if (!gm) return null;
    return html`<${Sheet} title="Game details" onClose=${onClose}>
      <${Field} label="Opponent"><input value=${gm.opponent} onChange=${(e) => setGame(gm.id, (x) => ({ ...x, opponent: e.target.value }))} placeholder="Opponent or tournament" /><//>
      <${Field} label="Date"><input type="date" value=${gm.date} onChange=${(e) => setGame(gm.id, (x) => ({ ...x, date: e.target.value }))} /><//>
      <${Field} label="Game type"><div className="seg">${C.KINDS.map(([v, l]) => html`<button key=${v} className=${"segb" + (C.OWN_KINDS ? " sm" : "") + (C.kindOf(gm) === v ? " on" : "")} onClick=${() => setGame(gm.id, (x) => ({ ...x, kind: v, runLimit: LIMIT == null ? x.runLimit : v === "tournament" ? null : LIMIT }))}>${l}</button>`)}</div><//>
      <${Field} label="Run limit per inning"><div className="seg">${(LIMIT == null ? [[null, "None"], [5, "5"], [7, "7"], [10, "10"]] : [[LIMIT, LIMIT + " (league)"], [null, "None"], ...[5, 7, 10].filter((x) => x !== LIMIT).map((x) => [x, String(x)])]).map(([v, l]) => html`<button key=${l} className=${"segb" + ((gm.runLimit === undefined ? LIMIT : gm.runLimit) === v ? " on" : "")} onClick=${() => setGame(gm.id, (x) => ({ ...x, runLimit: v }))}>${l}</button>`)}</div><//>
      <${Chip} on=${gm.slowPitcher} onClick=${() => setGame(gm.id, (x) => ({ ...x, slowPitcher: !x.slowPitcher }))} style=${{ width: "100%", justifyContent: "flex-start", marginTop: 4 }}>${gm.slowPitcher ? "✓ " : ""}Facing a slow pitcher<//>
      <${Field} label="Innings planned"><div className="seg">${[3, 4, 5, 6, 7].map((n) => html`<button key=${n} className=${"segb" + (gm.innings === n ? " on" : "")} onClick=${() => setGame(gm.id, (x) => { let y = x; while (y.innings > n) y = C.dropInning(y); return { ...y, innings: n }; })}>${n}</button>`)}</div><//>
    <//>`;
  }

  /* every game with its type, one tap each */
  function KindsSheet({ ordered, stats, setStats, setGame, canEdit, onClose }) {
    const past = ((stats && stats.seasons) || []).flatMap((se) => (se.games || []).map((x, i) => ({ ...x, id: `hist:${se.id}:${i}`, opponent: x.opp, sid: se.id, idx: i })));
    const mark = (x, kind) => (x.sid ? setStats((st) => ({ ...st, seasons: st.seasons.map((se) => (se.id !== x.sid ? se : { ...se, games: se.games.map((y, j) => (j === x.idx ? { ...y, kind } : y)) })) })) : setGame(x.id, (y) => ({ ...y, kind })));
    const list = [...past, ...ordered].sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
    const labels = [...new Set(list.map((x) => C.seasonOf(x.date)))];
    const [season, setSeason] = useState(() => (labels.includes(C.seasonOf(C.todayISO())) ? C.seasonOf(C.todayISO()) : labels[labels.length - 1]));
    const shown = list.filter((x) => C.seasonOf(x.date) === season), left = shown.filter((x) => !C.kindOf(x)).length;
    return html`<${Sheet} title="Game types" onClose=${onClose} tall>
      ${labels.length > 1 ? html`<div className="row" style=${{ gap: 4, marginBottom: 8, flexWrap: "wrap" }}>${labels.map((l) => html`<button key=${l} className=${"chip sm" + (season === l ? " on" : "")} onClick=${() => setSeason(l)}>${l}</button>`)}</div>` : null}
      <div className="dim small" style=${{ marginBottom: 6 }}>${left ? `${left} of ${shown.length} still to mark. ` : "All marked. "}Tap a type to set it, or tap it again to clear it.</div>
      ${shown.map((x) => { const k = C.kindOf(x); return html`<div key=${x.id} style=${{ padding: "8px 0", borderTop: "1px solid rgba(255,255,255,.08)" }}>
        <div style=${{ marginBottom: 5 }}><b>${x.home === false ? "@ " : "vs. "}${x.opponent || "Unnamed opponent"}</b> <span className="dim small">${C.pretty(x.date)}${x.time ? " " + C.fmtTime(x.time) : ""}${x.sid ? ` · ${x.us > x.them ? "W" : x.us < x.them ? "L" : "T"} ${x.us}-${x.them}` : ""}</span></div>
        <div className="row" style=${{ gap: 5, flexWrap: "wrap" }}>${C.KINDS.map(([v, l]) => html`<button key=${v} aria-pressed=${k === v} className=${"chip sm" + (k === v ? " on" : "")} disabled=${!canEdit} onClick=${() => mark(x, k === v ? null : v)}>${l}</button>`)}</div>
      </div>`; })}
    <//>`;
  }

  function AddGamesSheet({ g, addGame, onClose }) {
    const [d, setD] = useState({ opponent: "", date: g ? C.addDays(g.date, 7) : C.todayISO(), count: 1, copy: true, tourney: false, kind: null });
    const go = () => {
      const n = Math.max(1, Math.min(6, d.count));
      for (let k = 0; k < n; k++) addGame({ opponent: n === 1 ? d.opponent : `${d.opponent || "Game"} ${k + 1}`, date: d.date, copyFrom: d.copy && g ? g.id : null, activate: k === 0, runLimit: d.tourney ? null : LIMIT, kind: C.OWN_KINDS ? d.kind : d.tourney ? "tournament" : "league", fresh: C.OWN_KINDS });
      onClose();
    };
    return html`<${Sheet} title="Add games" onClose=${onClose}>
      <${Field} label="Opponent, or a tournament name"><input value=${d.opponent} onChange=${(e) => setD({ ...d, opponent: e.target.value })} placeholder="Spring Classic" /><//>
      <${Field} label="Date"><input type="date" value=${d.date} onChange=${(e) => setD({ ...d, date: e.target.value })} /><//>
      <${Field} label="How many"><div className="seg">${[1, 2, 3, 4, 5].map((n) => html`<button key=${n} className=${"segb" + (d.count === n ? " on" : "")} onClick=${() => setD({ ...d, count: n })}>${n}</button>`)}</div><//>
      <${Chip} on=${d.copy} onClick=${() => setD({ ...d, copy: !d.copy })} style=${{ width: "100%", justifyContent: "flex-start", marginTop: 8 }}>${d.copy ? "✓ " : ""}Start each from the current game's plan<//>
      ${C.OWN_KINDS ? html`<${Field} label="Game type"><div className="seg">${C.KINDS.map(([v, l]) => html`<button key=${v} className=${"segb sm" + (d.kind === v ? " on" : "")} onClick=${() => setD({ ...d, kind: d.kind === v ? null : v })}>${l}</button>`)}</div><//>`
      : html`<${Chip} on=${d.tourney} onClick=${() => setD({ ...d, tourney: !d.tourney })} style=${{ width: "100%", justifyContent: "flex-start", marginTop: 8 }}>${d.tourney ? "✓ " : ""}${LIMIT == null ? "Tournament game" : "Tournament (no run limit)"}<//>`}
      <${Chip} kind="blue" onClick=${go} style=${{ width: "100%", marginTop: 12, padding: 12 }}>Add to schedule<//>
    <//>`;
  }

  function AvailabilitySheet({ team, gm, setGame, onClose }) {
    if (!gm) return null;
    return html`<${Sheet} title=${"Who's out — " + (gm.opponent || C.pretty(gm.date))} onClose=${onClose} tall>
      <div className="dim small" style=${{ marginBottom: 8 }}>This game only. Marking a kid out benches him and the next guy up on the depth chart covers his spot.</div>
      <div className="list">
        ${team.roster.map((p) => {
          const r = (gm.out || {})[p.id];
          return html`<div key=${p.id} className=${"arow" + (r ? " isout" : "")}>
            <div className="arow-h"><span className="nm">${p.name}</span>${r ? html`<button className="chip sm green" onClick=${() => setGame(gm.id, (x) => C.setOutIn(team, x, p.id, null))}>Available<//>` : null}</div>
            <div className="reasons">${OUT_REASONS.map((q) => html`<button key=${q} className=${"chip sm" + (r === q ? " red" : "")} onClick=${() => setGame(gm.id, (x) => C.setOutIn(team, x, p.id, r === q ? null : q))}>${q}</button>`)}</div>
          </div>`;
        })}
      </div><//>`;
  }

  /* ============================================================ */
  /*  Import the schedule from GameChanger's calendar link         */
  /* ============================================================ */
  async function fetchGcCalendar(url) {
    if (!sb) return { error: "The app couldn't reach the database." };
    const { data, error } = await sb.functions.invoke("gc-calendar", { body: { url } });
    if (!error) return data && data.ics ? { ics: data.ics } : { error: "No calendar came back." };
    let msg = "";
    try { const body = await error.context.json(); msg = body && body.error; } catch (e) {}
    if (!msg && error.context && error.context.status === 401) msg = "Sign in first (Setup), then try again.";
    return { error: msg || "Couldn't load the calendar. Check your signal and try again." };
  }

  function GcImportSheet({ team, games, g, S, setTeam, canEdit, say, onClose }) {
    const [url, setUrl] = useState(team.gcCalendarUrl || "");
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState("");
    const [plan, setPlan] = useState(null);
    const [pick, setPick] = useState({});
    const [showSkipped, setShowSkipped] = useState(false);

    const load = async () => {
      if (!canEdit) { setErr("Sign in as a coach (Setup) to import."); return; }
      if (!url.trim()) { setErr("Paste the calendar link from GameChanger first."); return; }
      setBusy(true); setErr(""); setPlan(null);
      const r = await fetchGcCalendar(url.trim());
      setBusy(false);
      if (r.error) { setErr(r.error); return; }
      const events = C.parseICS(r.ics);
      if (!events.length) { setErr("The calendar came back empty. Is the season's schedule entered in GameChanger yet?"); return; }
      const p = C.planImport(team, games, events);
      const on = {};
      p.rows.forEach((row) => { on[row.key] = row.action === "add" || row.action === "update"; });
      setPick(on); setPlan(p);
      if (url.trim() !== team.gcCalendarUrl) setTeam((t) => ({ ...t, gcCalendarUrl: url.trim() }));
    };

    const apply = () => {
      const chosen = plan.rows.filter((r) => pick[r.key]);
      const base = g || games[0];
      const fields = (r) => ({ opponent: r.opponent, date: r.date, time: r.time, location: r.location, home: r.home, gcUid: r.gcUid });
      const added = [];
      chosen.forEach((r) => {
        if (r.action === "add" || r.action === "maybe") {
          const gm = C.makeGame({ ...fields(r), kind: C.kindFromTitle(r.summary), innings: base ? base.innings : C.INNINGS, battingOrder: base ? base.battingOrder.slice() : team.roster.map((p) => p.id) });
          S.addGameDoc(gm); added.push(gm);
        } else if (r.action === "update" && r.matchId) {
          S.setGame(r.matchId, (x) => ({ ...x, ...fields(r) }));
        } else if (r.action === "cancelled" && r.matchId) {
          S.deleteGameDoc(r.matchId);
        }
      });
      const removed = new Set(chosen.filter((r) => r.action === "cancelled").map((r) => r.matchId));
      // schedule order follows the calendar: dated games by date and time
      setTeam((t) => {
        const all = [...games.filter((x) => !removed.has(x.id)), ...added].map((x) => {
          const upd = chosen.find((r) => r.matchId === x.id && r.action === "update");
          return upd ? { ...x, date: upd.date, time: upd.time } : x;
        });
        all.sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
        const order = all.map((x) => x.id);
        const keepActive = order.includes(t.activeId) ? t.activeId : order[0];
        return { ...t, order, activeId: keepActive };
      });
      const n = chosen.length;
      say(n ? `Schedule updated: ${n} change${n === 1 ? "" : "s"}` : "Nothing to change");
      onClose();
    };

    const label = { add: "New", update: "Changed", cancelled: "Cancelled in GC", maybe: "Not sure it's a game", same: "Already in app", skip: "Skipped" };
    const groups = plan ? ["add", "update", "cancelled", "maybe", "same"].map((a) => [a, plan.rows.filter((r) => r.action === a)]).filter(([, rs]) => rs.length) : [];
    const skipped = plan ? plan.rows.filter((r) => r.action === "skip") : [];
    const count = plan ? plan.rows.filter((r) => pick[r.key] && r.action !== "same").length : 0;

    return html`<${Sheet} title="Schedule from GameChanger" onClose=${onClose} tall>
      ${!plan ? html`
        <div className="dim small" style=${{ lineHeight: 1.45 }}>
          In the GameChanger app: open the team, tap the gear, then <b>Schedule Sync → Copy Calendar Link</b>. Paste it here once and the app remembers it, so later you just tap Check for changes.
        </div>
        <${Field} label="GameChanger calendar link"><input id="gc-url" value=${url} onChange=${(e) => setUrl(e.target.value)} placeholder="webcal://… or https://…" autoCapitalize="off" autoCorrect="off" spellCheck=${false} /><//>
        <${Chip} kind="blue" disabled=${busy} onClick=${load} style=${{ width: "100%", padding: 12 }}>${busy ? "Getting the schedule…" : team.gcCalendarUrl ? "Check for changes" : "Get schedule"}<//>
        ${err ? html`<div className="panel red small" style=${{ marginTop: 10 }}>${err}</div>` : null}
        <div className="dim small" style=${{ marginTop: 10 }}>Tournament games you add by hand stay as they are. Nothing changes until you review the list and tap Update.</div>`
      : html`
        ${groups.map(([a, rs]) => html`<div key=${a}>
          <div className="sec-t">${label[a]} <span className="dim small">(${rs.length})</span></div>
          <div className="list">
            ${rs.map((r) => {
              const locked = a === "same";
              const on = !!pick[r.key];
              return html`<button key=${r.key} className=${"irow" + (on ? " on" : "") + (locked ? " faded" : "")} disabled=${locked}
                  onClick=${() => setPick({ ...pick, [r.key]: !on })}>
                <span className="ibox">${locked ? "·" : on ? "✓" : ""}</span>
                <span className="itext">
                  <b>${r.home === false ? "@ " : r.home === true ? "vs " : ""}${r.opponent || r.summary || "Untitled"}</b>
                  <small>${C.pretty(r.date)}${r.time ? " " + C.fmtTime(r.time) : ""}${r.location ? " · " + r.location : ""}</small>
                  ${a === "update" ? html`<small className="chg">Changes: ${(r.changed || []).join(", ")}</small>` : null}
                  ${a === "cancelled" ? html`<small className="chg">Tick to remove it from the app</small>` : null}
                </span>
              </button>`;
            })}
          </div>
        </div>`)}
        ${plan.gone.length ? html`<div className="panel small" style=${{ marginTop: 10 }}>No longer on the GameChanger calendar: ${plan.gone.map((x) => `${x.opponent || "game"} ${C.pretty(x.date)}`).join(", ")}. Left in the app; delete them from Schedule if they're off.</div>` : null}
        ${skipped.length ? html`<button className="chip sm ghostb" style=${{ marginTop: 8, paddingLeft: 0 }} onClick=${() => setShowSkipped(!showSkipped)}>${showSkipped ? "Hide" : "Show"} ${skipped.length} skipped (practices and other events)</button>` : null}
        ${showSkipped ? html`<div className="dim small" style=${{ lineHeight: 1.5 }}>${skipped.map((r) => html`<div key=${r.key}>${C.pretty(r.date)} · ${r.summary}</div>`)}</div>` : null}
        <div className="row" style=${{ marginTop: 14, gap: 8 }}>
          <${Chip} onClick=${() => setPlan(null)}>Back<//>
          <${Chip} kind="blue" onClick=${apply} disabled=${!count} style=${{ flex: 1, padding: 12 }}>${count ? `Update ${count} game${count === 1 ? "" : "s"}` : "Nothing to update"}<//>
        </div>`}
    <//>`;
  }

  /* ============================================================ */
  /*  Batting order suggestion                                     */
  /* ============================================================ */
  const L = window.CRU_LINEUP;

  function SuggestSheet({ team, g, ordered, stats, setGame, canEdit, say, onClose }) {
    const [rotate, setRotate] = useState(!C.LINEUP);
    const [style, setStyle] = useState(() => { try { return localStorage.getItem(KEY(TEAM.id, "lineupStyle")) || "balanced"; } catch (e) { return "balanced"; } });
    const [pins, setPins] = useState({});
    const [choosing, setChoosing] = useState(null);   // kid whose spot picker is open
    const [busy, setBusy] = useState(true);
    const [progress, setProgress] = useState(0);
    const [res, setRes] = useState(null);
    const run = useRef(0);

    const active = C.orderedRoster(team, g).filter((p) => !C.isOut(g, p.id));
    const players = C.LINEUP ? active.slice(0, C.LINEUP) : active, sitting = active.slice(players.length);   // orders the hitters already in the lineup
    const gi = ordered.findIndex((x) => x.id === g.id);
    const past = ordered.slice(0, Math.max(0, gi)).filter((x) => x.date <= g.date);

    useEffect(() => {
      const me = ++run.current;
      setBusy(true); setProgress(0);
      (async () => {
        await new Promise((r) => setTimeout(r, 30));
        const r = await L.recommend(players, {}, { innings: g.innings, runLimit: g.runLimit === undefined ? LIMIT : g.runLimit },
          { pins, rotate, style, pastGames: past, seasons: stats.seasons || [] }, { onProgress: (x) => { if (run.current === me) setProgress(x); } });
        if (run.current !== me) return;
        setRes(r); setBusy(false);
      })();
    }, [rotate, style, JSON.stringify(pins), g.runLimit, g.innings]); // eslint-disable-line
    const pickStyle = (v) => { setStyle(v); try { localStorage.setItem(KEY(TEAM.id, "lineupStyle"), v); } catch (e) {} };

    const togglePin = (id, slot) => setPins((p) => { const n = { ...p }; if (n[id] === slot) delete n[id]; else { Object.keys(n).forEach((k) => { if (n[k] === slot) delete n[k]; }); n[id] = slot; } return n; });
    const use = () => {
      if (!res) return;
      const outs = (g.battingOrder || []).filter((id) => C.isOut(g, id));
      setGame(g.id, (x) => ({ ...x, battingOrder: [...res.order.map((o) => o.id), ...sitting.map((p) => p.id), ...outs] }));
      say("Batting order updated"); onClose();
    };

    const f2 = (x) => x.toFixed(1);
    let headline = null;
    if (res) {
      const gain = res.runs.suggested - res.runs.current;
      headline = gain > res.runs.noise
        ? html`<b>+${gain.toFixed(2)} runs a game</b> over your current order (${f2(res.runs.suggested)} vs ${f2(res.runs.current)} projected).`
        : html`<b>About the same as your current order</b> (${f2(res.runs.suggested)} vs ${f2(res.runs.current)} projected). Small differences here are noise.`;
    }
    const diff = res ? res.runs.other - res.runs.suggested : 0;
    const limit = g.runLimit === undefined ? LIMIT : g.runLimit;

    return html`<${Sheet} title="Suggested batting order" onClose=${onClose} tall>
      ${C.LINEUP ? html`<div className="small" style=${{ marginBottom: 8 }}>Orders the ${players.length} hitters at the top of your Batting tab. To change who bats, drag names there first.</div>` : null}
      <div className="ins-seg" style=${{ marginBottom: 6 }}>
        ${[["balanced", "Strength throughout"], ["max", "Best bats on top"]].map(([v, l]) => html`<button key=${v} className=${style === v ? "on" : ""} onClick=${() => pickStyle(v)}>${l}</button>`)}
      </div>
      <div className="dim small" style=${{ marginBottom: 8, lineHeight: 1.45 }}>${style === "balanced"
        ? "A top-third bat in every three hitters and never two of the weakest back to back, so every inning has a threat — the order wraps around, so the bottom feeds the top."
        : "The Book (Tango, Lichtman & Dolphin): best three hitters bat 1, 2 and 4 — best on-base leads off, most power hits 4th — next two bat 5th and 3rd, then everyone else in order."}</div>
      <div className="dim small" style=${{ marginBottom: 6 }}>${g.innings} innings · ${limit ? limit + "-run limit" : "no run limit"} · checked over ${res ? res.games.toLocaleString() : "thousands of"} simulated games. ${(stats.seasons || []).length ? `Built from GameChanger stats (${(stats.seasons || []).map((x) => x.label).join(", ")}); each kid starts at the team average until his own numbers take over.${res && res.usedStats < players.length ? ` ${players.length - res.usedStats} kid${players.length - res.usedStats === 1 ? " has" : "s have"} no stats and count as average.` : ""}` : "No stats imported yet, so everyone counts as average."}</div>
      <div className="row" style=${{ flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
        <${Chip} small on=${rotate} onClick=${() => setRotate(!rotate)}>${rotate ? "✓ " : ""}Rotate the bottom<//>
      </div>
      ${busy ? html`<div className="panel"><div className="small" style=${{ marginBottom: 6 }}>Simulating games…</div><div className="bar"><div style=${{ width: Math.round(progress * 100) + "%" }}></div></div></div>` : null}
      ${!busy && res ? html`
        <div className="panel small" style=${{ lineHeight: 1.45 }}>${headline} ${Math.abs(diff) <= res.runs.noise
          ? html`The ${res.style === "balanced" ? "best-bats-on-top" : "strength-throughout"} order projects about the same (${f2(res.runs.other)}), so pick the one you believe in.`
          : diff > 0 ? html`The ${res.style === "balanced" ? "best-bats-on-top" : "strength-throughout"} order projects ${diff.toFixed(2)} more runs a game (${f2(res.runs.other)}).`
          : html`That beats the ${res.style === "balanced" ? "best-bats-on-top" : "strength-throughout"} order by ${(-diff).toFixed(2)} runs a game.`}</div>
        <div className="dim small" style=${{ margin: "8px 0 4px" }}>Tap 📌 to lock a kid into any spot; the rest of the order is rebuilt around him. Tap a lit 📌 to unlock.</div>
        <div className="list">
          ${res.order.map((o) => html`<div key=${o.id} className="srow" style=${{ alignItems: "flex-start", flexWrap: "wrap" }}>
            <span className="num" style=${{ marginTop: 1 }}>${o.slot + 1}</span>
            <span style=${{ flex: 1, minWidth: 0 }}><b style=${{ fontSize: 13 }}>${o.name}</b> <span className=${"tier tier-" + o.tier}>${o.tier === "A" ? "top third" : o.tier === "C" ? "bottom" : "middle"}</span><div className="dim small">${o.why.length ? o.why.join(" · ") : "solid middle-of-the-team bat"}</div></span>
            <button className=${"pin" + (pins[o.id] != null ? " on" : "")} onClick=${() => { if (pins[o.id] != null) { setPins((p) => { const n = { ...p }; delete n[o.id]; return n; }); setChoosing(null); } else setChoosing(choosing === o.id ? null : o.id); }} aria-label="Lock into a spot">📌</button>
            ${choosing === o.id ? html`<div className="slotpick">
              <span className="dim small">Lock ${o.name} into spot:</span>
              <div className="slotnums">${res.order.map((_, k) => html`<button key=${k} className=${k === o.slot ? "cur" : ""} onClick=${() => { togglePin(o.id, k); setChoosing(null); }}>${k + 1}</button>`)}</div>
            </div>` : null}
          </div>`)}
        </div>
        ${res.due.length ? html`<div className="dim small" style=${{ marginTop: 8 }}>Due out of the bottom three after two straight games there: ${res.due.map((id) => (team.roster.find((p) => p.id === id) || {}).name).filter(Boolean).join(", ")}.</div>` : null}
        <div className="row" style=${{ marginTop: 12, gap: 8 }}>
          <${Chip} onClick=${onClose}>Keep mine<//>
          <${Chip} kind="blue" onClick=${use} disabled=${!canEdit} style=${{ flex: 1, padding: 12 }}>Use this order<//>
        </div>` : null}
    <//>`;
  }



  /* ============================================================ */
  /*  GameChanger stats import                                     */
  /* ============================================================ */
  function StatsSheet({ team, stats, setStats, canEdit, say, onClose }) {
    const [draft, setDraft] = useState(null);   // {label, current, parsed, pairs}
    const [err, setErr] = useState("");
    const seasons = stats.seasons || [];

    const pick = (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      if (!canEdit) { setErr("Sign in as a coach (above) to import."); return; }
      const rd = new FileReader();
      rd.onload = () => {
        const parsed = C.parseGcStats(String(rd.result || ""));
        if (parsed.error) { setErr(parsed.error); setDraft(null); return; }
        setErr("");
        const m = (f.name || "").match(/(spring|summer|fall|winter)[ _-]*(\d{4})/i);
        const label = m ? `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}` : "";
        const pairs = C.matchStatsToRoster(C.everyone(team, stats), parsed.players).map((x) => ({ ...x, choice: x.playerId || "" }));
        setDraft({ label, current: false, parsed, pairs });
      };
      rd.onerror = () => setErr("Couldn't read that file.");
      rd.readAsText(f);
    };

    const save = () => {
      const label = (draft.label || "").trim() || "Imported stats";
      const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const players = {}, show = {}, pitch = {};
      draft.pairs.forEach((x) => {
        if (!x.choice) return;
        if (x.row.counts.pa > 0) players[x.choice] = x.row.counts;
        show[x.choice] = { ...x.row.show, Number: x.row.number, Name: TEAM.firstNamesOnly ? x.row.first : `${x.row.first} ${x.row.last}`.trim(), Ini: C.initials(`${x.row.first} ${x.row.last}`) };
        if (x.row.pitching) pitch[x.choice] = x.row.pitching;
      });
      const season = { id, label, weight: draft.current ? 1 : 0.7, roeTracked: draft.parsed.roeTracked, importedAt: new Date().toISOString(), players, show, pitch };
      setStats((st) => {
        const old = ((st && st.seasons) || []).find((x) => x.id === id);
        if (old && old.games) season.games = old.games;   // keep game results and starters on re-import
        return { ...st, seasons: [...((st && st.seasons) || []).filter((x) => x.id !== id), season] };
      });
      say(`${label}: ${Object.keys(players).length} players' stats saved`);
      setDraft(null);
    };

    const setWeight = (id, current) => setStats((st) => ({ ...st, seasons: st.seasons.map((x) => (x.id === id ? { ...x, weight: current ? 1 : 0.7 } : x)) }));
    const remove = (id) => setStats((st) => ({ ...st, seasons: st.seasons.filter((x) => x.id !== id) }));

    return html`<${Sheet} title="GameChanger stats" onClose=${onClose} tall>
      ${!draft ? html`
        <div className="dim small" style=${{ lineHeight: 1.45, marginBottom: 8 }}>
          In GameChanger (Staff only): team → <b>Stats → Export Stats</b>. Then pick the .csv here. Re-importing a season with the same name replaces it, so export again any time for updated totals.
        </div>
        <label className="chip blue" style=${{ width: "100%", padding: 12, cursor: "pointer" }}>
          Choose a stats file
          <input id="stats-file" type="file" accept=".csv,text/csv" onChange=${pick} style=${{ display: "none" }} />
        </label>
        ${err ? html`<div className="panel red small" style=${{ marginTop: 10 }}>${err}</div>` : null}
        <div className="sec-t">Loaded</div>
        ${!seasons.length ? html`<div className="dim small">None yet. Until stats are imported, every kid counts as a team-average hitter.</div>` : null}
        <div className="list">
          ${seasons.map((x) => html`<div key=${x.id} className="arow">
            <div className="arow-h"><span className="nm">${x.label}</span><span className="dim small">${Object.keys(x.players || {}).length} players${x.roeTracked ? "" : " · errors not scored"}</span></div>
            <div className="row" style=${{ gap: 6 }}>
              <button className=${"chip sm" + (x.weight >= 1 ? " on" : "")} onClick=${() => setWeight(x.id, true)}>This season</button>
              <button className=${"chip sm" + (x.weight < 1 ? " on" : "")} onClick=${() => setWeight(x.id, false)}>Past season</button>
              <span className="grow"></span>
              <button className="xb" onClick=${() => remove(x.id)} aria-label="Remove">✕</button>
            </div>
          </div>`)}
        </div>
        <div className="dim small" style=${{ marginTop: 8, lineHeight: 1.45 }}>Past seasons count for less, since kids change year to year. Each kid starts at the team average; walk and strikeout numbers take over from it quickly, power takes a lot more at-bats.</div>`
      : html`
        <${Field} label="Season name"><input id="season-label" value=${draft.label} onChange=${(e) => setDraft({ ...draft, label: e.target.value })} placeholder="Spring 2027" /><//>
        <div className="row" style=${{ gap: 6, marginBottom: 6 }}>
          <button className=${"chip sm" + (draft.current ? " on" : "")} onClick=${() => setDraft({ ...draft, current: true })}>This season</button>
          <button className=${"chip sm" + (!draft.current ? " on" : "")} onClick=${() => setDraft({ ...draft, current: false })}>Past season</button>
        </div>
        ${!draft.parsed.roeTracked ? html`<div className="dim small" style=${{ marginBottom: 6 }}>Errors weren't scored in this file, so reaching on an error counts as a hit. The app accounts for that.</div>` : null}
        <div className="sec-t">Match players</div>
        <div className="list">
          ${draft.pairs.map((x, i) => html`<div key=${i} className="row" style=${{ padding: "4px 0", gap: 8 }}>
            <span style=${{ flex: 1, minWidth: 0 }}><b style=${{ fontSize: 13 }}>${x.row.first} ${x.row.last}</b> <span className="dim small">#${x.row.number} · ${x.row.counts.pa} PA</span></span>
            <select value=${x.choice} onChange=${(e) => { const pairs = draft.pairs.map((y, j) => (j === i ? { ...y, choice: e.target.value } : y)); setDraft({ ...draft, pairs }); }}>
              <option value="">Not on team</option>
              ${C.everyone(team, stats).map((p) => html`<option key=${p.id} value=${p.id}>${p.name}${C.hasLeft(team, p.id) ? " (left)" : ""}</option>`)}
            </select>
          </div>`)}
        </div>
        <div className="row" style=${{ marginTop: 12, gap: 8 }}>
          <${Chip} onClick=${() => setDraft(null)}>Cancel<//>
          <${Chip} kind="blue" onClick=${save} style=${{ flex: 1, padding: 12 }}>Save ${draft.pairs.filter((x) => x.choice).length} players<//>
        </div>`}
    <//>`;
  }

  /* ============================================================ */
  /*  One game's stats (from its box score)                        */
  /* ============================================================ */
  function GameStatsSheet({ team, stats, games, say, game, onClose }) {
    const g = game;
    const nameOf = (id) => { if (String(id).startsWith("guest:")) return String(id).slice(6).replace(/\b\w+/g, (w) => w[0] + w.slice(1).toLowerCase()) + " (guest)"; return C.playerName(team, stats, id) + (C.hasLeft(team, id) ? " (left)" : ""); };
    const box = g.box || {};
    const bat = box.batting || [];
    const res = g.us > g.them ? "W" : g.us < g.them ? "L" : "T";
    const ls = box.linescore;
    const tot = bat.reduce((t, b) => { ["ab", "r", "h", "rbi", "bb", "so", "d2", "d3", "hr", "sb", "hbp"].forEach((k) => { t[k] = (t[k] || 0) + (b[k] || 0); }); return t; }, {});
    const xtra = (b) => [b.d2 ? `${b.d2 > 1 ? b.d2 + " " : ""}2B` : "", b.d3 ? `${b.d3 > 1 ? b.d3 + " " : ""}3B` : "", b.hr ? `${b.hr > 1 ? b.hr + " " : ""}HR` : "", b.sb ? `${b.sb} SB` : "", b.hbp ? "HBP" : ""].filter(Boolean).join(", ");
    return html`<${Sheet} title=${`${g.home === false ? "@" : "vs."} ${g.opp || g.opponent || ""}`} onClose=${onClose} tall>
      <div className="row" style=${{ gap: 10, alignItems: "baseline", marginBottom: 6 }}>
        <span style=${{ fontSize: 22, fontWeight: 800 }} className=${res === "W" ? "wtxt" : res === "L" ? "ltxt" : ""}>${res} ${g.us}-${g.them}</span>
        <span className="dim small">${C.pretty(g.date)}${C.OWN_KINDS ? (C.kindLabel(g.kind) ? " · " + C.kindLabel(g.kind) : "") : g.kind === "tournament" ? " · Tournament" : " · League"}</span>
      </div>
      ${ls ? html`<div className="stwrap" style=${{ marginBottom: 10 }}><table className="stbl ls">
        <thead><tr><th className="stick"></th>${ls.home.inn.map((_, i) => html`<th key=${i}>${i + 1}</th>`)}<th>R</th><th>H</th><th>E</th></tr></thead>
        <tbody>${[ls.away, ls.home].map((r, k) => html`<tr key=${k}><td className="stick">${r.abbr}</td>${r.inn.map((x, i) => html`<td key=${i}>${x}</td>`)}<td><b>${r.r}</b></td><td>${r.h}</td><td>${r.e}</td></tr>`)}</tbody>
      </table></div>` : null}
      ${bat.length ? html`<${window.CRU_EXTRAS.GameAwards} g=${g} games=${games} stats=${stats} nameOf=${nameOf} say=${say} />` : null}
      ${bat.length ? html`<div className="sec-t">Hitting</div>
      <div className="stwrap"><table className="stbl">
        <thead><tr><th className="stick">Player</th><th>Pos</th><th>AB</th><th>R</th><th>H</th><th>RBI</th><th>BB</th><th>K</th><th style=${{ textAlign: "left" }}>Extra</th></tr></thead>
        <tbody>
          ${bat.map((b, i) => html`<tr key=${i}><td className="stick">${nameOf(b.id)}</td><td>${b.pos}</td><td>${b.ab}</td><td>${b.r}</td><td>${b.h}</td><td>${b.rbi}</td><td>${b.bb}</td><td>${b.so}</td><td style=${{ textAlign: "left" }} className="dim">${xtra(b)}</td></tr>`)}
          <tr className="tot"><td className="stick">Totals</td><td></td><td>${tot.ab}</td><td>${tot.r}</td><td>${tot.h}</td><td>${tot.rbi}</td><td>${tot.bb}</td><td>${tot.so}</td><td style=${{ textAlign: "left" }} className="dim">${xtra(tot)}</td></tr>
        </tbody>
      </table></div>` : html`<div className="dim small">No hitting lines for this game. Import its box score to see them.</div>`}
      ${(g.pitchers || []).length ? html`<div className="sec-t">Pitching</div>
      <div className="stwrap"><table className="stbl">
        <thead><tr><th className="stick">Pitcher</th><th>IP</th><th>H</th><th>R</th><th>ER</th><th>BB</th><th>K</th><th>Pitches</th></tr></thead>
        <tbody>${g.pitchers.map((p, i) => html`<tr key=${i}><td className="stick">${nameOf(p.id)}${i === 0 ? html` <span className="dim small">S</span>` : null}</td><td>${p.ip}</td><td>${p.h == null ? "–" : p.h}</td><td>${p.r == null ? "–" : p.r}</td><td>${p.er == null ? "–" : p.er}</td><td>${p.bb == null ? "–" : p.bb}</td><td>${p.so == null ? "–" : p.so}</td><td>${p.pitches ? `${p.pitches}-${p.strikes}` : "–"}</td></tr>`)}</tbody>
      </table></div>
      <div className="dim small" style=${{ marginTop: 4 }}>S = starter. Pitches = total-strikes (62-37 means 62 pitches, 37 strikes).</div>` : null}
    <//>`;
  }

  /* ============================================================ */
  /*  Box score import (GameChanger PDF → score + pitching lines)  */
  /* ============================================================ */
  const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
  let pdfjsLoading = null;
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!pdfjsLoading) pdfjsLoading = new Promise((res, rej) => {
      const sc = document.createElement("script");
      sc.src = PDFJS + "pdf.min.js";
      sc.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js"; res(window.pdfjsLib); };
      sc.onerror = () => { pdfjsLoading = null; rej(new Error("Couldn't load the PDF reader. Check your connection and try again.")); };
      document.head.appendChild(sc);
    });
    return pdfjsLoading;
  }
  async function pdfWords(file) {
    const lib = await loadPdfJs();
    const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const out = []; let down = 0;   // long box scores run onto a second page: read them as one tall page
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n), vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent();
      out.push(...C.splitRuns(tc.items.map((it) => ({ str: it.str, x: it.transform[4], w: it.width, y: down + vp.height - it.transform[5] }))));
      down += vp.height;
    }
    return out;
  }

  function BoxScoreSheet({ team, games, stats, setGame, setStats, addGame, say, onClose }) {
    const [err, setErr] = useState("");
    const [busy, setBusy] = useState(false);
    const [d, setD] = useState(null);
    const show = useMemo(() => Object.assign({}, ...(((stats && stats.seasons) || []).map((se) => se.show || {}))), [stats]);
    const nameOf = (id) => { if (String(id).startsWith("guest:")) return String(id).slice(6) + " (guest)"; return C.playerName(team, stats, id) + (C.hasLeft(team, id) ? " (left)" : ""); };

    const pick = async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      setErr(""); setBusy(true); setD(null);
      try {
        const box = C.parseBoxScore(await pdfWords(f));
        if (box.error) throw new Error(box.error);
        const u = C.boxForUs(box, team.name);
        if (!u.pitchers.length) throw new Error("Read the score but no pitching lines for us. Is this the right PDF?");
        // targets: games in the app that day, and past imported games that day
        const targets = [];
        games.filter((x) => x.date === u.date).forEach((x) => targets.push({ key: "app:" + x.id, label: `${x.opponent || "Unnamed"} (in the app)`, kind: C.kindOf(x) }));
        ((stats && stats.seasons) || []).forEach((se) => (se.games || []).forEach((x, i) => {
          if (x.date === u.date) targets.push({ key: `hist:${se.id}:${i}`, label: `${x.opp} (${se.label}, ${x.us}-${x.them})`, kind: C.OWN_KINDS ? C.kindOf(x) : x.kind || "league" });
        }));
        const norm = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
        const best = targets.find((t) => norm(t.label).includes(norm(u.opponent).slice(0, 6))) || targets[0];
        setD({ ...u, file: f.name, targets, target: best ? best.key : "new", kind: best ? best.kind : C.OWN_KINDS ? null : "league",
          rows: u.pitchers.map((p) => ({ ...p, id: C.matchPitcher(C.everyone(team, stats), show, p) })) });
      } catch (ex) { setErr(ex.message || String(ex)); }
      setBusy(false);
    };

    const save = () => {
      const pitchers = d.rows.map((p) => ({ id: p.id, ip: p.ip, h: p.h, r: p.r, er: p.er, bb: p.bb, so: p.so, pitches: p.pitches || null, strikes: p.strikes || null }));
      const batting = (d.batting || []).map((b) => {
        const o = { id: C.matchPitcher(C.everyone(team, stats), show, b), pos: b.pos, ab: b.ab, r: b.r, h: b.h, rbi: b.rbi, bb: b.bb, so: b.so };
        ["d2", "d3", "hr", "sb", "hbp", "sub", ...(TEAM.statsByType ? ["sac", "sf"] : [])].forEach((k) => { if (b[k]) o[k] = b[k]; });
        return o;
      });
      const res = { us: d.us, them: d.them, home: d.home, pitchers, starter: pitchers[0] ? pitchers[0].id : null, box: { batting, linescore: d.linescore, weHome: d.weHome, ...(TEAM.relentless ? { errors: C.errorIds(C.everyone(team, stats), show, d) } : {}) } };
      if (d.target.startsWith("app:")) {
        const id = d.target.slice(4);
        setGame(id, (x) => ({ ...x, ...res, status: "final", kind: d.kind, runLimit: LIMIT == null ? x.runLimit : d.kind === "tournament" ? null : (x.runLimit === null ? LIMIT : x.runLimit), opponent: x.opponent || d.opponent }));
      } else if (d.target.startsWith("hist:")) {
        const [, sid, idx] = d.target.split(":");
        setStats((st) => ({ ...st, seasons: st.seasons.map((se) => (se.id !== sid ? se : { ...se, games: se.games.map((x, j) => (j === +idx ? { ...x, ...res, kind: d.kind } : x)) })) }));
      } else {
        addGame({ opponent: d.opponent, date: d.date, activate: false, kind: d.kind, runLimit: d.kind === "tournament" ? null : LIMIT,
          extra: { ...res, status: "final" } });
      }
      say(`Box score saved: ${d.us > d.them ? "W" : d.us < d.them ? "L" : "T"} ${d.us}-${d.them} ${d.home ? "vs." : "@"} ${d.opponent}`);
      onClose();
    };

    const setRow = (i, id) => setD((x) => ({ ...x, rows: x.rows.map((r, j) => (j === i ? { ...r, id } : r)) }));
    return html`<${Sheet} title="Box score" onClose=${onClose} tall>
      <div className="dim small" style=${{ lineHeight: 1.45, marginBottom: 8 }}>In GameChanger open the game → <b>Box Score</b> → share/export as PDF. Pick it here: I'll read the score and every pitcher's line, you check it, then save.</div>
      <label className="chip" style=${{ display: "inline-flex", cursor: "pointer" }}>${busy ? "Reading…" : d ? "Pick a different PDF" : "Choose box score PDF"}
        <input type="file" accept="application/pdf,.pdf" style=${{ display: "none" }} onChange=${pick} disabled=${busy} />
      </label>
      ${err ? html`<div className="small" style=${{ color: "var(--red)", marginTop: 8 }}>${err}</div>` : null}
      ${d ? html`<div className="panel" style=${{ marginTop: 10 }}>
        <div style=${{ fontSize: 16, fontWeight: 800 }}><span className=${d.us > d.them ? "wtxt" : "ltxt"}>${d.us > d.them ? "W" : d.us < d.them ? "L" : "T"} ${d.us}-${d.them}</span> ${d.home ? "vs." : "@"} ${d.opponent}</div>
        <div className="dim small">${C.pretty(d.date)}</div>
        <div className="sec-t">Our pitchers</div>
        ${d.rows.map((p, i) => html`<div key=${i} className="insrow" style=${{ gridTemplateColumns: "1fr auto" }}>
          <span className="small">${p.name}${p.num ? " #" + p.num : ""} · ${p.ip} IP, ${p.r} R (${p.er} ER), ${p.bb} BB, ${p.so} K${i === 0 ? " · starter" : ""}</span>
          <select value=${p.id} onChange=${(e) => setRow(i, e.target.value)}>
            ${C.everyone(team, stats).map((pl) => html`<option key=${pl.id} value=${pl.id}>${pl.name}${C.hasLeft(team, pl.id) ? " (left)" : ""}</option>`)}
            <option value=${"guest:" + p.name}>${p.name} (guest)</option>
          </select>
        </div>`)}
        <div className="sec-t">Save to</div>
        <select value=${d.target} onChange=${(e) => { const t = d.targets.find((x) => x.key === e.target.value); setD({ ...d, target: e.target.value, kind: t ? t.kind : d.kind }); }} style=${{ width: "100%" }}>
          ${d.targets.map((t) => html`<option key=${t.key} value=${t.key}>${t.label}</option>`)}
          <option value="new">New game: ${d.opponent}</option>
        </select>
        <div className="row" style=${{ gap: 6, marginTop: 8, flexWrap: "wrap" }}>
          ${C.KINDS.map(([v, l]) => html`<button key=${v} className=${"chip sm" + (d.kind === v ? " on" : "")} onClick=${() => setD({ ...d, kind: v })}>${l}</button>`)}
        </div>
        <button className="chip on" style=${{ marginTop: 12, width: "100%", justifyContent: "center" }} onClick=${save}>Save score and pitching</button>
        <div className="dim small" style=${{ marginTop: 6 }}>Marks the game final with this score. For advanced stats, also import the team stats export (Setup → GameChanger stats).</div>
      </div>` : null}
    <//>`;
  }

  /* ============================================================ */
  /*  Insights: records split by runs, game type, month, starter   */
  /* ============================================================ */
  function Insights({ team, stats, setStats, canEdit, list, scope, nameFmt }) {
    const nameOf = nameFmt || ((id) => { if (String(id).startsWith("guest:")) return String(id).slice(6) + " (guest)"; return C.playerName(team, stats, id) + (C.hasLeft(team, id) ? " (left)" : ""); });
    const [editing, setEditing] = useState(false);
    if (!list.length) return null;
    const ins = C.insights(list);
    const pct = (r) => (r.n ? Math.round((r.w + r.t / 2) / r.n * 100) : 0);
    const recTxt = (r) => `${r.w}-${r.l}${r.t ? "-" + r.t : ""}`;
    const Row = ({ label, r }) => html`<div className="insrow">
      <span className="nm">${label}</span>
      <span className="insbar"><i style=${{ width: pct(r) + "%" }}></i></span>
      <b>${recTxt(r)}</b>
      <span className="dim small">${r.n} G</span>
    </div>`;
    const hist = list.filter((g) => g.src === "hist");
    const patch = (g, ch) => setStats((st) => ({ ...st, seasons: st.seasons.map((se) => (se.id !== g.ref ? se : { ...se, games: se.games.map((x, j) => (j === g.idx ? { ...x, ...ch } : x)) })) }));
    const pretty = (d) => { const [y, m, dd] = String(d).split("-").map(Number); return y ? `${m}/${dd}` : d; };
    return html`
      <div className="sec-t row" style=${{ justifyContent: "space-between", marginTop: 18 }}><span>Records by split</span><span className="dim small">${scope}</span></div>
      <div className="panel">
        <div className="small" style=${{ marginBottom: 8 }}><b>${recTxt(ins.all)}</b> · ${ins.all.rf} runs for, ${ins.all.ra} against (${ins.all.rf - ins.all.ra >= 0 ? "+" : ""}${ins.all.rf - ins.all.ra}) · ${(ins.all.rf / ins.all.n).toFixed(1)} R/G scored, ${(ins.all.ra / ins.all.n).toFixed(1)} allowed</div>
        ${ins.groups.map((gr) => html`<div key=${gr.title} style=${{ marginBottom: 10 }}>
          <div className="dim small" style=${{ fontWeight: 700, marginBottom: 3 }}>${gr.title}</div>
          ${gr.rows.map((r) => html`<${Row} key=${r.label} label=${r.label} r=${r} />`)}
        </div>`)}
        <div style=${{ marginBottom: 4 }}>
          <div className="dim small" style=${{ fontWeight: 700, marginBottom: 3 }}>By starting pitcher</div>
          ${ins.starters.length ? ins.starters.map((r) => html`<div key=${r.id}>
            <${Row} label=${nameOf(r.id)} r=${r} />
            <div className="dim small" style=${{ margin: "-2px 0 4px 2px" }}>${(r.ra / r.n).toFixed(1)} runs allowed, ${(r.rf / r.n).toFixed(1)} scored per game</div>
          </div>`) : html`<div className="dim small">No starters recorded yet.</div>`}
          ${ins.appearances && ins.appearances.length ? html`<div className="dim small" style=${{ fontWeight: 700, margin: "10px 0 3px" }}>When he pitches at all (start or relief)</div>
          ${ins.appearances.map((r) => html`<div key=${"a" + r.id}>
            <${Row} label=${nameOf(r.id)} r=${r} />
            <div className="dim small" style=${{ margin: "-2px 0 4px 2px" }}>${r.ip} IP${r.starts ? ` · ${r.starts} start${r.starts === 1 ? "" : "s"}` : ""}${r.era != null ? ` · ERA ${r.era.toFixed(2)}` : ""}${r.ra6 != null && r.era != null ? ` · ${r.ra6.toFixed(1)} runs per ${C.PER} inn` : ""}</div>
          </div>`)}` : null}
          ${ins.noStarter && ins.starters.length ? html`<div className="dim small">${ins.noStarter} game${ins.noStarter === 1 ? "" : "s"} with no starter recorded.</div>` : null}
          <div className="dim small" style=${{ marginTop: 4 }}>For games run in this app, the starter is whoever is at P in the 1st inning.</div>
          ${hist.length && canEdit ? html`<button className="chip sm" style=${{ marginTop: 6 }} onClick=${() => setEditing((e) => !e)}>${editing ? "Done" : C.OWN_KINDS ? "Edit past games (starter, type)" : "Edit past games (starter, tournament)"}</button>` : null}
        </div>
        ${editing ? html`<div style=${{ marginTop: 8 }}>
          ${hist.map((g) => html`<div key=${g.ref + g.idx} style=${{ padding: "6px 0", borderTop: "1px solid rgba(255,255,255,.08)" }}>
            <div className="small" style=${{ marginBottom: 4 }}>${pretty(g.date)} ${g.home === false ? "@" : "vs."} ${g.opp} <b className=${g.us > g.them ? "wtxt" : "ltxt"}>${g.us > g.them ? "W" : g.us < g.them ? "L" : "T"} ${g.us}-${g.them}</b></div>
            <div className="row" style=${{ gap: 6 }}>
              ${C.OWN_KINDS ? html`<select aria-label="Game type" value=${g.kind || ""} onChange=${(e) => patch(g, { kind: e.target.value || null })}><option value="">Type —</option>${C.KINDS.map(([v, l]) => html`<option key=${v} value=${v}>${l}</option>`)}</select>`
              : html`<button className=${"chip sm" + (g.kind === "tournament" ? " on" : "")} onClick=${() => patch(g, { kind: g.kind === "tournament" ? "league" : "tournament" })}>${g.kind === "tournament" ? "✓ " : ""}Tournament</button>`}
              <select value=${g.starter || ""} onChange=${(e) => patch(g, { starter: e.target.value || null })}>
                <option value="">Starter —</option>
                ${C.everyone(team, stats).map((p) => html`<option key=${p.id} value=${p.id}>${p.name}${C.hasLeft(team, p.id) ? " (left)" : ""}</option>`)}
              </select>
            </div>
          </div>`)}
        </div>` : null}
        <div className="dim small" style=${{ marginTop: 8 }}>Small samples: with a handful of games, a record can be luck. The bar shows win %.</div>
      </div>`;
  }


  /* ============================================================ */
  /*  Player stats (Season tab) and one player's page              */
  /* ============================================================ */
  const STAT_COLS = [
    ["PA", "PA"], ["AVG", "AVG"], ["OBP", "OBP"], ["OPS", "OPS"], ["R", "R"], ["RBI", "RBI"],
    ["SB", "SB"], ["BB", "BB"], ["SO", "SO"], ["XBH", "XBH"], ["QAB%", TEAM.relentless ? "GC QAB%" : "QAB%"], ["C%", "C%"],
  ];
  // what each stat means (hitting / pitching kept apart where the same letters mean different things)
  const HELP_BAT = {
    GP: "Games played", PA: "Plate appearances: every trip to the plate", AB: "At-bats: plate appearances minus walks, HBP and sacrifices",
    H: "Hits", "1B": "Singles", "2B": "Doubles", "3B": "Triples", HR: "Home runs", R: "Runs scored", RBI: "Runs batted in",
    BB: "Walks", HBP: "Hit by pitch", SO: "Strikeouts", "K-L": "Strikeouts looking (didn't swing at strike three)",
    SB: "Stolen bases", CS: "Caught stealing", PIK: "Picked off", AVG: "Batting average: hits ÷ at-bats",
    OBP: "On-base %: how often he reaches by hit, walk or HBP", SLG: "Slugging: total bases ÷ at-bats (rewards extra-base hits)",
    OPS: "OBP + SLG: one number for getting on and hitting for power", XBH: "Extra-base hits (2B + 3B + HR)", TB: "Total bases (1 per single, 2 per double…)",
    QAB: "Quality at-bats: 3+ pitches after 2 strikes, 6+ pitches, an extra-base hit, a hard-hit ball, a walk/HBP, or a sacrifice",
    "QAB%": "Share of plate appearances that were quality at-bats" + (TEAM.relentless ? ". Marked GC, it's GameChanger's count; otherwise it's the coach's own." : ""), "C%": "Contact %: at-bats without a strikeout",
    "BB/K": "Walks per strikeout (plate discipline)", "PS/PA": "Pitches seen per plate appearance", "2S+3%": "Share of PAs where he saw 3+ pitches after getting to 2 strikes",
    "6+%": "Share of PAs lasting 6+ pitches", "BA/RISP": "Batting average with runners on 2nd or 3rd", LOB: "Runners he left on base",
    "2OUTRBI": "RBIs with 2 outs", SAC: "Sacrifices", ROE: "Reached on error",
  };
  const HELP_PIT = {
    GP: "Games pitched", GS: "Games started", IP: "Innings pitched (.1 = one out, .2 = two outs)", BF: "Batters faced", "#P": "Total pitches",
    W: "Wins", L: "Losses", SV: "Saves", H: "Hits allowed", R: "Runs allowed", ER: "Earned runs (not caused by errors)",
    BB: "Walks issued", SO: "Strikeouts", K: "Strikeouts", "K-L": "Strikeouts looking", HBP: "Batters hit", WP: "Wild pitches", BK: "Balks",
    ERA: `Earned runs per ${C.PER} innings`, WHIP: "Walks + hits per inning", BAA: "Opponents' batting average",
    "S%": "Strike %: share of pitches that were strikes", "FPS%": "First-pitch strike %", "BB/INN": "Walks per inning",
    "0BBINN": "Innings with no walks", "123INN": "1-2-3 innings", "<13": "Innings finished in under 13 pitches",
    "P/IP": "Pitches per inning", "P/BF": "Pitches per batter", "K/BF": "Strikeouts per batter faced", "K/BB": "Strikeouts per walk",
    LOO: "Leadoff hitter retired", "1ST2OUT": "Innings where 2 of the first 3 batters made outs", SB: "Steals allowed",
    CS: "Runners caught stealing", PIK: "Pickoffs", LOB: "Runners left on base", FIP: "Fielding-independent ERA: from K, BB, HBP and HR only",
  };
  function Legend({ pitching, onClose }) {
    const h = pitching ? HELP_PIT : HELP_BAT;
    return html`<${Sheet} title=${pitching ? "Pitching stats legend" : "Hitting stats legend"} onClose=${onClose} tall>
      <div className="kv legend">${Object.keys(h).filter((k) => k !== "K" || !h.SO).map((k) => html`<${React.Fragment} key=${k}><b>${k}</b><span>${h[k]}</span><//>`)}</div>
    <//>`;
  }

  const PITCH_TBL = [
    ["IP", "IP"], ["ERA", "ERA"], ["WHIP", "WHIP"], ["SO", "K"], ["BB", "BB"], ["S%", "Strike%"],
    ["FPS%", "FPS%"], ["BB/INN", "BB/inn"], ["BAA", "BAA"], ["P/IP", "P/inn"], ["#P", "Pitches"], ["GP", "G"],
  ];
  const LOW_GOOD = { ERA: 1, WHIP: 1, BB: 1, "BB/INN": 1, BAA: 1, "P/IP": 1 };
  const statNum = (v) => { const n = parseFloat(String(v == null ? "" : v).replace(/[^0-9.\-]/g, "")); return isFinite(n) ? n : null; };

  // the games a stats table can add up by itself: finished, with a box score, in this season and game type
  const boxed = (games, stats, season, kind) => C.allResults(games, stats).filter((g) => g.box && (season === "all" || g.season === season) && (kind === "all" ? !g.exhibition : g.kind === kind));
  function PlayerStats({ team, games, stats, S, setSheet, season, kind }) {
    const all = (stats && stats.seasons) || [];
    let seasons = season === "all" ? all : all.filter((x) => x.label === season);
    // a game type, or a season with no GameChanger export yet, comes from box scores
    const byType = !!TEAM.statsByType && kind !== "all", fill = TEAM.statsByType ? (byType ? [season] : (season === "all" ? C.seasonLabels(games, stats) : [season]).filter((l) => !all.some((x) => x.label === l && Object.keys(x.show || {}).length))) : [];
    const added = fill.map((l) => ({ l, G: boxed(games, stats, l, kind) })).filter((x) => x.G.length).map(({ l, G }) => {
      const show = {}, pitch = {};
      G.forEach((g) => { g.box.batting.forEach((b) => { show[b.id] = 1; }); (g.pitchers || []).forEach((p) => { pitch[p.id] = 1; }); });
      Object.keys(show).forEach((id) => { show[id] = C.boxBatting(G, id); }); Object.keys(pitch).forEach((id) => { const q = C.boxPitching(G, id); if (q) pitch[id] = q; else delete pitch[id]; });
      return { id: "box:" + l, label: l === "all" ? "All seasons" : l, roeTracked: all.filter((x) => l === "all" || x.label === l).every((x) => x.roeTracked !== false), show, pitch, n: G.length };
    });
    seasons = byType ? added : [...seasons, ...added];
    const fromBox = added.length > 0, where = `${season === "all" ? "All seasons" : season}${byType ? " · " + C.kindLabel(kind) : ""}`;
    const [sort, setSort] = useState({ col: "OBP", dir: -1 });
    const [mode, setMode] = useState("bat");
    const [legend, setLegend] = useState(false);
    if (!seasons.length) {
      return html`<div className="sec-t">Player stats</div><div className="dim small">${byType ? `No box scores for ${where} yet.` : all.length ? `No ${TEAM.statsByType ? "box scores or GameChanger stats" : "GameChanger stats imported"} for ${season}${TEAM.statsByType ? " yet" : ""}.` : "No stats yet. Import a GameChanger export from Setup → GameChanger stats."}</div>`;
    }
    const combined = seasons.length > 1;
    const se = combined ? { label: "All seasons", roeTracked: seasons.every((x) => x.roeTracked) } : seasons[0];
    const lineFor = (pid, pitch) => (pitch ? C.sumPitching(seasons.map((x) => (x.pitch || {})[pid])) : C.sumBatting(seasons.map((x) => (x.show || {})[pid])));
    const pitching = mode === "pitch";
    // box scores don't have first-pitch strikes, opponents' average or GameChanger's quality at-bats; the coach's own QAB% stands in
    const COLS = !fromBox ? (pitching ? PITCH_TBL : STAT_COLS) : pitching ? PITCH_TBL.filter(([k]) => k !== "FPS%" && k !== "BAA") : STAT_COLS.map((c) => (c[0] === "QAB%" ? ["QAB%", "QAB%"] : c)).filter(([k]) => k !== "QAB%" || TEAM.relentless);
    const qab = fromBox && TEAM.relentless && !pitching ? window.CRU_REL.qabOf({ S, games }, season, kind) : null;
    let rows = team.roster.map((p) => ({ p, st: lineFor(p.id, pitching) }));
    // kids who left stay in the table for any season they have stats in
    C.formerPlayers(team, stats).forEach((p) => { const st = lineFor(p.id, pitching); if (st) rows.push({ p, st, left: true }); });
    if (qab) rows = rows.map((r) => (r.st ? { ...r, st: { ...r.st, "QAB%": qab[r.p.id] == null ? "-" : (qab[r.p.id] * 100).toFixed(2) } } : r));
    if (pitching || byType) rows = rows.filter((r) => r.st);
    const v = (r) => (r.st ? statNum(r.st[sort.col]) : null);
    rows.sort((a, b) => {
      const x = v(a), y = v(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (x - y) * sort.dir;
    });
    const clickCol = (c) => setSort((o) => (o.col === c ? { col: c, dir: -o.dir } : { col: c, dir: pitching && LOW_GOOD[c] ? 1 : -1 }));
    const switchMode = (m) => { setMode(m); setSort(m === "pitch" ? { col: "IP", dir: -1 } : { col: "OBP", dir: -1 }); };
    return html`
      <div className="sec-t row" style=${{ justifyContent: "space-between" }}>
        <span>Player stats</span>
        <span className="dim small">${byType ? where : se.label}</span>
      </div>
      <div className="row" style=${{ gap: 4, marginBottom: 6 }}>
        <button className=${"chip sm" + (!pitching ? " on" : "")} onClick=${() => switchMode("bat")}>Hitting</button>
        <button className=${"chip sm" + (pitching ? " on" : "")} onClick=${() => switchMode("pitch")}>Pitching</button>
        <button className="chip sm" style=${{ marginLeft: "auto" }} onClick=${() => setLegend(true)}>Legend</button>
      </div>
      ${legend ? html`<${Legend} pitching=${pitching} onClose=${() => setLegend(false)} />` : null}
      ${pitching && !rows.length ? html`<div className="dim small">No pitching stats for ${byType ? where : se.label} yet.${fromBox ? "" : " Re-import the GameChanger export to add them."}</div>` : html`
      <div className="stwrap">
        <table className="stbl">
          <thead><tr>
            <th className="stick">Player</th>
            ${COLS.map(([k, l]) => html`<th key=${k} className=${sort.col === k ? "on" : ""} onClick=${() => clickCol(k)}>${l}${sort.col === k ? (sort.dir < 0 ? "▾" : "▴") : ""}</th>`)}
          </tr></thead>
          <tbody>
            ${rows.map(({ p, st, left }) => html`<tr key=${p.id} onClick=${() => setSheet({ player: p.id })} className=${st ? "" : "faded"}>
              <td className="stick">${p.name}${left ? html` <span className="dim">(left)</span>` : null}</td>
              ${COLS.map(([k]) => html`<td key=${k}>${st && st[k] != null && st[k] !== "-" ? st[k] : "–"}</td>`)}
            </tr>`)}
          </tbody>
        </table>
      </div>`}
      ${(pitching ? HELP_PIT : HELP_BAT)[sort.col] ? html`<div className="stathelp"><b>${(COLS.find((c) => c[0] === sort.col) || [sort.col, sort.col])[1]}</b> ${(pitching ? HELP_PIT : HELP_BAT)[sort.col]}</div>` : null}
      <div className="dim small" style=${{ marginTop: 4 }}>Tap a column to sort, a player for everything on him. Scroll sideways for more.${!pitching && !se.roeTracked ? " Errors weren't scored this season, so reaching on an error counts as a hit." : ""}${pitching ? " Only kids who pitched are listed." : ""}${byType ? ` Added up from ${added[0].n} box score${added[0].n === 1 ? "" : "s"}.` : fromBox && !combined ? ` Added up from ${added[0].n} box score${added[0].n === 1 ? "" : "s"}, until you import the GameChanger export.` : ""}${combined && TEAM.statsByType ? " All-seasons totals are added up from each season." : combined ? ` All-seasons totals are added up from each season; ${C.OWN_KINDS ? "game types" : "tournament vs league"} can't be split because GameChanger exports season totals.` : ""}</div>`;
  }

  const DETAIL = [
    ["Games and plate appearances", ["GP", "PA", "AB", "R", "RBI", "LOB"]],
    ["Hitting", ["H", "1B", "2B", "3B", "HR", "XBH", "TB", "AVG", "OBP", "SLG", "OPS", "BA/RISP", "2OUTRBI"]],
    ["Plate approach", ["BB", "HBP", "SO", "K-L", "BB/K", "C%", "QAB", "QAB%", "PS/PA", "2S+3%", "6+%", "SAC"]],
    ["Running", ["SB", "CS", "PIK"]],
  ];
  const PITCH_DETAIL = [
    ["Workload", ["GP", "GS", "IP", "BF", "#P", "P/IP", "P/BF", "<13", "W", "L", "SV"]],
    ["Results", ["H", "R", "ER", "ERA", "WHIP", "BAA", "FIP", "LOB"]],
    ["Command", ["S%", "FPS%", "BB", "BB/INN", "0BBINN", "HBP", "WP", "BK", "SO", "K-L", "K/BF", "K/BB"]],
    ["Innings and runners", ["123INN", "LOO", "1ST2OUT", "SB", "CS", "PIK"]],
  ];
  const PLABEL = { "#P": "Pitches", "P/IP": "Pitches/inning", "P/BF": "Pitches/batter", "<13": "Innings under 13 pitches", "BF": "Batters faced",
    "S%": "Strike %", "FPS%": "First-pitch strike %", "BB/INN": "Walks/inning", "0BBINN": "Innings with no walks", "WP": "Wild pitches",
    "K-L": "K looking", "K/BF": "K per batter", "BAA": "Opp. AVG", "123INN": "1-2-3 innings", "LOO": "Leadoff out",
    "1ST2OUT": "Innings, 2 outs in first 3 batters", "SB": "Steals allowed", "CS": "Caught stealing", "PIK": "Pickoffs", "LOB": "Left on base", "IP": "Innings" };
  const LABEL = { "K-L": "K looking", "C%": "Contact %", "QAB%": "Quality AB %", "PS/PA": "Pitches/PA", "2S+3%": "Battles with 2 strikes %", "6+%": "6+ pitch ABs %", "BA/RISP": "AVG, runners on 2nd/3rd", "2OUTRBI": "2-out RBI", "LOB": "Left on base", "TB": "Total bases" };

  // one player, split by game type
  function ByType({ games, stats, pid, pitch }) {
    const rows = C.KINDS.map(([k, l]) => { const G = boxed(games, stats, "all", k); return [l, pitch ? C.boxPitching(G, pid) : C.boxBatting(G, pid)]; }).filter((r) => r[1]);
    const cols = pitch ? [["GP", "G"], ["IP", "IP"], ["ERA", "ERA"], ["WHIP", "WHIP"], ["SO", "K"], ["BB", "BB"]] : [["PA", "PA"], ["AVG", "AVG"], ["OBP", "OBP"], ["SLG", "SLG"], ["OPS", "OPS"], ["RBI", "RBI"]];
    if (!rows.length || (rows.length < 2 && !C.OWN_KINDS)) return null;   // nothing to compare
    return html`<div style=${{ marginBottom: 10 }}><div className="sec-t">${pitch ? "Pitching" : "Hitting"} by game type</div>
      <div className="stwrap"><table className="stbl"><thead><tr><th className="stick">Games</th>${cols.map(([k, l]) => html`<th key=${k}>${l}</th>`)}</tr></thead>
        <tbody>${rows.map(([l, st]) => html`<tr key=${l}><td className="stick">${l}</td>${cols.map(([k]) => html`<td key=${k}>${st[k] === "-" ? "–" : st[k]}</td>`)}</tr>`)}</tbody></table></div></div>`;
  }

  function PlayerSheet({ team, games, stats, notes, setNote, notesOn, canEdit, g, pid, setSheet, onClose }) {
    const p = C.everyone(team, stats).find((x) => x.id === pid);
    if (!p) return null;
    const seasons = (stats && stats.seasons) || [];
    // what the model expects from him: team average, overtaken by his own stats as they pile up
    const pooled = L.pooledCounts(seasons), base = L.teamBase(pooled);
    const st = L.combineSeasons(seasons, pid);
    const prof = L.blendStats(L.profileFromRatings({}, {}, base, {}), st);
    const pct = (x) => `${Math.round(x * 100)}%`;
    const reach = prof.bb + prof.roe + prof.s1 + prof.s2 + prof.s3 + prof.hr;
    const statShare = st && st.pa ? st.pa / (st.pa + 60) : 0;
    const run = L.runner({}, st, pooled, {});
    return html`<${Sheet} title=${p.name + (C.hasLeft(team, pid) ? " (left the team)" : "")} onClose=${onClose} tall>
      <div className="panel" style=${{ marginBottom: 10 }}>
        <div className="sec-t" style=${{ marginTop: 0 }}>Projected per plate appearance</div>
        <div className="kv">
          <span>Reaches base</span><b>${pct(reach)}</b>
          <span>Walk or HBP</span><b>${pct(prof.bb)}</b>
          <span>Strikes out</span><b>${pct(prof.k)}</b>
          <span>Extra-base hit</span><b>${pct(prof.s2 + prof.s3 + prof.hr)}</b>
          <span>Runs on the bases</span><b>${run.goMult >= 1.15 ? "more than most" : run.goMult <= 0.85 ? "less than most" : "about average"}</b>
        </div>
        <div className="dim small" style=${{ marginTop: 6 }}>${st ? `About ${Math.round(statShare * 100)}% from his own stats, the rest from the team average. His stats count more as he piles up at-bats.` : "No stats for him yet, so he's projected as a team-average hitter."}</div>
      </div>

      ${notesOn ? html`<div className="sec-t">🔒 Private notes</div>
        <textarea className="notes" rows="3" value=${(notes && notes[pid]) || ""} onChange=${(e) => setNote(pid, e.target.value)} placeholder="Only you can see these"></textarea>` : null}

      ${TEAM.statsByType ? html`<${ByType} games=${games} stats=${stats} pid=${pid} /><${ByType} games=${games} stats=${stats} pid=${pid} pitch />` : null}
      ${seasons.map((se) => {
        const s0 = (se.show || {})[pid];
        if (!s0) return null;
        return html`<div key=${se.id}>
          <div className="sec-t">Hitting · ${se.label}${s0.Number ? html` <span className="dim small">#${s0.Number}</span>` : null}</div>
          ${DETAIL.map(([title, cols]) => {
            const have = cols.filter((c) => s0[c] != null && s0[c] !== "" && s0[c] !== "-");
            if (!have.length) return null;
            return html`<div key=${title} style=${{ marginBottom: 8 }}>
              <div className="dim small" style=${{ fontWeight: 700, marginBottom: 2 }}>${title}</div>
              <div className="kv">${have.map((c) => html`<${React.Fragment} key=${c}><span>${LABEL[c] || c}</span><b>${s0[c]}</b><//>`)}</div>
            </div>`;
          })}
        </div>`;
      })}
      ${seasons.map((se) => {
        const p0 = (se.pitch || {})[pid];
        if (!p0) return null;
        return html`<div key=${"p" + se.id}>
          <div className="sec-t">Pitching · ${se.label}</div>
          ${PITCH_DETAIL.map(([title, cols]) => {
            const have = cols.filter((c) => p0[c] != null && p0[c] !== "" && p0[c] !== "-");
            if (!have.length) return null;
            return html`<div key=${title} style=${{ marginBottom: 8 }}>
              <div className="dim small" style=${{ fontWeight: 700, marginBottom: 2 }}>${title}</div>
              <div className="kv">${have.map((c) => html`<${React.Fragment} key=${c}><span>${PLABEL[c] || c}</span><b>${p0[c]}</b><//>`)}</div>
            </div>`;
          })}
        </div>`;
      })}
      ${!seasons.some((se) => (se.show || {})[pid]) ? html`<div className="dim small" style=${{ marginTop: 10 }}>No GameChanger stats for him yet.</div>` : null}
    <//>`;
  }

  /* ============================================================ */
  /*  Season: scores, record, sit totals                           */
  /* ============================================================ */
  function Season(ctx) {
    const { team, games, ordered, setGame, setActive, stats } = ctx;
    const [season, setSeason] = useState("all");
    const [kind, setKind] = useState("all");
    const labels = C.seasonLabels(games, stats);
    const inSeason = (lab) => season === "all" || lab === season;
    const all = C.allResults(games, stats);
    const list = all.filter((g) => inSeason(g.season) && (kind === "all" || g.kind === kind));
    const rec = { w: 0, l: 0, t: 0, rf: 0, ra: 0 };
    const counts = C.counted(list, kind), skipped = list.length - counts.length;
    counts.forEach((g) => { rec.rf += g.us; rec.ra += g.them; if (g.us > g.them) rec.w++; else if (g.us < g.them) rec.l++; else rec.t++; });
    const appShown = ordered.filter((gm) => inSeason(C.seasonOf(gm.date)) && (kind === "all" || C.kindOf(gm) === kind));
    const histShown = list.filter((g) => g.src === "hist");
    const finals = games.filter((x) => x.status === "final" && inSeason(C.seasonOf(x.date)));
    const sits = (id) => finals.reduce((n, x) => n + C.benchIn(x, id), 0);
    const missed = (id) => finals.filter((x) => C.isOut(x, id)).length;
    const num = (v) => (v === "" || v == null ? null : Math.max(0, Math.min(99, Number(v) || 0)));
    const sorted = [...team.roster].sort((a, b) => sits(b.id) - sits(a.id));
    const pretty = (d) => { const [y, m, dd] = String(d).split("-").map(Number); return y ? `${m}/${dd}` : d; };
    return html`<div className="season">
      <div className="fbar">
        <div className="row" style=${{ gap: 4, flexWrap: "wrap" }}>
          ${[["all", "All seasons"], ...labels.map((l) => [l, l])].map(([v, l]) => html`<button key=${v} className=${"chip sm" + (season === v ? " on" : "")} onClick=${() => setSeason(v)}>${l}</button>`)}
        </div>
        <div className="row" style=${{ gap: 4, marginTop: 6, flexWrap: "wrap" }}>
          ${[["all", "All games"], ...C.KINDS].map(([v, l]) => html`<button key=${v} className=${"chip sm" + (kind === v ? " on" : "")} onClick=${() => setKind(v)}>${l}</button>`)}
        </div>
      </div>
      ${ctx.canEdit ? html`<div className="row" style=${{ gap: 6, margin: "8px 0 2px" }}>
        <button className="chip sm" onClick=${() => ctx.setSheet("box")}>📄 Box score</button>
        <button className="chip sm" onClick=${() => ctx.setSheet("stats")}>📊 Team stats export</button>
      </div>` : null}
      <div className="rec">
        <div className="recbig">${rec.w}<span>–</span>${rec.l}${rec.t ? html`<span>–</span>${rec.t}` : null}</div>
        <div className="recsub">${counts.length} game${counts.length === 1 ? "" : "s"} · RF ${rec.rf} · RA ${rec.ra}${counts.length ? ` · ${(rec.rf - rec.ra) >= 0 ? "+" : ""}${rec.rf - rec.ra}` : ""}</div>
        ${skipped ? html`<div className="recsub">${skipped} scrimmage${skipped === 1 ? "" : "s"} not counted</div>` : null}
      </div>
      ${appShown.length ? html`<div className="sec-t">Games</div>
      <div className="slist">
        ${appShown.map((gm) => {
          const res = C.resultOf(gm);
          return html`<div key=${gm.id} className=${"srow" + (gm.status === "final" ? " fin" : "")}>
            <button className="sname" onClick=${() => setActive(gm.id)}><b>${gm.opponent || "Unnamed opponent"}</b><small>${C.pretty(gm.date)}${C.OWN_KINDS ? " · " + (C.kindLabel(C.kindOf(gm)) || "Not marked") : C.kindOf(gm) === "tournament" ? " · Tournament" : ""}</small></button>
            <label className="score"><small>${TEAM.us}</small><input type="number" inputMode="numeric" min="0" max="99" value=${gm.us == null ? "" : gm.us} onChange=${(e) => setGame(gm.id, (x) => ({ ...x, us: num(e.target.value) }))} /></label>
            <label className="score"><small>Them</small><input type="number" inputMode="numeric" min="0" max="99" value=${gm.them == null ? "" : gm.them} onChange=${(e) => setGame(gm.id, (x) => ({ ...x, them: num(e.target.value) }))} /></label>
            <button className=${"chip sm " + (gm.status === "final" ? (res === "W" ? "green" : res === "L" ? "red" : "") : "")} onClick=${() => setGame(gm.id, (x) => ({ ...x, status: x.status === "final" ? "planned" : "final" }))}>${gm.status === "final" ? (res || "Final") : "Mark final"}</button>
            ${gm.box || (gm.pitchers && gm.pitchers.length) ? html`<button className="chip sm" onClick=${() => ctx.setSheet({ game: { ...gm, opp: gm.opponent, kind: C.kindOf(gm) } })}>Stats</button>` : null}
          </div>`;
        })}
      </div>` : null}
      ${histShown.length ? html`<div className="sec-t">${season === "all" ? "Past games" : `${season} games`}</div>
      <div className="slist">
        ${histShown.map((g, i) => html`<div key=${g.ref + g.idx} className="trow tap" onClick=${() => ctx.setSheet({ game: g })}>
          <span className="nm">${pretty(g.date)} ${g.home === false ? "@" : "vs."} ${g.opp}${C.OWN_KINDS ? (C.kindLabel(g.kind) ? html` <span className="dim small">· ${C.kindLabel(g.kind)}</span>` : null) : g.kind === "tournament" ? html` <span className="dim small">· T</span>` : null}</span>
          <b className=${g.us > g.them ? "wtxt" : g.us < g.them ? "ltxt" : ""}>${g.us > g.them ? "W" : g.us < g.them ? "L" : "T"} ${g.us}-${g.them}</b>
          <span className="dim">›</span>
        </div>`)}
      </div>` : null}
      <${PlayerStats} ...${ctx} season=${season} kind=${kind} />
      ${TEAM.relentless ? html`<${window.CRU_REL.StatsTable} ...${ctx} season=${season} kind=${kind} /><${window.CRU_REL.QabTable} ...${ctx} season=${season} kind=${kind} />` : null}
      <div className="dim small" style=${{ textAlign: "center", margin: "16px 0 4px", opacity: .6 }}>App version ${window.CRU_VERSION || "?"}</div>
      ${TEAM.noSits ? null : html`<div className="sec-t">Sit totals <span className="dim small">(${season === "all" ? "all" : season} final games in the app)</span></div>
      <div className="slist">
        ${sorted.map((p) => html`<div key=${p.id} className="trow"><span className="nm">${p.name}</span>${missed(p.id) ? html`<span className="dim small">${missed(p.id)} missed</span>` : null}<b>${sits(p.id)}</b><span className="dim small">sat</span></div>`)}
      </div>`}
    </div>`;
  }


  /* ============================================================ */
  /*  Setup / lineup card                                          */
  /* ============================================================ */
  function SignIn({ A }) {
    const [email, setEmail] = useState("");
    const [pw, setPw] = useState("");
    const [newPw, setNewPw] = useState("");
    const [showChange, setShowChange] = useState(false);
    const [msg, setMsg] = useState("");
    const [busy, setBusy] = useState(false);
    if (!A.ready) return html`<div className="panel">Checking sign-in…</div>`;
    if (A.email) {
      const change = async () => {
        if (newPw.length < 6) { setMsg("Use at least 6 characters."); return; }
        setBusy(true); const err = await A.changePassword(newPw); setBusy(false);
        setMsg(err || "Password changed."); if (!err) { setNewPw(""); setShowChange(false); }
      };
      return html`<div className=${"panel" + (A.isEditor ? "" : " red")}>
        <b>${A.isEditor ? `Signed in as a ${TEAM.label} coach` : TEAM.private ? "Signed in" : "Signed in, view only"}</b>
        <div className="dim small" style=${{ margin: "4px 0 8px" }}>${A.email}${A.isEditor ? "" : (TEAM.private ? " isn't a coach on this team." : " isn't a coach on this team, so you can look but not change anything.")}</div>
        <div className="row">
          <button className="chip sm" onClick=${() => A.signOut()}>Sign out</button>
          <button className="chip sm" onClick=${() => { setShowChange(!showChange); setMsg(""); }}>Change password</button>
        </div>
        ${showChange ? html`<div className="row" style=${{ marginTop: 8 }}>
          <input id="new-password" type="password" autoComplete="new-password" value=${newPw} onChange=${(e) => setNewPw(e.target.value)} placeholder="New password" style=${{ flex: 1 }} />
          <button className="chip sm green" disabled=${busy} onClick=${change}>Save</button></div>` : null}
        ${msg ? html`<div className="small" style=${{ marginTop: 6, color: "var(--line)" }}>${msg}</div>` : null}
      </div>`;
    }
    const go = async (e) => {
      if (e) e.preventDefault();
      if (!email || !pw) { setMsg("Enter your email and password."); return; }
      setBusy(true); setMsg("");
      const err = await A.signIn(email, pw);
      setBusy(false);
      if (err) setMsg(err); else setPw("");
    };
    return html`<form className="panel red" onSubmit=${go}>
      ${TEAM.private ? html`<b>Coach sign-in</b>` : html`<b>View only.</b> Coaches sign in to make changes.`}
      <input id="signin-email" type="email" autoComplete="username" inputMode="email" value=${email} onChange=${(e) => setEmail(e.target.value)} placeholder="Email" style=${{ width: "100%", marginTop: 8 }} />
      <div className="row" style=${{ marginTop: 6 }}>
        <input id="signin-password" type="password" autoComplete="current-password" value=${pw} onChange=${(e) => setPw(e.target.value)} placeholder="Password" style=${{ flex: 1 }} />
        <button type="submit" className="chip sm green" disabled=${busy}>${busy ? "Signing in…" : "Sign in"}</button>
      </div>
      ${msg ? html`<div className="small" style=${{ marginTop: 6, color: "var(--line)" }}>${msg}</div>` : null}
    </form>`;
  }

  function SetupSheet({ team, stats, S, A, setTeam, setGame, setSheet, onClose }) {
    const [nm, setNm] = useState("");
    const rename = (id, v) => setTeam((t) => ({ ...t, roster: t.roster.map((p) => (p.id === id ? { ...p, name: v.toUpperCase() } : p)) }));
    const upcoming = (fn) => S.games.forEach((gm) => { if (gm.status !== "final") setGame(gm.id, fn); });
    const without = (o, id) => { const n = { ...(o || {}) }; delete n[id]; return n; };
    const leave = (id) => {
      setTeam((t) => C.leaveTeam(t, id));
      upcoming((x) => ({ ...C.dropDH(x, id), battingOrder: x.battingOrder.filter((y) => y !== id), plan: without(x.plan, id), out: without(x.out, id) }));
    };
    const bringBack = (p) => {
      setTeam((t) => C.rejoinTeam(t, p));
      upcoming((x) => ({ ...x, battingOrder: x.battingOrder.includes(p.id) ? x.battingOrder : [...x.battingOrder, p.id], plan: { ...x.plan, [p.id]: [] } }));
    };
    const erase = (id) => setTeam((t) => ({ ...t, former: (t.former || []).filter((p) => p.id !== id) }));
    // only a kid with no stats and no finished games can be deleted for good (a typo, say)
    const inBox = (gm, id) => !!gm.box && (gm.box.batting || []).some((b) => b.id === id);
    const hasStats = (id) => ((stats && stats.seasons) || []).some((se) => (se.show || {})[id] || (se.games || []).some((gm) => inBox(gm, id)))
      || S.games.some((gm) => inBox(gm, id) || (gm.status === "final" && (gm.battingOrder || []).includes(id)));
    const add = () => {
      if (!nm.trim()) return;
      const p = { id: C.uid(), name: nm.trim().toUpperCase() };
      setTeam((t) => { const depth = {}; POSITIONS.forEach((q) => (depth[q] = [...(t.depth[q] || []), p.id])); return { ...t, roster: [...t.roster, p], depth }; });
      S.games.forEach((gm) => { if (gm.status !== "final") setGame(gm.id, (x) => ({ ...x, battingOrder: [...x.battingOrder, p.id], plan: { ...x.plan, [p.id]: [] } })); });
      setNm("");
    };
    if (!team) {
      return html`<${Sheet} title="Setup" onClose=${onClose} tall>
        <${SignIn} A=${A} />
        <div className="dim small" style=${{ marginTop: 10 }}>${A.isEditor ? `You're signed in. Close this and tap Create the ${TEAM.label} roster.` : "Once a coach signs in and creates the roster, the team settings show here."}</div>
      <//>`;
    }
    const left = C.formerPlayers(team, stats);
    return html`<${Sheet} title="Setup" onClose=${onClose} tall>
      <${SignIn} A=${A} />
      <${Field} label="Team name"><input value=${team.name} onChange=${(e) => setTeam((t) => ({ ...t, name: e.target.value.toUpperCase() }))} /><//>
      <div className="sec-t">Roster</div>
      <div className="list">
        ${team.roster.map((p) => html`<div key=${p.id} className="row"><input value=${p.name} onChange=${(e) => rename(p.id, e.target.value)} style=${{ flex: 1 }} /><button className="chip sm" onClick=${() => leave(p.id)}>Left team</button></div>`)}
        <div className="row"><input value=${nm} onChange=${(e) => setNm(e.target.value)} placeholder="Add player" style=${{ flex: 1 }} /><button className="chip sm green" onClick=${add}>Add</button></div>
      </div>
      <div className="dim small" style=${{ marginTop: 8 }}>Positions each kid can play are set on the Depth tab. <b>Left team</b> takes a kid out of lineups and the depth chart but keeps his stats.</div>
      ${left.length ? html`<div className="sec-t">Left the team</div>
      <div className="list">
        ${left.map((p) => html`<div key=${p.id} className="row" style=${{ padding: "4px 0" }}><span className="dim" style=${{ flex: 1, fontWeight: 700 }}>${p.name}</span><button className="chip sm" onClick=${() => bringBack(p)}>Bring back</button>${hasStats(p.id) ? null : html`<button className="xb" aria-label="Delete" onClick=${() => erase(p.id)}>✕</button>`}</div>`)}
      </div>` : null}
      <${Chip} onClick=${() => setSheet("stats")} style=${{ width: "100%", marginTop: 12, padding: 11 }}>GameChanger stats<//>
    <//>`;
  }

  function CardSheet({ team, g, onClose, say }) {
    const text = C.lineupText(team, g);
    const copy = async () => { try { await navigator.clipboard.writeText(text); say("Copied — paste into the team text"); } catch (e) { say("Couldn't copy. Select the text and copy by hand.", 2600); } };
    return html`<${Sheet} title="Lineup card" onClose=${onClose} tall>
      <${Chip} kind="green" onClick=${copy} style=${{ marginBottom: 8 }}>Copy for text<//>
      <pre className="card">${text}</pre><//>`;
  }

  /* ============================================================ */
  /*  Boot                                                         */
  /* ============================================================ */
  class Catch extends React.Component {
    constructor(p) { super(p); this.state = { err: null }; }
    static getDerivedStateFromError(err) { return { err }; }
    componentDidCatch(err) { console.error(err); }
    render() {
      if (!this.state.err) return this.props.children;
      return html`<div className="notice" style=${{ marginTop: 60 }}>
        <div className="notice-t">Something broke on this screen</div>
        <div className="notice-b">Your lineup is safe in the database. Reload to get back in.</div>
        <div style=${{ marginTop: 14 }}><button className="chip blue" onClick=${() => location.reload()}>Reload</button></div>
        <div className="dim small" style=${{ marginTop: 14 }}>${String((this.state.err && this.state.err.message) || this.state.err).slice(0, 160)}</div>
      </div>`;
    }
  }
  ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(Catch, null, React.createElement(App)));
})();
