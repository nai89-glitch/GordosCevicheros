/* ================= BANLIST PROPIA =================
   Una lista por puntos (como Genesys) pero con Link y Pendulum permitidos.
   Se edita aca, se guarda en Supabase (tabla banlists, modo "points"), se usa en el deck builder y se exporta. */
export function initBanlist(ctx) {
  const { sb, $, el, norm, clean } = ctx;
  const PAGE = 40;
  let rows = [], cur = null, dirty = false, filter = "", sort = "pts", page = 0, busy = false, view = "cards";
  try { view = localStorage.getItem("gc-bl-vista") === "list" ? "list" : "cards"; } catch (e) {}
  const PAGE_CARDS = 30;
  // Estilos del pool de cartas: se cargan solos, no hace falta tocar el index.html.
  if (!document.querySelector('link[href^="pool.css"]')) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = "pool.css?v=1"; document.head.appendChild(l); }

  const blank = () => ({ id: null, owner: null, name: "Mi banlist", cap: 100, min: 40, defLink: 0, defPend: 0, pool: { date: "", region: "tcg", sets: [] }, cards: new Map(), editor: null, edited: null });
  const lab = () => ctx.lab();
  const mine = (l) => !!(l && ctx.me() && l.owner === ctx.me().id);
  const editable = () => ctx.can("banlists") && (!cur.id || mine(cur));
  const day = (t) => new Date(t).toLocaleString("es-UY", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  function fromRow(l) {
    const r = l.rules || {}, m = new Map(), names = r.names || {};
    Object.keys(r.cards || {}).forEach((n) => {
      const nm = Object.keys(names).find((x) => norm(x) === n) || n;
      m.set(n, { name: nm, pts: Number(r.cards[n]) || 0, max: (r.max || {})[n] === undefined ? 3 : r.max[n] });
    });
    return { id: l.id, owner: l.owner, name: l.name, cap: r.cap || 100, min: r.min || 40, defLink: r.defLink || 0, defPend: r.defPend || 0, pool: { date: (r.pool && r.pool.date) || "", region: r.pool && r.pool.region === "ocg" ? "ocg" : "tcg", sets: (r.pool && r.pool.sets) || [] }, cards: m, editor: r.editor || null, edited: r.edited || null };
  }
  const poolOn = () => !!(cur.pool && (cur.pool.date || cur.pool.sets.length));
  function toRules() {
    const cards = {}, names = {}, max = {};
    cur.cards.forEach((v, k) => { cards[k] = v.pts; names[v.name] = v.pts; if (v.max < 3) max[k] = v.max; });
    return { mode: "points", min: cur.min, cap: cur.cap, defLink: cur.defLink, defPend: cur.defPend, cards: cards, names: names, max: max, pool: poolOn() ? { date: cur.pool.date, region: cur.pool.region, sets: cur.pool.sets } : undefined,
      editor: ctx.me() ? ctx.me().id : null, edited: new Date().toISOString() };
  }

  async function load() {
    const r = await sb.from("banlists").select("*").order("name", { ascending: true }).limit(100);
    rows = (r.data || []).filter((l) => l.rules && l.rules.mode === "points");
    if (!cur) cur = blank();
    else if (cur.id && !dirty) { const f = rows.find((l) => l.id === cur.id); if (f) cur = fromRow(f); }
  }

  /* ---------- exportar ---------- */
  function download(name, text) {
    const a = el("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const fname = () => (clean(cur.name).replace(/[^\p{L}\p{N} ._-]/gu, "").trim() || "banlist");
  /* Cada carta puede tener varios codigos (artes alternativos): Omega pide uno por linea. */
  function lines(withPoints) {
    const out = [], done = new Set();
    const put = (name, pts, max) => {
      const info = lab().info(name); if (!info) return;
      info.ids.forEach((id) => { if (done.has(id)) return; done.add(id); out.push(id + " " + max + (withPoints ? " " + pts : "") + (withPoints ? " # " : " --") + name); });
    };
    cur.cards.forEach((v) => { if (withPoints || v.max < 3) put(v.name, v.pts, v.max); });
    if (withPoints) {
      [["link", cur.defLink], ["pend", cur.defPend]].forEach(([k, p]) => {
        if (!p) return;
        lab().special(k === "link" ? "link" : "pendulum").forEach((c) => { if (!cur.cards.has(norm(c.name))) put(c.name, p, 3); });
      });
    }
    return out;
  }
  function exportOmega(withPoints) {
    const head = ["# " + cur.name + " · hecha en Gordos Cevicheros", "!" + cur.name];
    if (withPoints) head.push("$points_limit " + cur.cap);
    const body = lines(withPoints);
    if (!body.length) { status("No hay nada que exportar: ninguna carta está limitada o prohibida. Poné «Máx. copias» en alguna.", "err"); return; }
    download(fname() + ".lflist.conf", head.concat(body).join("\n") + "\n");
    status(withPoints ? "Bajé el archivo con puntos (experimental)." : "Bajé el archivo para Omega.", "ok");
  }
  function textList() {
    const arr = Array.from(cur.cards.values()).sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name));
    return ["# " + cur.name, "# Tope: " + cur.cap + " puntos · Link: " + cur.defLink + " · Pendulum: " + cur.defPend].concat(arr.map((v) => v.name + " = " + v.pts + (v.max < 3 ? " (máx. " + v.max + ")" : ""))).join("\n") + "\n";
  }

  /* ---------- importar un .lflist.conf (con o sin puntos) ---------- */
  async function importText(text, fileName) {
    try { await lab().ready(); } catch (e) { draw(); status("No se pudo bajar la base de cartas.", "err"); return; }
    let cap = 0, title = "", ok = 0, withPts = 0; const miss = new Set(), next = new Map(cur.cards);
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      let m;
      if ((m = line.match(/^\$points_limit\s+(\d+)/i))) { cap = Number(m[1]); continue; }
      if (line.startsWith("!")) { if (title) break; title = line.slice(1).trim(); continue; }
      if (!(m = line.match(/^(\d+)\s+(-?\d+)(?:\s+(\d+))?/))) continue;
      const name = lab().byId(Number(m[1])); if (!name) { miss.add(m[1]); continue; }
      const k = norm(name), old = next.get(k), max = Math.max(0, Math.min(3, Number(m[2])));
      if (m[3] !== undefined) { next.set(k, { name: name, pts: Number(m[3]), max: max }); withPts++; }
      else next.set(k, { name: name, pts: old ? old.pts : 0, max: max });
      ok++;
    }
    cur.cards = next; if (cap) cur.cap = cap;
    if (title && (!cur.id) && /^Mi banlist/.test(cur.name)) cur.name = title;
    touch(); page = 0; filter = ""; draw();
    status("Importé " + ok + " líneas (" + withPts + " con puntos) de " + (fileName || "el archivo") + "." + (miss.size ? " No reconocí " + miss.size + " códigos." : "") + " Revisá y guardá.", miss.size && !ok ? "err" : "ok");
  }

  /* ---------- guardar ---------- */
  function status(t, kind) { const s = $("#bl-status"); if (s) { s.textContent = t || ""; s.className = "status" + (kind ? " " + kind : ""); } }
  async function save(asCopy) {
    if (busy) return; const name = clean(cur.name);
    if (!name) { status("Poné un nombre.", "err"); return; }
    busy = true; status("Guardando…");
    cur.name = name;
    const row = { name: name, rules: toRules() };
    const update = cur.id && mine(cur) && !asCopy;
    const q = update ? sb.from("banlists").update(row).eq("id", cur.id).select() : sb.from("banlists").insert(row).select();
    const r = await q; busy = false;
    if (r.error) { status(r.error.message, "err"); return; }
    const saved = (r.data || [])[0];
    dirty = false; await load();
    if (saved) cur = fromRow(rows.find((l) => l.id === saved.id) || saved);
    draw(); status(update ? "Guardado." : "Guardada como lista nueva.", "ok");
  }

  /* ---------- pantalla ---------- */
  const touch = () => { dirty = true; };
  function numInput(value, min, max, on) {
    const i = el("input"); i.type = "number"; i.min = String(min); if (max !== undefined) i.max = String(max); i.value = String(value);
    i.addEventListener("input", () => { const n = Math.max(min, Math.floor(Number(i.value))); if (!isNaN(n)) { on(n); touch(); } });
    return i;
  }
  function field(label, node) { const l = el("label", "f", label); l.appendChild(node); return l; }


  /* ---------- pool de cartas: solo cartas hasta una fecha y/o de ciertos sets ---------- */
  function poolBlock(ed) {
    const det = el("details", "bar bl-pool"); det.open = poolOn();
    det.appendChild(el("summary", null, "Pool de cartas" + (poolOn() ? " (activo)" : "")));
    const body = el("div", "bl-poolbody"); det.appendChild(body);
    const count = el("p", "note bl-poolcount");
    let tc = null;
    const recount = () => {
      clearTimeout(tc);
      if (!poolOn()) { count.textContent = "Sin pool: se puede usar cualquier carta."; return; }
      count.textContent = "Contando las cartas del pool…";
      tc = setTimeout(async () => {
        try { const n = await lab().poolCount(cur.pool); count.textContent = "El pool tiene " + n.toLocaleString("es-UY") + " cartas. Las demás cuentan como prohibidas en el deck builder."; }
        catch (e) { count.textContent = "No se pudo contar las cartas del pool."; }
      }, 300);
    };
    body.appendChild(el("p", "note", "Las cartas que queden fuera del pool se marcan como prohibidas al armar un mazo con esta lista. Si ponés fecha y sets, la carta tiene que cumplir las dos cosas."));
    const row = el("div", "bl-set");
    const date = el("input"); date.type = "date"; date.value = cur.pool.date; date.disabled = !ed;
    date.addEventListener("input", () => { cur.pool.date = date.value; touch(); recount(); });
    row.appendChild(field("Solo cartas que salieron hasta", date));
    const reg = el("select"); reg.innerHTML = '<option value="tcg">Fecha del TCG</option><option value="ocg">Fecha del OCG</option>'; reg.value = cur.pool.region; reg.disabled = !ed;
    reg.addEventListener("change", () => { cur.pool.region = reg.value; touch(); recount(); });
    row.appendChild(field("Según", reg));
    body.appendChild(row);

    const chips = el("div", "bl-chips");
    const paintChips = () => {
      chips.textContent = "";
      cur.pool.sets.forEach((s) => {
        const c = el("span", "bl-chip", s);
        if (ed) { const x = el("button", null, "✕"); x.type = "button"; x.setAttribute("aria-label", "Sacar " + s); x.addEventListener("click", () => { cur.pool.sets = cur.pool.sets.filter((y) => y !== s); touch(); paintChips(); recount(); }); c.appendChild(x); }
        chips.appendChild(c);
      });
      if (!cur.pool.sets.length) chips.appendChild(el("span", "note", "Ningún set elegido: valen los de todos los sets."));
    };
    if (ed) {
      const box = el("div", "bl-add"), inp = el("input"), res = el("div", "bl-res"); res.hidden = true;
      inp.type = "search"; inp.placeholder = "Agregar un set o paquete (nombre en inglés)…"; inp.autocomplete = "off";
      box.appendChild(inp); box.appendChild(res); body.appendChild(box);
      let all = null;
      const show = async () => {
        const k = norm(inp.value); res.textContent = "";
        if (k.length < 2) { res.hidden = true; return; }
        try { if (!all) all = await lab().sets(); } catch (e) { res.hidden = false; res.appendChild(el("p", "note", "No se pudo bajar la lista de sets.")); return; }
        const hit = all.filter((s) => norm(s.name).includes(k) && !cur.pool.sets.includes(s.name)).slice(0, 8);
        res.hidden = false;
        if (!hit.length) { res.appendChild(el("p", "note", "No encontré ese set.")); return; }
        hit.forEach((s) => {
          const b = el("button", null, s.name + (s.date ? "  ·  " + s.date.slice(0, 7) : "")); b.type = "button";
          b.addEventListener("click", () => { cur.pool.sets.push(s.name); touch(); inp.value = ""; res.hidden = true; paintChips(); recount(); });
          res.appendChild(b);
        });
      };
      let t = null; inp.addEventListener("input", () => { clearTimeout(t); t = setTimeout(show, 250); });
    }
    body.appendChild(chips); paintChips();
    if (ed && poolOn()) { const clear = el("button", "small", "Quitar el pool"); clear.type = "button"; clear.addEventListener("click", () => { cur.pool = { date: "", region: "tcg", sets: [] }; touch(); draw(); }); body.appendChild(clear); }
    body.appendChild(count); recount();
    return det;
  }

  function draw() {
    const box = $("#bl-root"); if (!box) return;
    box.textContent = "";
    const ed = editable();

    const top = el("div", "bl-top");
    const sel = el("select"); sel.setAttribute("aria-label", "Banlist");
    const n0 = el("option", null, "— Banlist nueva —"); n0.value = ""; sel.appendChild(n0);
    rows.forEach((l) => { const o = el("option", null, l.name + " (" + (ctx.profileName(l.owner) || "?") + ")"); o.value = l.id; sel.appendChild(o); });
    sel.value = cur.id && rows.some((l) => l.id === cur.id) ? cur.id : "";
    sel.addEventListener("change", () => {
      if (dirty && !window.confirm("Tenés cambios sin guardar. ¿Los descartás?")) { sel.value = cur.id || ""; return; }
      dirty = false; const l = rows.find((x) => x.id === sel.value); cur = l ? fromRow(l) : blank(); page = 0; draw();
    });
    top.appendChild(sel);
    if (cur.id) {
      const dup = el("button", "small", "Duplicar"); dup.type = "button";
      dup.addEventListener("click", () => { cur = Object.assign(fromRow({ id: null, owner: null, name: "", rules: toRules() }), { id: null, owner: null, name: cur.name + " (copia)" }); dirty = true; draw(); status("Es una copia: guardala para que quede como tuya.", "ok"); });
      top.appendChild(dup);
    }
    if (cur.id && mine(cur) && ctx.can("banlists")) {
      const del = el("button", "small danger", "Borrar"); del.type = "button";
      del.addEventListener("click", async () => {
        if (del.textContent !== "¿Seguro? Tocá de nuevo") { del.textContent = "¿Seguro? Tocá de nuevo"; setTimeout(() => { del.textContent = "Borrar"; }, 4000); return; }
        const r = await sb.from("banlists").delete().eq("id", cur.id);
        if (r.error) { status(r.error.message, "err"); return; }
        cur = blank(); dirty = false; await load(); draw();
      });
      top.appendChild(del);
    }
    if (cur.editor && cur.edited) top.appendChild(el("span", "note", "Última edición: " + (ctx.profileName(cur.editor) || "alguien") + " · " + day(cur.edited)));
    box.appendChild(top);

    if (!ed) box.appendChild(el("p", "note", cur.id && !mine(cur) ? "Esta lista es de " + (ctx.profileName(cur.owner) || "otra persona") + ": podés verla, exportarla o duplicarla para hacer la tuya." : "Tu cuenta no puede crear listas. Pedile a un admin que te lo habilite."));

    // reglas generales
    const set = el("div", "bl-set");
    const name = el("input"); name.type = "text"; name.maxLength = 60; name.value = cur.name; name.disabled = !ed;
    name.addEventListener("input", () => { cur.name = name.value; touch(); });
    set.appendChild(field("Nombre", name));
    const cap = numInput(cur.cap, 1, 9999, (n) => { cur.cap = n; paintTotals(); }); cap.disabled = !ed; set.appendChild(field("Tope de puntos", cap));
    const min = numInput(cur.min, 1, 60, (n) => { cur.min = n; }); min.disabled = !ed; set.appendChild(field("Mínimo de cartas", min));
    const dl = numInput(cur.defLink, 0, 99, (n) => { cur.defLink = n; }); dl.disabled = !ed; set.appendChild(field("Puntos de cada Link", dl));
    const dp = numInput(cur.defPend, 0, 99, (n) => { cur.defPend = n; }); dp.disabled = !ed; set.appendChild(field("Puntos de cada Péndulo", dp));
    box.appendChild(set);
    box.appendChild(el("p", "note", "Los Link y Péndulo valen esos puntos salvo que les pongas puntos propios abajo (0 = gratis). Una carta que no está en la lista vale 0."));
    box.appendChild(poolBlock(ed));

    if (ed) {
      // agregar una carta
      const add = el("div", "bl-add");
      const inp = el("input"); inp.type = "search"; inp.placeholder = "Agregar una carta (nombre en inglés)…"; inp.autocomplete = "off"; add.appendChild(inp);
      const res = el("div", "bl-res"); res.hidden = true; add.appendChild(res);
      let t = null;
      inp.addEventListener("input", () => {
        clearTimeout(t);
        t = setTimeout(async () => {
          res.textContent = ""; if (inp.value.trim().length < 2) { res.hidden = true; return; }
          try { await lab().ready(); } catch (e) { res.appendChild(el("div", "note", "No se pudo bajar la base de cartas.")); res.hidden = false; return; }
          const hit = lab().find(inp.value, 10);
          if (!hit.length) res.appendChild(el("div", "note", "No encontré esa carta."));
          hit.forEach((c) => {
            const b = el("button", "bl-hit"); b.type = "button"; b.appendChild(el("b", null, c.name)); b.appendChild(el("span", "meta", c.type));
            b.addEventListener("click", () => {
              const k = norm(c.name);
              if (!cur.cards.has(k)) cur.cards.set(k, { name: c.name, pts: 1, max: 3 });
              touch(); inp.value = ""; res.hidden = true; filter = c.name; sort = "pts"; page = 0; draw();
              const f = $("#bl-table input[type=number]"); if (f) { f.focus(); f.select(); }
            });
            res.appendChild(b);
          });
          res.hidden = false;
        }, 200);
      });
      box.appendChild(add);

      // herramientas
      const tools = el("div", "bl-tools");
      const gen = el("button", "small", "Traer los puntos de Genesys"); gen.type = "button";
      gen.addEventListener("click", async () => {
        try { await lab().ready(); } catch (e) { status("No se pudo bajar la base de cartas.", "err"); return; }
        const off = lab().official();
        if (cur.cards.size && !window.confirm("Esto cambia los puntos de las cartas que ya están y agrega las que faltan. ¿Seguís?")) return;
        off.forEach((v, k) => { const old = cur.cards.get(k); cur.cards.set(k, { name: v.name, pts: v.pts, max: old ? old.max : 3 }); });
        touch(); page = 0; filter = ""; draw(); status("Listo: " + off.size + " cartas con los puntos de Genesys. Ahora cambiá lo que quieras.", "ok");
      });
      tools.appendChild(gen);
      const fl = el("label", "small filebtn", "Importar archivo…"); const fin = el("input"); fin.type = "file"; fin.accept = ".conf,.txt,.lflist"; fin.hidden = true;
      fin.addEventListener("change", async () => { const f = fin.files[0]; if (f) await importText(await f.text(), f.name); fin.value = ""; });
      fl.appendChild(fin); tools.appendChild(fl);
      const clr = el("button", "small", "Vaciar la lista"); clr.type = "button";
      clr.addEventListener("click", () => { if (!cur.cards.size) return; if (!window.confirm("¿Sacar todas las cartas de la lista?")) return; cur.cards = new Map(); touch(); draw(); });
      tools.appendChild(clr);
      box.appendChild(tools);

      const paste = el("details", "bar"); paste.appendChild(el("summary", null, "Pegar una lista de cartas"));
      const ta = el("textarea"); ta.rows = 6; ta.placeholder = "Una por línea:\nBlue-Eyes White Dragon = 10\nAsh Blossom & Joyous Spring = 8"; paste.appendChild(ta);
      const go = el("button", "small", "Agregar a la lista"); go.type = "button";
      go.addEventListener("click", async () => {
        try { await lab().ready(); } catch (e) { status("No se pudo bajar la base de cartas.", "err"); return; }
        let ok = 0; const miss = [];
        ta.value.split("\n").forEach((raw) => {
          const line = raw.trim(); if (!line || line[0] === "#") return;
          const m = line.match(/^(.*?)\s*[=:;\t]\s*(\d+)\s*$/); if (!m) { miss.push(line); return; }
          const info = lab().info(m[1]); if (!info) { miss.push(m[1]); return; }
          const k = norm(info.name), old = cur.cards.get(k);
          cur.cards.set(k, { name: info.name, pts: Number(m[2]), max: old ? old.max : 3 }); ok++;
        });
        touch(); draw(); status(ok + " cartas agregadas." + (miss.length ? " No encontré: " + miss.slice(0, 6).join(", ") + (miss.length > 6 ? "…" : "") : ""), miss.length ? "err" : "ok");
      });
      paste.appendChild(go); box.appendChild(paste);
    }

    // tabla
    const bar = el("div", "bl-tools");
    const fi = el("input"); fi.type = "search"; fi.placeholder = "Filtrar la lista…"; fi.value = filter;
    fi.addEventListener("input", () => { filter = fi.value; page = 0; drawTable(); });
    bar.appendChild(fi);
    const so = el("select"); [["pts", "Más puntos primero"], ["name", "Por nombre"]].forEach(([v, t]) => { const o = el("option", null, t); o.value = v; so.appendChild(o); });
    so.value = sort; so.addEventListener("change", () => { sort = so.value; page = 0; drawTable(); });
    bar.appendChild(so);
    const vw = el("div", "tier-tabs");
    [["cards", "Cartas"], ["list", "Lista"]].forEach(([v, t]) => {
      const x = el("button", v === view ? "on" : "", t); x.type = "button";
      x.addEventListener("click", () => { view = v; try { localStorage.setItem("gc-bl-vista", v); } catch (e) {} page = 0; draw(); });
      vw.appendChild(x);
    });
    bar.appendChild(vw);
    const cnt = el("span", "note"); cnt.id = "bl-count"; bar.appendChild(cnt);
    box.appendChild(bar);
    const tb = el("div", "bl-table"); tb.id = "bl-table"; box.appendChild(tb);
    const pg = el("div", "bl-pager"); pg.id = "bl-pager"; box.appendChild(pg);
    drawTable();

    // acciones
    const act = el("div", "bl-act");
    if (ed) {
      const sv = el("button", "solid", cur.id ? "Guardar cambios" : "Guardar banlist"); sv.type = "button"; sv.addEventListener("click", () => save(false)); act.appendChild(sv);
    }
    if (ctx.can("banlists") && cur.id && !mine(cur)) { const sc = el("button", "solid", "Guardar como copia mía"); sc.type = "button"; sc.addEventListener("click", () => save(true)); act.appendChild(sc); }
    else if (ed && cur.id) { const sc = el("button", "small", "Guardar como copia"); sc.type = "button"; sc.addEventListener("click", () => save(true)); act.appendChild(sc); }
    const use = el("button", "small", "Usar en el deck builder"); use.type = "button";
    use.addEventListener("click", async () => {
      if (!cur.id || dirty) { status("Guardá la lista primero para usarla en el deck builder.", "err"); return; }
      ctx.goBuilder(cur.id);
    });
    act.appendChild(use);
    box.appendChild(act);
    const ex = el("div", "bl-act");
    ex.appendChild(el("span", "note", "Exportar:"));
    const b1 = el("button", "small", "Archivo para Omega (.lflist.conf)"); b1.type = "button"; b1.addEventListener("click", async () => { try { await lab().ready(); } catch (e) { status("No se pudo bajar la base de cartas.", "err"); return; } exportOmega(false); });
    const b2 = el("button", "small", "Con puntos (experimental)"); b2.type = "button"; b2.addEventListener("click", async () => { try { await lab().ready(); } catch (e) { status("No se pudo bajar la base de cartas.", "err"); return; } exportOmega(true); });
    const b3 = el("button", "small", "Copiar como texto"); b3.type = "button";
    b3.addEventListener("click", async () => { try { await navigator.clipboard.writeText(textList()); status("Copiada: nombre = puntos, una por línea.", "ok"); } catch (e) { download(fname() + ".txt", textList()); status("No pude copiar, así que bajé un .txt.", "ok"); } });
    ex.appendChild(b1); ex.appendChild(b2); ex.appendChild(b3); box.appendChild(ex);
    box.appendChild(el("p", "note", "El archivo para Omega solo puede llevar cartas limitadas o prohibidas: ahí no entran los puntos. El de «con puntos» usa el formato que usan las listas Genesys de EDOPro; no lo pude probar en Omega."));
    const st = el("span", "status"); st.id = "bl-status"; box.appendChild(st);
    paintTotals();
  }

  function paintTotals() {
    const c = $("#bl-count"); if (!c) return;
    c.textContent = cur.cards.size + " cartas en la lista";
  }

  /* Las imagenes se piden cuando la carta entra en pantalla, asi no se bajan 30 de golpe. */
  function lazyImages() {
    const load = (box) => {
      const id = Number(box.dataset.id); if (!id) return;
      ctx.image(id).then((url) => { if (!url || !box.isConnected) return; const img = el("img"); img.alt = ""; img.src = url; img.onerror = () => img.remove(); box.appendChild(img); box.classList.add("has"); });
    };
    if (!("IntersectionObserver" in window)) return load;
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { io.unobserve(e.target); load(e.target); } }), { rootMargin: "200px" });
    return (box) => io.observe(box);
  }
  function cardTile(n, v, ed, look) {
    const t = el("div", "bl-card" + (v.max === 0 ? " banned" : ""));
    const art = el("div", "bl-art"); art.appendChild(el("span", "bl-nm", v.name));
    const info = lab().info(v.name); art.dataset.id = info ? String(info.ids[0]) : ""; look(art);
    if (info) {
      // Texto de la carta al pasar el mouse, igual que en el deck builder (con los puntos de ESTA lista).
      t.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") lab().tip(info.ids[0], art, toRules()); });
      t.addEventListener("pointerleave", () => lab().hideTip());
    }
    t.appendChild(art);
    let pb;
    if (ed) { pb = el("input", "bl-pts"); pb.type = "number"; pb.min = "0"; pb.value = String(v.pts); pb.setAttribute("aria-label", "Puntos de " + v.name);
      pb.addEventListener("input", () => { const x = Math.max(0, Math.floor(Number(pb.value))); if (!isNaN(x)) { v.pts = x; touch(); paintTotals(); } }); }
    else pb = el("span", "bl-pts", String(v.pts));
    t.appendChild(pb);
    if (ed) { const x = el("button", "bl-x", "✕"); x.type = "button"; x.title = "Sacar de la lista"; x.setAttribute("aria-label", "Sacar " + v.name);
      x.addEventListener("click", () => { cur.cards.delete(n); touch(); drawTable(); paintTotals(); }); t.appendChild(x); }
    const m = el("select", "bl-max"); m.setAttribute("aria-label", "Copias máximas de " + v.name);
    [[3, "3 copias"], [2, "2 copias"], [1, "1 copia"], [0, "Prohibida"]].forEach(([x, tx]) => { const o = el("option", null, tx); o.value = String(x); m.appendChild(o); });
    m.value = String(v.max); m.disabled = !ed; m.addEventListener("change", () => { v.max = Number(m.value); touch(); t.classList.toggle("banned", v.max === 0); });
    t.appendChild(m);
    return t;
  }

  function drawTable() {
    const tb = $("#bl-table"), pg = $("#bl-pager"); if (!tb) return;
    tb.textContent = ""; pg.textContent = "";
    const k = norm(filter), ed = editable();
    let arr = Array.from(cur.cards.entries()).filter(([n]) => !k || n.includes(k));
    arr.sort((a, b) => sort === "name" ? a[1].name.localeCompare(b[1].name) : b[1].pts - a[1].pts || a[1].name.localeCompare(b[1].name));
    const per = view === "cards" ? PAGE_CARDS : PAGE;
    tb.className = "bl-table" + (view === "cards" ? " grid" : "");
    const pages = Math.max(1, Math.ceil(arr.length / per)); page = Math.min(page, pages - 1);
    if (!arr.length) tb.appendChild(el("p", "note", cur.cards.size ? "Ninguna carta coincide." : "La lista está vacía. Agregá cartas arriba o tocá «Traer los puntos de Genesys»."));
    const look = lazyImages();
    arr.slice(page * per, page * per + per).forEach(([n, v]) => {
      if (view === "cards") { tb.appendChild(cardTile(n, v, ed, look)); return; }
      const r = el("div", "bl-row");
      r.appendChild(el("b", null, v.name));
      const p = numInput(v.pts, 0, 9999, (x) => { v.pts = x; paintTotals(); }); p.disabled = !ed; p.setAttribute("aria-label", "Puntos de " + v.name); r.appendChild(p);
      r.appendChild(el("span", "meta", "pts"));
      const m = el("select"); m.setAttribute("aria-label", "Copias máximas de " + v.name);
      [[3, "3 copias"], [2, "2 copias"], [1, "1 copia"], [0, "Prohibida"]].forEach(([x, t]) => { const o = el("option", null, t); o.value = String(x); m.appendChild(o); });
      m.value = String(v.max); m.disabled = !ed; m.addEventListener("change", () => { v.max = Number(m.value); touch(); });
      r.appendChild(m);
      if (ed) { const x = el("button", "small", "✕"); x.type = "button"; x.title = "Sacar de la lista"; x.addEventListener("click", () => { cur.cards.delete(n); touch(); drawTable(); paintTotals(); }); r.appendChild(x); }
      tb.appendChild(r);
    });
    if (pages > 1) {
      const prev = el("button", "small", "←"), next = el("button", "small", "→");
      prev.type = next.type = "button"; prev.disabled = page === 0; next.disabled = page >= pages - 1;
      prev.addEventListener("click", () => { page--; drawTable(); }); next.addEventListener("click", () => { page++; drawTable(); });
      pg.appendChild(prev); pg.appendChild(el("span", "note", "Página " + (page + 1) + " de " + pages)); pg.appendChild(next);
    }
  }

  return {
    async open(id) {
      await load();
      if (id) { const l = rows.find((x) => x.id === id); if (l) { cur = fromRow(l); dirty = false; page = 0; filter = ""; } }
      draw();
    },
    load: load,
    async importFile(text, fileName) { await load(); if (!cur || dirty || cur.id) cur = blank(); await importText(text, fileName); }
  };
}
