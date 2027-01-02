import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import { initBuilder } from "./builder.js?v=17";
import { initTorneos } from "./torneos.js?v=2";
import { initLogros } from "./logros.js?v=1";
import { initTiers } from "./tiers.js?v=4";
import { initAdmin } from "./admin.js?v=1";
import { initBanlist } from "./banlist.js?v=1";
import { initGoty } from "./goty.js?v=1";

/* ============ CONFIGURACIÓN (lo único que tenés que tocar) ============ */
const SUPABASE_URL = "https://oskbyasvqhqvcktnuboa.supabase.co";        // Supabase > Project Settings > API > Project URL
const SUPABASE_ANON_KEY = "sb_publishable_N71m6zTt77MEU7oq__ifsg_xjTonbMM";   // Supabase > Project Settings > API > anon public key
const DISCORD_WEBHOOK = "";               // Opcional. Dejala vacía ("") para no avisar a Discord.
/* ====================================================================== */

const configured = !SUPABASE_URL.includes("PEGAR") && !SUPABASE_ANON_KEY.includes("PEGAR");
const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const $ = (s) => document.querySelector(s);
function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
const key = (s) => clean(s).toLowerCase();
const pct = (w, n) => (n ? Math.round((w / n) * 100) : 0);
function fmtDate(iso) {
  try { return new Date(iso).toLocaleString("es-UY", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); }
  catch (e) { return ""; }
}
function safeImg(url) { return typeof url === "string" && url.indexOf("https://") === 0 ? url : ""; }

let session = null, me = null;
let profiles = [], duels = [], voided = [], rooms = [], votes = [], uploaded = [];
/* La seccion y el perfil que se estaban mirando se recuerdan en este navegador, para volver ahi al recargar. */
const remember = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
const recall = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
let view = recall("gc-vista") || "general", profileIdent = recall("gc-perfil"), armed = null, armTimer = null, prefilled = false, reopened = false;
if (!document.getElementById("view-" + view)) view = "general";

function banner(msg) {
  if (msg && /row-level security|No tenés permiso/.test(msg)) msg = "No tenés permiso para hacer eso con tu cuenta. Pedile a un admin que te lo habilite.";
  const b = $("#banner"); b.textContent = msg || ""; b.hidden = !msg;
}
function setStatus(msg, kind) { const s = $("#status"); s.textContent = msg || ""; s.className = "status" + (kind ? " " + kind : ""); }
function pageUrl() { return location.href.split("#")[0]; }

/* ---------- estadísticas ---------- */
function compute() {
  const pm = {}; profiles.forEach((p) => { pm[p.id] = p; });
  const people = new Map(), decks = new Map(), formats = new Map(), pairs = new Map(), combos = new Map();
  const idOf = (pl) => (pl.user_id ? "u:" + pl.user_id : "n:" + key(pl.player_name));
  const nameOf = (pl) => (pl.user_id && pm[pl.user_id] ? pm[pl.user_id].name : pl.player_name);
  duels.forEach((d) => {
    const fk = key(d.format);
    if (fk) { const f = formats.get(fk) || { name: clean(d.format), n: 0 }; f.n++; formats.set(fk, f); }
    const sides = { a: [], b: [] };
    (d.duel_players || []).forEach((pl) => {
      const id = idOf(pl);
      if (sides[pl.side]) sides[pl.side].push({ id: id, name: nameOf(pl) });
      const res = d.winner === "draw" ? "d" : d.winner === pl.side ? "w" : "l";
      let p = people.get(id);
      if (!p) { p = { ident: id, name: nameOf(pl), userId: pl.user_id, n: 0, w: 0, l: 0, d: 0, decks: new Map() }; people.set(id, p); }
      p.n++; p[res]++;
      if (pl.timeout && res === "l") p.t = (p.t || 0) + 1;
      const dk = key(pl.deck);
      if (dk) {
        [p.decks, decks].forEach((m) => {
          const e = m.get(dk) || { name: clean(pl.deck), n: 0, w: 0, l: 0, d: 0 };
          e.n++; e[res]++; m.set(dk, e);
        });
      }
    });
    if (d.kind === "tag") {
      ["a", "b"].forEach((side) => {
        if (sides[side].length !== 2) return;
        const two = sides[side].slice().sort((x, y) => (x.id < y.id ? -1 : 1));
        const pk = two[0].id + "|" + two[1].id;
        const e = pairs.get(pk) || { name: two[0].name + " + " + two[1].name, n: 0, w: 0 };
        e.n++;
        if (d.winner === side) e.w++;
        pairs.set(pk, e);
        // Combinacion de mazos: los dos mazos del lado, sin importar quien juega cual.
        const mine = (d.duel_players || []).filter((pl) => pl.side === side).map((pl) => ({ k: key(pl.deck), n: clean(pl.deck) }));
        if (mine.length === 2 && mine[0].k && mine[1].k) {
          mine.sort((x, y) => (x.k < y.k ? -1 : 1));
          const ck = fk + "|" + mine[0].k + "|" + mine[1].k;
          const c = combos.get(ck) || { fk: fk, name: mine[0].n + " + " + mine[1].n, n: 0, w: 0, l: 0, d: 0 };
          c.n++; c[d.winner === "draw" ? "d" : d.winner === side ? "w" : "l"]++;
          combos.set(ck, c);
        }
      });
    }
  });
  return { people: people, decks: decks, formats: formats, pairs: pairs, combos: combos, pm: pm };
}

function table(headers, rows) {
  const wrap = el("div", "scroll-x"), t = el("table"), thead = el("thead"), hr = el("tr");
  headers.forEach((h) => { const th = el("th", null, h); th.scope = "col"; hr.appendChild(th); });
  thead.appendChild(hr); t.appendChild(thead);
  const tb = el("tbody"); rows.forEach((r) => tb.appendChild(r)); t.appendChild(tb); wrap.appendChild(t);
  return wrap;
}
function emptyMsg(title, text) {
  const e = el("div", "empty"); e.appendChild(el("strong", null, title));
  if (text) e.appendChild(el("p", "note", text)); return e;
}
function cell(text, cls) { return el("td", cls || null, String(text)); }

function voteTotals() {
  const m = new Map();
  votes.forEach((v) => {
    const e = m.get(v.deck_key) || { up: 0, down: 0, mine: 0 };
    if (v.value === 1) e.up++; else e.down++;
    if (me && v.user_id === me.id) e.mine = v.value;
    m.set(v.deck_key, e);
  });
  return m;
}

/* ---------- imagenes de los mazos ----------
   Cada imagen se baja UNA vez de YGOPRODeck y se guarda en Supabase (bucket "cartas"),
   porque ellos no permiten enlazar sus imagenes directamente. */
const ART_BUCKET = "cartas";
const art = new Map();               // mazo -> direccion de la imagen ("" = no hay)
const artBusy = new Set();
let artQueue = Promise.resolve();
const artId = (name) => norm(name).replace(/[^a-z0-9]/g, (c) => "-" + c.codePointAt(0).toString(16)) || "mazo";
const artUrl = (id) => sb.storage.from(ART_BUCKET).getPublicUrl(id + ".jpg").data.publicUrl;
const exists = (url) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(true); i.onerror = () => ok(false); i.src = url; });

/* Del nombre del mazo salen varias busquedas: entero primero y despues sus partes
   ("Snake-Eye Fiendsmith" -> "Snake-Eye", "Fiendsmith"). */
function searchTerms(name) {
  const words = clean(name).split(/[\s/+,]+/).filter(Boolean), out = [clean(name)];
  for (let size = words.length - 1; size > 0; size--) {
    for (let i = 0; i + size <= words.length; i++) {
      const term = words.slice(i, i + size).join(" ");
      if (norm(term).length >= 4) out.push(term);
    }
  }
  return out.slice(0, 6);
}
async function findCard(name) {
  for (const term of searchTerms(name)) {
    for (const param of ["archetype", "fname"]) {
      const r = await fetch("https://db.ygoprodeck.com/api/v7/cardinfo.php?" + param + "=" + encodeURIComponent(term));
      if (!r.ok) continue;
      const cards = (await r.json()).data || [];
      // El monstruo con mas ATK que lleve el nombre del mazo suele ser la "cara" del mazo.
      const score = (c) => (/Monster/.test(c.type) ? 20000 : 0) + (norm(c.name).includes(norm(term)) ? 10000 : 0) + (c.atk || 0);
      cards.sort((a, b) => score(b) - score(a));
      if (cards.length) return cards[0].card_images[0].id;
    }
  }
  return 0;
}
/* La imagen la baja la funcion "carta" de Supabase: el navegador no puede hacerlo directo. */
let artWarned = false;
async function fetchArt(id, tipo, file, quiet) {
  const r = await sb.functions.invoke("carta", { body: { id: id, tipo: tipo, archivo: file } });
  if (!r.error) return artUrl(file) + "?v=" + Date.now();
  if (!quiet && !artWarned) { artWarned = true; banner("No se pudo traer una imagen automática. Revisá que la función \"carta\" esté publicada en Supabase."); }
  return "";
}
async function saveArt(id, blob) {
  const r = await sb.storage.from(ART_BUCKET).upload(id + ".jpg", blob, { upsert: true, contentType: blob.type, cacheControl: "3600" });
  if (r.error) throw r.error;
  return artUrl(id) + "?v=" + Date.now();
}
function paintArt(box, d) {
  const name = d.name, url = art.get(artKey(d));
  box.textContent = "";
  if (url) { const i = el("img"); i.src = url; i.alt = "Carta de " + name; box.appendChild(i); }
  else box.textContent = clean(name).slice(0, 2).toUpperCase();
}
function repaint() { renderPie(compute()); if (tiers) tiers.render(); }
function loadArt(d) {
  const name = d.name, id = artKey(d);
  if (art.has(id) || artBusy.has(id)) return;
  artBusy.add(id);
  artQueue = artQueue.then(async () => {
    let url = "";
    try {
      if (await exists(artUrl(id))) url = artUrl(id);
      else if (!d.others) {
        const card = await findCard(name);
        if (card) url = await fetchArt(card, "cards_cropped", id);
      }
    } catch (e) { console.warn("Sin imagen para " + name, e); }
    if (!art.get(id)) art.set(id, url);
    artBusy.delete(id); repaint();
  });
}
/* Recorta al centro y achica la imagen que sube el usuario. */
async function squareJpeg(file) {
  const bmp = await createImageBitmap(file), side = Math.min(bmp.width, bmp.height);
  const c = el("canvas"); c.width = c.height = 400;
  c.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 400, 400);
  return new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.85));
}
/* Grafico circular: cada porcion es un mazo, del tamaño de las veces que se jugo. */
const SVGNS = "http://www.w3.org/2000/svg";
const PIE_COLORS = ["#603cba", "#1f6fb2", "#0f8a72", "#a8481f", "#9c2f6b", "#5c6b1e", "#8a6a12", "#3f4f6b"];
function svg(tag, attrs) { const n = document.createElementNS(SVGNS, tag); Object.keys(attrs || {}).forEach((k) => n.setAttribute(k, attrs[k])); return n; }

/* Forma de una porcion (from y to van de 0 a 1) y el cuadrado que la cubre. */
function slice(from, to) {
  const R = 100, pt = (f) => [100 + R * Math.sin(f * 2 * Math.PI), 100 - R * Math.cos(f * 2 * Math.PI)];
  if (to - from > 0.999) return { d: "M100 0A100 100 0 1 1 99.99 0Z", x: 0, y: 0, side: 200 };
  const p1 = pt(from), p2 = pt(to);
  const pts = [[100, 100], p1, p2].concat([0, 0.25, 0.5, 0.75].filter((f) => f > from && f < to).map(pt));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const side = Math.max(x1 - x0, y1 - y0);
  return { d: "M100 100L" + p1.join(" ") + "A100 100 0 " + (to - from > 0.5 ? 1 : 0) + " 1 " + p2.join(" ") + "Z",
    x: (x0 + x1 - side) / 2, y: (y0 + y1 - side) / 2, side: side };
}
/* "Otros" tiene su propia imagen, aparte de cualquier mazo que se llame igual. */
const artKey = (d) => (d.others ? "grupo-otros" : artId(d.name));

function legendItem(d, color, share, value) {
  const li = el("li");
  const face = el("div", "art"); face.style.background = color;
  paintArt(face, d);
  li.appendChild(face);
  const info = el("div", "info");
  const head = el("b", null, d.name + " ");
  head.appendChild(el("small", null, "(" + value + ")"));
  head.appendChild(el("em", null, " " + share + "%"));
  info.appendChild(head);
  info.appendChild(el("span", null, "Jugado " + d.n + (d.n === 1 ? " vez" : " veces") + " · ganó " + d.w + " · perdió " + d.l));
  const change = el("button", "link", "Cambiar imagen"); change.type = "button";
  change.addEventListener("click", () => openImage(d));
  info.appendChild(change);
  dropTarget(li, d);
  li.appendChild(info);
  return li;
}
/* Un solo grafico: arriba se elige que estadistica y que formato mostrar. */
const STATS = [
  { id: "n", label: "Más usados", unit: "veces jugado" },
  { id: "w", label: "Más ganaron", unit: "victorias" },
  { id: "l", label: "Más perdieron", unit: "derrotas" },
  { id: "p", label: "Mejor % de victorias", unit: "% de victorias" }
];
let pieStat = "n", pieFormat = "";          // "" = todos los formatos

