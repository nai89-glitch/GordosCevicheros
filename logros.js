/* ================= LOGROS =================
   Se calculan solos a partir de los duelos guardados, asi que tambien cuentan los viejos.
   Los de la lista FIJOS vienen con la pagina; los demas los inventan ustedes (tabla achievements). */
const FIJOS = [
  ["🎴", "Se estrenó", "played", 1], ["🎮", "Habitué", "played", 25], ["🛋️", "Sin vida social", "played", 100],
  ["⭐", "Primera victoria", "won", 1], ["⚔️", "Duelista serio", "won", 25], ["👑", "Rey cevichero", "won", 100],
  ["🥊", "Saco de boxeo", "lost", 10], ["😭", "Sufridor profesional", "lost", 50], ["🪦", "Leyenda del sufrimiento", "lost", 100],
  ["🔥", "En llamas", "streakw", 5], ["🐈‍⬛", "Mufado", "streakl", 5],
  ["⏰", "¿Y el reloj?", "timeout", 1], ["🐢", "Tortuga", "timeout", 10],
  ["🤝", "Pacifista", "draw", 5],
  ["🏆", "Campeón", "cups", 1], ["💎", "Tricampeón", "cups", 3], ["🔦", "Farolito", "lasts", 1]
].map(([icon, name, metric, goal]) => ({ id: "f-" + name, icon, name, metric, goal, scope: "all", value: "" }));

