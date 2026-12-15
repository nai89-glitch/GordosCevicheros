/* ================= TORNEOS =================
   Liga (todos contra todos, por puntos) o llaves (eliminacion, sorteadas al azar).
   Cada cruce se juega como un duelo normal (tabla duels) con tournament_id y match_key,
   asi que cuenta en las estadisticas y el resultado del torneo sale de ahi. */
export function initTorneos(ctx) {
  const { sb, $, el, clean, key } = ctx;
  let list = [], entries = [], games = [], missing = false, armed = null;
  const opened = new Map();

  async function load() {
    const r = await Promise.all([
      sb.from("tournaments").select("*").order("created_at", { ascending: false }).limit(100),
      sb.from("tournament_entries").select("*").order("created_at", { ascending: true }).limit(1000),
      sb.from("duels").select("*, duel_players(*), confirmations(user_id)").not("tournament_id", "is", null).order("created_at", { ascending: false }).limit(1000)
    ]);
    missing = !!(r[0].error || r[1].error || r[2].error);
    if (!missing) { list = r[0].data || []; entries = r[1].data || []; games = r[2].data || []; }
  }

  const entriesOf = (t) => entries.filter((e) => e.tournament_id === t.id);
  const nameOf = (e) => (e ? (e.user_id && ctx.profileName(e.user_id)) || e.name : "?");
  const tName = (id) => { const t = list.find((x) => x.id === id); return t ? t.name : ""; };
  function status(msg, bad) { const s = $("#tStatus"); s.textContent = msg || ""; s.className = "status" + (bad ? " err" : ""); }
  function button(label, cls, action) {
    const b = el("button", cls || "small", label); b.type = "button";
    b.addEventListener("click", () => action(b));
    return b;
  }
  /* Pide un segundo toque antes de hacer algo que no se deshace. */
  function twice(label, id, action) {
    return button(label, "small", (b) => {
      if (armed !== id) { armed = id; b.textContent = "¿Seguro? Tocá de nuevo"; setTimeout(() => { armed = null; b.textContent = label; }, 4000); return; }
      armed = null; b.disabled = true; action();
    });
  }
  async function done(r, what) {
    if (r.error) ctx.banner("No se pudo " + what + ": " + r.error.message);
    if (document.activeElement) document.activeElement.blur();
    await ctx.reload();
  }

  /* ---------- sorteo y cruces ---------- */
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  /* Todos contra todos, repartido en fechas. Con cantidad impar, en cada fecha descansa uno. */
  function schedule(seeds) {
    const a = seeds.slice(); if (a.length % 2) a.push(null);
    const rounds = [];
    for (let r = 0; r < a.length - 1; r++) {
      const round = { title: "Fecha " + (r + 1), matches: [], rest: null };
      for (let i = 0; i < a.length / 2; i++) {
        const x = a[i], y = a[a.length - 1 - i];
        if (x == null || y == null) round.rest = x == null ? y : x;
        else round.matches.push({ key: "L:" + x + "-" + y, a: x, b: y });
      }
      rounds.push(round);
      a.splice(1, 0, a.pop());
    }
    return rounds;
  }
  const lookup = (t, k, draws) => games.find((g) => g.tournament_id === t.id && g.match_key === k && (g.winner === "a" || g.winner === "b" || (draws && g.winner === "draw")));
  const playing = (t, k) => games.find((g) => g.tournament_id === t.id && g.match_key === k && g.winner === "pending");

  /* Llaves. null = lugar libre (el rival pasa directo), undefined = todavia no se sabe quien llega. */
  function bracket(t) {
    let order = [1];
    while (order.length < t.seeds.length) { const n = order.length * 2; order = order.flatMap((s) => [s, n + 1 - s]); }
    let slots = order.map((s) => (s <= t.seeds.length ? t.seeds[s - 1] : null));
    const rounds = [];
    for (let r = 1; slots.length > 1; r++) {
      const matches = [], next = [];
      for (let i = 0; i < slots.length; i += 2) {
        const a = slots[i], b = slots[i + 1], m = { a: a, b: b };
        if (a === null || b === null) { m.bye = true; m.winner = a === null ? b : a; }
        else if (a !== undefined && b !== undefined) {
          m.key = "B:" + r + "." + (i / 2) + ":" + a + "-" + b;
          const g = lookup(t, m.key, false);
          if (g) m.winner = g.winner === "a" ? a : b;
        }
        matches.push(m); next.push(m.winner);
      }
      const title = { 1: "Final", 2: "Semifinales", 4: "Cuartos", 8: "Octavos" }[matches.length] || "Ronda " + r;
      rounds.push({ title: title, matches: matches });
      slots = next;
    }
    return { rounds: rounds, champion: slots[0] };
  }

  /* 3 puntos por ganar y 1 por empatar. Si hay igualdad: mas victorias y despues el cruce entre ellos. */
  function standings(t, rounds) {
    const rows = new Map(t.seeds.map((id) => [id, { id: id, pj: 0, g: 0, e: 0, p: 0, pts: 0, h: 0 }]));
    const played = [];
    rounds.forEach((r) => r.matches.forEach((m) => {
      const g = lookup(t, m.key, true); if (!g) return;
      const a = rows.get(m.a), b = rows.get(m.b); if (!a || !b) return;
      played.push({ a: a, b: b, w: g.winner });
      a.pj++; b.pj++;
      if (g.winner === "draw") { a.e++; b.e++; a.pts++; b.pts++; }
      else { const win = g.winner === "a" ? a : b, lose = win === a ? b : a; win.g++; win.pts += 3; lose.p++; }
    }));
    const tied = (x, y) => x.pts === y.pts && x.g === y.g;
    played.forEach((m) => {
      if (!tied(m.a, m.b)) return;
      if (m.w === "draw") { m.a.h++; m.b.h++; } else (m.w === "a" ? m.a : m.b).h += 3;
    });
    const sorted = Array.from(rows.values()).sort((x, y) => y.pts - x.pts || y.g - x.g || y.h - x.h);
    return { rows: sorted, played: played.length };
  }

  /* ---------- jugar un cruce ---------- */
  function lastDeck(t, e) {
    for (const g of games) {
      if (g.tournament_id !== t.id) continue;
      const p = (g.duel_players || []).find((x) => (e.user_id ? x.user_id === e.user_id : !x.user_id && key(x.player_name) === key(e.name)));
      if (p && p.deck) return p.deck;
    }
    return "";
  }
  async function play(t, k, a, b, btn) {
    btn.disabled = true;
    const ins = await sb.from("duels").insert({ kind: "1v1", format: t.format, platform: "YGOmega", note: "", winner: "pending", tournament_id: t.id, match_key: k }).select("id").single();
    if (ins.error) return done(/duplicate|unique/i.test(ins.error.message) ? { error: { message: "ya hay una sala abierta para ese cruce" } } : ins, "abrir la sala");
    const pl = await sb.from("duel_players").insert([["a", a], ["b", b]].map(([side, e]) => ({ duel_id: ins.data.id, side: side, player_name: nameOf(e), user_id: e.user_id || null, deck: lastDeck(t, e) })));
    if (pl.error) await sb.from("duels").delete().eq("id", ins.data.id);
    return done(pl, "abrir la sala");
  }

  /* ---------- dibujo ---------- */
  function fighter(e, id) {
    const f = el("div", "fighter");
    f.appendChild(e ? ctx.faceOf(e.user_id, nameOf(e)) : el("span", "face", "?"));
    f.appendChild(el("b", null, id === undefined ? "Por definir" : nameOf(e)));
    return f;
  }
  function matchBox(t, m, byId) {
    const box = el("div", "match-box");
    if (m.bye) { box.classList.add("bye"); box.appendChild(fighter(byId.get(m.winner), m.winner)); box.appendChild(el("span", "note", "Pasa directo")); return box; }
    const g = m.key ? lookup(t, m.key, t.mode === "league") : null;
    const duo = el("div", "duo");
    [["a", m.a], ["b", m.b]].forEach(([side, id], i) => {
      if (i) duo.appendChild(el("span", "vsmark", "VS"));
      const f = fighter(id === undefined ? null : byId.get(id), id);
      if (g) {
        if (g.winner !== "draw") f.classList.add(g.winner === side ? "won" : "lost");
        f.appendChild(el("span", "res", g.winner === "draw" ? "Empate" : g.winner === side ? "Ganó" : "Perdió"));
        const p = (g.duel_players || []).find((x) => x.side === side);
        if (p && p.timeout) f.appendChild(el("span", "timeout", "⏱ Sin tiempo"));
      }
      duo.appendChild(f);
    });
    box.appendChild(duo);
    if (!g && m.key) {
      if (playing(t, m.key)) box.appendChild(el("span", "tag", "En curso"));
      else {
        if (games.some((x) => x.tournament_id === t.id && x.match_key === m.key && x.winner === "draw")) box.appendChild(el("span", "note", "Empataron: jueguen de nuevo."));
        box.appendChild(button("Jugar", "small solid", (b) => play(t, m.key, byId.get(m.a), byId.get(m.b), b)));
      }
    }
    return box;
  }

  function champion(e) {
    const p = el("div", "champion");
    p.appendChild(ctx.faceOf(e.user_id, nameOf(e)));
    p.appendChild(el("span", null, "🏆 Campeón: " + nameOf(e)));
    return p;
  }

  /* Campeon y ultimo de cada torneo terminado, para los logros. */
  function results() {
    const ident = (e) => (e ? (e.user_id ? "u:" + e.user_id : "n:" + key(e.name)) : null);
    return list.filter(finishedTournament).map((t) => {
      const byId = new Map(entriesOf(t).map((e) => [e.id, e]));
      if (t.mode === "bracket") return { champion: ident(byId.get(bracket(t).champion)), last: null };
      const rows = standings(t, schedule(t.seeds)).rows;
      const alone = (r) => rows.filter((x) => x.pts === r.pts && x.g === r.g && x.h === r.h).length === 1;
      const top = rows[0], end = rows[rows.length - 1];
      return { champion: alone(top) ? ident(byId.get(top.id)) : null, last: alone(end) ? ident(byId.get(end.id)) : null };
    });
  }

  function signup(t, box) {
    const me = ctx.me(), mine = me && t.created_by === me.id, all = entriesOf(t);
    const chips = el("div", "chips");
    all.forEach((e) => {
      const chip = el("span", "chip");
      chip.appendChild(ctx.faceOf(e.user_id, nameOf(e)));
      chip.appendChild(el("span", null, nameOf(e)));
      if (mine || (me && e.user_id === me.id)) {
        const x = button("✕", "x", async () => done(await sb.from("tournament_entries").delete().eq("id", e.id), "sacar al jugador"));
        x.setAttribute("aria-label", "Sacar a " + nameOf(e)); chip.appendChild(x);
      }
      chips.appendChild(chip);
    });
    box.appendChild(el("p", "note", "Anotados: " + all.length));
    box.appendChild(chips);
    const tools = el("div", "tools");
    const self = me && all.find((e) => e.user_id === me.id);
    if (me && !self) tools.appendChild(button("Anotarme", "small solid", async () => done(await sb.from("tournament_entries").insert({ tournament_id: t.id, user_id: me.id, name: ctx.profileName(me.id) || "Jugador" }), "anotarte")));
    if (self) tools.appendChild(button("Bajarme", "small", async () => done(await sb.from("tournament_entries").delete().eq("id", self.id), "bajarte")));
    box.appendChild(tools);
    if (!mine) { box.appendChild(el("p", "note", "Cuando estén todos, quien creó el torneo hace el sorteo.")); return; }

    const add = el("div", "tadd"), wrap = el("div", "combo"), input = el("input");
    input.type = "text"; input.id = "tadd-" + t.id; input.maxLength = 30; input.placeholder = "Anotar a otro jugador";
    input.setAttribute("aria-label", "Nombre del jugador a anotar");
    wrap.appendChild(input); add.appendChild(wrap);
    ctx.combo(input, false, () => ctx.profiles().filter((p) => !all.some((e) => e.user_id === p.id)).map((p) => ({ name: p.name, uid: p.id, hint: "registrado" })).sort((a, b) => a.name.localeCompare(b.name)));
    add.appendChild(button("Agregar", "small", async () => {
      const typed = clean(input.value); if (!typed) return;
      const prof = ctx.profiles().find((p) => p.id === input.dataset.uid) || ctx.profiles().find((p) => key(p.name) === key(typed));
      const name = prof ? prof.name : typed;
      if (all.some((e) => (prof && e.user_id === prof.id) || key(nameOf(e)) === key(name))) { status(name + " ya está anotado.", true); return; }
      status("");
      done(await sb.from("tournament_entries").insert({ tournament_id: t.id, user_id: prof ? prof.id : null, name: name }), "anotar al jugador");
    }));
    box.appendChild(add);
    const min = t.mode === "league" ? 3 : 2;
    const go = button("Sortear y empezar", "primary", async (b) => {
      b.disabled = true;
      done(await sb.from("tournaments").update({ seeds: shuffle(all.map((e) => e.id)), started_at: new Date().toISOString() }).eq("id", t.id), "empezar el torneo");
    });
    go.disabled = all.length < min;
    box.appendChild(go);
    box.appendChild(el("p", "note", all.length < min ? "Hacen falta al menos " + min + " jugadores." : "Después del sorteo ya no se pueden anotar más."));
  }

  function running(t, box) {
    const byId = new Map(entriesOf(t).map((e) => [e.id, e]));
    const open = games.filter((g) => g.tournament_id === t.id && g.winner === "pending");
    if (open.length) {
      box.appendChild(el("h3", null, "Jugando ahora"));
      open.forEach((g) => box.appendChild(ctx.roomCard(g)));
    }
    if (t.mode === "league") {
      const rounds = schedule(t.seeds), st = standings(t, rounds), total = rounds.reduce((n, r) => n + r.matches.length, 0);
      if (total && st.played === total) {
        const top = st.rows[0], same = st.rows.filter((r) => r.pts === top.pts && r.g === top.g && r.h === top.h);
        box.appendChild(same.length > 1 ? el("p", "champion", "Empate en la punta: " + same.map((r) => nameOf(byId.get(r.id))).join(" y ")) : champion(byId.get(top.id)));
      } else box.appendChild(el("p", "note", "Jugados " + st.played + " de " + total + " duelos. Ganar da 3 puntos y empatar 1."));
      const wrap = el("div", "scroll-x"), tb = el("table"), head = el("tr");
      ["Jugador", "PJ", "G", "E", "P", "Pts"].forEach((h) => head.appendChild(el("th", null, h)));
      tb.appendChild(head);
      st.rows.forEach((r, i) => {
        const tr = el("tr", i === 0 && st.played ? "first" : "");
        const c = el("td", "name"); c.appendChild(el("span", "pos", String(i + 1))); const who = byId.get(r.id); if (who) c.appendChild(ctx.faceOf(who.user_id, nameOf(who))); c.appendChild(document.createTextNode(nameOf(who))); tr.appendChild(c);
        [r.pj, r.g, r.e, r.p, r.pts].forEach((v) => tr.appendChild(el("td", null, String(v))));
        tb.appendChild(tr);
      });
      wrap.appendChild(tb); box.appendChild(wrap);
      const grid = el("div", "fechas");
      rounds.forEach((r) => {
        const col = el("div", "round"); col.appendChild(el("h3", null, r.title));
        r.matches.forEach((m) => col.appendChild(matchBox(t, m, byId)));
        if (r.rest != null) col.appendChild(el("p", "note", "Descansa " + nameOf(byId.get(r.rest))));
        grid.appendChild(col);
      });
      box.appendChild(grid);
    } else {
      const b = bracket(t);
      if (b.champion != null) box.appendChild(champion(byId.get(b.champion)));
      const row = el("div", "bracket");
      b.rounds.forEach((r) => {
        const col = el("div", "round"); col.appendChild(el("h3", null, r.title));
        const body = el("div", "bbody"); r.matches.forEach((m) => body.appendChild(matchBox(t, m, byId))); col.appendChild(body);
        row.appendChild(col);
      });
      box.appendChild(row);
    }
  }

  function finishedTournament(t) {
    if (!t.started_at) return false;
    if (t.mode === "bracket") return bracket(t).champion != null;
    return schedule(t.seeds).every((r) => r.matches.every((m) => lookup(t, m.key, true)));
  }

  function render() {
    const box = $("#t-list");
    // No redibujar mientras se esta escribiendo un nombre.
    if (document.activeElement && document.activeElement.tagName === "INPUT" && box.contains(document.activeElement)) return;
    box.textContent = "";
    if (missing) { box.appendChild(el("p", "note", "Falta correr torneos.sql en Supabase.")); return; }
    if (!list.length) { box.appendChild(el("p", "note", "Todavía no hay torneos. Creá el primero.")); return; }
    const me = ctx.me();
    list.forEach((t) => {
      const over = finishedTournament(t);
      const card = el("details", "panel tcard");
      // Los terminados arrancan cerrados; el que se termina mientras lo mirás queda abierto.
      if (!opened.has(t.id)) opened.set(t.id, !over);
      card.open = opened.get(t.id);
      card.addEventListener("toggle", () => opened.set(t.id, card.open));
      const sum = el("summary");
      sum.appendChild(el("b", null, t.name));
      sum.appendChild(el("span", "tag", over ? "Terminado" : t.started_at ? "En juego" : "Inscripción abierta"));
      sum.appendChild(el("span", "note", (t.mode === "league" ? "Liga" : "Llaves") + (t.format ? " · " + t.format : "")));
      card.appendChild(sum);
      const body = el("div", "tbody");
      if (t.started_at) running(t, body); else signup(t, body);
      if (me && t.created_by === me.id) {
        const tools = el("div", "tools");
        tools.appendChild(twice("Borrar torneo", "t" + t.id, async () => done(await sb.from("tournaments").delete().eq("id", t.id), "borrar el torneo")));
        body.appendChild(tools);
      }
      card.appendChild(body);
      box.appendChild(card);
    });
  }

  $("#tForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const name = clean($("#tName").value);
    if (!name) { status("Ponele un nombre al torneo.", true); return; }
    status("");
    const r = await sb.from("tournaments").insert({ name: name, mode: $("#tMode").value, format: clean($("#tFormat").value) });
    if (r.error) { status(missing ? "Falta correr torneos.sql en Supabase." : "No se pudo crear: " + r.error.message, true); return; }
    $("#tForm").reset();
    await done(r, "crear el torneo");
  });

  return { load: load, render: render, name: tName, results: results };
}