function deckStats(st, fk) {
  if (!fk) return st.decks;
  const out = new Map();
  duels.filter((d) => key(d.format || "sin formato") === fk).forEach((d) => (d.duel_players || []).forEach((pl) => {
    const dk = key(pl.deck);
    if (!dk) return;
    const e = out.get(dk) || { name: st.decks.get(dk).name, n: 0, w: 0, l: 0 };
    e.n++;
    if (d.winner === pl.side) e.w++; else if (d.winner !== "draw") e.l++;
    out.set(dk, e);
  }));
  return out;
}
function renderPie(st) {
  const box = $("#g-decks"); box.textContent = "";
  if (!duels.length) return;
  if (!st.decks.size) { box.appendChild(el("p", "note", "Anotá el mazo en cada duelo y acá se arma el gráfico.")); return; }

  const tabs = el("div", "tabs"); tabs.setAttribute("role", "group"); tabs.setAttribute("aria-label", "Estadística");
  STATS.forEach((x) => {
    const b = el("button", pieStat === x.id ? "on" : "", x.label); b.type = "button";
    b.setAttribute("aria-pressed", pieStat === x.id ? "true" : "false");
    b.addEventListener("click", () => { pieStat = x.id; renderPie(compute()); });
    tabs.appendChild(b);
  });
  box.appendChild(tabs);

  const formats = new Map();
  duels.forEach((d) => formats.set(key(d.format || "sin formato"), clean(d.format) || "Sin formato"));
  if (!formats.has(pieFormat)) pieFormat = "";
  const sel = el("select", "fmt"); sel.setAttribute("aria-label", "Formato");
  [["", "Todos los formatos"]].concat(Array.from(formats)).forEach((f) => { const o = el("option", null, f[1]); o.value = f[0]; sel.appendChild(o); });
  sel.value = pieFormat;
  sel.addEventListener("change", () => { pieFormat = sel.value; renderPie(compute()); });
  box.appendChild(sel);

  const decks = deckStats(st, pieFormat);
  const title = STATS.find((x) => x.id === pieStat).label;
  if (pieStat === "p") box.appendChild(rateList(decks));
  else if (!Array.from(decks.values()).some((d) => d[pieStat] > 0)) box.appendChild(el("p", "note", "Todavía no hay datos para mostrar."));
  else box.appendChild(buildPie(decks, "g", title, pieStat));
}
/* Los porcentajes no se reparten en un circulo: se muestran como ranking con barras. */
function rateList(decks) {
  const list = el("ul", "legend rates");
  Array.from(decks.values()).sort((a, b) => (pct(b.w, b.n) - pct(a.w, a.n)) || (b.n - a.n)).slice(0, 10).forEach((d, i) => {
    const li = legendItem(d, PIE_COLORS[i % PIE_COLORS.length], pct(d.w, d.n), d.w + " de " + d.n);
    const bar = el("div", "rate"), fill = el("div"); fill.style.width = pct(d.w, d.n) + "%"; bar.appendChild(fill);
    li.querySelector(".info").appendChild(bar);
    list.appendChild(li);
    loadArt(d);
  });
  return list;
}
function buildPie(decks, uid, title, stat) {
  const all = Array.from(decks.values()).filter((d) => d[stat] > 0).sort((a, b) => (b[stat] - a[stat]) || (b.n - a.n));
  const top = all.slice(0, 7), rest = all.slice(7);
  if (rest.length) top.push(rest.reduce((o, d) => ({ name: o.name, n: o.n + d.n, w: o.w + d.w, l: o.l + d.l, others: true }), { name: "Otros", n: 0, w: 0, l: 0, others: true }));
  const total = top.reduce((sum, d) => sum + d[stat], 0);

  const chart = svg("svg", { viewBox: "-3 -3 206 206", class: "pie", role: "img", "aria-label": "Mazos: " + title });
  const legend = el("ul", "legend");
  let from = 0;
  top.forEach((d, i) => {
    const to = from + d[stat] / total, sh = slice(from, to), color = PIE_COLORS[i % PIE_COLORS.length];
    from = to;
    const g = svg("g"), tip = svg("title");
    tip.textContent = d.name + ": jugado " + d.n + ", ganó " + d.w + ", perdió " + d.l;
    g.appendChild(tip);
    g.appendChild(svg("path", { d: sh.d, fill: color }));
    const url = art.get(artKey(d));
    if (url) {
      const clip = svg("clipPath", { id: "porcion-" + uid + "-" + i }); clip.appendChild(svg("path", { d: sh.d })); g.appendChild(clip);
      g.appendChild(svg("image", { href: url, x: sh.x, y: sh.y, width: sh.side, height: sh.side, preserveAspectRatio: "xMidYMid slice", "clip-path": "url(#porcion-" + uid + "-" + i + ")" }));
    }
    g.appendChild(svg("path", { d: sh.d, fill: "none", stroke: "#fff", "stroke-width": 1.5, "stroke-linejoin": "round" }));
    chart.appendChild(g);
    legend.appendChild(legendItem(d, color, Math.round((d[stat] / total) * 1000) / 10, d[stat]));
    dropTarget(g, d);
    loadArt(d);
  });
  chart.appendChild(svg("circle", { cx: 100, cy: 100, r: 101, fill: "none", stroke: "#fff", "stroke-width": 3 }));
  const wrap = el("div", "pie-wrap"); wrap.appendChild(legend); wrap.appendChild(chart);
  return wrap;
}

/* ---------- poner imagenes: arrastrar, pegar o elegir ---------- */
let imgDeck = null;
function imgMsg(text, kind) { const m = $("#imgStatus"); m.textContent = text || ""; m.className = "status" + (kind ? " " + kind : ""); }
function openImage(d) {
  imgDeck = d;
  $("#imgForm").reset(); imgMsg("");
  $("#imgTitle").textContent = "Imagen de " + d.name;
  $("#imgDlg").showModal();
}
const NO_IMAGE = "Esa página no deja traer la imagen así. Hacé clic derecho sobre ella, \"Copiar imagen\", y pegala acá con Ctrl+V.";
async function setImage(d, blob) {
  imgMsg("Guardando…");
  try {
    let jpg;
    try { jpg = await squareJpeg(blob); } catch (e) { throw new Error("Eso no es una imagen que pueda abrir."); }
    art.set(artKey(d), await saveArt(artKey(d), jpg));
    repaint(); banner("");
    if ($("#imgDlg").open) $("#imgDlg").close();
  } catch (e) {
    const text = "No se pudo guardar la imagen: " + e.message;
    if ($("#imgDlg").open) imgMsg(text, "err"); else banner(text);
  }
}
/* Algo arrastrado o pegado: un archivo, o la direccion de una imagen de otra pagina. */
async function takeImage(d, data) {
  const file = Array.from(data.files || []).find((f) => f.type.startsWith("image/"));
  if (file) return setImage(d, file);
  const html = data.getData("text/html");
  const tag = html && new DOMParser().parseFromString(html, "text/html").querySelector("img");
  const url = (tag && tag.getAttribute("src")) || data.getData("text/uri-list") || data.getData("text/plain");
  if (!/^(https:\/\/|data:image\/)/.test(url || "")) return;
  try {
    const r = await fetch(url);
    const blob = r.ok ? await r.blob() : null;
    if (!blob || !blob.type.startsWith("image/")) throw new Error("no");
    await setImage(d, blob);
  } catch (e) { if (!$("#imgDlg").open) openImage(d); imgMsg(NO_IMAGE, "err"); }
}
function dropTarget(node, d) {
  node.addEventListener("dragover", (e) => { e.preventDefault(); node.classList.add("over"); });
  node.addEventListener("dragleave", () => node.classList.remove("over"));
  node.addEventListener("drop", (e) => { e.preventDefault(); node.classList.remove("over"); takeImage(d, e.dataTransfer); });
}
/* Soltar fuera de lugar no tiene que abrir la imagen y sacarte de la pagina. */
["dragover", "drop"].forEach((t) => window.addEventListener(t, (e) => { if (e.dataTransfer && e.dataTransfer.types.includes("Files")) e.preventDefault(); }));
document.addEventListener("paste", (e) => {
  if (!$("#imgDlg").open) return;
  e.preventDefault(); takeImage(imgDeck, e.clipboardData);
});
dropTarget($("#imgDrop"), { get others() { return imgDeck.others; }, get name() { return imgDeck.name; } });
$("#imgFile").addEventListener("change", (e) => { if (e.target.files[0]) setImage(imgDeck, e.target.files[0]); });
$("#imgClose").addEventListener("click", () => $("#imgDlg").close());
$("#imgPaste").addEventListener("click", async () => {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith("image/"));
      if (type) return setImage(imgDeck, await item.getType(type));
    }
    imgMsg("No hay ninguna imagen copiada.", "err");
  } catch (e) { imgMsg("El navegador no dejó leer lo copiado. Probá con Ctrl+V o elegí el archivo.", "err"); }
});

/* ---------- vistas ---------- */
function renderGeneral(st) {
  const tiles = $("#g-tiles"); tiles.textContent = "";
  if (!duels.length) {
    tiles.appendChild(emptyMsg("Todavía no hay duelos", "Cuando se guarde el primero aparecen acá las estadísticas."));
    ["#g-formats", "#g-rank", "#g-decks", "#g-pairs", "#g-time", "#g-combos"].forEach((s) => { $(s).textContent = ""; });
    return;
  }
  const t = el("div", "tiles");
  [[duels.length, "Duelos"], [st.people.size, "Jugadores"], [st.decks.size, "Mazos distintos"],
   [duels.filter((d) => d.kind !== "1v1").length, "En equipo"]].forEach((x) => {
    const tile = el("div", "tile"); tile.appendChild(el("b", null, String(x[0]))); tile.appendChild(el("span", null, x[1])); t.appendChild(tile);
  });
  tiles.appendChild(t);

  const fbox = $("#g-formats"); fbox.textContent = "";
  const fm = Array.from(st.formats.values()).sort((a, b) => b.n - a.n);
  if (fm.length) {
    fbox.appendChild(table(["Formato", "Duelos"], fm.slice(0, 6).map((f) => { const tr = el("tr"); tr.appendChild(cell(f.name, "name")); tr.appendChild(cell(f.n)); return tr; })));
  }

  const tbox = $("#g-time"); tbox.textContent = "";
  const slow = Array.from(st.people.values()).filter((p) => p.t).sort((a, b) => b.t - a.t || pct(b.t, b.l) - pct(a.t, a.l));
  if (!slow.length) tbox.appendChild(el("p", "note", "Nadie perdió por tiempo todavía."));
  else tbox.appendChild(table(["Jugador", "Por tiempo", "Derrotas", "% de sus derrotas"], slow.map((p, i) => {
    const tr = el("tr", i === 0 ? "first" : "");
    const c0 = el("td", "name"); c0.appendChild(el("span", "pos", String(i + 1))); c0.appendChild(document.createTextNode(p.name)); tr.appendChild(c0);
    [p.t, p.l, pct(p.t, p.l) + "%"].forEach((v) => tr.appendChild(cell(v)));
    return tr;
  })));

  const rank = $("#g-rank"); rank.textContent = "";
  const players = Array.from(st.people.values()).sort((a, b) => (b.w - a.w) || (pct(b.w, b.n) - pct(a.w, a.n)) || (b.n - a.n));
  rank.appendChild(table(["Jugador", "PJ", "G", "P", "E", "% G"], players.map((p, i) => {
    const tr = el("tr", i === 0 ? "first" : "");
    const c0 = el("td", "name"); c0.appendChild(el("span", "pos", String(i + 1))); c0.appendChild(document.createTextNode(p.name)); tr.appendChild(c0);
    tr.appendChild(cell(p.n)); tr.appendChild(cell(p.w)); tr.appendChild(cell(p.l)); tr.appendChild(cell(p.d)); tr.appendChild(cell(pct(p.w, p.n) + "%"));
    return tr;
  })));

  renderPie(st);

  renderCombos(st);
  const pbox = $("#g-pairs"); pbox.textContent = "";
  const ps = Array.from(st.pairs.values()).sort((a, b) => (b.w - a.w) || (pct(b.w, b.n) - pct(a.w, a.n)) || (b.n - a.n)).slice(0, 8);
  if (!ps.length) pbox.appendChild(el("p", "note", "Todavía no hay duelos Tag."));
  else pbox.appendChild(table(["Pareja", "PJ", "G", "% G"], ps.map((d) => { const tr = el("tr"); tr.appendChild(cell(d.name, "name")); tr.appendChild(cell(d.n)); tr.appendChild(cell(d.w)); tr.appendChild(cell(pct(d.w, d.n) + "%")); return tr; })));
}

/* Que combinaciones de dos mazos ganaron mas en los duelos Tag. */
let comboFmt = "";
function renderCombos(st) {
  const box = $("#g-combos"); box.textContent = "";
  if (!st.combos.size) { box.appendChild(el("p", "note", "Todavía no hay duelos Tag con los dos mazos de cada lado anotados.")); return; }
  const fm = Array.from(st.formats.entries()).filter(([k]) => Array.from(st.combos.values()).some((c) => c.fk === k));
  if (fm.length > 1 || comboFmt) {
    const sel = el("select"); sel.setAttribute("aria-label", "Formato");
    [["", "Todos los formatos"]].concat(fm.map(([k, f]) => [k, f.name])).forEach(([v, t]) => { const o = el("option", null, t); o.value = v; sel.appendChild(o); });
    sel.value = comboFmt; sel.addEventListener("change", () => { comboFmt = sel.value; renderCombos(st); });
    box.appendChild(sel);
  }
  const all = new Map();
  st.combos.forEach((c, k) => {
    if (comboFmt && c.fk !== comboFmt) return;
    const id = k.slice(k.indexOf("|") + 1), e = all.get(id) || { name: c.name, n: 0, w: 0, l: 0, d: 0 };
    e.n += c.n; e.w += c.w; e.l += c.l; e.d += c.d; all.set(id, e);
  });
  const rows = Array.from(all.values()).sort((a, b) => (b.w - a.w) || (pct(b.w, b.n) - pct(a.w, a.n)) || (b.n - a.n)).slice(0, 12);
  if (!rows.length) { box.appendChild(el("p", "note", "No hay combinaciones en este formato.")); return; }
  box.appendChild(table(["Combinación de mazos", "PJ", "G", "P", "% G"], rows.map((d) => {
    const tr = el("tr"); tr.appendChild(cell(d.name, "name")); tr.appendChild(cell(d.n)); tr.appendChild(cell(d.w)); tr.appendChild(cell(d.l)); tr.appendChild(cell(pct(d.w, d.n) + "%")); return tr;
  })));
}

function sideLabel(d, side) {
  return (d.duel_players || []).filter((p) => p.side === side).map((p) => {
    const name = p.user_id && profileName(p.user_id) ? profileName(p.user_id) : p.player_name;
    return p.deck ? name + " (" + p.deck + ")" : name;
  }).join(" + ");
}
function sideNames(d, side) {
  return (d.duel_players || []).filter((p) => p.side === side).map((p) => (p.user_id && profileName(p.user_id)) || p.player_name).join(" + ");
}
function profileName(id) { const p = profiles.find((x) => x.id === id); return p ? p.name : ""; }

