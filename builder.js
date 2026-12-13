/* ================= DECK BUILDER ================= */
const API = "https://db.ygoprodeck.com/api/v7/cardinfo.php";
const PAGE = 15, DRAFT = "gc-borrador";
const TYPES = [["", "Todas las cartas"], ["Effect Monster", "Monstruos de efecto"], ["Normal Monster", "Monstruos normales"], ["Fusion Monster", "Fusión"],
  ["Synchro Monster", "Sincronía"], ["XYZ Monster", "Xyz"], ["Link Monster", "Link"], ["Spell Card", "Mágicas"], ["Trap Card", "Trampas"]];
const empty = () => ({ id: null, owner: null, name: "Mazo nuevo", format: "tcg", main: [], extra: [], side: [] });

let H, sb, $, el;
let deck = empty(), decks = [], lists = [], page = 0, total = 0, target = "main", turn = 0, hand = [], rest = [], started = false;
const cards = new Map();        // id -> datos de la carta
const pts = new Map();          // id -> puntos Genesys (null = no se puede usar)

/* ---------- datos de cartas ---------- */
function keep(c) {
  const info = { name: c.name, type: c.type, desc: c.desc || "", extra: /Fusion|Synchro|XYZ|Link/i.test(c.type),
    noGenesys: /Link|Pendulum/i.test(c.type), ban: c.banlist_info || {},
    attribute: c.attribute, race: c.race, level: c.level, atk: c.atk, def: c.def, link: c.linkval,
    date: c.misc_info && c.misc_info[0] && c.misc_info[0].tcg_date, price: c.card_prices && c.card_prices[0] && c.card_prices[0].tcgplayer_price };
  const p = c.genesys_points ?? (c.misc_info && c.misc_info[0] && c.misc_info[0].genesys_points);
  (c.card_images || [{ id: c.id }]).forEach((im) => {
    cards.set(im.id, info);
    if (p !== undefined) pts.set(im.id, Number(p));
  });
}
async function api(params) {
  const r = await fetch(API + "?" + new URLSearchParams(params));
  if (r.status === 400) return { data: [], meta: { total_rows: 0 } };
  if (!r.ok) throw new Error("La base de cartas no responde (" + r.status + ")");
  return r.json();
}
/* Pide las cartas que faltan. Si una no existe el pedido entero falla, asi que se parte en dos. */
async function byIds(ids, extra, done) {
  if (!ids.length) return;
  const res = await api(Object.assign({ id: ids.join(","), misc: "yes" }, extra));
  if (!res.data.length && ids.length > 1) {
    await byIds(ids.slice(0, ids.length >> 1), extra, done); await byIds(ids.slice(ids.length >> 1), extra, done); return;
  }
  res.data.forEach(keep);
  if (done) done(ids);
}
const allIds = () => Array.from(new Set([].concat(deck.main, deck.extra, deck.side)));
async function complete() {
  await byIds(allIds().filter((id) => !cards.has(id)));
  if (rule().mode === "genesys") {
    await byIds(allIds().filter((id) => !pts.has(id)), { format: "genesys" }, (ids) => ids.forEach((id) => { if (!pts.has(id)) pts.set(id, null); }));
  }
}

