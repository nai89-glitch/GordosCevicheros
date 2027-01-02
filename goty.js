/* ================= GORDOS OF THE YEAR =================
   Votacion secreta por categoria (jugador o mazo), el admin revela los ganadores,
   y un resumen del año de cada jugador registrado armado con los duelos. */
const MONTHS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const ICONS = ["🏆", "👑", "🃏", "😭", "💥", "🔥", "🌱", "🐢", "🤡", "💀", "🍀", "🧠", "🐐", "🥊", "🐟"];

export function initGoty(ctx) {
  const { sb, $, el, clean, key } = ctx;
  let cats = [], states = [], mine = [], results = [], progress = null, missing = false;
  let year = 0, tab = "vote";
  const opened = new Set();      // categorias cuyo ganador ya se destapo en esta pantalla
  try { tab = localStorage.getItem("gc-goty-tab") === "year" ? "year" : "vote"; } catch (e) {}

  const isOpen = () => !states.some((s) => s.year === year && s.revealed);
  const mineFor = (cat) => mine.find((v) => v.cat_id === cat);
  const thisYear = () => new Date().getFullYear();

  function years() {
    const set = new Set(cats.map((c) => c.year));
    ctx.duels().forEach((d) => set.add(new Date(d.created_at).getFullYear()));
    if (!set.size) set.add(thisYear());
    return Array.from(set).sort((a, b) => b - a);
  }

  async function load() {
    const r = await Promise.all([
      sb.from("goty_cats").select("*").order("year", { ascending: false }).order("pos").order("created_at").limit(300),
      sb.from("goty_state").select("*"),
      sb.from("goty_votes").select("*").limit(500)
    ]);
    missing = !!(r[0].error || r[1].error || r[2].error);
    cats = missing ? [] : r[0].data || []; states = missing ? [] : r[1].data || []; mine = missing ? [] : r[2].data || [];
    if (missing) { results = []; progress = null; return; }
    if (!year || !years().includes(year)) {
      // Por defecto el año mas nuevo que tenga categorias.
      year = cats.length ? cats[0].year : years()[0];
    }
    await loadYear();
  }
  async function loadYear() {
    if (missing) return;
    const r = await Promise.all([sb.rpc("goty_results", { p_year: year }), sb.rpc("goty_progress", { p_year: year })]);
    results = r[0].error ? [] : r[0].data || [];
    progress = r[1].error || !r[1].data || !r[1].data.length ? null : r[1].data[0];
  }
  async function refresh() { await loadYear(); render(); }

  const who = (id) => ctx.profileName(id) || "alguien";
  const say = (t, kind) => { const s = $("#gy-status"); if (s) { s.textContent = t || ""; s.className = "status" + (kind ? " " + kind : ""); } };

  /* ---------- votacion ---------- */
  async function vote(cat, user, text) {
    const r = await sb.rpc("goty_vote", { p_cat: cat.id, p_user: user || null, p_text: text || null, p_key: text ? key(text) : null });
    if (r.error) {
      say(/ya cerro/.test(r.error.message) ? "La votación ya cerró." : /vos/.test(r.error.message) ? "No podés votarte a vos mismo." : "No se pudo votar: " + r.error.message, "err");
      await ctx.reload(); return;
    }
    const rest = mine.filter((v) => v.cat_id !== cat.id);
    if (user || text) rest.push({ cat_id: cat.id, voter: ctx.me().id, pick_user: user || null, pick_text: text || null, pick_key: text ? key(text) : null });
    mine = rest; await loadYear(); render();
  }

  function playerVote(cat, box) {
    const cur = mineFor(cat.id), me = ctx.me();
    const grid = el("div", "gy-pick");
    ctx.profiles().filter((p) => !me || p.id !== me.id).sort((a, b) => a.name.localeCompare(b.name)).forEach((p) => {
      const b = el("button", "gy-opt" + (cur && cur.pick_user === p.id ? " on" : "")); b.type = "button";
      b.setAttribute("aria-pressed", cur && cur.pick_user === p.id ? "true" : "false");
      b.appendChild(ctx.faceOf(p.id, p.name)); b.appendChild(el("span", null, p.name));
      b.addEventListener("click", () => vote(cat, cur && cur.pick_user === p.id ? null : p.id, null));
      grid.appendChild(b);
    });
    if (!grid.childNodes.length) grid.appendChild(el("p", "note", "Todavía no hay otros jugadores registrados."));
    box.appendChild(grid);
  }

  function deckVote(cat, box) {
    const cur = mineFor(cat.id), row = el("form", "gy-deck"), input = el("input"), list = el("datalist");
    const id = "gy-dl-" + cat.id; list.id = id; input.setAttribute("list", id);
    input.type = "text"; input.maxLength = 60; input.placeholder = "Elegí un mazo o escribí otro"; input.setAttribute("aria-label", "Mazo para " + cat.name);
    if (cur) input.value = cur.pick_text || "";
    const used = new Map();
    ctx.duels().filter((d) => new Date(d.created_at).getFullYear() === cat.year).forEach((d) => (d.duel_players || []).forEach((p) => {
      const k = key(p.deck); if (!k) return;
      const e = used.get(k) || { name: clean(p.deck), n: 0 }; e.n++; used.set(k, e);
    }));
    Array.from(used.values()).sort((a, b) => b.n - a.n).slice(0, 60).forEach((d) => { const o = el("option"); o.value = d.name; list.appendChild(o); });
    const go = el("button", "solid small", cur ? "Cambiar voto" : "Votar"); go.type = "submit";
    row.appendChild(input); row.appendChild(list); row.appendChild(go);
    if (cur) { const x = el("button", "small", "Quitar voto"); x.type = "button"; x.addEventListener("click", () => vote(cat, null, null)); row.appendChild(x); }
    row.addEventListener("submit", (e) => { e.preventDefault(); const t = clean(input.value); if (t) vote(cat, null, t); });
    box.appendChild(row);
  }

  /* ---------- resultados ---------- */
  function podium(cat, box) {
    const rows = results.filter((r) => r.cat_id === cat.id).map((r) => ({
      name: cat.kind === "player" ? who(r.pick_user) || "Jugador que se fue" : r.pick_text, user: r.pick_user, votes: Number(r.votes)
    })).sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
    if (!rows.length) { box.appendChild(el("p", "note", "Nadie votó esta categoría.")); return; }
    if (!opened.has(cat.id)) {
      const b = el("button", "gy-reveal", "🥁 Tocá para ver al ganador"); b.type = "button";
      b.addEventListener("click", () => { opened.add(cat.id); render(); });
      box.appendChild(b); return;
    }
    const top = rows[0].votes, total = rows.reduce((s, r) => s + r.votes, 0);
    rows.slice(0, 6).forEach((r) => {
      const win = r.votes === top, line = el("div", "gy-row" + (win ? " win" : ""));
      if (cat.kind === "player" && r.user) line.appendChild(ctx.faceOf(r.user, r.name));
      const main = el("div", "gy-main");
      main.appendChild(el("b", null, (win ? "🏆 " : "") + r.name));
      const bar = el("div", "gy-bar"), fill = el("i"); fill.style.width = Math.round((r.votes / top) * 100) + "%"; bar.appendChild(fill);
      main.appendChild(bar); line.appendChild(main);
      line.appendChild(el("span", "gy-n", r.votes + (r.votes === 1 ? " voto" : " votos")));
      box.appendChild(line);
    });
    box.appendChild(el("p", "note", total + (total === 1 ? " voto en total" : " votos en total")));
  }

  /* ---------- panel del admin ---------- */
  async function addCat(form) {
    const name = clean(form.name.value); if (!name) return;
    const kind = form.kind.value, icon = form.icon.value;
    const pos = cats.filter((c) => c.year === year).reduce((m, c) => Math.max(m, c.pos), 0) + 1;
    const r = await sb.from("goty_cats").insert({ year: year, name: name, kind: kind, icon: icon, pos: pos });
    if (r.error) { say("No se pudo crear: " + r.error.message, "err"); return; }
    await ctx.reload();
  }
  async function delCat(cat) {
    const r = await sb.from("goty_cats").delete().eq("id", cat.id);
    if (r.error) { say("No se pudo borrar: " + r.error.message, "err"); return; }
    await ctx.reload();
  }
  async function reveal(on) {
    const r = await sb.rpc("goty_reveal", { p_year: year, p_on: on });
    if (r.error) { say("No se pudo cambiar: " + r.error.message, "err"); return; }
    opened.clear(); await ctx.reload();
  }
  function adminBar(box) {
    const bar = el("div", "gy-admin");
    const on = !isOpen();
    const b = el("button", on ? "small" : "solid", on ? "Reabrir la votación" : "Revelar ganadores y cerrar la votación"); b.type = "button";
    b.addEventListener("click", () => reveal(!on));
    bar.appendChild(b);
    const det = el("details", "bar");
    det.appendChild(el("summary", null, "Agregar una categoría"));
    const f = el("form", "gy-add");
    f.innerHTML = '<input name="name" type="text" maxlength="60" placeholder="Nombre. Ej: El más tilteado" aria-label="Nombre de la categoría">'
      + '<select name="kind" aria-label="Qué se vota"><option value="player">Se vota a un jugador</option><option value="deck">Se vota un mazo</option></select>'
      + '<select name="icon" aria-label="Ícono">' + ICONS.map((i) => "<option>" + i + "</option>").join("") + "</select>"
      + '<button class="solid small" type="submit">Agregar</button>';
    f.addEventListener("submit", (e) => { e.preventDefault(); addCat(f); });
    det.appendChild(f); bar.appendChild(det);
    box.appendChild(bar);
  }

  /* ---------- pestaña: votacion ---------- */
  function voteTab(box) {
    const open = isOpen(), list = cats.filter((c) => c.year === year), admin = ctx.isAdmin();
    const head = el("div", "gy-head");
    if (open) {
      const n = progress ? Number(progress.voters) : 0, all = progress ? Number(progress.members) : 0;
      head.appendChild(el("p", "note", "Votación abierta. Los votos son secretos hasta que el admin revele los ganadores." + (progress ? " Ya votaron " + n + " de " + all + "." : "")));
    } else {
      head.appendChild(el("p", "note", "La votación cerró. Estos son los ganadores de " + year + "."));
      if (list.length) { const all = el("button", "small", "Destapar todos"); all.type = "button"; all.addEventListener("click", () => { list.forEach((c) => opened.add(c.id)); render(); }); head.appendChild(all); }
    }
    box.appendChild(head);
    if (admin) adminBar(box);
    if (!list.length) { box.appendChild(el("p", "note", admin ? "No hay categorías para " + year + ". Agregá la primera arriba." : "Todavía no hay categorías para " + year + ".")); return; }
    const grid = el("div", "gy-cats");
    list.forEach((cat) => {
      const card = el("section", "gy-cat");
      const h = el("div", "gy-cath");
      h.appendChild(el("span", "gy-icon", cat.icon));
      const t = el("div"); t.appendChild(el("b", null, cat.name));
      t.appendChild(el("span", "note", cat.kind === "player" ? "Se vota a un jugador" : "Se vota un mazo")); h.appendChild(t);
      if (admin) { const x = el("button", "x", "✕"); x.type = "button"; x.title = "Borrar la categoría"; x.setAttribute("aria-label", "Borrar " + cat.name);
        x.addEventListener("click", () => { if (x.dataset.sure) delCat(cat); else { x.dataset.sure = "1"; x.textContent = "¿Borrar?"; setTimeout(() => { delete x.dataset.sure; x.textContent = "✕"; }, 3000); } });
        h.appendChild(x); }
      card.appendChild(h);
      if (open) { if (cat.kind === "player") playerVote(cat, card); else deckVote(cat, card);
        const cur = mineFor(cat.id);
        card.appendChild(el("p", "note gy-mine", cur ? "Tu voto: " + (cat.kind === "player" ? who(cur.pick_user) : cur.pick_text) : "Todavía no votaste acá.")); }
      else { podium(cat, card); const cur = mineFor(cat.id); if (cur) card.appendChild(el("p", "note gy-mine", "Tu voto fue: " + (cat.kind === "player" ? who(cur.pick_user) : cur.pick_text))); }
      grid.appendChild(card);
    });
    box.appendChild(grid);
  }

  /* ---------- pestaña: resumen del año ---------- */
  function summarize() {
    const list = ctx.duels().filter((d) => new Date(d.created_at).getFullYear() === year).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
    const bad = ctx.voided().filter((d) => new Date(d.created_at).getFullYear() === year);
    const people = new Map(), months = Array(12).fill(0), decks = new Map();
    const get = (id) => {
      let p = people.get(id);
      if (!p) { p = { id: id, n: 0, w: 0, l: 0, d: 0, t: 0, bad: 0, months: Array(12).fill(0), decks: new Map(), beat: new Map(), lost: new Map(), run: 0, bestW: 0, runL: 0, bestL: 0, formats: new Set() }; people.set(id, p); }
      return p;
    };
    const oppName = (pl) => (pl.user_id ? who(pl.user_id) || pl.player_name : pl.player_name) || "?";
    list.forEach((d) => {
      const m = new Date(d.created_at).getMonth(); months[m]++;
      const pls = d.duel_players || [];
      pls.forEach((pl) => {
        const dk = key(pl.deck); if (dk) { const e = decks.get(dk) || { name: clean(pl.deck), n: 0 }; e.n++; decks.set(dk, e); }
        if (!pl.user_id) return;
        const p = get(pl.user_id), res = d.winner === "draw" ? "d" : d.winner === pl.side ? "w" : "l";
        p.n++; p[res]++; p.months[m]++;
        if (d.format) p.formats.add(clean(d.format));
        if (pl.timeout && res === "l") p.t++;
        if (dk) { const e = p.decks.get(dk) || { name: clean(pl.deck), n: 0, w: 0, l: 0 }; e.n++; if (res === "w") e.w++; if (res === "l") e.l++; p.decks.set(dk, e); }
        pls.filter((o) => o.side !== pl.side).forEach((o) => {
          const k = o.user_id || "n:" + key(o.player_name), nm = oppName(o);
          if (res === "w") { const e = p.beat.get(k) || { name: nm, n: 0 }; e.n++; p.beat.set(k, e); }
          if (res === "l") { const e = p.lost.get(k) || { name: nm, n: 0 }; e.n++; p.lost.set(k, e); }
        });
        if (res === "w") { p.run++; p.runL = 0; p.bestW = Math.max(p.bestW, p.run); } else if (res === "l") { p.runL++; p.run = 0; p.bestL = Math.max(p.bestL, p.runL); } else { p.run = 0; p.runL = 0; }
      });
    });
    bad.forEach((d) => (d.duel_players || []).forEach((pl) => { if (pl.user_id) get(pl.user_id).bad++; }));
    ctx.profiles().forEach((p) => get(p.id));
    return { list: list, people: people, months: months, decks: decks, bad: bad.length };
  }
  const top = (map) => Array.from(map.values()).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))[0] || null;
  const pct = (w, n) => (n ? Math.round((w / n) * 100) : 0);

  function personCard(p) {
    const card = el("article", "gy-person");
    const head = el("div", "gy-ph");
    head.appendChild(ctx.faceOf(p.id, who(p.id))); const nm = el("div"); nm.appendChild(el("b", null, who(p.id)));
    nm.appendChild(el("span", "note", p.n ? p.n + (p.n === 1 ? " duelo" : " duelos") + " en el año" : "Sin duelos este año")); head.appendChild(nm); card.appendChild(head);
    if (!p.n) { if (p.bad) card.appendChild(el("p", "note", "💥 " + p.bad + " partidas se le crashearon")); return card; }
    const tiles = el("div", "gy-tiles");
    [[p.w, "victorias"], [p.l, "derrotas"], [pct(p.w, p.n) + "%", "de victorias"]].forEach(([v, l]) => { const t = el("div", "tile"); t.appendChild(el("b", null, String(v))); t.appendChild(el("span", null, l)); tiles.appendChild(t); });
    card.appendChild(tiles);
    const facts = el("ul", "gy-facts"), add = (icon, text) => facts.appendChild(el("li", null, icon + " " + text));
    const fav = top(p.decks); if (fav) add("🃏", "Su mazo del año: " + fav.name + " (" + fav.n + (fav.n === 1 ? " duelo" : " duelos") + ")");
    const best = Array.from(p.decks.values()).filter((d) => d.n >= 3).sort((a, b) => b.w / b.n - a.w / a.n || b.n - a.n)[0];
    if (best && best.w > 0 && (!fav || best.name !== fav.name)) add("💪", "Mejor mazo: " + best.name + " (" + pct(best.w, best.n) + "% en " + best.n + ")");
    const victim = top(p.beat); if (victim) add("😈", "Su víctima: " + victim.name + " (le ganó " + victim.n + (victim.n === 1 ? " vez" : " veces") + ")");
    const nem = top(p.lost); if (nem) add("😤", "Su pesadilla: " + nem.name + " (perdió " + nem.n + (nem.n === 1 ? " vez" : " veces") + ")");
    if (p.bestW >= 2) add("🔥", "Racha de " + p.bestW + " victorias seguidas");
    if (p.bestL >= 2) add("🐈‍⬛", "Racha de " + p.bestL + " derrotas seguidas");
    if (p.t) add("⏱", "Perdió por tiempo " + p.t + (p.t === 1 ? " vez" : " veces"));
    if (p.bad) add("💥", p.bad + (p.bad === 1 ? " partida se le crasheó" : " partidas se le crashearon"));
    const mx = Math.max.apply(null, p.months); if (mx > 0) add("📅", "Mes más activo: " + MONTHS[p.months.indexOf(mx)] + " (" + mx + ")");
    card.appendChild(facts);
    const chart = el("div", "gy-months"); chart.setAttribute("aria-label", "Duelos por mes");
    p.months.forEach((n, i) => { const c = el("span"); const bar = el("i"); bar.style.height = (mx ? Math.round((n / mx) * 100) : 0) + "%"; bar.title = MONTHS[i] + ": " + n; c.appendChild(bar); c.appendChild(el("small", null, MONTHS[i][0])); chart.appendChild(c); });
    card.appendChild(chart);
    return card;
  }

  function yearTab(box) {
    const s = summarize();
    if (!s.list.length) { box.appendChild(el("p", "note", "No hay duelos registrados en " + year + ".")); return; }
    const active = Array.from(s.people.values()).filter((p) => p.n > 0);
    const group = el("div", "gy-group");
    const mx = Math.max.apply(null, s.months), tp = top(s.decks);
    const most = active.slice().sort((a, b) => b.n - a.n)[0], wins = active.slice().sort((a, b) => b.w - a.w || pct(b.w, b.n) - pct(a.w, a.n))[0];
    const rate = active.filter((p) => p.n >= 5).sort((a, b) => b.w / b.n - a.w / a.n)[0];
    [[s.list.length, "duelos en " + year], [active.length, active.length === 1 ? "jugador" : "jugadores"], [MONTHS[s.months.indexOf(mx)], "mes más movido (" + mx + ")"], [s.bad, s.bad === 1 ? "partida crasheada" : "partidas crasheadas"]].forEach(([v, l]) => {
      const t = el("div", "tile"); t.appendChild(el("b", null, String(v))); t.appendChild(el("span", null, l)); group.appendChild(t);
    });
    box.appendChild(group);
    const hl = el("ul", "gy-facts gy-hl");
    if (tp) hl.appendChild(el("li", null, "🃏 El mazo más usado del grupo: " + tp.name + " (" + tp.n + ")"));
    if (most) hl.appendChild(el("li", null, "🎮 El que más jugó: " + who(most.id) + " (" + most.n + " duelos)"));
    if (wins) hl.appendChild(el("li", null, "🥇 El que más ganó: " + who(wins.id) + " (" + wins.w + " victorias)"));
    if (rate) hl.appendChild(el("li", null, "📈 Mejor porcentaje (mínimo 5 duelos): " + who(rate.id) + " (" + pct(rate.w, rate.n) + "%)"));
    const slow = active.slice().sort((a, b) => b.t - a.t)[0]; if (slow && slow.t) hl.appendChild(el("li", null, "⏱ El que más perdió por tiempo: " + who(slow.id) + " (" + slow.t + ")"));
    box.appendChild(hl);
    box.appendChild(el("h3", "gy-sub", "Resumen de cada jugador"));
    const grid = el("div", "gy-people");
    Array.from(s.people.values()).sort((a, b) => b.n - a.n || who(a.id).localeCompare(who(b.id))).forEach((p) => grid.appendChild(personCard(p)));
    box.appendChild(grid);
  }

  /* ---------- pantalla ---------- */
  function render() {
    const box = $("#gy-root"); if (!box) return;
    if (document.activeElement && box.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName)) return;
    box.textContent = "";
    if (missing) { box.appendChild(el("p", "note", "Falta correr goty.sql en Supabase.")); return; }
    const bar = el("div", "tier-bar");
    const tabs = el("div", "tier-tabs");
    [["vote", "Votación"], ["year", "Resumen del año"]].forEach(([k, label]) => {
      const t = el("button", k === tab ? "on" : "", label); t.type = "button";
      t.addEventListener("click", () => { tab = k; try { localStorage.setItem("gc-goty-tab", k); } catch (e) {} render(); });
      tabs.appendChild(t);
    });
    bar.appendChild(tabs);
    const sel = el("select"); sel.setAttribute("aria-label", "Año");
    years().forEach((y) => { const o = el("option", null, String(y)); o.value = String(y); sel.appendChild(o); });
    sel.value = String(year);
    sel.addEventListener("change", async () => { year = Number(sel.value); opened.clear(); await loadYear(); render(); });
    bar.appendChild(sel);
    box.appendChild(bar);
    const status = el("p", "status"); status.id = "gy-status"; status.setAttribute("role", "status"); box.appendChild(status);
    if (tab === "vote") voteTab(box); else yearTab(box);
  }

  return { load: load, render: render };
}