/* Foto en circulo; sin foto (o invitado) va la inicial. */
function faceOf(userId, name) {
  const face = el("span", "face", (Array.from(name || "?")[0] || "?").toUpperCase());
  const prof = userId ? profiles.find((x) => x.id === userId) : null;
  const url = safeImg(prof && prof.avatar_url);
  if (url) { const img = el("img"); img.src = url; img.alt = ""; img.onerror = () => img.remove(); face.appendChild(img); }
  return face;
}
/* Un lado del duelo: VICTORY / DEFEAT y sus jugadores. Los registrados llevan foto; los invitados solo el nombre. */
function sideCard(d, side) {
  const result = d.winner === "void" ? "void" : d.winner === "draw" ? "draw" : d.winner === side ? "win" : "loss";
  const box = el("div", "side " + result);
  box.appendChild(el("strong", "result", { win: "Victory", loss: "Defeat", draw: "Draw", void: "Inválida" }[result]));
  (d.duel_players || []).filter((p) => p.side === side).forEach((p) => {
    const prof = p.user_id ? profiles.find((x) => x.id === p.user_id) : null;
    const name = (prof && prof.name) || p.player_name;
    const row = el("div", "player");
    if (p.user_id) {
      row.appendChild(faceOf(p.user_id, name));
    }
    const who = el("div", "who");
    who.appendChild(el("b", null, name));
    if (p.deck) who.appendChild(el("span", null, p.deck));
    if (p.timeout) who.appendChild(el("span", "timeout", "⏱ Sin tiempo"));
    row.appendChild(who);
    box.appendChild(row);
  });
  return box;
}
function duelItem(d) {
  const li = el("li");
  const vs = el("div", "match");
  vs.appendChild(sideCard(d, "a"));
  vs.appendChild(el("span", "versus", "VS"));
  vs.appendChild(sideCard(d, "b"));
  li.appendChild(vs);
  if (d.winner === "void") li.appendChild(el("div", "voidnote", "Se crasheó Omega: la partida no cuenta."));
  const meta = el("div", "meta");
  if (KINDS[d.kind] && d.kind !== "1v1") meta.appendChild(el("span", "tag", KINDS[d.kind].tag));
  if (d.tournament_id && torneos.name(d.tournament_id)) meta.appendChild(el("span", "tag", "Torneo: " + torneos.name(d.tournament_id)));
  if (d.format) meta.appendChild(el("span", null, d.format));
  if (d.platform) meta.appendChild(el("span", null, d.platform));
  meta.appendChild(el("span", null, fmtDate(d.created_at)));
  if (d.finished_at) meta.appendChild(el("span", null, "Duró " + elapsed(d.created_at, d.finished_at)));
  const by = profileName(d.created_by); if (by) meta.appendChild(el("span", null, "Anotó " + by));
  if (d.edited_at) meta.appendChild(el("span", null, "Editado" + (profileName(d.edited_by) ? " por " + profileName(d.edited_by) : "")));
  li.appendChild(meta);
  if (d.note) li.appendChild(el("div", "meta", d.note));

  const confs = d.confirmations || [];
  const mine = me && confs.some((c) => c.user_id === me.id);
  const tools = el("div", "tools");
  const names = confs.map((c) => profileName(c.user_id)).filter(Boolean);
  tools.appendChild(el("span", "meta", names.length ? "Lo vieron: " + names.join(", ") : "Nadie lo confirmó todavía"));
  const cb = el("button", "small" + (mine ? " on" : ""), mine ? "Quitar mi confirmación" : "Confirmar (lo vi)"); cb.type = "button";
  cb.addEventListener("click", () => toggleConfirm(d.id, mine, cb));
  tools.appendChild(cb);
  if (me && can("duels") && (d.created_by === me.id || (d.duel_players || []).some((p) => p.user_id === me.id))) {
    const ed = el("button", "small", "✎ Editar"); ed.type = "button";
    ed.addEventListener("click", () => openEdit(d));
    tools.appendChild(ed);
  }
  if (me && d.created_by === me.id) {
    const del = el("button", "small", armed === d.id ? "¿Seguro? Tocá de nuevo" : "Borrar"); del.type = "button";
    del.addEventListener("click", () => {
      if (armed !== d.id) {
        armed = d.id; del.textContent = "¿Seguro? Tocá de nuevo";
        clearTimeout(armTimer); armTimer = setTimeout(() => { armed = null; del.textContent = "Borrar"; }, 4000); return;
      }
      armed = null; clearTimeout(armTimer); removeDuel(d.id);
    });
    tools.appendChild(del);
  }
  li.appendChild(deckButtons(d));
  li.appendChild(tools);
  return li;
}

/* ---------- editar un duelo ya anotado ---------- */
let ed = null;   // { duel, rows: [{ p, shown, name, deck }] }
function edSay(text) { const s = $("#edStatus"); s.textContent = text || ""; s.className = "status" + (text ? " err" : ""); }
const shownName = (p) => (p.user_id && profileName(p.user_id)) || p.player_name;
function edSideNames(side) { return ed.rows.filter((r) => r.p.side === side).map((r) => clean(r.name.value) || r.shown).join(" y "); }
/* Actualiza los nombres de las opciones sin perder lo elegido. */
function edLabels() {
  const win = $("#edWinner"), slow = $("#edSlow"), w = win.value, t = slow.value;
  win.textContent = "";
  [["a", "Ganó " + edSideNames("a")], ["b", "Ganó " + edSideNames("b")], ["draw", "Empate"], ["void", "Se crasheó (inválida)"]].forEach(([v, label]) => { const o = el("option", null, label); o.value = v; win.appendChild(o); });
  win.value = w;
  slow.textContent = "";
  const none = el("option", null, "Nadie"); none.value = ""; slow.appendChild(none);
  ed.rows.forEach((r) => { const o = el("option", null, clean(r.name.value) || r.shown); o.value = r.p.id; slow.appendChild(o); });
  slow.value = t;
}
function openEdit(d) {
  const box = $("#edPlayers"); box.textContent = "";
  ed = { duel: d, rows: [] };
  const players = (d.duel_players || []).slice().sort((a, b) => (a.side === b.side ? a.id - b.id : a.side < b.side ? -1 : 1));
  players.forEach((p, i) => {
    const row = el("div", "edrow"), shown = shownName(p);
    const field = (label, id, value, isDeck) => {
      const f = el("div", "f"), lab = el("label", null, label), wrap = el("div", "combo"), input = el("input");
      input.type = "text"; input.id = id; input.maxLength = 40; input.value = value; lab.htmlFor = id;
      wrap.appendChild(input); f.appendChild(lab); f.appendChild(wrap); row.appendChild(f);
      combo(input, isDeck, isDeck ? undefined : () => profiles.map((x) => ({ name: x.name, uid: x.id, hint: "registrado" })).sort((a, b) => a.name.localeCompare(b.name)));
      return input;
    };
    const name = field("Lado " + p.side.toUpperCase() + ": jugador", "edn" + i, shown, false);
    const deck = field("Mazo", "edd" + i, p.deck || "", true);
    if (d.tournament_id) name.disabled = true;
    name.addEventListener("input", edLabels); name.addEventListener("blur", edLabels);
    box.appendChild(row);
    ed.rows.push({ p: p, shown: shown, name: name, deck: deck });
  });
  $("#edWinner").textContent = ""; $("#edSlow").textContent = "";
  edLabels();
  $("#edWinner").value = d.winner;
  const late = players.find((p) => p.timeout); $("#edSlow").value = late ? late.id : "";
  $("#edFormat").value = d.format || "";
  const plat = $("#edPlatform"); plat.textContent = "";
  Array.from($("#platform").options).forEach((o) => plat.appendChild(el("option", null, o.textContent)));
  plat.value = d.platform || plat.options[0].value;
  $("#edNote").value = d.note || "";
  $("#edCup").hidden = !d.tournament_id;
  edSay("");
  $("#edDlg").showModal();
}
/* Como en el formulario nuevo: quien se quedo sin tiempo es del lado que perdio. */
$("#edSlow").addEventListener("change", () => {
  const r = ed.rows.find((x) => String(x.p.id) === $("#edSlow").value);
  if (r) $("#edWinner").value = r.p.side === "a" ? "b" : "a";
});
$("#edWinner").addEventListener("change", () => {
  const r = ed.rows.find((x) => String(x.p.id) === $("#edSlow").value), w = $("#edWinner").value;
  if (r && (w === r.p.side || (w !== "a" && w !== "b"))) $("#edSlow").value = "";
});
$("#edClose").addEventListener("click", () => $("#edDlg").close());
$("#edForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const slow = $("#edSlow").value, seen = new Set();
  const list = [];
  for (const r of ed.rows) {
    let name = clean(r.name.value), uid = r.p.user_id || null;
    if (!name) return edSay("Falta el nombre de un jugador.");
    if (name !== r.shown) {   // cambio el jugador
      const prof = profiles.find((x) => x.id === r.name.dataset.uid) || profiles.find((x) => key(x.name) === key(name));
      uid = prof ? prof.id : null;
      if (prof) name = prof.name;
    } else name = r.p.player_name;
    const who = uid || key(name);
    if (seen.has(who)) return edSay("Hay un jugador repetido.");
    seen.add(who);
    list.push({ id: r.p.id, player_name: name, user_id: uid, deck: clean(r.deck.value), timeout: String(r.p.id) === slow });
  }
  $("#edSave").disabled = true;
  const res = await sb.rpc("edit_duel", { p_duel: ed.duel.id, p_winner: $("#edWinner").value, p_format: clean($("#edFormat").value), p_platform: $("#edPlatform").value, p_note: clean($("#edNote").value), p_players: list });
  $("#edSave").disabled = false;
  if (res.error) return edSay(/edit_duel/.test(res.error.message) ? "Falta correr editar.sql en Supabase." : "No se pudo guardar: " + res.error.message);
  if (res.data === false) return edSay("Solo puede editarlo quien lo anotó o quien lo jugó.");
  $("#edDlg").close();
  await load();
});

/* ---------- mas estadisticas del perfil ---------- */
function moreStats(ident) {
  const box = $("#p-more"); box.textContent = "";
  const idOf = (p) => (p.user_id ? "u:" + p.user_id : "n:" + key(p.player_name));
  const rivals = new Map(), mates = new Map(), against = new Map(), formats = new Map();
  const bump = (map, k, name, res) => {
    const x = map.get(k) || { name: name, n: 0, w: 0, l: 0 };
    x.n++; if (res === "w") x.w++; else if (res === "l") x.l++;
    map.set(k, x);
  };
  let n = 0, run = 0, kind = "", bestW = 0, bestL = 0, late = 0;
  duels.slice().sort((a, b) => (a.created_at < b.created_at ? -1 : 1)).forEach((d) => {
    const mine = (d.duel_players || []).find((p) => idOf(p) === ident); if (!mine) return;
    const res = d.winner === "draw" ? "d" : d.winner === mine.side ? "w" : "l";
    n++;
    run = res === "d" ? 0 : res === kind ? run + 1 : 1; kind = res;
    if (res === "w") bestW = Math.max(bestW, run); else if (res === "l") { bestL = Math.max(bestL, run); if (mine.timeout) late++; }
    bump(formats, norm(d.format), d.format || "Sin formato", res);
    d.duel_players.forEach((p) => {
      if (p === mine) return;
      const who = (p.user_id && profileName(p.user_id)) || p.player_name;
      if (p.side === mine.side) return bump(mates, idOf(p), who, res);
      bump(rivals, idOf(p), who, res);
      if (p.deck) bump(against, norm(p.deck), p.deck, res);
    });
  });
  if (!n) return;
  const panel = (title) => { const p = el("div", "panel"); p.appendChild(el("h2", null, title)); box.appendChild(p); return p; };
  const streaks = el("div", "tiles");
  [[kind === "d" ? "—" : run + (kind === "w" ? " G" : " P"), "Racha actual"], [bestW, "Mejor racha ganando"], [bestL, "Peor racha perdiendo"], [late, "Perdidas por tiempo"]].forEach(([v, label]) => {
    const t = el("div", "tile"); t.appendChild(el("b", null, String(v))); t.appendChild(el("span", null, label)); streaks.appendChild(t);
  });
  panel("Rachas").appendChild(streaks);
  [["Contra cada rival", "Rival", rivals], ["Con cada compañero", "Compañero", mates], ["Contra qué mazos", "Mazo rival", against], ["Por formato", "Formato", formats]].forEach(([title, head, map]) => {
    if (!map.size) return;
    const rows = Array.from(map.values()).sort((a, b) => b.n - a.n || pct(b.w, b.n) - pct(a.w, a.n)).slice(0, 8);
    panel(title).appendChild(table([head, "Duelos", "G", "P", "% G"], rows.map((x) => {
      const tr = el("tr"); tr.appendChild(cell(x.name, "name")); [x.n, x.w, x.l, pct(x.w, x.n) + "%"].forEach((v) => tr.appendChild(cell(v))); return tr;
    })));
  });
}

/* ---------- listas de cartas ---------- */
const cardCount = (l) => (l ? l.main.length + l.extra.length + l.side.length : 0);