/* ---------- reglas de cada formato ---------- */
function rule() {
  if (deck.format === "tcg" || deck.format === "ocg") return { mode: "official", min: 40, list: deck.format };
  if (deck.format === "genesys") return { mode: "genesys", min: 40, cap: 100 };
  const own = lists.find((l) => l.id === deck.format);
  if (own) return Object.assign({ min: 40, cap: 100 }, own.rules, { own: true });
  if (deck.format === "trinity") return { mode: "trinity", min: 30, cards: {} };
  return { mode: "limits", min: 40, cards: {} };
}
const nameOf = (id) => (cards.has(id) ? cards.get(id).name : "Carta " + id);
/* Cuantas copias como maximo, segun la lista. En trinity la marca puede ser 0, "s" (semi), "c" (co) o "u" (unbound). */
function limitOf(id, r) {
  const c = cards.get(id);
  if (!c) return 3;
  if (r.mode === "official") {
    const s = String(c.ban["ban_" + r.list] || "").toLowerCase();
    if (/forbidden|banned/.test(s)) return 0;
    if (s.startsWith("semi")) return 2;
    return s.startsWith("limited") ? 1 : 3;
  }
  if (r.mode === "genesys") return c.noGenesys || pts.get(id) === null ? 0 : 3;
  const v = (r.cards || {})[H.norm(c.name)];
  if (r.mode === "trinity") return v === 0 ? 0 : v === "s" || v === "c" ? 1 : 3;
  if (r.mode === "points") return 3;
  return v === undefined ? 3 : v;
}
function pointsOf(id, r) {
  if (r.mode === "genesys") return pts.get(id) || 0;
  if (r.mode === "points") return (r.cards || {})[H.norm(nameOf(id))] || 0;
  return 0;
}
function check() {
  const r = rule(), out = [], all = [].concat(deck.main, deck.extra, deck.side), count = new Map();
  if (deck.main.length < r.min) out.push("Faltan cartas en el Main: " + deck.main.length + " de " + r.min + ".");
  if (deck.main.length > 60) out.push("El Main tiene más de 60 cartas.");
  if (deck.extra.length > 15) out.push("El Extra tiene más de 15 cartas.");
  if (deck.side.length > 15) out.push("El Side tiene más de 15 cartas.");
  all.forEach((id) => { const k = nameOf(id); const e = count.get(k) || { n: 0, id: id }; e.n++; count.set(k, e); });
  count.forEach((e, name) => {
    const max = limitOf(e.id, r);
    if (e.n > max) out.push(max === 0 ? name + " está prohibida." : name + ": máximo " + max + ".");
  });
  let points = 0, info = "";
  if (r.mode === "genesys" || r.mode === "points") {
    all.forEach((id) => { points += pointsOf(id, r); });
    info = points + " / " + r.cap + " puntos";
    if (points > r.cap) out.push("Te pasaste de puntos: " + info + ".");
  }
  if (r.mode === "trinity") {
    const bonus = Math.max(0, Math.floor((deck.main.length - 30) / 5));
    let used = 0, co = 0;
    count.forEach((e, name) => {
      const v = (r.cards || {})[H.norm(name)];
      if (v === "u") return;
      if (v === "s") used++; else if (v === "c") co++; else used += Math.max(0, e.n - 1);
    });
    used += Math.ceil(co / 2);
    info = "Cupos extra: " + used + " de " + bonus;
    if (used > bonus) out.push("Usás " + used + " cupos extra y tenés " + bonus + " (uno cada 5 cartas sobre 30).");
  }
  return { problems: out, info: info };
}

