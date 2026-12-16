/* ================= PANEL ADMIN =================
   Solo los admins lo ven. Eligen el rol de cada usuario y que puede editar.
   Los permisos de verdad los controla Supabase (admin.sql): esto es solo el panel para cambiarlos. */
export const PERMS = [
  ["duels", "Anotar duelos y poner resultados"],
  ["decks", "Subir y editar mazos"],
  ["banlists", "Crear listas de cartas"],
  ["torneos", "Crear torneos y anotarse"],
  ["tiers", "Editar la tier list manual"],
  ["logros", "Inventar logros"]
];
export const ROLES = { admin: "Admin", jugador: "Jugador", espectador: "Espectador", bloqueado: "Bloqueado" };
const HELP = {
  admin: "Puede todo y entra a este panel.",
  jugador: "Puede todo menos administrar.",
  espectador: "Solo mira y edita su perfil.",
  bloqueado: "No ve nada de la página."
};
const preset = (role, perm) => role === "admin" || role === "jugador" ? true : false;

export function initAdmin(ctx) {
  const { sb, $, el } = ctx;
  let members = [], log = [], settings = {}, missing = false;
  const drafts = new Map();     // cambios sin guardar, para que la recarga automatica no los borre

  async function load() {
    const r = await Promise.all([
      sb.from("members").select("*"),
      sb.from("app_settings").select("*"),
      sb.from("admin_log").select("*").order("edited_at", { ascending: false }).limit(30)
    ]);
    missing = !!(r[0].error || r[1].error);
    members = missing ? [] : r[0].data || [];
    settings = {}; (missing ? [] : r[1].data || []).forEach((x) => { settings[x.key] = x.value; });
    log = missing || r[2].error ? [] : r[2].data || [];
  }

  const mine = () => { const me = ctx.me(); return me ? members.find((m) => m.user_id === me.id) : null; };
  const role = () => (missing ? "jugador" : (mine() || { role: "espectador" }).role);
  const isAdmin = () => !missing && role() === "admin";
  const can = (perm) => {
    if (missing) return true;                       // sin admin.sql todo sigue como antes
    const m = mine(); if (!m) return false;
    if (m.role === "admin") return true;
    if (m.role === "bloqueado") return false;
    const o = m.perms && m.perms[perm];
    return typeof o === "boolean" ? o : m.role === "jugador";
  };
  const name = (id) => ctx.profileName(id) || "alguien";
  const day = (t) => new Date(t).toLocaleString("es-UY", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  function stateOf(m) {
    if (drafts.has(m.user_id)) return drafts.get(m.user_id);
    return { role: m.role, perms: Object.assign({}, m.perms || {}) };
  }
  const checked = (st, perm) => (st.role === "admin" ? true : st.role === "bloqueado" ? false : typeof st.perms[perm] === "boolean" ? st.perms[perm] : preset(st.role, perm));
  const same = (a, b) => a.role === b.role && PERMS.every(([p]) => checked(a, p) === checked(b, p));

  async function save(m, st, btn, msg) {
    btn.disabled = true; msg.textContent = "Guardando…"; msg.className = "status";
    const overrides = {};
    if (st.role === "jugador" || st.role === "espectador") PERMS.forEach(([p]) => { const v = checked(st, p); if (v !== preset(st.role, p)) overrides[p] = v; });
    const r = await sb.rpc("admin_set_member", { p_user: m.user_id, p_role: st.role, p_perms: overrides });
    if (r.error) { msg.textContent = r.error.message; msg.className = "status err"; btn.disabled = false; return; }
    drafts.delete(m.user_id);
    await ctx.reload();
  }

  function row(m) {
    const st = stateOf(m), orig = { role: m.role, perms: m.perms || {} };
    const card = el("div", "adm-row");
    const who = el("div", "adm-who");
    who.appendChild(ctx.face(m.user_id, name(m.user_id)));
    const nm = el("b", null, name(m.user_id)); who.appendChild(nm);
    if (ctx.me() && m.user_id === ctx.me().id) who.appendChild(el("span", "adm-you", "vos"));
    card.appendChild(who);

    const rs = el("select"); rs.setAttribute("aria-label", "Rol de " + name(m.user_id));
    Object.keys(ROLES).forEach((k) => { const o = el("option", null, ROLES[k]); o.value = k; rs.appendChild(o); });
    rs.value = st.role; card.appendChild(rs);
    card.appendChild(el("span", "adm-help", HELP[st.role]));

    const boxes = el("div", "adm-perms");
    const btn = el("button", "small solid", "Guardar"); btn.type = "button";
    const msg = el("span", "status");
    const fix = () => { btn.disabled = same(st, orig); };
    PERMS.forEach(([p, label]) => {
      const l = el("label", "adm-perm"), c = el("input"); c.type = "checkbox";
      c.checked = checked(st, p); c.disabled = st.role === "admin" || st.role === "bloqueado";
      c.addEventListener("change", () => { st.perms[p] = c.checked; drafts.set(m.user_id, st); fix(); });
      l.appendChild(c); l.appendChild(el("span", null, label)); boxes.appendChild(l);
    });
    rs.addEventListener("change", () => { st.role = rs.value; st.perms = {}; drafts.set(m.user_id, st); redraw(); });
    card.appendChild(boxes);
    const foot = el("div", "adm-foot"); foot.appendChild(btn); foot.appendChild(msg);
    if (m.updated_by) foot.appendChild(el("span", "note", "Último cambio: " + name(m.updated_by) + " · " + day(m.updated_at)));
    card.appendChild(foot);
    btn.addEventListener("click", () => save(m, st, btn, msg));
    fix();
    if (same(st, orig)) drafts.delete(m.user_id);
    return card;
  }

  let redraw = () => render(true);
  function render(force) {
    const box = $("#a-admin"); if (!box) return;
    if (!force && box.contains(document.activeElement) && /SELECT|INPUT/.test(document.activeElement.tagName)) return;
    box.textContent = "";
    if (missing) { box.appendChild(el("p", "note", "Falta correr admin.sql en Supabase.")); return; }
    if (!isAdmin()) { box.appendChild(el("p", "note", "Esta sección es solo para admins.")); return; }

    const top = el("div", "adm-top");
    const l = el("label", "f", "Los usuarios nuevos entran como");
    const ds = el("select"); [["espectador", "Espectador (solo mira)"], ["jugador", "Jugador (puede editar)"], ["bloqueado", "Bloqueado (hasta que lo apruebes)"]].forEach(([v, t]) => { const o = el("option", null, t); o.value = v; ds.appendChild(o); });
    ds.value = settings.default_role || "espectador";
    const dmsg = el("span", "status");
    ds.addEventListener("change", async () => {
      const r = await sb.rpc("admin_set_default", { p_role: ds.value });
      if (r.error) { dmsg.textContent = r.error.message; dmsg.className = "status err"; return; }
      dmsg.textContent = "Guardado"; dmsg.className = "status ok"; await ctx.reload();
    });
    l.appendChild(ds); top.appendChild(l); top.appendChild(dmsg); box.appendChild(top);
    box.appendChild(el("p", "note", "Elegí un rol y después sacá o agregá permisos sueltos. Los cambios valen en cuanto tocás Guardar."));

    const order = { admin: 0, jugador: 1, espectador: 2, bloqueado: 3 };
    const list = el("div", "adm-list");
    members.slice().sort((a, b) => order[a.role] - order[b.role] || name(a.user_id).localeCompare(name(b.user_id))).forEach((m) => list.appendChild(row(m)));
    box.appendChild(list);

    const hist = el("details", "bar"); hist.appendChild(el("summary", null, "Historial de cambios (" + log.length + ")"));
    const ul = el("ul", "tier-log");
    if (!log.length) ul.appendChild(el("li", null, "Todavía no se cambió nada."));
    log.forEach((e) => ul.appendChild(el("li", null, e.note ? name(e.edited_by) + ": " + e.note + " · " + day(e.edited_at)
      : name(e.edited_by) + " dejó a " + name(e.target) + " como " + (ROLES[e.role] || e.role).toLowerCase()
        + (e.perms && Object.keys(e.perms).length ? " (" + PERMS.filter(([p]) => p in e.perms).map(([p, t]) => (e.perms[p] ? "+" : "−") + t.toLowerCase()).join(", ") + ")" : "") + " · " + day(e.edited_at))));
    hist.appendChild(ul); box.appendChild(hist);
  }
  return { load: load, render: render, can: can, role: role, isAdmin: isAdmin, missing: () => missing };
}