export function initLogros(ctx) {
  const { sb, $, el, clean, key, norm } = ctx;
  let custom = [], missing = false, armed = null;

  async function load() {
    const r = await sb.from("achievements").select("*").order("created_at", { ascending: true }).limit(200);
    missing = !!r.error;
    custom = r.data || [];
  }

  const idOf = (p) => (p.user_id ? "u:" + p.user_id : "n:" + key(p.player_name));
  const cupsOnly = (m) => m === "cups" || m === "lasts";

  function text(a, names) {
    const n = a.goal, s = n === 1 ? "" : "s";
    const base = {
      played: "Jugá " + n + " duelo" + s, won: "Ganá " + n + " duelo" + s, lost: "Perdé " + n + " duelo" + s,
      draw: "Empatá " + n + " duelo" + s, timeout: "Perdé por tiempo " + n + (n === 1 ? " vez" : " veces"),
      streakw: "Ganá " + n + " seguidos", streakl: "Perdé " + n + " seguidos",
      cups: "Ganá " + n + " torneo" + s, lasts: "Salí último en " + n + " liga" + s
    }[a.metric] || "";
    const who = names.get(a.value) || (a.value || "").replace(/^n:/, "");
    const extra = { with: " con " + who + " en tu equipo", against: " contra " + who, deck: " usando " + a.value, cup: " en torneos" }[a.scope] || "";
    return base + (cupsOnly(a.metric) ? "" : extra);
  }

  /* Cuanto lleva una persona. mine = sus duelos, del mas viejo al mas nuevo. */
  function progress(a, ident, mine, cups) {
    if (cupsOnly(a.metric)) return cups.filter((c) => (a.metric === "cups" ? c.champion : c.last) === ident).length;
    let count = 0, run = 0, best = 0;
    mine.forEach(({ d, me }) => {
      const others = (d.duel_players || []).filter((p) => p !== me);
      if (a.scope === "with" && !others.some((p) => p.side === me.side && idOf(p) === a.value)) return;
      if (a.scope === "against" && !others.some((p) => p.side !== me.side && idOf(p) === a.value)) return;
      if (a.scope === "deck" && !(norm(a.value) && norm(me.deck).includes(norm(a.value)))) return;
      if (a.scope === "cup" && !d.tournament_id) return;
      const won = d.winner === me.side, lost = d.winner !== "draw" && !won;
      if (a.metric === "streakw" || a.metric === "streakl") {
        run = (a.metric === "streakw" ? won : lost) ? run + 1 : 0;
        best = Math.max(best, run);
      } else if (a.metric === "played" || (a.metric === "won" && won) || (a.metric === "lost" && lost) || (a.metric === "draw" && d.winner === "draw") || (a.metric === "timeout" && lost && me.timeout)) count++;
    });
    return a.metric.startsWith("streak") ? best : count;
  }

  function render(people, ident) {
    const box = $("#p-badges"); box.textContent = "";
    const names = new Map(Array.from(people.values()).map((p) => [p.ident, p.name]));
    ctx.profiles().forEach((p) => names.set("u:" + p.id, p.name));

    // Opciones del formulario
    const sel = $("#acWho"), was = sel.value, sig = Array.from(names).map((x) => x.join()).join("|");
    if (sel.dataset.sig !== sig) {
      sel.dataset.sig = sig; sel.textContent = "";
      Array.from(names).sort((a, b) => a[1].localeCompare(b[1])).forEach(([id, name]) => { const o = el("option", null, name); o.value = id; sel.appendChild(o); });
      if (was) sel.value = was;
    }
    $("#acBox").hidden = missing;

    const byPerson = new Map(Array.from(names.keys()).map((id) => [id, []]));
    ctx.duels().slice().sort((a, b) => (a.created_at < b.created_at ? -1 : 1)).forEach((d) => {
      (d.duel_players || []).forEach((p) => { const list = byPerson.get(idOf(p)); if (list) list.push({ d: d, me: p }); });
    });
    const cups = ctx.cups();
    const me = ctx.me();
    const all = FIJOS.concat(custom).map((a) => {
      const have = progress(a, ident, byPerson.get(ident) || [], cups);
      const owners = Array.from(byPerson).filter(([id, mine]) => progress(a, id, mine, cups) >= a.goal).map(([id]) => names.get(id));
      return { a: a, have: have, done: have >= a.goal, owners: owners };
    }).sort((x, y) => (y.done - x.done) || (y.have / y.a.goal - x.have / x.a.goal));

    $("#p-badgeCount").textContent = all.filter((x) => x.done).length + " de " + all.length;
    if (missing) box.appendChild(el("p", "note", "Para inventar logros propios falta correr logros.sql en Supabase."));
    const grid = el("div", "badges");
    all.forEach(({ a, have, done, owners }) => {
      const card = el("div", "badge" + (done ? " done" : ""));
      card.appendChild(el("span", "bicon", a.icon));
      const info = el("div", "binfo");
      info.appendChild(el("b", null, a.name));
      info.appendChild(el("span", "note", text(a, names)));
      const bar = el("div", "bbar"), fill = el("i"); fill.style.width = Math.min(100, Math.round((have / a.goal) * 100)) + "%"; bar.appendChild(fill);
      info.appendChild(bar);
      info.appendChild(el("span", "bnum", done ? "¡Desbloqueado!" : have + " / " + a.goal));
      if (owners.length) info.appendChild(el("span", "note", "Lo tiene: " + owners.join(", ")));
      if (me && a.owner === me.id) {
        const del = el("button", "small", armed === a.id ? "¿Seguro?" : "Borrar logro"); del.type = "button";
        del.addEventListener("click", async () => {
          if (armed !== a.id) { armed = a.id; del.textContent = "¿Seguro?"; setTimeout(() => { armed = null; del.textContent = "Borrar logro"; }, 4000); return; }
          armed = null;
          const r = await sb.from("achievements").delete().eq("id", a.id);
          if (r.error) ctx.banner("No se pudo borrar el logro: " + r.error.message);
          await ctx.reload();
        });
        info.appendChild(del);
      }
      card.appendChild(info);
      grid.appendChild(card);
    });
    box.appendChild(grid);
  }

  /* ---------- inventar un logro ---------- */
  function fields() {
    const cup = cupsOnly($("#acMetric").value);
    $("#acScopeBox").hidden = cup;
    const scope = cup ? "all" : $("#acScope").value;
    $("#acWhoBox").hidden = scope !== "with" && scope !== "against";
    $("#acDeckBox").hidden = scope !== "deck";
    return scope;
  }
  $("#acMetric").addEventListener("change", fields);
  $("#acScope").addEventListener("change", fields);
  $("#acForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const msg = $("#acStatus"); msg.className = "status err";
    const scope = fields(), name = clean($("#acName").value), goal = Math.round(Number($("#acGoal").value));
    const value = scope === "with" || scope === "against" ? $("#acWho").value : scope === "deck" ? clean($("#acDeck").value) : "";
    if (!name) { msg.textContent = "Ponele un nombre al logro."; return; }
    if (!(goal >= 1 && goal <= 10000)) { msg.textContent = "La cantidad tiene que ser de 1 o más."; return; }
    if (scope !== "all" && scope !== "cup" && !value) { msg.textContent = "Falta elegir el jugador o el mazo."; return; }
    const r = await sb.from("achievements").insert({ name: name, icon: $("#acIcon").value, metric: $("#acMetric").value, goal: goal, scope: scope, value: value });
    if (r.error) { msg.textContent = "No se pudo crear: " + r.error.message; return; }
    $("#acForm").reset(); fields();
    msg.textContent = "Logro creado."; msg.className = "status ok";
    await ctx.reload();
  });

  return { load: load, render: render };
}