/* ---------- ficha flotante de la carta ---------- */
let tip = null;
const hideTip = () => { if (tip) tip.hidden = true; };
function statsLine(c) {
  const parts = [];
  if (c.attribute) parts.push(c.attribute);
  if (c.race) parts.push(c.race);
  if (c.link) parts.push("Link " + c.link);
  else if (c.level) parts.push((/XYZ/i.test(c.type) ? "Rango " : "Nivel ") + c.level);
  if (c.atk !== undefined) parts.push("ATK " + (c.atk < 0 ? "?" : c.atk));
  if (c.def !== undefined && !c.link) parts.push("DEF " + (c.def < 0 ? "?" : c.def));
  return parts.join(" · ");
}
function statusLine(id) {
  const r = rule(), max = limitOf(id, r);
  if (max === 0) return "Prohibida en este formato";
  const out = [];
  if (r.mode === "genesys" || r.mode === "points") out.push(pointsOf(id, r) + " puntos");
  if (max < 3) out.push("Máximo " + max);
  return out.join(" · ");
}
function showTip(id, node) {
  const c = cards.get(id);
  if (!c) return;
  if (!tip) { tip = el("div", "tip"); tip.setAttribute("role", "tooltip"); document.body.appendChild(tip); }
  tip.textContent = "";
  const pic = node.querySelector("img");
  if (pic) { const img = el("img"); img.src = pic.src; img.alt = ""; tip.appendChild(img); }
  const body = el("div", "tip-body");
  const head = el("div", "tip-head"); head.appendChild(el("b", null, c.name)); head.appendChild(el("span", null, c.type)); body.appendChild(head);
  if (statsLine(c)) body.appendChild(el("div", "tip-stats", statsLine(c)));
  if (statusLine(id)) body.appendChild(el("div", "tip-ban", statusLine(id)));
  body.appendChild(el("p", null, c.desc));
  const used = decks.filter((d) => [].concat(d.cards.main, d.cards.extra, d.cards.side).some((x) => nameOf(x) === c.name || x === id)).slice(0, 3);
  if (used.length) body.appendChild(el("div", "tip-used", "Usada en: " + used.map((d) => d.name).join(", ")));
  const foot = el("div", "tip-foot");
  foot.appendChild(el("span", null, c.price && Number(c.price) > 0 ? "Precio aprox.: US$ " + c.price : ""));
  foot.appendChild(el("span", null, c.date ? "TCG: " + c.date.split("-").reverse().join("/") : ""));
  body.appendChild(foot);
  tip.appendChild(body);
  tip.hidden = false;
  // Al costado de la carta; si no entra a la derecha, a la izquierda. Nunca fuera de la pantalla.
  const box = node.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  let x = box.right + 10;
  if (x + w > window.innerWidth - 8) x = box.left - w - 10;
  tip.style.left = Math.max(8, x) + "px";
  tip.style.top = Math.max(8, Math.min(box.top, window.innerHeight - h - 8)) + "px";
}

