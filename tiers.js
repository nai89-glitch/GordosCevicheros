/* ================= TIER LIST =================
   Hay dos listas:
   - Automatica: cada mazo cae solo en un tier segun sus victorias (comparadas con el mazo que mas gano). No se edita.
   - Manual: la arman entre todos. Cualquiera mueve mazos y queda anotado quien lo hizo. */
const RULES = [[0.8, 1], [0.6, 2], [0.4, 3], [0.2, 4]];   // desde que parte del maximo de victorias empieza cada tier
const NAMES = { 1: "Tier 1", 2: "Tier 2", 3: "Tier 3", 4: "Tier 4", 5: "Tier 5" };
const COLORS = { 1: "#ff5d6c", 2: "#ff9d4d", 3: "#f0c15a", 4: "#7ed67e", 5: "#5cc8ff" };

export function initTiers(ctx) {
  const { sb, $, el, clean, key } = ctx;
  let picks = [], log = [], missing = false, fmt = "", dragged = null, mode = "auto";
  let showLow = false; try { showLow = localStorage.getItem("gc-tier-bajos") === "1"; } catch (e) {}
  try { mode = localStorage.getItem("gc-tier-modo") === "manual" ? "manual" : "auto"; } catch (e) {}

  async function load() {
    const r = await Promise.all([
      sb.from("tier_picks").select("*").limit(2000),
      sb.from("tier_log").select("*").order("edited_at", { ascending: false }).limit(40)
    ]);
    missing = !!(r[0].error || r[1].error);
    picks = missing ? [] : r[0].data || []; log = missing ? [] : r[1].data || [];
  }
  const auto = (d, max) => { if (!max) return 5; const f = d.w / max; for (const [from, t] of RULES) if (f >= from) return t; return 5; };
  const day = (t) => new Date(t).toLocaleString("es-UY", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const who = (id) => ctx.profileName(id) || "alguien";
  const find = (k) => picks.find((p) => p.fmt === fmt && p.deck_key === k);

  async function move(d, k, tier) {
    const r = await sb.rpc("set_tier", { p_fmt: fmt, p_key: k, p_name: d.name, p_tier: tier });
    if (r.error) ctx.banner(/set_tier/.test(r.error.message) ? "Falta correr tiers.sql en Supabase." : "No se pudo mover el mazo: " + r.error.message);
    await ctx.reload();
  }

  function tile(d, k, tier, max) {
    const manual = mode === "manual", pick = manual ? find(k) : null, card = el("div", "tier-card");
    const edit = manual && ctx.can("tiers"); card.draggable = edit;
    card.addEventListener("dragstart", (e) => { dragged = { d: d, k: k }; e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", d.name); } catch (x) {} });
    card.addEventListener("dragend", () => { dragged = null; });
    const face = el("div", "art"); ctx.paintArt(face, d); card.appendChild(face);
    const info = el("div", "tinfo");
    info.appendChild(el("b", null, d.name));
    info.appendChild(el("span", null, d.w + (d.w === 1 ? " victoria" : " victorias") + " · " + d.n + (d.n === 1 ? " jugado" : " jugados") + " · " + (d.n ? Math.round((d.w / d.n) * 100) : 0) + "%"));
    if (manual) {
      if (pick) info.appendChild(el("span", "tedit", "✎ " + NAMES[pick.tier] + " por " + who(pick.edited_by) + " · " + day(pick.edited_at)));
      if (edit) {
      const sel = el("select"); sel.setAttribute("aria-label", "Mover " + d.name + " de tier");
      [["", "Sin ubicar"]].concat([1, 2, 3, 4, 5].map((t) => [String(t), NAMES[t]])).forEach(([v, label]) => { const o = el("option", null, label); o.value = v; sel.appendChild(o); });
      sel.value = pick ? String(pick.tier) : "";
      sel.addEventListener("change", () => move(d, k, sel.value ? Number(sel.value) : null));
      info.appendChild(sel);
      }
    }
    card.appendChild(info);
    ctx.loadArt(d);
    return card;
  }

  function render() {
    const box = $("#t-tiers"); if (!box) return;
    if (document.activeElement && document.activeElement.tagName === "SELECT" && box.contains(document.activeElement)) return;
    box.textContent = "";
    if (missing) { box.appendChild(el("p", "note", "Falta correr tiers.sql en Supabase.")); return; }
    const formats = ctx.formats();
    if (!formats.has(fmt)) fmt = "";
    const manual = mode === "manual", edit = manual && ctx.can("tiers");
    const bar = el("div", "tier-bar");
    const tabs = el("div", "tier-tabs");
    [["auto", "Automática"], ["manual", "Manual"]].forEach(([m, label]) => {
      const t = el("button", m === mode ? "on" : "", label); t.type = "button";
      t.addEventListener("click", () => { mode = m; try { localStorage.setItem("gc-tier-modo", m); } catch (e) {} render(); });
      tabs.appendChild(t);
    });
    bar.appendChild(tabs);
    const sel = el("select"); sel.setAttribute("aria-label", "Formato");
    [["", "Todos los formatos"]].concat(Array.from(formats)).forEach(([v, label]) => { const o = el("option", null, label); o.value = v; sel.appendChild(o); });
    sel.value = fmt; sel.addEventListener("change", () => { fmt = sel.value; render(); });
    bar.appendChild(sel);
    bar.appendChild(el("span", "note", manual && !edit ? "Esta lista la arman los demás: con tu cuenta podés verla pero no moverla."
      : manual
      ? "Esta la armamos entre todos: arrastrá un mazo a un tier o usá el selector de su ficha. Queda anotado quién lo movió."
      : "Esta sale sola de las victorias: Tier 1 desde el 80% de las del mazo que más ganó, Tier 2 desde el 60%, Tier 3 desde el 40%, Tier 4 desde el 20% y el resto Tier 5."));
    const lowBtn = el("button", "ghost"); lowBtn.type = "button"; bar.appendChild(lowBtn);
    box.appendChild(bar);

    const decks = new Map(ctx.decksFor(fmt)), max = Math.max(0, ...Array.from(decks.values()).map((d) => d.w));
    if (manual) picks.filter((p) => p.fmt === fmt && !decks.has(p.deck_key)).forEach((p) => decks.set(p.deck_key, { name: p.deck_name, w: 0, n: 0, l: 0, d: 0 }));
    if (!decks.size && !manual) { box.appendChild(el("p", "note", "Todavía no hay mazos anotados en este formato.")); return; }
    const rows = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [] };
    decks.forEach((d, k) => { const p = manual ? find(k) : null; rows[manual ? (p ? p.tier : 0) : auto(d, max)].push([d, k]); });
    const lowN = rows[4].length + rows[5].length;
    lowBtn.textContent = (showLow ? "Ocultar" : "Mostrar") + " Tier 4 y 5 (" + lowN + ")";
    lowBtn.addEventListener("click", () => { showLow = !showLow; try { localStorage.setItem("gc-tier-bajos", showLow ? "1" : "0"); } catch (e) {} render(); });
    (manual ? [1, 2, 3, 4, 5, 0] : [1, 2, 3, 4, 5]).forEach((t) => {
      if (t >= 4 && !showLow) return;
      const row = el("div", "tier-row" + (t ? "" : " unplaced")), label = el("div", "tier-label", t ? NAMES[t] : "Sin ubicar");
      if (t) label.style.background = COLORS[t]; row.appendChild(label);
      const body = el("div", "tier-body");
      rows[t].sort((a, b) => b[0].w - a[0].w || b[0].n - a[0].n).forEach(([d, k]) => body.appendChild(tile(d, k, t, max)));
      if (!rows[t].length) body.appendChild(el("span", "note", t ? "Sin mazos" : "Todos los mazos ya están ubicados"));
      if (edit) {
        body.addEventListener("dragover", (e) => { if (dragged) { e.preventDefault(); body.classList.add("over"); } });
        body.addEventListener("dragleave", () => body.classList.remove("over"));
        body.addEventListener("drop", (e) => { e.preventDefault(); body.classList.remove("over"); if (dragged) move(dragged.d, dragged.k, t || null); });
      }
      row.appendChild(body); box.appendChild(row);
    });

    if (edit) {
      const add = el("form", "tier-add");
      const inp = el("input"); inp.type = "text"; inp.placeholder = "Agregar un mazo que no está en las estadísticas"; inp.maxLength = 60; add.appendChild(inp);
      const ts = el("select"); [1, 2, 3, 4, 5].forEach((t) => { const o = el("option", null, NAMES[t]); o.value = String(t); ts.appendChild(o); }); add.appendChild(ts);
      const go = el("button", null, "Agregar"); go.type = "submit"; add.appendChild(go);
      add.addEventListener("submit", (e) => { e.preventDefault(); const name = clean(inp.value); if (!name) return; move({ name: name }, key(name), Number(ts.value)); });
      box.appendChild(add);
    }

    const hist = el("details", "bar"); hist.hidden = !manual; hist.appendChild(el("summary", null, "Historial de cambios (" + log.length + ")"));
    const ul = el("ul", "tier-log");
    if (!log.length) ul.appendChild(el("li", null, "Todavía nadie movió ningún mazo."));
    log.forEach((e) => {
      const to = e.new_tier ? NAMES[e.new_tier] : "sin ubicar", from = e.old_tier ? NAMES[e.old_tier] : "sin ubicar";
      ul.appendChild(el("li", null, who(e.edited_by) + " movió " + e.deck_name + " de " + from + " a " + to + (e.fmt ? " (" + e.fmt + ")" : "") + " · " + day(e.edited_at)));
    });
    hist.appendChild(ul); box.appendChild(hist);
  }
  return { load: load, render: render };
}
