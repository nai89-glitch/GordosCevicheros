/* ================= DECK BUILDER ================= */
const API = "https://db.ygoprodeck.com/api/v7/cardinfo.php";
const PAGE = 30, DRAFT = "gc-borrador";
const empty = () => ({ id: null, owner: null, name: "Mazo nuevo", format: "tcg", main: [], extra: [], side: [] });

let H, sb, $, el;
let deck = empty(), decks = [], lists = [], points = null, page = 0, target = "main", hand = [], rest = [];
let all = [], allAt = 0, loading = null, sortDir = 1, infoMap = null, infoFor = null, idMap = null, idFor = null, refreshedOnce = false;
const cards = new Map();        // id -> datos de la carta
const pts = new Map();          // id -> puntos Genesys segun la base

/* Cartas con puntos puestos el 4/12/2026, por si la base todavia no los tiene. */
const recent = new Map();
const RECENT = { "cielo, the veil of raise moon": 7, "kulshe, the beacon of raise moon": 4, "sharna, the blade of raise moon": 4, "squeeze, the new moon of raise moon": 10,
  "the bright lights of raise moon": 10, "trirealm rift delectation": 13, "trirealm rift vilvortex": 20, "zenet cataract": 20, "zenet per aarkh": 7,
  "zenet revelator amenhotep": 3, "zenet revelator nefertari": 5, "zenet-nakhte sphinx": 25 };

/* ---------- datos de cartas ---------- */
/* Version chica de una carta, que es la que se guarda en el navegador. */
function pack(c) {
  const m = (c.misc_info && c.misc_info[0]) || {};
  return { i: (c.card_images || [{ id: c.id }]).map((x) => x.id), n: c.name, t: c.type, d: c.desc || "", r: c.race || "", a: c.attribute || "",
    l: c.level, k: c.linkval, atk: c.atk, def: c.def, ar: c.archetype || "", b: c.banlist_info || {}, td: m.tcg_date || "", od: m.ocg_date || "",
    vw: m.viewsweek || 0, v: m.views || 0, p: c.card_prices && c.card_prices[0] && c.card_prices[0].tcgplayer_price, g: c.genesys_points ?? m.genesys_points };
}
function register(x) {
  const info = { name: x.n, type: x.t, desc: x.d, extra: /Fusion|Synchro|XYZ|Link/i.test(x.t), noGenesys: /Link|Pendulum/i.test(x.t), ban: x.b,
    attribute: x.a, race: x.r, level: x.l, atk: x.atk, def: x.def, link: x.k, date: x.td, odate: x.od, price: x.p, arch: x.ar };
  x.i.forEach((id) => { cards.set(id, info); if (x.g !== undefined && x.g !== null) pts.set(id, Number(x.g)); });
}
async function api(params) {
  const r = await fetch(API + "?" + new URLSearchParams(params));
  if (r.status === 400) return { data: [] };
  if (!r.ok) throw new Error("La base de cartas no responde (" + r.status + ")");
  return r.json();
}
/* Pide cartas sueltas (codigos que no estan en la lista completa). Si una no existe el pedido falla, asi que se parte en dos. */
async function byIds(ids) {
  if (!ids.length) return;
  const res = await api({ id: ids.join(","), misc: "yes" });
  if (!res.data.length && ids.length > 1) { await byIds(ids.slice(0, ids.length >> 1)); await byIds(ids.slice(ids.length >> 1)); return; }
  res.data.forEach((c) => register(pack(c)));
}
const allIds = () => Array.from(new Set([].concat(deck.main, deck.extra, deck.side)));
const complete = () => byIds(allIds().filter((id) => !cards.has(id)));