function parseYdk(text) {
  const out = { main: [], extra: [], side: [] };
  let part = null;
  text.split(/\r?\n/).forEach((line) => {
    const t = line.trim().toLowerCase();
    if (t === "#main") part = "main";
    else if (t === "#extra") part = "extra";
    else if (t === "!side") part = "side";
    else if (part && /^\d+$/.test(t) && Number(t) > 0) out[part].push(Number(t));
  });
  return out;
}
/* Codigo de Omega: base64 de datos comprimidos (deflate): cantidad main+extra, cantidad side y los numeros de carta. */
async function parseOmega(code) {
  const bin = Uint8Array.from(atob(code.replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  const nMain = buf[0], nSide = buf[1];
  if (buf.length !== 2 + 4 * (nMain + nSide)) throw new Error("formato");
  const view = new DataView(buf.buffer), ids = [];
  for (let i = 0; i < nMain + nSide; i++) ids.push(view.getUint32(2 + 4 * i, true));
  return { main: ids.slice(0, nMain), extra: [], side: ids.slice(nMain) };
}
async function parseDeck(text) {
  let list;
  try { list = /#main/i.test(text) ? parseYdk(text) : await parseOmega(text); }
  catch (e) { throw new Error("No entendí la lista. Probá con el archivo .ydk."); }
  const n = cardCount(list);
  if (!n || n > 120) throw new Error("La lista tiene " + n + " cartas. Revisá que sea un mazo.");
  return list;
}

/* Nombres y tipos de las cartas (YGOPRODeck), guardados en el navegador. */
let cardInfo = {};
try { cardInfo = JSON.parse(localStorage.getItem("gc-cartas")) || {}; } catch (e) {}
async function fetchCards(ids) {
  if (!ids.length) return;
  const r = await fetch("https://db.ygoprodeck.com/api/v7/cardinfo.php?id=" + ids.join(","));
  if (r.status === 400 && ids.length > 1) { // una carta desconocida hace fallar el pedido: se parte en dos
    await fetchCards(ids.slice(0, ids.length >> 1)); await fetchCards(ids.slice(ids.length >> 1)); return;
  }
  if (!r.ok) return;
  ((await r.json()).data || []).forEach((c) => {
    (c.card_images || []).forEach((im) => { cardInfo[im.id] = { name: c.name, extra: /Fusion|Synchro|XYZ|Link/i.test(c.type), kind: /Spell/i.test(c.type) ? 2 : /Trap/i.test(c.type) ? 3 : 1 }; });
  });
}
/* Cada carta se baja una sola vez y queda guardada en el bucket "cartas". */
let artActive = 0; const artWait = [], artPending = new Map();
async function artSlot() { if (artActive < 3) { artActive++; return; } await new Promise((go) => artWait.push(go)); }
function artFree() { const next = artWait.shift(); if (next) next(); else artActive--; }
function cardImage(id) {
  const key2 = "c" + id;
  if (art.has(key2)) return Promise.resolve(art.get(key2));
  if (artPending.has(key2)) return artPending.get(key2);
  const p = (async () => {
    let url = "";
    try {
      if (await exists(artUrl(key2))) url = artUrl(key2);
      else { await artSlot(); try { url = await fetchArt(id, "cards_small", key2); } finally { artFree(); } }
    } catch (e) { console.warn("Sin imagen de la carta " + id, e); }
    art.set(key2, url); artPending.delete(key2);
    return url;
  })();
  artPending.set(key2, p);
  return p;
}

let dkPlayer = null, dkDraw = 0, dkDecks = [];
async function fillSavedDecks() {
  const sel = $("#dkSaved"); sel.textContent = "";
  const first = el("option", null, "—"); first.value = ""; sel.appendChild(first);
  const r = builder ? await builder.saved() : null;
  dkDecks = (r && r.data) || [];
  dkDecks.forEach((d) => { const o = el("option", null, d.name + " (" + (profileName(d.owner) || "?") + ")"); o.value = d.id; sel.appendChild(o); });
}
function deckButtons(d, editing) {
  const box = el("div", "tools");
  (d.duel_players || []).forEach((p) => {
    const name = (p.user_id && profileName(p.user_id)) || p.player_name, n = cardCount(p.deck_list);
    const label = editing ? "✎ Mazo de " + name + (p.deck ? ": " + p.deck : "") : n ? "Ver mazo de " + name + " (" + n + ")" : "+ Mazo de " + name;
    const b = el("button", "small" + (editing || !n ? " need-duels" : ""), label); b.type = "button";
    b.addEventListener("click", () => openDeck(p, name, editing));
    box.appendChild(b);
  });
  return box;
}
function openDeck(p, name, editing) {
  // En una sala en curso el formulario va arriba de las cartas, para cambiar el mazo sin bajar.
  if (editing) $("#deckDlg").insertBefore($("#dkForm"), $("#dkView")); else $("#deckDlg").appendChild($("#dkForm"));
  dkPlayer = p;
  $("#dkForm").reset();
  $("#dkTitle").textContent = "Mazo de " + name;
  $("#dkName").value = p.deck || "";
  $("#dkStatus").textContent = ""; $("#dkStatus").className = "status";
  $("#dkRemove").hidden = !cardCount(p.deck_list);
  drawDeck(p.deck_list);
  fillSavedDecks();
  $("#deckDlg").showModal();
}
async function drawDeck(list) {
  const view = $("#dkView"), turn = ++dkDraw;
  view.textContent = "";
  if (!cardCount(list)) return;
  view.appendChild(el("p", "note", "Cargando cartas…"));
  try { await fetchCards(Array.from(new Set([].concat(list.main, list.extra, list.side))).filter((id) => !cardInfo[id])); } catch (e) {}
  try { localStorage.setItem("gc-cartas", JSON.stringify(cardInfo)); } catch (e) {}
  if (turn !== dkDraw) return;
  view.textContent = "";
  const isExtra = (id) => cardInfo[id] && cardInfo[id].extra;
  const parts = [["Main", list.main.filter((id) => !isExtra(id))], ["Extra", list.extra.concat(list.main.filter(isExtra))], ["Side", list.side]];
  for (const [title, ids] of parts) {
    if (!ids.length) continue;
    view.appendChild(el("h3", "dk-sec", title + " · " + ids.length));
    const grid = el("div", "dk-cards"); view.appendChild(grid);
    const count = new Map(); ids.forEach((id) => count.set(id, (count.get(id) || 0) + 1));
    count.forEach((n, id) => {
      const label = cardInfo[id] ? cardInfo[id].name : "Carta " + id;
      const c = el("div", "dk-card", label); c.title = label; grid.appendChild(c);
      if (n > 1) c.appendChild(el("i", null, "x" + n));
      cardImage(id).then((url) => {
        if (url) { const img = el("img"); img.src = url; img.alt = label; img.onerror = () => img.remove(); c.insertBefore(img, c.querySelector("i")); return; }
        if (cardInfo[id] || turn !== dkDraw) return;
        // Codigo que la base no conoce: se puede indicar a mano cual es.
        const ask = el("button", "small ask", "¿Cuál es?"); ask.type = "button";
        ask.addEventListener("click", () => identify(id, view, () => drawDeck(list)));
        c.appendChild(ask);
      });
    });
  }
}
/* El usuario busca la carta por nombre y su imagen queda guardada para ese codigo, para todos. */
function identify(unknown, view, redraw) {
  const old = view.querySelector(".identify"); if (old) old.remove();
  const box = el("div", "identify");
  const lab = el("label", "f", "¿Qué carta es el código " + unknown + "? Escribí su nombre en inglés"), input = el("input"); input.type = "text"; lab.appendChild(input);
  const go = el("button", "small", "Buscar"); go.type = "button";
  const found = el("div", "dk-cards"), msg = el("p", "note");
  box.appendChild(lab); box.appendChild(go); box.appendChild(msg); box.appendChild(found);
  view.prepend(box);
  const run = async () => {
    const q = clean(input.value); if (!q) return;
    found.textContent = ""; msg.textContent = "Buscando…";
    try {
      const r = await fetch("https://db.ygoprodeck.com/api/v7/cardinfo.php?num=12&offset=0&fname=" + encodeURIComponent(q));
      const cards = r.ok ? (await r.json()).data || [] : [];
      msg.textContent = cards.length ? "Tocá la carta correcta." : "No encontré cartas con ese nombre.";
      cards.forEach((card) => {
        const real = card.card_images[0].id;
        const b = el("button", "dk-card", card.name); b.type = "button"; b.title = card.name; found.appendChild(b);
        cardImage(real).then((url) => { if (!url) return; const img = el("img"); img.src = url; img.alt = card.name; b.appendChild(img); });
        b.addEventListener("click", async () => {
          msg.textContent = "Guardando…";
          const url = await fetchArt(real, "cards_small", "c" + unknown);
          if (!url) { msg.textContent = "No se pudo guardar la imagen."; return; }
          art.set("c" + unknown, url);
          redraw();
        });
      });
    } catch (e) { msg.textContent = "No se pudo buscar: " + e.message; }
  };
  go.addEventListener("click", run);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); run(); } });
  input.focus();
  box.scrollIntoView({ block: "nearest" });
}
async function storeDeck(list) {
  const msg = $("#dkStatus");
  $("#dkSave").disabled = true; msg.textContent = "Guardando…"; msg.className = "status";
  const r = await sb.rpc("set_deck", { p_player: dkPlayer.id, p_deck: clean($("#dkName").value), p_list: list });
  $("#dkSave").disabled = false;
  if (r.error || !r.data) {
    msg.textContent = r.error ? "No se pudo guardar. Revisá que corriste actualizar.sql (" + r.error.message + ")" : "Ese duelo ya no existe.";
    msg.className = "status err"; return;
  }
  $("#deckDlg").close();
  await load();
}
$("#dkSaved").addEventListener("change", (e) => {
  const d = dkDecks.find((x) => x.id === e.target.value);
  if (!d) return;
  $("#dkName").value = d.name;
  $("#dkText").value = ["#main", ...d.cards.main, "#extra", ...d.cards.extra, "!side", ...d.cards.side].join("\n");
});
$("#dkClose").addEventListener("click", () => $("#deckDlg").close());
$("#dkFile").addEventListener("change", async (e) => { const f = e.target.files[0]; if (f) $("#dkText").value = (await f.text()).slice(0, 5000); });
$("#dkRemove").addEventListener("click", () => storeDeck({ main: [], extra: [], side: [] }));
$("#dkForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("#dkText").value.trim();
  try { await storeDeck(text ? await parseDeck(text) : null); }
  catch (err) { $("#dkStatus").textContent = err.message; $("#dkStatus").className = "status err"; }
});

/* ---------- salas en curso ---------- */
function elapsed(from, to) {
  const min = Math.max(0, Math.round(((to ? new Date(to) : new Date()) - new Date(from)) / 60000));
  if (min < 60) return min + " min";
  const h = Math.floor(min / 60);
  return h < 48 ? h + " h " + (min % 60) + " min" : Math.floor(h / 24) + " días";
}
/* Boton que pide un segundo toque, para no cerrar un duelo sin querer. */
function confirmButton(id, label, action) {
  const b = el("button", "small" + (armed === id ? " armed" : ""), armed === id ? "Confirmar: " + label : label); b.type = "button";
  b.addEventListener("click", () => {
    clearTimeout(armTimer);
    if (armed !== id) {
      armed = id; redrawRooms();
      armTimer = setTimeout(() => { armed = null; redrawRooms(); }, 5000);
      return;
    }
    armed = null; b.disabled = true; action();
  });
  return b;
}
function renderRooms() {
  const box = $("#g-rooms"); box.textContent = "";
  $("#roomsPanel").hidden = !rooms.length;
  rooms.forEach((d) => box.appendChild(roomCard(d)));
}
function redrawRooms() { renderRooms(); torneos.render(); }
function roomCard(d) {
    const room = el("div", "room");
    const vs = el("div", "vs");
    vs.appendChild(el("b", null, sideLabel(d, "a")));
    vs.appendChild(el("span", "x", "vs"));
    vs.appendChild(el("b", null, sideLabel(d, "b")));
    room.appendChild(vs);
    const meta = el("div", "meta");
    meta.appendChild(el("span", "tag", "En curso"));
    if (d.tournament_id && torneos.name(d.tournament_id)) meta.appendChild(el("span", "tag", "Torneo: " + torneos.name(d.tournament_id)));
    meta.appendChild(el("span", null, "Empezó hace " + elapsed(d.created_at)));
    if (d.kind !== "1v1" && KINDS[d.kind]) meta.appendChild(el("span", null, KINDS[d.kind].tag));
    if (d.format) meta.appendChild(el("span", null, d.format));
    if (d.platform) meta.appendChild(el("span", null, d.platform));
    room.appendChild(meta);
    if (d.note) room.appendChild(el("div", "meta", d.note));

    const mine = me && d.created_by === me.id;
    const plays = me && (d.duel_players || []).some((p) => p.user_id === me.id);
    const tools = el("div", "tools");
    if ((mine || plays) && can("duels")) {
      [["a", "Ganó " + sideNames(d, "a")], ["b", "Ganó " + sideNames(d, "b")], ["draw", "Empate"], ["void", "Se crasheó (inválida)"]].forEach((x) => {
        tools.appendChild(confirmButton(d.id + x[0], x[1], () => finishDuel(d, x[0])));
      });
    } else tools.appendChild(el("span", "meta", can("duels") ? "El resultado lo pone quien juega o quien creó la sala." : "Tu cuenta no puede poner resultados."));
    if (mine && can("duels")) tools.appendChild(confirmButton(d.id + "x", "Cancelar sala", () => removeDuel(d.id)));
    room.appendChild(deckButtons(d, true));
    room.appendChild(tools);
    if ((mine || plays) && can("duels")) {
      // Perder por tiempo: gana el otro lado y queda anotado quien fue.
      const clock = el("div", "tools clock");
      clock.appendChild(el("span", "meta", "¿Se quedó sin tiempo?"));
      (d.duel_players || []).forEach((p) => {
        const name = (p.user_id && profileName(p.user_id)) || p.player_name;
        clock.appendChild(confirmButton(d.id + "t" + p.id, "⏱ " + name, () => finishDuel(d, p.side === "a" ? "b" : "a", p)));
      });
      room.appendChild(clock);
    }
    return room;
}
async function finishDuel(d, winner, slow) {
  const args = { p_duel: d.id, p_winner: winner };
  if (slow) args.p_timeout = slow.id;
  const r = await sb.rpc("finish_duel", args);
  const late = slow ? " (" + ((slow.user_id && profileName(slow.user_id)) || slow.player_name) + " se quedó sin tiempo)" : "";
  if (!r.error && r.data) sendDiscord("**Duelo terminado**: " + sideLabel(d, "a") + " vs " + sideLabel(d, "b") + "\n" + (winner === "void" ? "Partida inválida (se crasheó Omega)" : winner === "draw" ? "Empate" : "Ganó " + sideNames(d, winner)) + late + "\nConfirmá que lo viste: " + pageUrl());
  await load();
  if (r.error) banner(/resultado invalido|duels_winner_check|finish_duel/.test(r.error.message) ? "Falta correr torneos.sql en Supabase." : "No se pudo guardar el resultado: " + r.error.message);
  else if (!r.data) banner("Esa sala ya estaba cerrada o no podés cerrarla.");
}

/* Todo lo terminado, incluidas las partidas invalidas. */
const finished = () => duels.concat(voided).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
function renderHistory() {
  const box = $("#h-list"); box.textContent = "";
  const all = finished();
  if (!all.length) { box.appendChild(emptyMsg("Sin duelos todavía", "Usá \"Nuevo duelo\" para anotar el primero.")); return; }
  const ul = el("ul", "log"); all.slice(0, 80).forEach((d) => ul.appendChild(duelItem(d))); box.appendChild(ul);
  if (all.length > 80) box.appendChild(el("p", "note", "Se muestran los últimos 80 de " + all.length + " duelos."));
}

let profileOptionsSig = "";
function renderProfile(st) {
  const sel = $("#profileSel");
  const list = Array.from(st.people.values()).sort((a, b) => a.name.localeCompare(b.name));
  profiles.forEach((x) => { if (!st.people.has("u:" + x.id)) list.push({ ident: "u:" + x.id, name: x.name }); });
  const sig = list.map((p) => p.ident + p.name).join("|");
  if (sig !== profileOptionsSig) {
    profileOptionsSig = sig; sel.textContent = "";
    list.forEach((p) => { const o = el("option", null, p.name); o.value = p.ident; sel.appendChild(o); });
  }
  if (!profileIdent || !list.some((p) => p.ident === profileIdent)) profileIdent = me ? "u:" + me.id : (list[0] && list[0].ident);
  sel.value = profileIdent || "";

  const head = $("#p-head"), tiles = $("#p-tiles"), dbox = $("#p-decks"), rbox = $("#p-recent");
  head.textContent = ""; tiles.textContent = ""; dbox.textContent = ""; rbox.textContent = "";
  const p = st.people.get(profileIdent);
  const prof = profileIdent && profileIdent.indexOf("u:") === 0 ? profiles.find((x) => x.id === profileIdent.slice(2)) : null;
  head.appendChild(profileCard(prof, (prof && prof.name) || (p && p.name) || ""));
  moreStats(profileIdent);
  if (!p) { rbox.appendChild(el("p", "note", "Este jugador todavía no tiene duelos.")); dbox.appendChild(el("p", "note", "Sin mazos todavía.")); return; }

  const t = el("div", "tiles");
  [[p.n, "Duelos"], [p.w, "Victorias"], [p.l, "Derrotas"], [pct(p.w, p.n) + "%", "% victorias"]].forEach((x) => {
    const tile = el("div", "tile"); tile.appendChild(el("b", null, String(x[0]))); tile.appendChild(el("span", null, x[1])); t.appendChild(tile);
  });
  tiles.appendChild(t);

  const ds = Array.from(p.decks.values()).sort((a, b) => (b.n - a.n) || (pct(b.w, b.n) - pct(a.w, a.n)));
  if (!ds.length) dbox.appendChild(el("p", "note", "No anotó mazos todavía."));
  else dbox.appendChild(table(["Mazo", "Usos", "G", "% G"], ds.slice(0, 10).map((d) => { const tr = el("tr"); tr.appendChild(cell(d.name, "name")); tr.appendChild(cell(d.n)); tr.appendChild(cell(d.w)); tr.appendChild(cell(pct(d.w, d.n) + "%")); return tr; })));

  const mine = finished().filter((d) => (d.duel_players || []).some((x) => (x.user_id ? "u:" + x.user_id : "n:" + key(x.player_name)) === profileIdent)).slice(0, 10);
  const ul = el("ul", "log"); mine.forEach((d) => ul.appendChild(duelItem(d))); rbox.appendChild(ul);
}