/* ---------- pantalla ---------- */
function cardNode(id, onClick, badge) {
  const b = el("button", "dk-card"); b.type = "button"; b.appendChild(el("span", null, nameOf(id)));
  b.setAttribute("aria-label", nameOf(id));
  if (badge !== undefined && badge !== null) b.appendChild(el("i", null, String(badge)));
  H.cardImage(id).then((url) => { if (!url) return; const img = el("img"); img.src = url; img.alt = ""; img.onerror = () => img.remove(); b.insertBefore(img, b.querySelector("i")); });
  const show = () => { const c = cards.get(id); $("#bInfo").textContent = c ? c.name + " — " + c.type + ". " + c.desc : ""; };
  b.addEventListener("pointerenter", (e) => { show(); if (e.pointerType === "mouse") showTip(id, b); });
  b.addEventListener("pointerleave", hideTip); b.addEventListener("blur", hideTip);
  b.addEventListener("focus", () => { show(); if (b.matches(":focus-visible")) showTip(id, b); });
  b.addEventListener("click", () => { show(); hideTip(); onClick(); });
  return b;
}
const badgeFor = (id, r) => {
  if (r.mode === "genesys" || r.mode === "points") return limitOf(id, r) === 0 ? "✕" : pointsOf(id, r) || null;
  const v = r.mode === "trinity" ? (r.cards || {})[H.norm(nameOf(id))] : undefined;
  if (v === "s" || v === "c" || v === "u") return v.toUpperCase();
  const max = limitOf(id, r);
  return max === 3 ? null : max === 0 ? "✕" : max;
};
let results = [];
async function search() {
  const mine = ++turn, grid = $("#bResults");
  grid.textContent = ""; grid.appendChild(el("p", "note", "Buscando…"));
  const q = { misc: "yes", num: PAGE, offset: page * PAGE, sort: $("#bSort").value };
  if (H.clean($("#bSearch").value)) q.fname = H.clean($("#bSearch").value);
  if ($("#bType").value) q.type = $("#bType").value;
  if (deck.format === "genesys") q.format = "genesys";
  if (deck.format === "tcg") q.format = "tcg";
  try {
    const res = await api(q);
    if (mine !== turn) return;
    res.data.forEach(keep);
    results = res.data.map((c) => c.card_images[0].id);
    total = (res.meta && res.meta.total_rows) || results.length;
    drawResults();
  } catch (e) { if (mine === turn) { grid.textContent = ""; grid.appendChild(el("p", "note", e.message)); } }
}
function drawResults() {
  hideTip();
  const grid = $("#bResults"), r = rule(); grid.textContent = "";
  results.forEach((id) => grid.appendChild(cardNode(id, () => add(id), badgeFor(id, r))));
  if (!results.length) grid.appendChild(el("p", "note", "No hay cartas con esa búsqueda."));
  $("#bPage").textContent = total ? "Página " + (page + 1) + " de " + Math.ceil(total / PAGE) + " · " + total + " cartas" : "";
  $("#bPrev").disabled = page === 0; $("#bNext").disabled = (page + 1) * PAGE >= total;
}
function draw() {
  hideTip();
  const r = rule(), box = $("#bDeck"); box.textContent = "";
  [["main", "Main"], ["extra", "Extra"], ["side", "Side"]].forEach((z) => {
    box.appendChild(el("h3", "dk-sec", z[1] + " · " + deck[z[0]].length));
    const grid = el("div", "dk-cards zone");
    deck[z[0]].forEach((id, i) => grid.appendChild(cardNode(id, () => { deck[z[0]].splice(i, 1); changed(); }, badgeFor(id, r))));
    box.appendChild(grid);
  });
  const c = check();
  $("#bCount").textContent = (deck.main.length + deck.extra.length + deck.side.length) + " cartas" + (c.info ? " · " + c.info : "");
  const list = $("#bProblems"); list.textContent = "";
  c.problems.forEach((t) => list.appendChild(el("li", null, t)));
  if (!c.problems.length) list.appendChild(el("li", "ok", "Mazo válido para este formato."));
  const own = !deck.owner || deck.owner === H.me().id;
  $("#bSave").textContent = own ? "Guardar" : "Guardar una copia";
  $("#bDelete").disabled = !deck.id || !own;
}
function changed() {
  try { localStorage.setItem(DRAFT, JSON.stringify(deck)); } catch (e) {}
  draw();
}
function add(id) {
  const c = cards.get(id);
  const zone = target === "side" ? "side" : c && c.extra ? "extra" : "main";
  const copies = [].concat(deck.main, deck.extra, deck.side).filter((x) => nameOf(x) === nameOf(id)).length;
  const max = limitOf(id, rule()), zoneMax = zone === "main" ? 60 : 15;
  if (copies >= max) return say(max === 0 ? nameOf(id) + " no se puede usar en este formato." : "Ya tenés el máximo de " + nameOf(id) + ".", "err");
  if (deck[zone].length >= zoneMax) return say("Esa sección está llena.", "err");
  deck[zone].push(id); say("");
  changed();
}
function say(text, kind) { const s = $("#bStatus"); s.textContent = text || ""; s.className = "status" + (kind ? " " + kind : ""); }

function fillSelects() {
  const sel = $("#bSaved"); sel.textContent = "";
  const first = el("option", null, "Mazo nuevo"); first.value = ""; sel.appendChild(first);
  decks.forEach((d) => { const o = el("option", null, d.name + " (" + (H.profileName(d.owner) || "?") + ")"); o.value = d.id; sel.appendChild(o); });
  sel.value = deck.id || "";
  const f = $("#bFormat"); f.textContent = "";
  [["tcg", "TCG"], ["ocg", "OCG"], ["genesys", "Genesys"], ["trinity", "Trinity (sin lista)"]].concat(lists.map((l) => [l.id, l.name]))
    .forEach((x) => { const o = el("option", null, x[1]); o.value = x[0]; f.appendChild(o); });
  if (!Array.from(f.options).some((o) => o.value === deck.format)) deck.format = "tcg";
  f.value = deck.format;
  $("#bEditList").hidden = !lists.some((l) => l.id === deck.format && l.owner === H.me().id);
}
async function refresh() {
  const res = await Promise.all([sb.from("saved_decks").select("*").order("name", { ascending: true }).limit(300), sb.from("banlists").select("*").order("name", { ascending: true }).limit(100)]);
  const err = res[0].error || res[1].error;
  if (err) say("No se pueden leer los mazos guardados. Corré actualizar.sql en Supabase (" + err.message + ").", "err");
  decks = res[0].data || []; lists = res[1].data || [];
  fillSelects();
}
async function show() {
  try { await complete(); } catch (e) { say(e.message, "err"); }
  draw(); drawResults();
}