/* La lista completa se baja una vez por dia y queda en el navegador (IndexedDB). */
function idb(mode, work) {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open("gc-cartas", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("base");
      open.onerror = () => resolve(null);
      open.onsuccess = () => {
        const tx = open.result.transaction("base", mode), req = work(tx.objectStore("base"));
        tx.oncomplete = () => { resolve(req.result); open.result.close(); };
        tx.onerror = tx.onabort = () => { resolve(null); open.result.close(); };
      };
    } catch (e) { resolve(null); }
  });
}
function use(data, at) {
  all = data; allAt = at; data.forEach(register);
  const dl = $("#fArchList"); dl.textContent = "";
  Array.from(new Set(data.map((x) => x.ar).filter(Boolean))).sort().forEach((a) => { const o = el("option"); o.value = a; dl.appendChild(o); });
}
async function download() {
  const res = await Promise.all([api({ misc: "yes" }), api({ misc: "yes", format: "genesys" })]);
  const points = new Map(res[1].data.map((c) => { const m = (c.misc_info && c.misc_info[0]) || {}; return [c.id, c.genesys_points ?? m.genesys_points]; }));
  const data = res[0].data.filter((c) => !/Token|Skill/i.test(c.type)).map((c) => { const x = pack(c); x.g = points.get(c.id); return x; });
  if (!data.length) throw new Error("La base de cartas vino vacía. Probá de nuevo.");
  return data;
}
function loadBase(force) {
  if (loading) return loading;
  if (!force && all.length && Date.now() - allAt < 864e5) return Promise.resolve();
  loading = (async () => {
    const saved = force ? null : await idb("readonly", (s) => s.get("cartas"));
    if (saved && Date.now() - saved.at < 864e5) return use(saved.data, saved.at);
    if (!all.length) message("Bajando la base de cartas… (tarda un poco, solo la primera vez del día)");
    try {
      const data = await download();
      use(data, Date.now());
      await idb("readwrite", (s) => s.put({ at: allAt, data: data }, "cartas"));
    } catch (e) {
      const old = saved || await idb("readonly", (s) => s.get("cartas"));
      if (!old) throw e;
      use(old.data, old.at); say("No se pudo actualizar la base; se usa la que ya tenías.", "err");
    }
  })().finally(() => { loading = null; });
  return loading;
}