/* ---------- tarjeta de perfil y edicion ---------- */
/* La posicion y el zoom del fondo viajan al final de la direccion: "...jpg#x,y,zoom". */
function readBg(value) {
  const [url, frag] = String(value || "").split("#");
  const n = (frag || "").split(",").map(Number);
  const num = (i, def, min, max) => (frag && Number.isFinite(n[i]) ? Math.min(max, Math.max(min, n[i])) : def);
  return { url: url, x: num(0, 50, 0, 100), y: num(1, 50, 0, 100), z: num(2, 100, 100, 300) };
}
function placeBg(img, bg) {
  if (img.getAttribute("src") !== bg.url) img.src = bg.url;
  img.style.objectPosition = bg.x + "% " + bg.y + "%";
  img.style.transformOrigin = bg.x + "% " + bg.y + "%";
  img.style.transform = "scale(" + bg.z / 100 + ")";
}
function profileCard(prof, name) {
  const card = el("div", "pcard");
  if (prof && prof.color) card.style.borderColor = prof.color;
  if (prof && safeImg(prof.background)) { const bg = el("img", "bg"); bg.alt = ""; bg.onerror = () => bg.remove(); placeBg(bg, readBg(prof.background)); card.appendChild(bg); }
  const inner = el("div", "pinner");
  const face = el("span", "face xl", Array.from(name || "?")[0].toUpperCase());
  if (prof && prof.color) face.style.borderColor = prof.color;
  if (prof && safeImg(prof.avatar_url)) { const img = el("img"); img.src = safeImg(prof.avatar_url); img.alt = ""; img.onerror = () => img.remove(); face.appendChild(img); }
  inner.appendChild(face);
  const who = el("div", "pwho");
  const title = el("b", null, name); if (prof && prof.color) title.style.color = prof.color; who.appendChild(title);
  if (prof && prof.bio) who.appendChild(el("p", null, prof.bio));
  if (prof && prof.fav_deck) who.appendChild(el("span", null, "Mazo favorito: " + prof.fav_deck));
  if (prof && me && prof.id === me.id) {
    const edit = el("button", "small", "Editar mi perfil"); edit.type = "button"; edit.addEventListener("click", () => openProfile(prof)); who.appendChild(edit);
  }
  inner.appendChild(who);
  if (prof && prof.fav_card) {
    const fav = el("figure", "fav"); const pic = el("img"); pic.alt = ""; pic.onerror = () => pic.remove(); fav.appendChild(pic);
    fav.appendChild(el("figcaption", null, prof.fav_card_name));
    cardImage(Number(prof.fav_card)).then((url) => { if (url) pic.src = url; else pic.remove(); });
    inner.appendChild(fav);
  }
  card.appendChild(inner);
  return card;
}

let draft = null;          // cambios del perfil sin guardar
function pfMsg(text, kind) { const m = $("#pfStatus"); m.textContent = text || ""; m.className = "status" + (kind ? " " + kind : ""); }
function drawDraft() {
  $("#pfCardName").textContent = draft.fav_card ? "Elegida: " + draft.fav_card_name : "Ninguna";
  $("#pfCardArt").disabled = !draft.fav_card;
  $("#pfAdjust").hidden = !draft.background;
  if (!draft.background) return;
  const bg = readBg(draft.background);
  placeBg($("#pfPreview"), bg);
  $("#pfX").value = bg.x; $("#pfY").value = bg.y; $("#pfZ").value = bg.z;
}
function openProfile(prof) {
  draft = { fav_card: prof.fav_card || null, fav_card_name: prof.fav_card_name || "", background: prof.background || "" };
  $("#pfForm").reset(); $("#pfFound").textContent = ""; pfMsg("");
  $("#pfName").value = prof.name; $("#pfBio").value = prof.bio || ""; $("#pfDeck").value = prof.fav_deck || ""; $("#pfColor").value = prof.color || "#5ab6f2";
  const dl = $("#pfDecks"); dl.textContent = "";
  Array.from(compute().decks.values()).forEach((d) => { const o = el("option"); o.value = d.name; dl.appendChild(o); });
  drawDraft(); $("#pfDlg").showModal();
}
async function searchFav() {
  const q = clean($("#pfCard").value), box = $("#pfFound"); if (!q) return;
  box.textContent = ""; pfMsg("Buscando…");
  try {
    const r = await fetch("https://db.ygoprodeck.com/api/v7/cardinfo.php?num=12&offset=0&fname=" + encodeURIComponent(q));
    const cards = r.ok ? (await r.json()).data || [] : [];
    pfMsg(cards.length ? "" : "No encontré cartas con ese nombre.");
    cards.forEach((c) => {
      const id = c.card_images[0].id;
      const b = el("button", "dk-card", c.name); b.type = "button"; b.title = c.name; box.appendChild(b);
      cardImage(id).then((url) => { if (!url) return; const img = el("img"); img.src = url; img.alt = c.name; b.appendChild(img); });
      b.addEventListener("click", () => { draft.fav_card = id; draft.fav_card_name = c.name; box.textContent = ""; drawDraft(); });
    });
  } catch (e) { pfMsg("No se pudo buscar: " + e.message, "err"); }
}
/* Fondo propio: se recorta a lo ancho y se guarda en la carpeta del usuario (nadie mas puede escribir ahi). */
async function uploadBackground(file) {
  pfMsg("Subiendo…");
  try {
    const bmp = await createImageBitmap(file), c = el("canvas");
    const scale = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.8));
    const path = me.id + "/fondo.jpg";
    const r = await sb.storage.from("perfiles").upload(path, blob, { upsert: true, contentType: "image/jpeg" });
    if (r.error) throw r.error;
    draft.background = sb.storage.from("perfiles").getPublicUrl(path).data.publicUrl + "?v=" + Date.now();
    drawDraft(); pfMsg("Fondo cargado. Tocá Guardar.", "ok");
  } catch (e) { pfMsg("No se pudo subir: " + e.message + ". ¿Corriste perfil.sql?", "err"); }
}
function moveBg(change) {
  const bg = Object.assign(readBg(draft.background), change);
  draft.background = bg.url + "#" + Math.round(bg.x) + "," + Math.round(bg.y) + "," + Math.round(bg.z);
  drawDraft();
}
[["pfX", "x"], ["pfY", "y"], ["pfZ", "z"]].forEach((f) => $("#" + f[0]).addEventListener("input", (e) => moveBg({ [f[1]]: Number(e.target.value) })));
/* Arrastrar la imagen con el mouse o el dedo. */
let drag = null;
$("#pfFrame").addEventListener("pointerdown", (e) => {
  e.preventDefault();
  const img = $("#pfPreview"), box = e.currentTarget.getBoundingClientRect(), bg = readBg(draft.background);
  if (!img.naturalWidth) return;
  const scale = Math.max(box.width / img.naturalWidth, box.height / img.naturalHeight) * bg.z / 100;
  drag = { px: e.clientX, py: e.clientY, x: bg.x, y: bg.y, overX: img.naturalWidth * scale - box.width, overY: img.naturalHeight * scale - box.height };
  e.currentTarget.setPointerCapture(e.pointerId);
});
$("#pfFrame").addEventListener("pointermove", (e) => {
  if (!drag) return;
  const clamp = (v) => Math.min(100, Math.max(0, v));
  moveBg({ x: drag.overX > 1 ? clamp(drag.x - (e.clientX - drag.px) / drag.overX * 100) : drag.x,
           y: drag.overY > 1 ? clamp(drag.y - (e.clientY - drag.py) / drag.overY * 100) : drag.y });
});
["pointerup", "pointercancel"].forEach((t) => $("#pfFrame").addEventListener(t, () => { drag = null; }));
$("#pfClose").addEventListener("click", () => $("#pfDlg").close());
$("#pfSearch").addEventListener("click", searchFav);
$("#pfCard").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); searchFav(); } });
$("#pfNoCard").addEventListener("click", () => { draft.fav_card = null; draft.fav_card_name = ""; drawDraft(); });
$("#pfFile").addEventListener("change", (e) => { if (e.target.files[0]) uploadBackground(e.target.files[0]); });
$("#pfCardArt").addEventListener("click", async () => {
  pfMsg("Cargando el arte…");
  const url = await fetchArt(draft.fav_card, "cards_cropped", "a" + draft.fav_card);
  if (!url) return pfMsg("No se pudo traer el arte de esa carta.", "err");
  draft.background = url; drawDraft(); pfMsg("Listo. Tocá Guardar.", "ok");
});
$("#pfNoBg").addEventListener("click", () => { draft.background = ""; drawDraft(); });
$("#pfForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = clean($("#pfName").value);
  if (!name) return pfMsg("Poné un nombre.", "err");
  if (profiles.some((p) => p.id !== me.id && key(p.name) === key(name))) return pfMsg("Ya hay alguien con ese nombre.", "err");
  const r = await sb.from("profiles").update(Object.assign({ name: name, bio: clean($("#pfBio").value), fav_deck: clean($("#pfDeck").value), color: $("#pfColor").value }, draft)).eq("id", me.id);
  if (r.error) return pfMsg("No se pudo guardar. ¿Corriste perfil.sql? (" + r.error.message + ")", "err");
  $("#pfDlg").close(); profileOptionsSig = ""; await load(); showMyHeader();
});