/* ---------- guardar, importar y exportar ---------- */
async function save() {
  const name = H.clean($("#bName").value) || "Mazo nuevo", own = deck.id && deck.owner === H.me().id;
  const row = { name: name, format: deck.format, cards: { main: deck.main, extra: deck.extra, side: deck.side, cover: deck.cover } };
  const q = own ? sb.from("saved_decks").update(row).eq("id", deck.id) : sb.from("saved_decks").insert(row);
  const r = await q.select("*").single();
  if (r.error) return say("No se pudo guardar: " + r.error.message, "err");
  deck.id = r.data.id; deck.owner = r.data.owner; deck.name = name;
  await refresh(); changed(); say("Mazo guardado.", "ok");
}
async function load(d) {
  deck = d ? Object.assign(empty(), { id: d.id, owner: d.owner, name: d.name, format: d.format }, JSON.parse(JSON.stringify(d.cards))) : empty();
  $("#bName").value = deck.name; page = 0; hand = [];
  fillSelects(); changed(); await show(); search();
}
async function omegaCode() {
  const main = deck.main.concat(deck.extra), ids = main.concat(deck.side);
  const buf = new Uint8Array(2 + 4 * ids.length), view = new DataView(buf.buffer);
  buf[0] = main.length; buf[1] = deck.side.length;
  ids.forEach((id, i) => view.setUint32(2 + 4 * i, id, true));
  const out = await new Response(new Blob([buf]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer();
  return btoa(String.fromCharCode.apply(null, new Uint8Array(out)));
}
const ydk = () => ["#main", ...deck.main, "#extra", ...deck.extra, "!side", ...deck.side].join("\n") + "\n";
async function importText(text) {
  const list = await H.parseDeck(text);
  await byIds(Array.from(new Set([].concat(list.main, list.extra, list.side))).filter((id) => !cards.has(id)));
  const isExtra = (id) => cards.has(id) && cards.get(id).extra;
  deck.main = list.main.filter((id) => !isExtra(id)); deck.extra = list.extra.concat(list.main.filter(isExtra)); deck.side = list.side;
  changed(); await show(); say("Lista importada.", "ok");
}

/* ---------- listas propias ---------- */
let editing = null;
const FIELDS = { limits: [[0, "Prohibidas"], [1, "Limitadas a 1"], [2, "Limitadas a 2"]], points: [["p", "Puntos (una por línea: Nombre = puntos)"]],
  trinity: [[0, "Prohibidas"], ["s", "Semi-prohibidas"], ["c", "Co-prohibidas"], ["u", "Unbound (hasta 3 sin gastar cupo)"]] };
function listFields() {
  const mode = $("#lMode").value, box = $("#lFields"), names = (editing && editing.rules.names) || {};
  box.textContent = "";
  $("#lCapBox").hidden = mode !== "points";
  FIELDS[mode].forEach((f) => {
    const lab = el("label", "f", f[1]), t = el("textarea"); t.rows = 4; t.dataset.v = f[0];
    t.value = Object.keys(names).filter((n) => (mode === "points" ? true : names[n] === f[0])).map((n) => (mode === "points" ? n + " = " + names[n] : n)).join("\n");
    lab.appendChild(t); box.appendChild(lab);
  });
}
function openList(l) {
  editing = l; $("#lForm").reset(); $("#lStatus").textContent = "";
  $("#lName").value = l ? l.name : "";
  $("#lMode").value = l ? l.rules.mode : "limits";
  $("#lMin").value = l ? l.rules.min : 40; $("#lCap").value = (l && l.rules.cap) || 100;
  $("#lDelete").hidden = !l;
  listFields(); $("#listDlg").showModal();
}
/* Archivo de lista de Omega / EDOPro (.lflist.conf): "numero cantidad --nombre". */
async function importLflist(file) {
  const found = [];
  for (const line of (await file.text()).split(/\r?\n/)) {
    if (line.startsWith("!") && found.length) break;      // solo la primera lista del archivo
    const m = line.match(/^(\d+)\s+(-?\d+)/);
    if (m) found.push([Number(m[1]), Math.max(0, Number(m[2]))]);
  }
  await byIds(found.map((x) => x[0]).filter((id) => !cards.has(id)));
  $("#lMode").value = "limits"; listFields();
  $("#lFields").querySelectorAll("textarea").forEach((t) => {
    t.value = found.filter((x) => x[1] === Number(t.dataset.v) && cards.has(x[0])).map((x) => cards.get(x[0]).name).join("\n");
  });
  $("#lStatus").textContent = "Importadas " + found.filter((x) => cards.has(x[0])).length + " cartas. Revisá y guardá.";
}
async function saveList(ev) {
  ev.preventDefault();
  const mode = $("#lMode").value, map = {}, names = {};
  $("#lFields").querySelectorAll("textarea").forEach((t) => {
    t.value.split("\n").map(H.clean).filter(Boolean).forEach((line) => {
      let name = line, v = t.dataset.v === "p" ? 0 : isNaN(t.dataset.v) ? t.dataset.v : Number(t.dataset.v);
      if (mode === "points") { const m = line.match(/^(.*?)\s*[=:]\s*(\d+)$/); if (!m) return; name = m[1]; v = Number(m[2]); }
      names[name] = v; map[H.norm(name)] = v;
    });
  });
  const row = { name: H.clean($("#lName").value), rules: { mode: mode, min: Number($("#lMin").value) || 40, cap: Number($("#lCap").value) || 100, cards: map, names: names } };
  if (!row.name) { $("#lStatus").textContent = "Poné un nombre."; return; }
  const q = editing ? sb.from("banlists").update(row).eq("id", editing.id) : sb.from("banlists").insert(row);
  const r = await q.select("*").single();
  if (r.error) { $("#lStatus").textContent = "No se pudo guardar: " + r.error.message; return; }
  $("#listDlg").close(); deck.format = r.data.id;
  await refresh(); changed(); await show(); search();
}

/* ---------- simulador de mano ---------- */
function drawHand(n) {
  if (n) { rest = deck.main.slice(); for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; } hand = rest.splice(0, n); }
  else if (rest.length) hand.push(rest.shift());
  const box = $("#bHand"); box.textContent = "";
  hand.forEach((id) => box.appendChild(cardNode(id, () => {})));
  if (!hand.length) box.appendChild(el("p", "note", "Agregá cartas al Main para probar manos."));
}

export function initBuilder(helpers) {
  H = helpers; sb = H.sb; $ = H.$; el = H.el;
  TYPES.forEach((t) => { const o = el("option", null, t[1]); o.value = t[0]; $("#bType").appendChild(o); });
  try { const d = JSON.parse(localStorage.getItem(DRAFT)); if (d && d.main) deck = Object.assign(empty(), d); } catch (e) {}
  $("#bName").value = deck.name;
  let wait = null;
  const again = () => { page = 0; search(); };
  $("#bSearch").addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(again, 400); });
  $("#bType").addEventListener("change", again); $("#bSort").addEventListener("change", again);
  $("#bPrev").addEventListener("click", () => { page--; search(); });
  $("#bNext").addEventListener("click", () => { page++; search(); });
  ["main", "side"].forEach((t) => $("#bTo-" + t).addEventListener("click", () => {
    target = t; $("#bTo-main").classList.toggle("on", t === "main"); $("#bTo-side").classList.toggle("on", t === "side");
  }));
  $("#bFormat").addEventListener("change", async (e) => { deck.format = e.target.value; fillSelects(); changed(); await show(); again(); });
  $("#bSaved").addEventListener("change", (e) => load(decks.find((d) => d.id === e.target.value)));
  $("#bName").addEventListener("input", (e) => { deck.name = e.target.value; try { localStorage.setItem(DRAFT, JSON.stringify(deck)); } catch (x) {} });
  $("#bNew").addEventListener("click", () => load(null));
  $("#bSave").addEventListener("click", save);
  let armed = 0;
  $("#bDelete").addEventListener("click", async () => {
    if (Date.now() - armed > 5000) { armed = Date.now(); return say("Tocá Borrar otra vez para confirmar.", "err"); }
    armed = 0;
    const r = await sb.from("saved_decks").delete().eq("id", deck.id);
    if (r.error) return say("No se pudo borrar: " + r.error.message, "err");
    await load(null); await refresh(); say("Mazo borrado.", "ok");
  });
  $("#bCopy").addEventListener("click", async () => {
    const code = await omegaCode();
    try { await navigator.clipboard.writeText(code); say("Código de Omega copiado.", "ok"); }
    catch (e) { $("#bImportText").value = code; $("#bImportBox").open = true; say("Copiá el código del cuadro de abajo.", "ok"); }
  });
  $("#bDownload").addEventListener("click", () => {
    const a = el("a"); a.href = URL.createObjectURL(new Blob([ydk()], { type: "text/plain" })); a.download = (H.clean(deck.name) || "mazo") + ".ydk"; a.click(); URL.revokeObjectURL(a.href);
  });
  const doImport = async (text) => { try { await importText(text); } catch (e) { say(e.message, "err"); } };
  $("#bImport").addEventListener("click", () => doImport($("#bImportText").value.trim()));
  $("#bFile").addEventListener("change", async (e) => { if (e.target.files[0]) { await doImport(await e.target.files[0].text()); e.target.value = ""; } });
  $("#bNewList").addEventListener("click", () => openList(null));
  $("#bEditList").addEventListener("click", () => openList(lists.find((l) => l.id === deck.format)));
  $("#lMode").addEventListener("change", () => { if ($("#lMode").value === "trinity") $("#lMin").value = 30; listFields(); });
  $("#lClose").addEventListener("click", () => $("#listDlg").close());
  $("#lForm").addEventListener("submit", saveList);
  $("#lFile").addEventListener("change", (e) => { if (e.target.files[0]) importLflist(e.target.files[0]).catch((x) => { $("#lStatus").textContent = x.message; }); });
  $("#lDelete").addEventListener("click", async () => {
    if ($("#lDelete").textContent !== "¿Seguro? Tocá de nuevo") { $("#lDelete").textContent = "¿Seguro? Tocá de nuevo"; setTimeout(() => { $("#lDelete").textContent = "Borrar lista"; }, 4000); return; }
    const r = await sb.from("banlists").delete().eq("id", editing.id);
    if (r.error) { $("#lStatus").textContent = r.error.message; return; }
    $("#listDlg").close(); deck.format = "tcg"; await refresh(); changed(); await show(); search();
  });
  window.addEventListener("scroll", hideTip, { passive: true });
  document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", hideTip));
  $("#bHandNew").addEventListener("click", () => drawHand(5));
  $("#bHandOne").addEventListener("click", () => drawHand(0));

  return {
    async open() {
      await refresh();
      await show();
      if (!started) { started = true; search(); }
    },
    async edit(d) {
      started = true;
      await refresh();
      await load(d);
      say(d.owner === H.me().id ? "Editando tu mazo." : "Es una copia: al guardar queda como tuyo.", "ok");
    },
    saved: () => sb.from("saved_decks").select("*").order("name", { ascending: true }).limit(300)
  };
}