/* ---------- reglas de cada formato ---------- */
function rule(fmt) {
  fmt = fmt || deck.format;
  if (fmt === "tcg" || fmt === "ocg") return { mode: "official", min: 40, list: fmt };
  if (fmt === "genesys") return { mode: "genesys", min: 40, cap: 100 };
  const own = lists.find((l) => l.id === fmt);
  if (own) return Object.assign({ min: 40, cap: 100 }, own.rules, { own: true });
  if (fmt === "trinity") return { mode: "trinity", min: 30, cards: {} };
  return { mode: "limits", min: 40, cards: {} };
}
/* ---------- pool de cartas de una lista (fecha de salida y/o sets) ---------- */
const setCards = new Map();   // nombre del set -> Set con los nombres (normalizados) de sus cartas
async function loadSet(name) {
  if (setCards.has(name)) return setCards.get(name);
  const key = "set:" + name, saved = await idb("readonly", (s) => s.get(key));
  if (saved && Date.now() - saved.at < 6048e5) { setCards.set(name, new Set(saved.names)); return setCards.get(name); }
  const res = await api({ cardset: name });
  const names = res.data.map((c) => H.norm(c.name));
  setCards.set(name, new Set(names));
  await idb("readwrite", (s) => s.put({ at: Date.now(), names: names }, key));
  return setCards.get(name);
}
/* Baja, de a uno, los sets que usan las listas (la primera vez; despues quedan guardados). */
async function loadPool(pool) { for (const s of (pool && pool.sets) || []) { try { await loadSet(s); } catch (e) { say("No se pudo bajar el set " + s + ".", "err"); } } }
async function loadPools() { for (const l of lists) await loadPool(l.rules && l.rules.pool); }
function okPool(name, date, odate, pool) {
  if (!pool) return true;
  if (pool.date) { const d = pool.region === "ocg" ? odate : date; if (!d || d > pool.date) return false; }
  const sets = pool.sets || [];
  if (sets.length && sets.every((s) => setCards.has(s))) { const n = H.norm(name); if (!sets.some((s) => setCards.get(s).has(n))) return false; }
  return true;
}
function inPool(id, pool) { const c = cards.get(id); return !c || okPool(c.name, c.date, c.odate, pool); }
const nameOf = (id) => (cards.has(id) ? cards.get(id).name : "Carta " + id);
/* Cuantas copias como maximo, segun la lista. En trinity la marca puede ser 0, "s" (semi), "c" (co) o "u" (unbound). */
function limitOf(id, r) {
  const c = cards.get(id);
  if (!c) return 3;
  if (r.pool && !inPool(id, r.pool)) return 0;
  if (r.mode === "official") {
    const s = String(c.ban["ban_" + r.list] || "").toLowerCase();
    if (/forbidden|banned/.test(s)) return 0;
    if (s.startsWith("semi")) return 2;
    return s.startsWith("limited") ? 1 : 3;
  }
  if (r.mode === "genesys") return c.noGenesys ? 0 : 3;
  const v = (r.cards || {})[H.norm(c.name)];
  if (r.mode === "trinity") return v === 0 ? 0 : v === "s" || v === "c" ? 1 : 3;
  if (r.mode === "points") { const m = (r.max || {})[H.norm(c.name)]; return m === undefined ? 3 : m; }
  return v === undefined ? 3 : v;
}
function pointsOf(id, r) {
  if (r.mode === "genesys") {
    const name = H.norm(nameOf(id));
    // La lista pegada por ustedes manda sobre la base.
    if (points) return points.rules.cards[name] || 0;
    return pts.get(id) || recent.get(name) || 0;
  }
  if (r.mode === "points") {
    const own = (r.cards || {})[H.norm(nameOf(id))], c = cards.get(id);
    if (own !== undefined) return own;
    // Los Link y los Pendulum sin puntos propios usan el valor por defecto de la lista.
    if (c && /Link/i.test(c.type)) return r.defLink || 0;
    if (c && /Pendulum/i.test(c.type)) return r.defPend || 0;
    return 0;
  }
  return 0;
}
function check(d, fmt) {
  d = d || deck;
  const r = rule(fmt), out = [], all = [].concat(d.main, d.extra, d.side), count = new Map();
  if (d.main.length < r.min) out.push("Faltan cartas en el Main: " + d.main.length + " de " + r.min + ".");
  if (d.main.length > 60) out.push("El Main tiene más de 60 cartas.");
  if (d.extra.length > 15) out.push("El Extra tiene más de 15 cartas.");
  if (d.side.length > 15) out.push("El Side tiene más de 15 cartas.");
  all.forEach((id) => { const k = nameOf(id); const e = count.get(k) || { n: 0, id: id }; e.n++; count.set(k, e); });
  count.forEach((e, name) => {
    const max = limitOf(e.id, r);
    if (e.n > max) out.push(max === 0 ? name + (r.pool && !inPool(e.id, r.pool) ? " no está en el pool de cartas de esta lista." : " está prohibida.") : name + ": máximo " + max + ".");
  });
  let points = 0, info = "";
  if (r.mode === "genesys" || r.mode === "points") {
    all.forEach((id) => { points += pointsOf(id, r); });
    info = points + " / " + r.cap + " puntos";
    if (points > r.cap) out.push("Te pasaste de puntos: " + info + ".");
  }
  if (r.mode === "trinity") {
    const bonus = Math.max(0, Math.floor((d.main.length - 30) / 5));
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
  if (c.arch) parts.push("Arquetipo " + c.arch);
  if (c.atk !== undefined) parts.push("ATK " + (c.atk < 0 ? "?" : c.atk));
  if (c.def !== undefined && !c.link) parts.push("DEF " + (c.def < 0 ? "?" : c.def));
  return parts.join(" · ");
}
function statusLine(id, own) {
  const r = own || rule(), max = limitOf(id, r);
  if (max === 0) return r.pool && !inPool(id, r.pool) ? "Fuera del pool de cartas de esta lista" : "Prohibida en este formato";
  const out = [];
  if (r.mode === "genesys" || r.mode === "points") out.push(pointsOf(id, r) + " puntos");
  if (max < 3) out.push("Máximo " + max);
  return out.join(" · ");
}
function showTip(id, node, own) {
  const c = cards.get(id);
  if (!c) return;
  if (!tip) { tip = el("div", "tip"); tip.setAttribute("role", "tooltip"); document.body.appendChild(tip); }
  tip.textContent = "";
  const pic = node.querySelector("img");
  if (pic) { const img = el("img"); img.src = pic.src; img.alt = ""; tip.appendChild(img); }
  const body = el("div", "tip-body");
  const head = el("div", "tip-head"); head.appendChild(el("b", null, c.name)); head.appendChild(el("span", null, c.type)); body.appendChild(head);
  if (statsLine(c)) body.appendChild(el("div", "tip-stats", statsLine(c)));
  if (statusLine(id, own)) body.appendChild(el("div", "tip-ban", statusLine(id, own)));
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
/* ---------- busqueda y filtros ---------- */
const SUBTYPES = {
  monster: ["Effect", "Normal", "Tuner", "Flip", "Ritual", "Fusion", "Synchro", "XYZ", "Link", "Pendulum", "Spirit", "Union", "Gemini", "Toon"],
  spell: ["Normal", "Quick-Play", "Continuous", "Equip", "Field", "Ritual"],
  trap: ["Normal", "Continuous", "Counter"]
};
const RACES = ["Aqua", "Beast", "Beast-Warrior", "Creator-God", "Cyberse", "Dinosaur", "Divine-Beast", "Dragon", "Fairy", "Fiend", "Fish", "Illusion", "Insect", "Machine",
  "Plant", "Psychic", "Pyro", "Reptile", "Rock", "Sea Serpent", "Spellcaster", "Thunder", "Warrior", "Winged Beast", "Wyrm", "Zombie"];
const kindOf = (t) => (/Spell/i.test(t) ? "spell" : /Trap/i.test(t) ? "trap" : "monster");
const val = (id) => H.clean($("#" + id).value);
function message(text) { const g = $("#bResults"); g.textContent = ""; g.appendChild(el("p", "note", text)); $("#bPage").textContent = ""; $("#bPages").textContent = ""; }

function subtypeOptions() {
  const sel = $("#fSub"), kind = $("#fKind").value, was = sel.value;
  sel.textContent = "";
  const add = (v, label) => { const o = el("option", null, label); o.value = v; sel.appendChild(o); };
  add("", "Todos");
  (kind ? [kind] : ["monster", "spell", "trap"]).forEach((k) => SUBTYPES[k].forEach((n) => add(k + ":" + n, (kind ? "" : { monster: "Monstruo · ", spell: "Mágica · ", trap: "Trampa · " }[k]) + n)));
  sel.value = was; if (sel.selectedIndex < 0) sel.value = "";
}
/* Cuantos mazos del grupo usan cada carta. */
function groupUse() {
  const use = new Map();
  decks.forEach((d) => new Set([].concat(d.cards.main, d.cards.extra, d.cards.side).map(nameOf)).forEach((n) => use.set(n, (use.get(n) || 0) + 1)));
  return use;
}
function filtered() {
  const r = rule(), ocg = deck.format === "ocg", today = new Date().toISOString().slice(0, 10);
  const name = H.norm(val("bSearch")), text = val("fText").toLowerCase(), arch = val("fArch").toLowerCase();
  const kind = $("#fKind").value, sub = $("#fSub").value.split(":"), race = $("#fRace").value, attr = $("#fAttr").value, level = $("#fLevel").value;
  const range = (id) => (val(id) === "" || isNaN(val(id)) ? null : Number(val(id)));
  const atkMin = range("fAtkMin"), atkMax = range("fAtkMax"), defMin = range("fDefMin"), defMax = range("fDefMax"), status = $("#fStatus").value;
  const out = all.filter((x) => {
    const date = ocg ? x.od : x.td;
    if (!date || date > today) return false;                           // todavia no salio en esa region
    if (r.mode === "genesys" && /Link|Pendulum/i.test(x.t)) return false;
    if (name && !H.norm(x.n).includes(name)) return false;
    if (text && !x.d.toLowerCase().includes(text)) return false;
    if (arch && !x.ar.toLowerCase().includes(arch)) return false;
    const k = kindOf(x.t);
    if (kind && k !== kind) return false;
    if (sub[1]) {
      if (k !== sub[0]) return false;
      if (k === "monster" ? !new RegExp("\\b" + sub[1] + "\\b", "i").test(x.t) : x.r !== sub[1]) return false;
    }
    if (race && !(k === "monster" && x.r === race)) return false;
    if (attr && x.a !== attr) return false;
    if (level !== "" && !(k === "monster" && (x.l === Number(level) || x.k === Number(level)))) return false;
    if ((atkMin !== null || atkMax !== null) && !(k === "monster" && x.atk >= (atkMin ?? -1) && x.atk <= (atkMax ?? 1e9))) return false;
    if ((defMin !== null || defMax !== null) && !(k === "monster" && x.def >= (defMin ?? -1) && x.def <= (defMax ?? 1e9))) return false;
    if (status === "limited" && limitOf(x.i[0], r) === 3) return false;
    if (status === "points" && !pointsOf(x.i[0], r)) return false;
    if (status === "free" && (limitOf(x.i[0], r) < 3 || pointsOf(x.i[0], r))) return false;
    return true;
  });
  const sort = $("#bSort").value, use = sort === "group" ? groupUse() : null;
  const by = {
    popular: (a, b) => b.vw - a.vw || b.v - a.v, views: (a, b) => b.v - a.v, name: (a, b) => a.n.localeCompare(b.n),
    new: (a, b) => (b.td || "").localeCompare(a.td || ""), atk: (a, b) => (b.atk ?? -2) - (a.atk ?? -2), def: (a, b) => (b.def ?? -2) - (a.def ?? -2),
    level: (a, b) => (b.l || b.k || 0) - (a.l || a.k || 0), points: (a, b) => pointsOf(b.i[0], r) - pointsOf(a.i[0], r),
    group: (a, b) => (use.get(b.n) || 0) - (use.get(a.n) || 0) || b.vw - a.vw
  }[sort];
  return out.sort((a, b) => sortDir * by(a, b) || a.n.localeCompare(b.n));
}
function search() {
  if (!all.length) return;
  const found = filtered(), pages = Math.max(1, Math.ceil(found.length / PAGE));
  page = Math.min(Math.max(0, page), pages - 1);
  hideTip();
  const grid = $("#bResults"), r = rule(); grid.textContent = ""; grid.scrollTop = 0;
  found.slice(page * PAGE, (page + 1) * PAGE).forEach((x) => grid.appendChild(cardNode(x.i[0], () => add(x.i[0]), badgeFor(x.i[0], r))));
  if (!found.length) grid.appendChild(el("p", "note", "No hay cartas con esos filtros."));
  pager(pages);
  $("#bPage").textContent = found.length.toLocaleString("es-UY") + " cartas";
  const active = ["fText", "fArch", "fKind", "fSub", "fRace", "fAttr", "fLevel", "fAtkMin", "fAtkMax", "fDefMin", "fDefMax", "fStatus"].filter((id) => val(id) !== "").length;
  $("#fCount").textContent = active ? "(" + active + ")" : "";
  fit();
}
function pager(pages) {
  const box = $("#bPages"); box.textContent = "";
  const add = (label, to, name, current) => {
    const b = el("button", current ? "on" : "", label); b.type = "button";
    if (name) b.setAttribute("aria-label", name);
    if (current) b.setAttribute("aria-current", "page");
    b.disabled = to < 0 || to >= pages || (name && to === page);
    b.addEventListener("click", () => { page = to; search(); });
    box.appendChild(b);
  };
  add("«", 0, "Primera página"); add("‹", page - 1, "Página anterior");
  const from = Math.max(0, Math.min(page - 2, pages - 5));
  for (let i = from; i < Math.min(pages, from + 5); i++) add(String(i + 1), i, null, i === page);
  add("›", page + 1, "Página siguiente"); add("»", pages - 1, "Última página");
}
/* De donde salen los puntos de Genesys. */
function pointsNote() {
  const on = deck.format === "genesys";
  $("#bPoints").hidden = !on;
  if (!on) return;
  const day = (t) => new Date(t).toLocaleDateString("es-UY", { day: "numeric", month: "short", year: "numeric" });
  $("#bPointsText").textContent = points ? "Puntos: lista pegada el " + day(points.rules.date) + (H.profileName(points.owner) ? " por " + H.profileName(points.owner) : "") + "."
    : allAt ? "Puntos: base YGOPRODeck del " + day(allAt) + ". Puede ir atrasada respecto de la lista oficial." : "";
  $("#pReset").hidden = !(points && points.owner === H.me().id);
}
function parsePoints(text) {
  const map = {};
  text.split("\n").forEach((line) => {
    const m = line.trim().match(/^(.+?)(?:\t+|\s*[=:|]\s*|\s+)(\d{1,3})$/);
    if (m) map[H.norm(m[1].replace(/^\|/, "").trim())] = Number(m[2]);
  });
  return map;
}
async function savePoints() {
  const map = parsePoints($("#pText").value), n = Object.keys(map).length, msg = $("#pStatus");
  msg.className = "status err";
  if (n < 100) { msg.textContent = "Encontré solo " + n + " cartas. Copiá la tabla completa (nombre y puntos en cada línea)."; return; }
  const row = { name: "Genesys: puntos oficiales", rules: { mode: "genesys-data", date: new Date().toISOString(), cards: map } };
  const mine = points && points.owner === H.me().id;
  const r = await (mine ? sb.from("banlists").update(row).eq("id", points.id) : sb.from("banlists").insert(row));
  if (r.error) { msg.textContent = "No se pudo guardar: " + r.error.message; return; }
  msg.textContent = "Lista guardada: " + n + " cartas. La ven todos."; msg.className = "status ok";
  $("#pText").value = "";
  await refresh(); changed(); search();
}

function removeOne(zone, id) {
  const i = deck[zone].lastIndexOf(id); if (i < 0) return;
  deck[zone].splice(i, 1); say(""); changed();
}
function stack(zone, id, n, r) {
  const box = el("div", "stack");
  const card = cardNode(id, () => removeOne(zone, id), badgeFor(id, r));
  if (n > 1) card.appendChild(el("em", "times", n + "x"));
  box.appendChild(card);
  const tools = el("div", "pm");
  const minus = el("button", null, "−"), plus = el("button", null, "+");
  minus.type = plus.type = "button";
  minus.setAttribute("aria-label", "Quitar una copia de " + nameOf(id));
  plus.setAttribute("aria-label", "Agregar una copia de " + nameOf(id));
  const copies = [].concat(deck.main, deck.extra, deck.side).filter((x) => nameOf(x) === nameOf(id)).length;
  plus.disabled = copies >= limitOf(id, r);
  minus.addEventListener("click", () => removeOne(zone, id));
  plus.addEventListener("click", () => add(id, zone));
  tools.appendChild(minus); tools.appendChild(plus); box.appendChild(tools);
  return box;
}
const size = () => { try { return localStorage.getItem("gc-tam") || "0"; } catch (e) { return "0"; } };
/* Achica las cartas lo necesario para que todo el mazo entre en la pantalla. */
function fit() {
  const mat = $("#bDeck"), results = $("#bResults");
  if (!mat.offsetParent) return;
  if (!window.matchMedia("(min-width: 900px)").matches) { mat.style.removeProperty("--cw"); mat.style.minHeight = ""; results.style.height = ""; return; }
  const top = (node) => node.getBoundingClientRect().top + window.scrollY;
// Se mide desde la posicion de la pagina (sin scroll), asi todo entra al abrir el builder.
  const room = Math.max(300, window.innerHeight - (mat.getBoundingClientRect().top + window.scrollY) - 8), width = mat.clientWidth - 16;
  const zones = Array.from(mat.querySelectorAll(".zone")).map((z) => z.children.length);
  let w = 120;
  for (; w > 36; w--) {
    const cols = Math.floor((width + 4) / (w + 4));
    const height = zones.reduce((sum, n) => sum + 20 + (n ? Math.ceil(n / cols) * (w * 86 / 59 + 21) : 12), 10);
    if (height <= room) break;
  }
  const want = Number(size());
  if (want) w = Math.max(w, want);                  // el tamaño elegido nunca es menor que el automatico
  mat.style.setProperty("--cw", w + "px");
  mat.style.minHeight = Number(size()) ? "" : room + "px";
  results.style.height = Math.max(220, window.innerHeight - top(results) - 76) + "px";
}

function draw() {
  hideTip();
  pointsNote();
  const r = rule(), box = $("#bDeck"); box.textContent = "";
  [["main", "Main"], ["extra", "Extra"], ["side", "Side"]].forEach((z) => {
    box.appendChild(el("h3", "dk-sec", z[1] + " · " + deck[z[0]].length));
    const grid = el("div", "dk-cards zone " + z[0]);
    // Las copias de una misma carta van en una sola pila.
    const stacks = new Map(); deck[z[0]].forEach((id) => stacks.set(id, (stacks.get(id) || 0) + 1));
    stacks.forEach((n, id) => grid.appendChild(stack(z[0], id, n, r)));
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
  $("#bDeckCount").textContent = H.me() ? "Mazos tuyos: " + decks.filter((d) => d.owner === H.me().id).length : "";
  document.querySelectorAll("#bFormats button").forEach((b) => b.classList.toggle("on", b.dataset.f === deck.format));
  fit();
}
function changed() {
  try { localStorage.setItem(DRAFT, JSON.stringify(deck)); } catch (e) {}
  draw();
}
function add(id, where) {
  const c = cards.get(id);
  const zone = where ? where : target === "side" ? "side" : c && c.extra ? "extra" : "main";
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
  decks = res[0].data || [];
  const rows = res[1].data || [];
  lists = rows.filter((l) => l.rules.mode !== "genesys-data");
  points = rows.filter((l) => l.rules.mode === "genesys-data").sort((a, b) => (a.rules.date < b.rules.date ? 1 : -1))[0] || null;
  fillSelects();
  await loadPools();
  fillSelects();
}
async function show() {
  draw();
  try { await loadBase(); await complete(); } catch (e) { say(e.message, "err"); if (!all.length) message("No se pudo bajar la base de cartas. Tocá Actualizar cartas para probar de nuevo."); }
  draw(); search();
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
  fillSelects(); changed(); await show();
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
  await loadBase();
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
/* Un archivo con puntos (codigo copias puntos) no es una lista de limitadas: se pasa a la seccion Banlist. */
const hasPoints = (text) => /^\$points_limit/m.test(text) || /^\d+\s+\d+\s+\d+\s*(#|--|$)/m.test(text);
async function importLflist(file) {
  const found = [], text = await file.text();
  if (hasPoints(text) && H.importBanlist) { $("#listDlg").close(); H.importBanlist(text, file.name); return; }
  for (const line of text.split(/\r?\n/)) {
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
  await refresh(); changed(); await show();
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
  Object.keys(RECENT).forEach((n) => recent.set(H.norm(n), RECENT[n]));
  try { const d = JSON.parse(localStorage.getItem(DRAFT)); if (d && d.main) deck = Object.assign(empty(), d); } catch (e) {}
  $("#bName").value = deck.name;
  const opts = (id, list) => list.forEach(([v, label]) => { const o = el("option", null, label); o.value = v; $("#" + id).appendChild(o); });
  opts("fRace", [["", "Todos"]].concat(RACES.map((x) => [x, x])));
  opts("fAttr", [["", "Todos"]].concat(["DARK", "LIGHT", "EARTH", "WATER", "FIRE", "WIND", "DIVINE"].map((x) => [x, x])));
  opts("fLevel", [["", "Todos"]].concat(Array.from({ length: 14 }, (x, i) => [String(i), String(i)])));
  subtypeOptions();
  let wait = null;
  const again = () => { page = 0; search(); };
  const later = () => { clearTimeout(wait); wait = setTimeout(again, 250); };
  ["bSearch", "fText", "fArch", "fAtkMin", "fAtkMax", "fDefMin", "fDefMax"].forEach((id) => $("#" + id).addEventListener("input", later));
  ["fSub", "fRace", "fAttr", "fLevel", "fStatus", "bSort"].forEach((id) => $("#" + id).addEventListener("change", again));
  $("#fKind").addEventListener("change", () => { subtypeOptions(); again(); });
  $("#fClear").addEventListener("click", () => { ["fText", "fArch", "fKind", "fSub", "fRace", "fAttr", "fLevel", "fAtkMin", "fAtkMax", "fDefMin", "fDefMax", "fStatus", "bSearch"].forEach((id) => { $("#" + id).value = ""; }); subtypeOptions(); again(); });
  $("#bDir").addEventListener("click", () => { sortDir = -sortDir; $("#bDir").textContent = sortDir === 1 ? "↓" : "↑"; again(); });
  document.querySelectorAll("#bFormats button").forEach((b) => b.addEventListener("click", () => { $("#bFormat").value = b.dataset.f; $("#bFormat").dispatchEvent(new Event("change")); }));
  ["build", "hand"].forEach((t) => $("#bTab-" + t).addEventListener("click", () => {
    ["build", "hand"].forEach((x) => { $("#bTab-" + x).classList.toggle("on", x === t); $("#bPane-" + x).hidden = x !== t; });
    hideTip(); if (t === "hand" && !hand.length) drawHand(5);
    fit();
  }));
  $("#bSortDeck").addEventListener("click", () => {
    const order = (id) => (cards.has(id) ? { monster: 1, spell: 2, trap: 3 }[kindOf(cards.get(id).type)] : 4);
    ["main", "extra", "side"].forEach((z) => deck[z].sort((a, b) => order(a) - order(b) || nameOf(a).localeCompare(nameOf(b))));
    changed();
  });
  $("#bRefresh").addEventListener("click", async () => {
    message("Bajando la base de cartas…");
    try { await loadBase(true); say("Base de cartas actualizada.", "ok"); } catch (e) { say(e.message, "err"); }
    changed(); search();
  });
  $("#pSave").addEventListener("click", savePoints);
  $("#bSize").value = size();
  $("#bSize").addEventListener("change", (e) => { try { localStorage.setItem("gc-tam", e.target.value); } catch (x) {} fit(); });
  window.addEventListener("resize", fit);
  document.querySelectorAll(".dbfilters, #bPoints details").forEach((d) => d.addEventListener("toggle", fit));
  $("#bImportToggle").addEventListener("click", () => { $("#bImportBox").open = !$("#bImportBox").open; });
  $("#bImportBox").addEventListener("toggle", fit);
  $("#pReset").addEventListener("click", async () => {
    const r = await sb.from("banlists").delete().eq("id", points.id);
    if (r.error) return say("No se pudo quitar la lista: " + r.error.message, "err");
    await refresh(); changed(); search();
  });
  ["main", "side"].forEach((t) => $("#bTo-" + t).addEventListener("click", () => {
    target = t; $("#bTo-main").classList.toggle("on", t === "main"); $("#bTo-side").classList.toggle("on", t === "side");
  }));
  $("#bFormat").addEventListener("change", async (e) => { deck.format = e.target.value; page = 0; fillSelects(); changed(); await show(); });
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
  $("#bEditList").addEventListener("click", () => {
    const l = lists.find((x) => x.id === deck.format);
    if (l && l.rules.mode === "points" && H.openBanlist) H.openBanlist(l.id); else openList(l);
  });
  $("#lMode").addEventListener("change", () => { if ($("#lMode").value === "trinity") $("#lMin").value = 30; listFields(); });
  $("#lClose").addEventListener("click", () => $("#listDlg").close());
  $("#lForm").addEventListener("submit", saveList);
  $("#lFile").addEventListener("change", (e) => { if (e.target.files[0]) importLflist(e.target.files[0]).catch((x) => { $("#lStatus").textContent = x.message; }); });
  $("#lDelete").addEventListener("click", async () => {
    if ($("#lDelete").textContent !== "¿Seguro? Tocá de nuevo") { $("#lDelete").textContent = "¿Seguro? Tocá de nuevo"; setTimeout(() => { $("#lDelete").textContent = "Borrar lista"; }, 4000); return; }
    const r = await sb.from("banlists").delete().eq("id", editing.id);
    if (r.error) { $("#lStatus").textContent = r.error.message; return; }
    $("#listDlg").close(); deck.format = "tcg"; await refresh(); changed(); await show();
  });
  window.addEventListener("scroll", hideTip, { passive: true });
  document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", hideTip));
  $("#bHandNew").addEventListener("click", () => drawHand(5));
  $("#bHandOne").addEventListener("click", () => drawHand(0));

  return {
    async open() {
      await refresh();
      await show();
    },
    async edit(d) {
      await refresh();
      await load(d);
      say(d.owner === H.me().id ? "Editando tu mazo." : "Es una copia: al guardar queda como tuyo.", "ok");
    },
    /* Lo que usa la seccion Banlist: la base de cartas y los puntos oficiales. */
    lab: {
      ready: () => loadBase(),
      find(q, n) {
        const k = H.norm(q); if (!k) return [];
        const hit = all.filter((x) => H.norm(x.n).includes(k));
        hit.sort((a, b) => (H.norm(b.n).startsWith(k) ? 1 : 0) - (H.norm(a.n).startsWith(k) ? 1 : 0) || a.n.length - b.n.length);
        return hit.slice(0, n || 10).map((x) => ({ name: x.n, type: x.t, id: x.i[0] }));
      },
      info(name) {
        if (infoFor !== all) { infoMap = new Map(all.map((y) => [H.norm(y.n), y])); infoFor = all; }
        const x = infoMap.get(H.norm(name)); return x ? { name: x.n, type: x.t, ids: x.i } : null;
      },
      official() {
        const out = new Map(), byNorm = new Map(all.map((x) => [H.norm(x.n), x.n]));
        if (points) Object.keys(points.rules.cards).forEach((n) => out.set(n, { name: byNorm.get(n) || n, pts: points.rules.cards[n] }));
        else {
          all.forEach((x) => { if (x.g !== undefined && x.g !== null && Number(x.g) > 0) out.set(H.norm(x.n), { name: x.n, pts: Number(x.g) }); });
          recent.forEach((p, n) => { if (!out.has(n)) out.set(n, { name: byNorm.get(n) || n, pts: p }); });
        }
        return out;
      },
      async ensure() { if (!refreshedOnce) { await refresh(); refreshedOnce = true; } await loadBase(); },
      async prepare(ids) { await byIds(Array.from(new Set(ids)).filter((id) => !cards.has(id))); },
      /* Sets del juego (para elegir el pool de una lista). */
      async sets() {
        let saved = await idb("readonly", (s) => s.get("sets"));
        if (!saved || Date.now() - saved.at > 6048e5) {
          try {
            const r = await fetch(API.replace("cardinfo.php", "cardsets.php"));
            if (!r.ok) throw new Error(r.status);
            saved = { at: Date.now(), data: (await r.json()).map((s) => ({ name: s.set_name, date: s.tcg_date || "", n: s.num_of_cards || 0 })) };
            await idb("readwrite", (s) => s.put(saved, "sets"));
          } catch (e) { if (!saved) throw e; }
        }
        return saved.data;
      },
      /* Cuantas cartas del juego entran en un pool. */
      async poolCount(pool) {
        await loadBase(); await loadPool(pool);
        return all.filter((x) => okPool(x.n, x.td, x.od, pool)).length;
      },
      loadPool: loadPool,
      formats() { return [["tcg", "TCG"], ["ocg", "OCG"], ["genesys", "Genesys"], ["trinity", "Trinity (sin lista)"]].concat(lists.map((l) => [l.id, l.name])); },
      evaluate(d, fmt) { return check(d, fmt); },
      badge(id, fmt) { return badgeFor(id, rule(fmt)); },
      tip(id, node, rules) { showTip(id, node, rules); },
      hideTip: hideTip,
      byId(id) { if (idFor !== all) { idMap = new Map(); all.forEach((x) => x.i.forEach((i) => idMap.set(i, x.n))); idFor = all; } return idMap.get(id) || null; },
      special(kind) { return all.filter((x) => (kind === "link" ? /Link/i : /Pendulum/i).test(x.t)).map((x) => ({ name: x.n, ids: x.i })); },
      async use(id) {
        await refresh();
        deck.format = id; $("#bFormat").value = id; $("#bFormat").dispatchEvent(new Event("change"));
      }
    },
    saved: () => sb.from("saved_decks").select("*").order("name", { ascending: true }).limit(300)
  };
}