/* ---------- mazos subidos a cada perfil ---------- */
async function omegaCode(cards) {
  const main = cards.main.concat(cards.extra), ids = main.concat(cards.side);
  const buf = new Uint8Array(2 + 4 * ids.length), view = new DataView(buf.buffer);
  buf[0] = main.length; buf[1] = cards.side.length;
  ids.forEach((id, i) => view.setUint32(2 + 4 * i, id, true));
  const out = await new Response(new Blob([buf]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer();
  return btoa(String.fromCharCode.apply(null, new Uint8Array(out)));
}
async function copyDeck(d, button) {
  const code = await omegaCode(d.cards);
  try { await navigator.clipboard.writeText(code); button.textContent = "¡Copiado!"; setTimeout(() => { button.textContent = "Copiar para Omega"; }, 2500); }
  catch (e) { window.prompt("Copiá este código y pegalo en Omega:", code); }
}
/* Portada: solo el arte de la carta. Si no hay (codigos propios de Omega), se acerca la carta entera a su dibujo. */
async function coverArt(id, box) {
  const file = "a" + id;
  if (!art.has(file)) art.set(file, (await exists(artUrl(file))) ? artUrl(file) : await fetchArt(id, "cards_cropped", file, true));
  let url = art.get(file), whole = false;
  if (!url) { url = await cardImage(id); whole = true; }
  if (!url) return;
  const img = el("img", whole ? "whole" : null); img.src = url; img.alt = ""; img.onerror = () => img.remove(); box.appendChild(img);
}
async function toBuilder(d) {
  if (!builder) return;
  show("builder"); window.scrollTo(0, 0);
  await builder.edit(d);
}
let fmtWarm = false;
function fmtName(id) {
  const base = { tcg: "TCG", ocg: "OCG", genesys: "Genesys", trinity: "Trinity" };
  if (base[id]) return base[id];
  const f = builder ? builder.lab.formats().find((x) => x[0] === id) : null;
  if (f) return f[1];
  // Las banlists propias recién se conocen cuando el deck builder las bajó: se pide una vez y se redibuja.
  if (builder && !fmtWarm) { fmtWarm = true; builder.lab.ensure().then(() => renderUploaded()).catch(() => {}); }
  return "Banlist propia";
}
function renderUploaded() {
  const box = $("#p-saved"); box.textContent = "";
  const owner = profileIdent && profileIdent.indexOf("u:") === 0 ? profileIdent.slice(2) : null;
  const mine = !!me && owner === me.id;
  $("#p-savedPanel").hidden = !owner;
  $("#upBox").hidden = !mine;
  if (!owner) return;
  const list = uploaded.filter((d) => d.owner === owner);
  if (!list.length) { box.appendChild(el("p", "note", mine ? "Todavía no subiste mazos." : "Todavía no subió mazos.")); return; }
    const SHOWN = 5;
  const tile = (d, inDialog) => {
    const item = el("div", "mydeck");
    const cover = el("button", "cover"); cover.type = "button"; cover.setAttribute("aria-label", "Abrir el mazo " + d.name);
    cover.addEventListener("click", () => { if (inDialog) $("#allDecksDlg").close(); openMyDeck(d); });
    const first = d.cards.cover || d.cards.extra[0] || d.cards.main[0];
    cover.appendChild(el("span", "tname", d.name));
    if (first) coverArt(first, cover);
    item.appendChild(cover);
    if (typeof fmtName === "function") item.appendChild(el("div", "dformat", fmtName(d.format)));
    return item;
  };
  const grid = el("div", "mydecks");
  list.slice(0, SHOWN).forEach((d) => grid.appendChild(tile(d, false)));
  box.appendChild(grid);
  if (list.length > SHOWN) {
    const more = el("button", "small", "Ver todos los mazos (" + list.length + ")"); more.type = "button";
    more.addEventListener("click", () => {
      const all = el("div", "mydecks");
      list.forEach((d) => all.appendChild(tile(d, true)));
      $("#allDecksBox").replaceChildren(all);
      $("#allDecksDlg").showModal();
    });
    box.appendChild(more);
  }
}
$("#allClose").addEventListener("click", () => $("#allDecksDlg").close());
/* ---------- ventana de un mazo subido: opciones, edicion y orden de las cartas ---------- */
let md = null;   // { deck, name, cards, cover, edit, dirty, sel, turn }
const MD_ZONES = [["main", "Main", 60], ["extra", "Extra", 15], ["side", "Side", 15]];
const isExtraCard = (id) => !!(cardInfo[id] && cardInfo[id].extra);
const cardLabel = (id) => (cardInfo[id] ? cardInfo[id].name : "Carta " + id);
function mdSay(text, kind) { const s = $("#mdStatus"); s.textContent = text || ""; s.className = "status" + (kind ? " " + kind : ""); }
const mdOwner = () => !!me && md.deck.owner === me.id;

async function openMyDeck(d) {
  const c = d.cards;
  md = { deck: d, name: d.name, cards: { main: c.main.slice(), extra: c.extra.slice(), side: c.side.slice() }, cover: c.cover, edit: false, dirty: false, sel: null };
  mdSay(""); $("#mdFound").textContent = ""; $("#mdSearch").value = "";
  drawMd();
  $("#mdDlg").showModal();
  prepareMdRule(md);
  const current = md, need = Array.from(new Set([].concat(c.main, c.extra, c.side))).filter((id) => !cardInfo[id] || !cardInfo[id].kind);
  if (!need.length) return;
  try { await fetchCards(need); localStorage.setItem("gc-cartas", JSON.stringify(cardInfo)); } catch (e) {}
  if (md !== current) return;
  // Con los tipos ya conocidos, cada carta del Extra va a su lugar.
  md.cards.extra = md.cards.extra.concat(md.cards.main.filter(isExtraCard));
  md.cards.main = md.cards.main.filter((id) => !isExtraCard(id));
  drawMd();
  prepareMdRule(md);
}
function mdButton(label, cls, action) {
  const b = el("button", cls || "small", label); b.type = "button";
  b.addEventListener("click", () => action(b));
  return b;
}
function drawMd() {
  const d = md.deck, owner = mdOwner();
  $("#mdTitle").textContent = md.name;
  const bar = $("#mdActions"); bar.textContent = "";
  if (!md.edit) {
    bar.appendChild(mdButton("Copiar para Omega", "small solid", (b) => copyDeck(Object.assign({}, d, { cards: md.cards }), b)));
    bar.appendChild(mdButton("Abrir en Deck builder", "small", () => { $("#mdDlg").close(); toBuilder(d); }));
    if (owner) {
      bar.appendChild(mdButton(md.pick ? "Cancelar portada" : "★ Elegir portada", md.pick ? "small solid" : "small", () => {
        md.pick = !md.pick; mdSay(md.pick ? "Tocá la carta que querés como portada." : ""); drawMd();
      }));
      bar.appendChild(mdButton("✎ Editar", "small need-decks", () => { md.edit = true; mdSay("Arrastrá las cartas para acomodarlas. Tocá una para ver más opciones."); drawMd(); }));
      let sure = false;
      bar.appendChild(mdButton("Borrar mazo", "small need-decks", async (b) => {
        if (!sure) { sure = true; b.textContent = "¿Seguro? Tocá de nuevo"; setTimeout(() => { sure = false; b.textContent = "Borrar mazo"; }, 4000); return; }
        const r = await sb.from("saved_decks").delete().eq("id", d.id);
        if (r.error) return mdSay("No se pudo borrar: " + r.error.message, "err");
        $("#mdDlg").close(); await load();
      }));
    }
  } else {
    bar.appendChild(mdButton("Guardar cambios", "small solid", saveMd));
    bar.appendChild(mdButton("Ordenar solo", "small", sortMd));
    bar.appendChild(mdButton("Cancelar", "small", () => { mdSay(""); openMyDeck(md.deck); }));
    md.pick = false;
  }
  $("#mdEdit").hidden = !md.edit;
  $("#mdName").value = md.name;
  drawMdCards();
  drawMdSelected();
}
/* Banlist del mazo: se elige al subirlo y se puede cambiar; marca lo que no cumple. */
async function prepareMdRule(current) {
  if (!builder) return;
  try { await builder.lab.ensure(); await builder.lab.prepare([].concat(current.cards.main, current.cards.extra, current.cards.side)); } catch (e) { return; }
  if (md !== current) return;
  current.ruleReady = true; drawMdCards();
}
function paintMdRule() {
  const box = $("#mdRule"); box.textContent = "";
  box.hidden = !md.ruleReady;
  if (!md.ruleReady) return;
  const fmt = md.deck.format || "tcg";
  const row = el("div", "md-rule-row"); row.appendChild(el("span", null, "Banlist:"));
  const sel = el("select"); sel.setAttribute("aria-label", "Banlist del mazo");
  builder.lab.formats().forEach(([v, t]) => { const o = el("option", null, t); o.value = v; sel.appendChild(o); });
  sel.value = Array.from(sel.options).some((o) => o.value === fmt) ? fmt : "tcg";
  sel.disabled = !mdOwner() || !can("decks");
  sel.addEventListener("change", async () => {
    const r = await sb.from("saved_decks").update({ format: sel.value }).eq("id", md.deck.id);
    if (r.error) { mdSay("No se pudo cambiar la banlist: " + r.error.message, "err"); sel.value = fmt; return; }
    md.deck = Object.assign({}, md.deck, { format: sel.value }); drawMdCards(); await load();
  });
  row.appendChild(sel);
  const res = builder.lab.evaluate(md.cards, sel.value);
  row.appendChild(el("b", res.problems.length ? "md-bad" : "md-ok", res.problems.length ? res.problems.length + (res.problems.length === 1 ? " problema" : " problemas") : "Cumple la lista ✓"));
  if (res.info) row.appendChild(el("span", "meta", res.info));
  box.appendChild(row);
  if (res.problems.length) { const ul = el("ul", "md-problems"); res.problems.slice(0, 8).forEach((p) => ul.appendChild(el("li", null, p))); if (res.problems.length > 8) ul.appendChild(el("li", null, "…y " + (res.problems.length - 8) + " más.")); box.appendChild(ul); }
}
function drawMdCards() {
  paintMdRule();
  const box = $("#mdCards"); box.textContent = "";
  MD_ZONES.forEach(([zone, title]) => {
    const ids = md.cards[zone];
    if (!ids.length && !md.edit) return;
    box.appendChild(el("h3", "dk-sec", title + " · " + ids.length));
    const grid = el("div", "dk-cards md-zone" + (md.edit ? " editing" : "")); grid.dataset.zone = zone;
    ids.forEach((id, i) => grid.appendChild(mdCard(zone, i, id)));
    box.appendChild(grid);
  });
}
function mdCard(zone, i, id) {
  const label = cardLabel(id);
  const c = el("div", "dk-card", label); c.title = label; c.dataset.id = id;
  if (md.sel && md.sel.zone === zone && md.sel.i === i) c.classList.add("sel");
  if (md.cover === id && (md.edit || md.pick)) c.appendChild(el("i", null, "★"));
  const bn = md.ruleReady && builder ? builder.lab.badge(id, md.deck.format || "tcg") : null;
  if (bn !== null && bn !== undefined) c.appendChild(el("i", "bn" + (bn === "✕" ? " no" : ""), String(bn)));
  if (md.pick) {
    c.classList.add("pick"); c.tabIndex = 0; c.setAttribute("role", "button"); c.setAttribute("aria-label", "Usar " + label + " como portada");
    const use = async () => {
      const cards = Object.assign({}, md.deck.cards, { cover: id });
      const r = await sb.from("saved_decks").update({ cards: cards }).eq("id", md.deck.id);
      if (r.error) return mdSay("No se pudo cambiar la portada: " + r.error.message, "err");
      md.deck = Object.assign({}, md.deck, { cards: cards }); md.cover = id; md.pick = false;
      mdSay("Portada cambiada.", "ok"); drawMd(); await load();
    };
    c.addEventListener("click", use);
    c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); use(); } });
  }
  cardImage(id).then((url) => {
    if (url) { const img = el("img"); img.src = url; img.alt = label; img.draggable = false; img.onerror = () => img.remove(); c.insertBefore(img, c.querySelector("i")); return; }
    if (cardInfo[id] || md.edit) return;
    const ask = el("button", "small ask", "¿Cuál es?"); ask.type = "button";
    ask.addEventListener("click", () => identify(id, $("#mdCards"), drawMdCards));
    c.appendChild(ask);
  });
  if (md.edit) {
    c.tabIndex = 0; c.setAttribute("role", "button"); c.setAttribute("aria-label", label);
    const choose = () => { md.sel = { zone: zone, i: i }; drawMdCards(); drawMdSelected(); };
    c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(); } });
    dragCard(c, choose);
  }
  return c;
}
/* Arrastrar con el mouse, o manteniendo apretado en el celular. Un toque corto elige la carta. */
function dragCard(node, choose) {
  let start = null, ghost = null, timer = null;
  const begin = () => {
    ghost = node.cloneNode(true); ghost.className = "dk-card md-ghost";
    ghost.style.width = node.offsetWidth + "px";
    $("#mdDlg").appendChild(ghost);
    node.classList.add("moving");
    move(start.x, start.y);
  };
  const move = (x, y) => {
    ghost.style.left = x - ghost.offsetWidth / 2 + "px"; ghost.style.top = y - ghost.offsetHeight / 2 + "px";
    const dlg = $("#mdDlg"), r = dlg.getBoundingClientRect();
    if (y > r.bottom - 90) dlg.scrollTop += 12; else if (y < r.top + 90) dlg.scrollTop -= 12;
    const under = document.elementFromPoint(x, y); if (!under) return;
    const id = Number(node.dataset.id);
    const card = under.closest(".md-zone .dk-card"), zone = card ? card.parentNode : under.closest(".md-zone");
    if (!zone || !zoneTakes(zone.dataset.zone, id)) return;
    if (!card) zone.appendChild(node);
    else if (card !== node) {
      const box = card.getBoundingClientRect();
      zone.insertBefore(node, x > box.left + box.width / 2 ? card.nextSibling : card);
    }
  };
  const stop = (dropped) => {
    clearTimeout(timer);
    window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); window.removeEventListener("pointercancel", onCancel);
    const was = ghost; if (ghost) ghost.remove(); ghost = null; start = null;
    node.classList.remove("moving");
    if (was) readMdOrder(); else if (dropped) choose();
  };
  const onMove = (e) => {
    if (!start) return;
    const far = Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6;
    if (ghost) return move(e.clientX, e.clientY);
    if (!far) return;
    if (start.touch) return stop(false);   // esta deslizando la pantalla
    begin(); move(e.clientX, e.clientY);
  };
  const onUp = () => stop(true), onCancel = () => stop(false);
  node.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    start = { x: e.clientX, y: e.clientY, touch: e.pointerType === "touch" };
    if (start.touch) timer = setTimeout(begin, 300);
    window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp); window.addEventListener("pointercancel", onCancel);
  });
  node.addEventListener("touchmove", (e) => { if (ghost) e.preventDefault(); }, { passive: false });
  node.addEventListener("contextmenu", (e) => e.preventDefault());
}
const zoneTakes = (zone, id) => zone === "side" || (zone === "extra") === isExtraCard(id);
/* Lee el orden que quedo en pantalla. */
function readMdOrder() {
  const next = {};
  MD_ZONES.forEach(([zone, , max]) => {
    next[zone] = Array.from($("#mdCards").querySelectorAll('.md-zone[data-zone="' + zone + '"] .dk-card')).map((c) => Number(c.dataset.id));
    if (next[zone].length > max && next[zone].length > md.cards[zone].length) next.full = true;
  });
  if (next.full) mdSay("Esa sección está llena.", "err"); else { md.cards = next; md.dirty = true; }
  md.sel = null; drawMdCards(); drawMdSelected();
}
function drawMdSelected() {
  const bar = $("#mdSel"); bar.textContent = "";
  const s = md.sel, id = s && md.cards[s.zone][s.i];
  bar.hidden = !md.edit || id === undefined || id === null;
  if (bar.hidden) return;
  const list = md.cards[s.zone];
  const done = () => { md.dirty = true; drawMdCards(); drawMdSelected(); };
  bar.appendChild(el("b", null, cardLabel(id)));
  const tools = el("div", "tools");
  [["◀", -1, "Mover antes"], ["▶", 1, "Mover después"]].forEach(([icon, step, name]) => {
    const b = mdButton(icon, "small", () => {
      const to = s.i + step; if (to < 0 || to >= list.length) return;
      list[s.i] = list[to]; list[to] = id; s.i = to; done();
    });
    b.setAttribute("aria-label", name); tools.appendChild(b);
  });
  const other = s.zone === "side" ? (isExtraCard(id) ? "extra" : "main") : "side";
  tools.appendChild(mdButton("Pasar al " + { main: "Main", extra: "Extra", side: "Side" }[other], "small", () => {
    const max = MD_ZONES.find((z) => z[0] === other)[2];
    if (md.cards[other].length >= max) return mdSay("Esa sección está llena.", "err");
    list.splice(s.i, 1); md.cards[other].push(id); md.sel = null; done();
  }));
  tools.appendChild(mdButton("+1 copia", "small", () => addToMd(id, s.zone, s.i + 1)));
  tools.appendChild(mdButton("★ Usar de portada", "small", () => { md.cover = id; mdSay("Portada elegida. Falta guardar.", "ok"); done(); }));
  tools.appendChild(mdButton("Quitar", "small", () => { list.splice(s.i, 1); md.sel = null; done(); }));
  bar.appendChild(tools);
}
function addToMd(id, zone, at) {
  const [, , max] = MD_ZONES.find((z) => z[0] === zone);
  const same = [].concat(md.cards.main, md.cards.extra, md.cards.side).filter((x) => cardLabel(x) === cardLabel(id)).length;
  if (same >= 3) return mdSay("Ya tenés 3 copias de " + cardLabel(id) + ".", "err");
  if (md.cards[zone].length >= max) return mdSay("Esa sección está llena.", "err");
  md.cards[zone].splice(at === undefined ? md.cards[zone].length : at, 0, id);
  md.dirty = true; mdSay(cardLabel(id) + " agregada. Falta guardar.", "ok");
  drawMdCards(); drawMdSelected();
}
/* Monstruos, magias y trampas; dentro de cada grupo, por nombre. */
function sortMd() {
  const kind = (id) => (cardInfo[id] && cardInfo[id].kind) || 4;
  MD_ZONES.forEach(([zone]) => md.cards[zone].sort((a, b) => kind(a) - kind(b) || cardLabel(a).localeCompare(cardLabel(b))));
  md.sel = null; md.dirty = true; drawMdCards(); drawMdSelected();
}
async function searchMd() {
  const q = clean($("#mdSearch").value), found = $("#mdFound"); if (!q) return;
  found.textContent = "Buscando…";
  try {
    const r = await fetch("https://db.ygoprodeck.com/api/v7/cardinfo.php?num=12&offset=0&fname=" + encodeURIComponent(q));
    const cards = r.ok ? (await r.json()).data || [] : [];
    found.textContent = cards.length ? "" : "No encontré cartas con ese nombre en inglés.";
    cards.forEach((card) => {
      const id = card.card_images[0].id;
      cardInfo[id] = { name: card.name, extra: /Fusion|Synchro|XYZ|Link/i.test(card.type), kind: /Spell/i.test(card.type) ? 2 : /Trap/i.test(card.type) ? 3 : 1 };
      const b = el("button", "dk-card", card.name); b.type = "button"; b.title = card.name; found.appendChild(b);
      cardImage(id).then((url) => { if (!url) return; const img = el("img"); img.src = url; img.alt = card.name; b.appendChild(img); });
      b.addEventListener("click", () => addToMd(id, $("#mdToSide").checked ? "side" : isExtraCard(id) ? "extra" : "main"));
    });
  } catch (e) { found.textContent = "No se pudo buscar. Probá de nuevo."; }
}
async function saveMd(button) {
  button.disabled = true; mdSay("Guardando…");
  const all = [].concat(md.cards.main, md.cards.extra, md.cards.side);
  if (!all.length) { button.disabled = false; return mdSay("El mazo quedó vacío. Agregá cartas o borrá el mazo.", "err"); }
  const cards = Object.assign({}, md.cards);
  if (md.cover && all.includes(md.cover)) cards.cover = md.cover;
  const row = { name: md.name || md.deck.name, cards: cards };
  const r = await sb.from("saved_decks").update(row).eq("id", md.deck.id);
  if (r.error) { button.disabled = false; return mdSay("No se pudo guardar: " + r.error.message, "err"); }
  md.deck = Object.assign({}, md.deck, row); md.name = row.name; md.edit = false; md.dirty = false; md.sel = null;
  mdSay("Cambios guardados.", "ok"); drawMd();
  await load();
}
$("#mdName").addEventListener("input", (e) => { md.name = clean(e.target.value); md.dirty = true; $("#mdTitle").textContent = md.name; });
$("#mdFind").addEventListener("click", searchMd);
$("#mdSearch").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); searchMd(); } });
/* Cerrar con cambios sin guardar pide confirmar. */
let mdLeaving = 0;
function closeMd(e) {
  if (md && md.dirty && Date.now() - mdLeaving > 5000) {
    mdLeaving = Date.now(); mdSay("Hay cambios sin guardar. Tocá Cerrar otra vez para descartarlos.", "err");
    if (e) e.preventDefault();
    return;
  }
  mdLeaving = 0; $("#mdDlg").close();
}
$("#mdClose").addEventListener("click", () => closeMd());
$("#mdDlg").addEventListener("cancel", closeMd);

function upMsg(text, kind) { const m = $("#upStatus"); m.textContent = text || ""; m.className = "status" + (kind ? " " + kind : ""); }
$("#upFile").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f) return;
  $("#upText").value = (await f.text()).slice(0, 5000);
  if (!clean($("#upName").value)) $("#upName").value = f.name.replace(/\.(ydk|txt)$/i, "").slice(0, 40);
});
/* Las opciones de banlist salen del deck builder: TCG, OCG, Genesys, Trinity y las listas propias. */
async function fillFormats(sel, value) {
  if (!builder) return;
  try { await builder.lab.ensure(); } catch (e) { return; }
  const keep = value || sel.value || "tcg"; sel.textContent = "";
  builder.lab.formats().forEach(([v, t]) => { const o = el("option", null, t); o.value = v; sel.appendChild(o); });
  sel.value = Array.from(sel.options).some((o) => o.value === keep) ? keep : "tcg";
}
$("#upBox").addEventListener("toggle", () => { if ($("#upBox").open) fillFormats($("#upFormat")); });
$("#upForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = clean($("#upName").value), text = $("#upText").value.trim();
  if (!name || !text) return upMsg("Poné un nombre y el mazo.", "err");
  upMsg("Guardando…");
  try {
    const list = await parseDeck(text);
    // El codigo de Omega trae el Extra mezclado con el Main: se separa mirando el tipo de cada carta.
    try { await fetchCards(Array.from(new Set(list.main)).filter((id) => !cardInfo[id])); } catch (x) {}
    const isExtra = (id) => cardInfo[id] && cardInfo[id].extra;
    const cards = { main: list.main.filter((id) => !isExtra(id)), extra: list.extra.concat(list.main.filter(isExtra)), side: list.side };
    const r = await sb.from("saved_decks").insert({ name: name, format: $("#upFormat").value || "tcg", cards: cards });
    if (r.error) throw r.error;
    $("#upForm").reset(); $("#upBox").open = false; upMsg("Mazo subido.", "ok");
    await load();
  } catch (err) { upMsg(err.message, "err"); }
});
document.querySelector("nav button[data-view=profile]").addEventListener("click", () => load());

/* ---------- respaldo ---------- */
async function everything(table, columns) {
  let out = [];
  for (let from = 0; ; from += 1000) {          // Supabase entrega de a 1000 filas
    const r = await sb.from(table).select(columns).range(from, from + 999);
    if (r.error) throw new Error(table + ": " + r.error.message);
    out = out.concat(r.data);
    if (r.data.length < 1000) return out;
  }
}
$("#backup").addEventListener("click", async () => {
  const btn = $("#backup"); btn.disabled = true; btn.textContent = "Preparando…";
  try {
    const copy = { fecha: new Date().toISOString() };
    for (const t of [["profiles", "*"], ["duels", "*"], ["duel_players", "*"], ["confirmations", "*"], ["deck_votes", "*"], ["saved_decks", "*"], ["banlists", "*"]]) copy[t[0]] = await everything(t[0], t[1]);
    // Si todavia no existe alguna de estas tablas, el respaldo se hace igual.
    for (const t of ["tournaments", "tournament_entries", "achievements"]) { try { copy[t] = await everything(t, "*"); } catch (e) {} }
    const a = el("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(copy, null, 1)], { type: "application/json" }));
    a.download = "respaldo-gordos-" + copy.fecha.slice(0, 10) + ".json"; a.click(); URL.revokeObjectURL(a.href);
    banner("");
  } catch (e) { banner("No se pudo hacer el respaldo: " + e.message); }
  btn.disabled = false; btn.textContent = "Descargar respaldo";
});

function renderDecks(st) {
  const box = $("#d-list"); box.textContent = "";
  const vt = voteTotals();
  const all = Array.from(st.decks.entries()).sort((a, b) => (b[1].n - a[1].n));
  if (!all.length) { box.appendChild(emptyMsg("Todavía no hay mazos", "Anotá el mazo de cada jugador al guardar un duelo.")); return; }
  const rows = all.map((entry) => {
    const k = entry[0], d = entry[1], v = vt.get(k) || { up: 0, down: 0, mine: 0 };
    const tr = el("tr");
    tr.appendChild(cell(d.name, "name")); tr.appendChild(cell(d.n)); tr.appendChild(cell(pct(d.w, d.n) + "%"));
    const td = el("td");
    const up = el("button", "small" + (v.mine === 1 ? " on" : ""), "Me gusta " + v.up); up.type = "button";
    const dn = el("button", "small" + (v.mine === -1 ? " on" : ""), "No me gusta " + v.down); dn.type = "button";
    up.addEventListener("click", () => vote(k, d.name, 1, v.mine));
    dn.addEventListener("click", () => vote(k, d.name, -1, v.mine));
    td.appendChild(up); td.appendChild(document.createTextNode(" ")); td.appendChild(dn); tr.appendChild(td);
    return tr;
  });
  box.appendChild(table(["Mazo", "Usos", "% G", "Tu voto"], rows));
}

function updateLists(st) {
  const dl = $("#formatsList"); dl.textContent = "";
  Array.from(st.formats.values()).map((f) => f.name).sort().forEach((v) => { const o = el("option"); o.value = v; dl.appendChild(o); });
}

function renderAll() {
  const st = compute();
  redrawRooms(); renderGeneral(st); renderHistory(); renderProfile(st); logros.render(st.people, profileIdent); renderUploaded(); renderDecks(st); updateLists(st); tiers.render(); goty.render();
  if (me && !prefilled && !$("#a1").value) {
    const n = profileName(me.id); if (n) { $("#a1").value = n; $("#a1").dataset.uid = me.id; prefilled = true; syncLabels(); }
  }
}

/* ---------- datos ---------- */
/* Trae todos los duelos de a tandas (Supabase entrega hasta 1000 por pedido). */
async function allDuels() {
  let out = [];
  for (let from = 0; ; from += 1000) {
    const r = await sb.from("duels").select("*, duel_players(*), confirmations(user_id)").order("created_at", { ascending: false }).range(from, from + 999);
    if (r.error) return r;
    out = out.concat(r.data || []);
    if ((r.data || []).length < 1000) return { data: out, error: null };
  }
}
/* Muestra u oculta cosas segun el rol. Lo que importa de verdad lo controla Supabase (admin.sql). */
function applyPerms() {
  ["duels", "decks", "banlists", "torneos", "tiers", "logros"].forEach((p) => document.body.classList.toggle("no-" + p, !can(p)));
  const role = admin && !admin.missing() ? admin.role() : "jugador";
  const rb = $("#myRole"); rb.textContent = role === "jugador" ? "" : ({ admin: "Admin ⚙", espectador: "Espectador", bloqueado: "Bloqueado" }[role] || ""); rb.hidden = role === "jugador"; rb.disabled = role !== "admin"; rb.title = role === "admin" ? "Abrir el panel de administración" : "";
  const isA = !!admin && admin.isAdmin();
  if (!isA && !$("#view-admin").hidden) document.querySelector("nav button[data-view=general]").click();
  if (!can("duels") && !$("#view-new").hidden) document.querySelector("nav button[data-view=general]").click();
  const blocked = role === "bloqueado";
  $("#blockedMsg").hidden = !blocked; $("#app").hidden = blocked || !session; $("#menu").hidden = blocked || !session;
}

async function load() {
  if (!sb || !session) return;
  const res = await Promise.all([
    sb.from("profiles").select("*"),
    allDuels(),
    sb.from("deck_votes").select("*"),
    sb.from("saved_decks").select("*").order("created_at", { ascending: false }).limit(500),
    torneos.load(),
    logros.load(),
    tiers.load(),
    admin.load(),
    goty.load()
  ]);
  const err = res[0].error || res[1].error || res[2].error;
  if (err) { banner("No se pudieron leer los datos: " + err.message + ". Revisá que corriste el archivo setup.sql."); return; }
  banner("");
  uploaded = (res[3] && res[3].data) || [];
  profiles = res[0].data || []; const all = res[1].data || [];
  rooms = all.filter((d) => d.winner === "pending"); duels = all.filter((d) => d.winner !== "pending" && d.winner !== "void");
  voided = all.filter((d) => d.winner === "void");      // no cuentan en las estadisticas
  votes = res[2].data || [];
  applyPerms();
  renderAll();
  admin.render();
}

async function toggleConfirm(duelId, mine, btn) {
  btn.disabled = true;
  const r = mine
    ? await sb.from("confirmations").delete().eq("duel_id", duelId).eq("user_id", me.id)
    : await sb.from("confirmations").insert({ duel_id: duelId, user_id: me.id });
  if (r.error) banner("No se pudo guardar tu confirmación: " + r.error.message);
  await load();
}
async function vote(deckKey, deckName, value, current) {
  const r = current === value
    ? await sb.from("deck_votes").delete().eq("deck_key", deckKey).eq("user_id", me.id)
    : await sb.from("deck_votes").upsert({ deck_key: deckKey, deck_name: deckName, user_id: me.id, value: value }, { onConflict: "deck_key,user_id" });
  if (r.error) banner("No se pudo guardar tu voto: " + r.error.message);
  await load();
}
async function removeDuel(id) {
  const r = await sb.from("duels").delete().eq("id", id);
  if (r.error) banner("No se pudo borrar: " + r.error.message);
  await load();
}

/* ---------- formulario ---------- */
/* Cuantos jugadores tiene cada lado. "tag" es el 2 contra 2 (se mantiene el nombre por los duelos ya guardados). */
const KINDS = {
  "1v1": { a: 1, b: 1, tag: "1 vs 1" },
  "2v1": { a: 2, b: 1, tag: "2 vs 1" },
  "tag": { a: 2, b: 2, tag: "Tag" },
  "3v3": { a: 3, b: 3, tag: "3 vs 3" }
};
function activeSlots() {
  const k = KINDS[$("#kind").value], out = [];
  ["a", "b"].forEach((side) => { for (let i = 1; i <= k[side]; i++) out.push({ side: side, id: side + i }); });
  return out;
}
function syncLabels() {
  const k = KINDS[$("#kind").value];
  ["a", "b"].forEach((side) => {
    for (let i = 1; i <= 3; i++) {
      $("#" + side + i + "box").hidden = i > k[side];
      $("#" + side + i + "l").textContent = k[side] > 1 ? "Jugador " + i : "Jugador";
    }
  });
  const names = (side) => activeSlots().filter((x) => x.side === side).map((x) => clean($("#" + x.id).value) || "?").join(" y ");
  $("#wat").textContent = "Gana " + names("a");
  $("#wbt").textContent = "Gana " + names("b");
  const sel = $("#timeout"), was = sel.value;
  sel.textContent = "";
  const none = el("option", null, "Nadie"); none.value = ""; sel.appendChild(none);
  activeSlots().forEach((x) => {
    const name = clean($("#" + x.id).value); if (!name) return;
    const o = el("option", null, name); o.value = x.id; sel.appendChild(o);
  });
  sel.value = was; if (sel.selectedIndex < 0) sel.value = "";
}
/* Si alguien se quedo sin tiempo gana el otro lado; si se marca otra cosa, se borra. */
$("#timeout").addEventListener("change", (e) => {
  if (!e.target.value) return;
  const other = e.target.value[0] === "a" ? "b" : "a";
  document.querySelector("input[name=winner][value=" + other + "]").checked = true;
});
document.querySelectorAll("input[name=winner]").forEach((x) => x.addEventListener("change", () => {
  const t = $("#timeout").value;
  if (t && (x.value === t[0] || (x.value !== "a" && x.value !== "b"))) $("#timeout").value = "";
}));
$("#kind").addEventListener("input", syncLabels);

/* ---------- buscadores ---------- */
const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/* Lista de arquetipos de Yu-Gi-Oh! (YGOPRODeck, gratis y sin clave). Se guarda 7 días en el navegador. */
const ARCH_URL = "https://db.ygoprodeck.com/api/v7/archetypes.php";
const ARCH_STORE = "gc-arquetipos";
let archetypes = [], archState = "idle";
async function loadArchetypes() {
  if (archState === "loading" || archState === "ok") return;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(ARCH_STORE)); } catch (e) {}
  if (saved && saved.list && saved.list.length) {
    archetypes = saved.list;
    if (Date.now() - saved.t < 7 * 864e5) { archState = "ok"; return; }
  }
  archState = "loading";
  try {
    const r = await fetch(ARCH_URL);
    if (!r.ok) throw new Error(r.status);
    archetypes = (await r.json()).map((x) => x.archetype_name).filter(Boolean);
    archState = "ok";
    try { localStorage.setItem(ARCH_STORE, JSON.stringify({ t: Date.now(), list: archetypes })); } catch (e) {}
  } catch (e) { archState = "error"; }
  document.dispatchEvent(new Event("arquetipos"));
}

/* Filtra por lo escrito; primero los que empiezan así. */
function search(items, q) {
  const n = norm(q);
  if (!n) return items;
  const starts = [], has = [];
  items.forEach((it) => { const i = norm(it.name).indexOf(n); if (i === 0) starts.push(it); else if (i > 0) has.push(it); });
  return starts.concat(has);
}

function playerItems(input) {
  const taken = new Set();
  activeSlots().forEach((x) => { const o = $("#" + x.id); if (o !== input && clean(o.value)) taken.add(o.dataset.uid || "n:" + key(o.value)); });
  const items = profiles.map((p) => ({ name: p.name, uid: p.id, avatar: safeImg(p.avatar_url), hint: "registrado" }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const known = new Set(profiles.map((p) => key(p.name)));
  Array.from(compute().people.values())
    .filter((p) => !p.userId && !known.has(key(p.name)))
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach((p) => items.push({ name: p.name, uid: "", hint: "invitado" }));
  return items.filter((it) => !taken.has(it.uid || "n:" + key(it.name)));
}

function deckItems(input) {
  const st = compute();
  const m = input && /^([ab][123])d$/.exec(input.id);
  let mine = [];
  if (m) {
    const pi = $("#" + m[1]);
    const uid = pi.dataset.uid || resolveUser(pi.value);
    const p = st.people.get(uid ? "u:" + uid : "n:" + key(pi.value));
    if (p) mine = Array.from(p.decks.values()).sort((x, y) => y.n - x.n).map((d) => ({ name: d.name, hint: "usado " + d.n + (d.n === 1 ? " vez" : " veces") }));
  }
  const seen = new Set(mine.map((d) => norm(d.name)));
  const used = Array.from(st.decks.values()).sort((x, y) => y.n - x.n).filter((d) => !seen.has(norm(d.name))).map((d) => ({ name: d.name, hint: "ya usado" }));
  used.forEach((d) => seen.add(norm(d.name)));
  return mine.concat(used, archetypes.filter((n) => !seen.has(norm(n))).map((n) => ({ name: n, hint: "" })));
}

function combo(input, isDeck, source) {
  const list = el("div", "combo-list"); list.id = input.id + "-list"; list.hidden = true; list.setAttribute("role", "listbox");
  input.parentNode.appendChild(list);
  input.setAttribute("role", "combobox"); input.setAttribute("aria-controls", list.id); input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false"); input.autocomplete = "off";
  let shown = [], active = -1, query = "";

  function close() { list.hidden = true; active = -1; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); }
  function mark(i) {
    active = i;
    list.querySelectorAll(".combo-opt").forEach((o, n) => { o.classList.toggle("active", n === i); o.setAttribute("aria-selected", n === i ? "true" : "false"); });
    const o = list.querySelectorAll(".combo-opt")[i];
    if (o) { input.setAttribute("aria-activedescendant", o.id); o.scrollIntoView({ block: "nearest" }); }
  }
  function pick(it) {
    input.value = it.name;
    if (!isDeck) input.dataset.uid = it.uid || "";
    close(); syncLabels();
  }
  function open() {
    const all = source ? source() : isDeck ? deckItems(input) : playerItems(input);
    shown = search(all, query).slice(0, 40);
    const typed = clean(query);
    if (typed && !all.some((it) => norm(it.name) === norm(typed))) {
      shown.push({ name: typed, uid: "", label: "Usar «" + typed + "»", hint: isDeck ? "mazo manual" : "invitado" });
    }
    list.textContent = ""; active = -1;
    shown.forEach((it, i) => {
      const o = el("div", "combo-opt"); o.id = list.id + "-" + i; o.setAttribute("role", "option");
      if (it.avatar) { const img = el("img", "avatar"); img.src = it.avatar; img.alt = ""; o.appendChild(img); }
      o.appendChild(el("span", "txt", it.label || it.name));
      if (it.hint) o.appendChild(el("span", "hint", it.hint));
      o.addEventListener("mousedown", (e) => e.preventDefault());
      o.addEventListener("click", () => pick(it));
      list.appendChild(o);
    });
    if (isDeck && archState === "loading") list.appendChild(el("div", "combo-msg", "Cargando la lista de mazos…"));
    if (isDeck && archState === "error" && !archetypes.length) list.appendChild(el("div", "combo-msg", "No se pudo cargar la lista. Podés escribir el mazo igual."));
    list.hidden = !list.childNodes.length;
    input.setAttribute("aria-expanded", list.hidden ? "false" : "true");
    if (typed && shown.length) mark(0);
  }

  input.addEventListener("focus", () => { if (isDeck) loadArchetypes(); query = ""; input.select(); open(); });
  input.addEventListener("click", () => { if (list.hidden) { query = ""; open(); } });
  input.addEventListener("input", () => { delete input.dataset.uid; query = input.value; open(); syncLabels(); });
  input.addEventListener("blur", close);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (list.hidden) { open(); return; }
      if (shown.length) mark((active + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length);
    } else if (e.key === "Enter" && !list.hidden && active >= 0) { e.preventDefault(); pick(shown[active]); }
    else if (e.key === "Escape") close();
  });
  if (isDeck) document.addEventListener("arquetipos", () => { if (document.activeElement === input) open(); });
}
["a1", "a2", "a3", "b1", "b2", "b3"].forEach((id) => { combo($("#" + id), false); combo($("#" + id + "d"), true); });
combo($("#dkName"), true);
combo($("#acDeck"), true);

function resolveUser(name) {
  const k = key(name); const p = profiles.find((x) => key(x.name) === k); return p ? p.id : null;
}
function sendDiscord(text) {
  if (!DISCORD_WEBHOOK) return;
  fetch(DISCORD_WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: text }) }).catch(() => {});
}

/* Carga de nuevo jugadores, mazos y formato del duelo mas reciente, para la revancha. */
$("#repeat").addEventListener("click", () => {
  const d = rooms.concat(duels, voided).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
  if (!d) { setStatus("Todavía no hay ningún duelo para repetir.", "err"); return; }
  $("#kind").value = d.kind; $("#format").value = d.format || "";
  if (d.platform) $("#platform").value = d.platform;
  ["a", "b"].forEach((side) => {
    (d.duel_players || []).filter((p) => p.side === side).forEach((p, i) => {
      const input = $("#" + side + (i + 1));
      input.value = (p.user_id && profileName(p.user_id)) || p.player_name;
      if (p.user_id) input.dataset.uid = p.user_id; else delete input.dataset.uid;
      $("#" + side + (i + 1) + "d").value = p.deck || "";
    });
  });
  document.querySelectorAll("input[name=winner]").forEach((x) => { x.checked = false; });
  syncLabels(); setStatus("Listo, cargué el último duelo.", "ok");
});

$("#duelForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb || !me) { setStatus("Tenés que entrar con Discord primero.", "err"); return; }
  const kind = $("#kind").value;
  const rows = []; const seen = new Set();
  for (const s of activeSlots()) {
    const input = $("#" + s.id);
    const name = clean(input.value);
    if (!name) { setStatus("Completá el nombre de todos los jugadores.", "err"); return; }
    const uid = input.dataset.uid || resolveUser(name);
    const ident = uid ? "u:" + uid : "n:" + key(name);
    if (seen.has(ident)) { setStatus("Un mismo jugador no puede estar dos veces en el duelo.", "err"); return; }
    seen.add(ident);
    rows.push({ side: s.side, player_name: name, user_id: uid, deck: clean($("#" + s.id + "d").value), slot: s.id });
  }
  const w = document.querySelector("input[name=winner]:checked");
  const result = w ? w.value : "pending";
  const slow = w ? $("#timeout").value : "";
  rows.forEach((r) => { if (slow) r.timeout = r.slot === slow; delete r.slot; });
  const btn = $("#save"); btn.disabled = true; setStatus("Guardando…", "");
  const ins = await sb.from("duels").insert({
    kind: kind, format: clean($("#format").value), platform: $("#platform").value,
    note: clean($("#note").value), winner: result
  }).select("id").single();
  if (ins.error) { setStatus(/duels_winner_check/.test(ins.error.message) ? "Falta actualizar la base: corré invalida.sql en Supabase." : /duels_kind_check/.test(ins.error.message) ? "Falta actualizar la base: corré actualizar.sql en Supabase para usar 2 contra 1 y 3 contra 3." : "No se pudo guardar: " + ins.error.message, "err"); btn.disabled = false; return; }
  const pl = await sb.from("duel_players").insert(rows.map((r) => Object.assign({ duel_id: ins.data.id }, r)));
  if (pl.error) {
    await sb.from("duels").delete().eq("id", ins.data.id);
    setStatus(/timeout/.test(pl.error.message) ? "Falta correr torneos.sql en Supabase." : "No se pudo guardar los jugadores: " + pl.error.message, "err"); btn.disabled = false; return;
  }
  if (w) {
    const A = rows.filter((r) => r.side === "a").map((r) => r.player_name + (r.deck ? " (" + r.deck + ")" : "")).join(" + ");
    const B = rows.filter((r) => r.side === "b").map((r) => r.player_name + (r.deck ? " (" + r.deck + ")" : "")).join(" + ");
    const fmt = clean($("#format").value);
    const winTxt = result === "void" ? "Partida inválida (se crasheó Omega)" : result === "draw" ? "Empate" : "Ganó " + rows.filter((r) => r.side === result).map((r) => r.player_name).join(" + ");
    sendDiscord("**Duelo" + (kind === "1v1" ? "" : " " + KINDS[kind].tag) + (fmt ? " (" + fmt + ")" : "") + "**: " + A + " vs " + B + "\n" + winTxt + "\nConfirmá que lo viste: " + pageUrl());
  }
  if (w) w.checked = false;
  $("#timeout").value = "";
  $("#note").value = "";
  setStatus(w ? "Duelo guardado en el historial." : "", "ok");
  btn.disabled = false;
  await load();
  if (!w) { show("general"); window.scrollTo(0, 0); }
});

/* ---------- navegación y sesión ---------- */
function show(v) {
  view = v;
  remember("gc-vista", v);
  document.querySelectorAll(".view").forEach((s) => { s.hidden = s.id !== "view-" + v; });
  document.querySelectorAll("nav button").forEach((b) => b.setAttribute("aria-current", b.dataset.view === v ? "page" : "false"));
}
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => show(b.dataset.view)));
const torneos = sb ? initTorneos({ sb: sb, $: $, el: el, clean: clean, key: key, me: () => me, profiles: () => profiles, profileName: profileName, faceOf: faceOf, roomCard: roomCard, combo: combo, banner: banner, reload: load }) : null;
const tiers = sb ? initTiers({ can: (p) => can(p), sb: sb, $: $, el: el, clean: clean, key: key, profileName: profileName, banner: banner, reload: load, paintArt: paintArt, loadArt: loadArt,
  decksFor: (fk) => deckStats(compute(), fk),
  formats: () => { const f = new Map(); duels.forEach((d) => f.set(key(d.format || "sin formato"), clean(d.format) || "Sin formato")); return f; } }) : null;
const admin = sb ? initAdmin({ sb: sb, $: $, el: el, me: () => me, profileName: profileName, face: (id, n) => faceOf(id, n), reload: load }) : null;
const goty = sb ? initGoty({ sb: sb, $: $, el: el, clean: clean, key: key, me: () => me, profiles: () => profiles, duels: () => duels, voided: () => voided, profileName: profileName, faceOf: faceOf, banner: banner, isAdmin: () => admin.isAdmin(), reload: load }) : null;
const can = (perm) => !admin || admin.can(perm);
const logros = sb ? initLogros({ sb: sb, $: $, el: el, clean: clean, key: key, norm: norm, me: () => me, profiles: () => profiles, duels: () => duels, cups: () => torneos.results(), banner: banner, reload: load }) : null;
const builder = sb ? initBuilder({ importBanlist: async (text, name) => { document.querySelector("nav button[data-view=banlist]").click(); if (banlist) await banlist.importFile(text, name); }, openBanlist: (id) => { document.querySelector("nav button[data-view=banlist]").click(); if (banlist) banlist.open(id); }, sb: sb, $: $, el: el, norm: norm, clean: clean, cardImage: cardImage, parseDeck: parseDeck, profileName: profileName, me: () => me }) : null;
document.querySelector("nav button[data-view=builder]").addEventListener("click", () => { if (builder) builder.open(); });
const banlist = sb && builder ? initBanlist({ sb: sb, $: $, el: el, norm: norm, clean: clean, can: (p) => can(p), me: () => me, profileName: profileName, lab: () => builder.lab, image: (id) => cardImage(id),
  goBuilder: async (id) => { document.querySelector("nav button[data-view=builder]").click(); await builder.open(); await builder.lab.use(id); window.scrollTo(0, 0); } }) : null;
document.querySelector("nav button[data-view=banlist]").addEventListener("click", () => { if (banlist) banlist.open(); });
document.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => { document.querySelector("nav button[data-view=" + b.dataset.go + "]").click(); window.scrollTo(0, 0); }));
$("#profileSel").addEventListener("change", (e) => { profileIdent = e.target.value; remember("gc-perfil", profileIdent); renderAll(); });

function applySession(s) {
  session = s; me = s ? s.user : null;
  $("#login").hidden = !!s; $("#app").hidden = !s; $("#userbox").hidden = !s; $("#menu").hidden = !s;
  if (s) {
    show(view);
    load().then(() => {
      showMyHeader();
      // El deck builder carga sus cartas recien al abrirlo.
      if (!reopened && view === "builder" && builder) builder.open();
      reopened = true;
    });
  } else { profiles = []; duels = []; voided = []; rooms = []; votes = []; prefilled = false; }
}
function showMyHeader() {
  if (!me) return;
  const p = profiles.find((x) => x.id === me.id);
  $("#myName").textContent = p ? p.name : (me.user_metadata && (me.user_metadata.full_name || me.user_metadata.name)) || "";
  const img = $("#myAvatar"), url = safeImg(p && p.avatar_url);
  if (url) { img.src = url; img.hidden = false; } else { img.hidden = true; }
}

$("#loginBtn").addEventListener("click", () => {
  sb.auth.signInWithOAuth({ provider: "discord", options: { redirectTo: pageUrl() } });
});
$("#myRole").addEventListener("click", () => { if (admin && admin.isAdmin()) { document.querySelector("nav button[data-view=admin]").click(); window.scrollTo(0, 0); } });
$("#logout").addEventListener("click", async () => { await sb.auth.signOut(); });

if (!configured) {
  $("#login").hidden = true;
  banner("Falta configurar Supabase. Abrí index.html y pegá la URL y la clave arriba del todo (paso 5 de la guía).");
} else {
  sb.auth.onAuthStateChange((evt, s) => {
    if (evt === "TOKEN_REFRESHED") { session = s; return; }
    applySession(s);
  });
  sb.auth.getSession().then((r) => { if (!r.data.session) applySession(null); });
  setInterval(() => { if (session && !document.hidden) load(); }, 30000);
  syncLabels();
}
