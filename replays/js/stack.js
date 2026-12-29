// Stacked rounds: every round from several matches on one map, played on one clock, so a
// team's habits show up (where they stand, what utility they use). Everything stays in this
// browser; nothing about the replays is sent anywhere.
import { normalize, stateAt, trail, isDead, buyEnd, weaponAt, placedAt, placedStyle, placedAbility, placedPos, placedArt, wallRuns, wallGroup, WALL_GAP } from "./replay.js?v=20261228a";
import { findMap, agentIcons } from "./assets.js?v=20261228a";
import { gzip, gunzip } from "./library.js?v=20261228a";

const MAX_MATCHES = 20;
const FROM = -15, TO = 100; // seconds around the end of the buy phase
const PALETTE = ["#ffd23f", "#4fc3ff", "#ff6b6b", "#7ee081", "#c08cff", "#ff9f43", "#40e0d0", "#ff7ac8", "#b8e04a", "#8ea2ff", "#ffffff", "#c68a62", "#2fbf71", "#ff2e88", "#5b6cff", "#ffe9a8"];
const OTHER = "#8b98a5";
const BUY_NAME = { pistol: "Pistol", eco: "Eco", half: "Half buy", full: "Full buy" };

export function makeStack({ read, watch, onChange, toast }) {
  const $ = id => document.getElementById(id);
  const canvas = $("stCanvas"), ctx = canvas.getContext("2d");
  const matches = []; // { id, name, raw: gzipped Blob, r: replay, key, team, include }
  const F = { map: "", side: "def", buy: "", agent: "", util: true, trails: false, deaths: false, heat: false, opp: false };
  let T = 20, playing = false, last = 0, open = false, raf = 0, S = 800, dots = [], seq = 0;
  let view = null, viewKey = "", icons = {}, heatCache = null, heatKey = "", dirty = true, busyMsg = "";

  // ---- which team is being scouted -------------------------------------------------------
  // The same person in two replays has the same id. The team followed by default is the one
  // holding whoever shows up in the most matches (and their usual teammates); "Other team"
  // flips it for a single match.
  function pickTeams() {
    const count = new Map();
    for (const m of shown(false)) for (const p of m.r.players) if (p.u) count.set(p.u, (count.get(p.u) || 0) + 1);
    const ranked = [...count].sort((a, b) => b[1] - a[1]);
    const anchor = ranked[0]?.[1] > 1 ? ranked[0][0] : null;
    const known = new Set();
    const list = shown(false);
    for (const m of list) if (anchor) {
      const me = m.r.players.find(p => p.u === anchor);
      if (me) for (const p of m.r.players) if (p.team === me.team && p.u) known.add(p.u);
    }
    for (const m of list) {
      const me = anchor && m.r.players.find(p => p.u === anchor);
      const overlap = t => m.r.players.filter(p => p.team === t && known.has(p.u)).length;
      const auto = me ? me.team : overlap("B") > overlap("A") ? "B" : "A";
      m.team = m.flip ? (auto === "A" ? "B" : "A") : auto;
      m.sure = !!me || overlap(auto) >= 3;
    }
  }
  const shown = (onlyIncluded = true) => matches.filter(m => m.key === F.map && (!onlyIncluded || m.include));

  // ---- rounds ----------------------------------------------------------------------------
  function buyType(m, r, team) {
    const cache = (m.buys ??= {}), k = `${r.index}${team}`;
    if (cache[k]) return cache[k];
    const firstSwap = m.r.rounds.find((x, i) => i > 0 && x.attackers !== m.r.rounds[i - 1].attackers);
    if (r.index === 0 || (firstSwap && r.index === firstSwap.index && r.index <= 12)) return (cache[k] = "pistol");
    let heavy = 0, any = 0;
    for (const p of m.r.players) {
      if (p.team !== team) continue;
      const gun = String(weaponAt(m.r, p.id, buyEnd(r) + 2) || "");
      if (/^(Rifles|SniperRifles|HvyMachineGuns)\//.test(gun)) { heavy++; any++; }
      else if (/^(SubMachineGuns|Shotguns)\//.test(gun)) any++;
    }
    return (cache[k] = heavy >= 3 ? "full" : any <= 1 ? "eco" : "half");
  }
  // Rounds that pass the filters, each with the team being looked at.
  function rounds() {
    const out = [];
    for (const m of shown()) for (const r of m.r.rounds) {
      const side = r.attackers === m.team ? "atk" : "def";
      if (side !== F.side) continue;
      if (F.buy && buyType(m, r, m.team) !== F.buy) continue;
      out.push({ m, r });
    }
    return out;
  }
  const clockOf = r => buyEnd(r) + T;
  const liveAt = (r, t) => t >= r.start && t <= (r.over ?? r.end);

  // Each agent gets one colour across all matches.
  let colors = new Map();
  function agentList() {
    const n = new Map();
    for (const m of shown()) for (const p of m.r.players) if (p.team === m.team) n.set(p.agent, (n.get(p.agent) || 0) + 1);
    const list = [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    colors = new Map(list.map(([a], i) => [a, PALETTE[i % PALETTE.length]]));
    return list;
  }

  // ---- map -------------------------------------------------------------------------------
  async function loadView() {
    const key = F.map, m0 = shown(false)[0];
    if (!m0) { view = null; return; }
    if (viewKey === key && view) return;
    viewKey = key; view = null;
    let v = null;
    if (m0.r.map.coord === "game") {
      const found = await findMap(m0.r.map.mapUrl || m0.r.map.name);
      if (found) v = { image: found.image, toUV: found.toUV, name: found.name };
      if (!v) v = { toUV: fit() };
    } else v = { toUV: (x, y) => [x, y] };
    if (F.map !== key) return;
    view = v; dirty = true; heatKey = "";
  }
  // No minimap transform: fit every position into the square (same axis swap as the viewer).
  function fit() {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const m of shown(false)) for (const id in m.r.tracks) {
      const tr = m.r.tracks[id];
      for (let i = 0; i < tr.x.length; i++) { x0 = Math.min(x0, tr.x[i]); x1 = Math.max(x1, tr.x[i]); y0 = Math.min(y0, tr.y[i]); y1 = Math.max(y1, tr.y[i]); }
    }
    const span = Math.max(x1 - x0, y1 - y0, 1) * 1.08, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    return (x, y) => [0.5 + (y - cy) / span, 0.5 - (x - cx) / span];
  }

  // ---- drawing ---------------------------------------------------------------------------
  function resize() {
    const box = $("stStage").getBoundingClientRect();
    // On narrow screens the stage is as tall as it is wide.
    const narrow = window.matchMedia("(max-width: 820px)").matches;
    const side = Math.max(240, Math.floor(narrow ? box.width : Math.min(box.width, box.height)));
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = canvas.style.height = side + "px";
    canvas.width = canvas.height = Math.floor(side * dpr);
    S = canvas.width; heatKey = ""; dirty = true;
  }
  const px = (x, y) => { const [u, v] = view.toUV(x, y); return [u * S, v * S]; };
  const unit = (x, y, r) => { const [a, b] = px(x, y), [c, d] = px(x + r, y); return Math.hypot(c - a, d - b); };

  function drawUtility(list) {
    const few = list.length <= 6;
    for (const { m, r } of list) {
      const t = clockOf(r);
      if (!liveAt(r, t)) continue;
      for (const p of placedAt(m.r, r, t)) {
        const ab = placedAbility(m.r, p);
        if (!ab.team || ab.team !== m.team) continue;
        if (F.agent && ab.agent !== F.agent) continue;
        const col = colors.get(ab.agent) || "#ffffff", pos = placedPos(p, t), [x, y] = px(pos.x, pos.y), age = t - p.t0;
        const pit = ab.ult && /pandemic/i.test(p.code || "");
        if (pit) { ctx.fillStyle = "#3ccf5e22"; ctx.beginPath(); ctx.arc(x, y, unit(p.x, p.y, 900), 0, 7); ctx.fill(); continue; }
        if (/markers?|star/i.test(p.cls) && /^rift$/i.test(p.code || "")) continue; // Astra's unused stars
        const st = placedStyle(p), art = placedArt(m.r, p);
        if (st.kind === "smoke") {
          const rr = unit(p.x, p.y, st.r);
          ctx.fillStyle = "#c9d2dc26"; ctx.strokeStyle = col + "aa"; ctx.lineWidth = 0.0022 * S;
          ctx.beginPath(); ctx.arc(x, y, rr, 0, 7); ctx.fill(); ctx.stroke();
        } else if (st.kind === "area") {
          ctx.fillStyle = /Slow/.test(p.cls) ? "#7fd3ff2e" : /Decay/.test(p.cls) ? "#d38bff2e" : "#ff8a3d33";
          ctx.beginPath(); ctx.arc(x, y, unit(p.x, p.y, st.r), 0, 7); ctx.fill();
        } else if (st.kind === "viperwall") {
          ctx.strokeStyle = "#4fe88588"; ctx.lineWidth = 0.004 * S; ctx.lineCap = "round"; ctx.beginPath();
          for (const run of wallRuns(p.pts, t, WALL_GAP)) run.forEach((q, i) => { const [a, b] = px(q[1], q[2]); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); });
          ctx.stroke();
        } else if (art?.wall || (st.kind === "wall" && p.yaw != null)) {
          const grp = art?.wall ? wallGroup(m.r, p) : { n: 1 };
          const dir = grp.n > 1 ? grp.dir : p.yaw != null ? (p.yaw + 90) * Math.PI / 180 : 0;
          const half = art?.wall ? (grp.n > 1 ? art.len / 4 : art.len) / 2 : st.r;
          const [x1, y1] = px(p.x - Math.cos(dir) * half, p.y - Math.sin(dir) * half), [x2, y2] = px(p.x + Math.cos(dir) * half, p.y + Math.sin(dir) * half);
          ctx.strokeStyle = col + "99"; ctx.lineWidth = 0.006 * S; ctx.lineCap = "round";
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        } else if (st.kind === "pulse" || st.kind === "burst") {
          if (age > 1.5) continue;
          ctx.strokeStyle = col; ctx.globalAlpha = 1 - age / 1.5; ctx.lineWidth = 0.003 * S;
          ctx.beginPath(); ctx.arc(x, y, (0.006 + age * 0.012) * S, 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
        } else if (!st.noIcon) {
          // Traps, sensors, drones, darts: a small square in the agent's colour.
          const d = (few ? 0.006 : 0.0045) * S;
          ctx.fillStyle = col + "cc"; ctx.strokeStyle = "#0b1118"; ctx.lineWidth = 0.0015 * S;
          ctx.beginPath(); ctx.rect(x - d, y - d, d * 2, d * 2); ctx.fill(); ctx.stroke();
        }
      }
    }
  }

  // Where the team has been from the end of the buy phase up to now, in every round shown.
  function drawHeat(list) {
    const upTo = Math.max(FROM, Math.floor(T));
    const key = [F.map, F.side, F.buy, F.agent, upTo, S, list.length, shown().map(m => m.id + m.team).join()].join("|");
    if (key !== heatKey) {
      heatKey = key;
      const c = heatCache ??= document.createElement("canvas"); c.width = c.height = 512;
      const g = c.getContext("2d", { willReadFrequently: true }); g.clearRect(0, 0, 512, 512);
      const pts = [];
      for (const { m, r } of list) for (const p of m.r.players) {
        if (p.team !== m.team || (F.agent && p.agent !== F.agent)) continue;
        for (let s = Math.min(0, upTo - 10); s <= upTo; s += 1) {
          const t = buyEnd(r) + s;
          if (!liveAt(r, t) || isDead(m.r, p.id, r, t)) continue;
          const st = stateAt(m.r, p.id, t); if (st) pts.push(view.toUV(st.x, st.y));
        }
      }
      g.globalCompositeOperation = "lighter";
      const a = Math.max(0.02, Math.min(0.25, 40 / (pts.length || 1)));
      const dot = document.createElement("canvas"); dot.width = dot.height = 28;
      const dg = dot.getContext("2d"), grad = dg.createRadialGradient(14, 14, 0, 14, 14, 14);
      grad.addColorStop(0, `rgba(255,255,255,${a})`); grad.addColorStop(1, "rgba(255,255,255,0)");
      dg.fillStyle = grad; dg.fillRect(0, 0, 28, 28);
      for (const [u, v] of pts) g.drawImage(dot, u * 512 - 14, v * 512 - 14);
      const img = g.getImageData(0, 0, 512, 512), d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const k = d[i + 3] / 255; if (!k) continue;
        d[i] = 255; d[i + 1] = Math.round(k < 0.5 ? 80 + 260 * k : 210 + 90 * (k - 0.5)); d[i + 2] = k > 0.75 ? Math.round((k - 0.75) * 700) : 40;
        d[i + 3] = Math.round(Math.min(1, k * 1.6) * 215);
      }
      g.putImageData(img, 0, 0);
    }
    ctx.drawImage(heatCache, 0, 0, S, S);
  }

  function draw() {
    ctx.fillStyle = "#0f1419"; ctx.fillRect(0, 0, S, S);
    dots = [];
    if (!view) return;
    if (view.image) ctx.drawImage(view.image, 0, 0, S, S);
    const list = rounds();
    if (F.heat) drawHeat(list);
    if (F.util) drawUtility(list);
    let live = 0;
    const people = [];
    for (const { m, r } of list) {
      const t = clockOf(r);
      if (!liveAt(r, t)) continue;
      live++;
      for (const p of m.r.players) {
        const mine = p.team === m.team;
        if (!mine && !F.opp) continue;
        if (mine && F.agent && p.agent !== F.agent) continue;
        const col = mine ? colors.get(p.agent) || "#fff" : OTHER;
        if (F.deaths && mine) for (const e of m.r.events) {
          if (e.type !== "kill" || e.victim !== p.id || e.x == null || e.t < r.start || e.t > t) continue;
          const [x, y] = px(e.x, e.y), s = 0.006 * S;
          ctx.strokeStyle = col + "bb"; ctx.lineWidth = 0.0028 * S;
          ctx.beginPath(); ctx.moveTo(x - s, y - s); ctx.lineTo(x + s, y + s); ctx.moveTo(x + s, y - s); ctx.lineTo(x - s, y + s); ctx.stroke();
        }
        if (isDead(m.r, p.id, r, t)) continue;
        const st = stateAt(m.r, p.id, t);
        if (!st) continue;
        const [x, y] = px(st.x, st.y);
        if (F.trails) {
          const tr = trail(m.r, p.id, t, 4, 0.4);
          ctx.strokeStyle = col + "55"; ctx.lineWidth = 0.0025 * S; ctx.beginPath();
          tr.forEach((q, i) => { const [a, b] = px(q.x, q.y); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }); ctx.stroke();
        }
        people.push({ x, y, col, mine, p, m, r });
      }
    }
    // Few dots on screen: show who's who with portraits. Many: plain dots so the clusters read.
    const portraits = people.filter(d => d.mine).length <= 30;
    for (const d of people.sort((a, b) => a.mine - b.mine)) {
      const R = (d.mine ? (portraits ? 0.0125 : 0.0085) : 0.0065) * S, im = portraits && d.mine && icons[d.p.agent]?.img;
      ctx.beginPath(); ctx.arc(d.x, d.y, R, 0, 7);
      if (im) {
        ctx.fillStyle = "#0f1419"; ctx.fill(); ctx.save(); ctx.clip(); ctx.drawImage(im, d.x - R, d.y - R, R * 2, R * 2); ctx.restore();
        ctx.beginPath(); ctx.arc(d.x, d.y, R, 0, 7); ctx.strokeStyle = d.col; ctx.lineWidth = 0.003 * S; ctx.stroke();
      } else {
        ctx.fillStyle = d.col + (d.mine ? "e6" : "99"); ctx.fill(); ctx.strokeStyle = "#0b1118"; ctx.lineWidth = 0.0015 * S; ctx.stroke();
      }
      dots.push({ ...d, R });
    }
    const left = Math.max(0, 100 - T), mm = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
    $("stTime").textContent = T < 0 ? `Buy phase, ${Math.ceil(-T)}s left` : `${mm(T)} in · ${mm(Math.ceil(left))} on the clock`;
    $("stCount").textContent = list.length ? `${live} of ${list.length} rounds still going` : "No rounds match these filters";
  }

  function frame(now) {
    if (!open) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing) {
      T += dt * +$("stSpeed").value;
      if (T >= TO) { T = TO; playing = false; $("stPlay").textContent = "▶"; }
      $("stSlider").value = T; dirty = true;
    }
    if (dirty) {
      dirty = false;
      try { draw(); } catch (err) { console.error(err); toast(`Something went wrong drawing these rounds: ${err.message}`, 10000); }
    }
    raf = requestAnimationFrame(frame);
  }

  // ---- side panel ------------------------------------------------------------------------
  function renderSide() {
    const maps = new Map();
    for (const m of matches) maps.set(m.key, { name: m.r.map.name, n: (maps.get(m.key)?.n || 0) + 1 });
    if (!maps.has(F.map)) F.map = [...maps].sort((a, b) => b[1].n - a[1].n)[0]?.[0] || "";
    const sel = $("stMapSel");
    sel.innerHTML = "";
    for (const [k, v] of maps) sel.add(new Option(`${v.name} (${v.n} ${v.n === 1 ? "match" : "matches"})`, k, false, k === F.map));
    pickTeams();
    const agents = agentList();
    if (F.agent && !colors.has(F.agent)) F.agent = "";

    const ul = $("stMatches"); ul.innerHTML = "";
    shown(false).forEach((m, i) => {
      const li = document.createElement("li");
      li.innerHTML = `<label><input type="checkbox"><span class="lm"><b></b><span></span></span></label><button type="button" class="stflip">Other team</button><button type="button" class="strm" title="Take this match out">✕</button>`;
      const cb = li.querySelector("input"); cb.checked = m.include;
      cb.onchange = () => { m.include = cb.checked; refresh(); };
      const team = m.r.players.filter(p => p.team === m.team).map(p => p.agent);
      li.querySelector("b").textContent = `Match ${i + 1}` + (m.sure ? "" : " · check team");
      li.querySelector("b").title = m.name;
      li.querySelector(".lm span").textContent = team.join(", ");
      li.querySelector(".stflip").onclick = () => { m.flip = !m.flip; refresh(); };
      li.querySelector(".strm").onclick = () => { matches.splice(matches.indexOf(m), 1); refresh(); };
      ul.appendChild(li);
    });

    const chips = $("stAgents"); chips.innerHTML = "";
    for (const [a] of agents) {
      const b = document.createElement("button"); b.type = "button"; b.className = "chip" + (F.agent === a ? " on" : "");
      b.style.setProperty("--c", colors.get(a));
      b.textContent = a; b.setAttribute("aria-pressed", F.agent === a);
      b.onclick = () => { F.agent = F.agent === a ? "" : a; renderSide(); dirty = true; };
      chips.appendChild(b);
    }
    for (const b of $("stSide").children) b.classList.toggle("on", b.dataset.side === F.side);
    $("stEmpty").hidden = !!matches.length;
    $("stBody").hidden = !matches.length;
    $("stBusy").hidden = !busyMsg; $("stBusy").lastElementChild.textContent = busyMsg;
    onChange(matches.length ? `${maps.get(F.map)?.name || ""} · ${shown().length} of ${shown(false).length} matches stacked` : "");
    const need = [...new Set(matches.flatMap(m => m.r.players.map(p => p.agent)))].filter(a => !icons[a]);
    if (need.length) agentIcons(need).then(got => { Object.assign(icons, got); dirty = true; });
  }
  function refresh() {
    hidePick(); renderSide(); heatKey = ""; dirty = true;
    loadView().then(() => { dirty = true; });
  }

  // ---- adding matches --------------------------------------------------------------------
  const busy = msg => { busyMsg = msg; $("stBusy").hidden = !msg; $("stBusy").lastElementChild.textContent = msg; };
  async function push(raw, name) {
    const r = normalize(raw);
    const key = r.map.mapUrl || r.map.name;
    const sig = `${key}|${r.rounds.length}|${Math.round(r.duration)}|${r.players.length}`;
    if (matches.some(m => m.sig === sig)) return false;
    // Replays name maps by their internal codename; show the name players know.
    if (r.map.coord === "game") { const found = await findMap(r.map.mapUrl || r.map.name); if (found?.name) r.map.name = found.name; }
    matches.push({ id: ++seq, sig, key, name, r, raw: await gzip(raw), include: true, flip: false });
    return true;
  }
  let queue = Promise.resolve();
  function addFiles(files) {
    queue = queue.then(async () => {
      const list = [...files];
      let skipped = 0;
      for (const [i, file] of list.entries()) {
        if (matches.length >= MAX_MATCHES) { toast(`Up to ${MAX_MATCHES} matches can be stacked at once.`); break; }
        busy(list.length > 1 ? `Reading replay ${i + 1} of ${list.length}…` : "Reading the replay…");
        try {
          const raw = await read(file);
          if (!(await push(raw, file.name))) skipped++;
          else refresh();
        } catch (err) { toast(`Couldn't add ${file.name}: ${err.message}`, 8000); }
      }
      busy("");
      if (skipped) toast(skipped === 1 ? "That match is already in the stack." : `${skipped} matches were already in the stack.`);
      refresh();
    }).catch(err => { busy(""); console.error(err); });
    return queue;
  }
  async function addRaw(raw, name) {
    if (matches.length >= MAX_MATCHES) return;
    await push(raw, name);
    refresh();
  }

  // ---- clicking a dot: which round is that? ----------------------------------------------
  function hidePick() { $("stPick").hidden = true; }
  canvas.addEventListener("click", e => {
    const b = canvas.getBoundingClientRect(), x = (e.clientX - b.left) * canvas.width / b.width, y = (e.clientY - b.top) * canvas.height / b.height;
    let best = null, bd = Math.max(0.022 * S, 14 * (window.devicePixelRatio || 1));
    for (const d of dots) { const dist = Math.hypot(d.x - x, d.y - y); if (dist < bd) { best = d; bd = dist; } }
    if (!best) { hidePick(); return; }
    playing = false; $("stPlay").textContent = "▶";
    const box = $("stPick"), n = shown(false).indexOf(best.m) + 1;
    box.hidden = false;
    box.querySelector("b").textContent = `${best.p.agent}${best.mine ? "" : " (other team)"}`;
    box.querySelector("span").textContent = `Match ${n} · Round ${best.r.index + 1} · ${BUY_NAME[buyType(best.m, best.r, best.m.team)]}`;
    box.querySelector("button").onclick = async () => {
      hidePick(); busy("Opening that round…");
      try { await watch(await gunzip(best.m.raw), clockOf(best.r)); } finally { busy(""); }
    };
  });

  // ---- controls --------------------------------------------------------------------------
  const slider = $("stSlider");
  slider.min = FROM; slider.max = TO; slider.step = 0.1; slider.value = T;
  slider.oninput = () => { T = +slider.value; hidePick(); dirty = true; };
  $("stPlay").onclick = () => {
    if (!playing && T >= TO) T = 0;
    playing = !playing; hidePick(); $("stPlay").textContent = playing ? "❚❚" : "▶";
  };
  $("stMapSel").onchange = e => { F.map = e.target.value; F.agent = ""; refresh(); };
  for (const b of $("stSide").children) b.onclick = () => { F.side = b.dataset.side; refresh(); };
  $("stBuy").onchange = e => { F.buy = e.target.value; hidePick(); dirty = true; };
  for (const [id, k] of [["stUtil", "util"], ["stTrails", "trails"], ["stDeaths", "deaths"], ["stHeat", "heat"], ["stOpp", "opp"]]) {
    $(id).checked = F[k];
    $(id).onchange = e => { F[k] = e.target.checked; heatKey = ""; dirty = true; };
  }
  window.addEventListener("resize", () => { if (open) resize(); });
  new ResizeObserver(() => { if (open) resize(); }).observe($("stStage"));
  window.addEventListener("keydown", e => {
    if (!open || e.target.tagName === "SELECT" || e.target.tagName === "BUTTON" || (e.target.tagName === "INPUT" && e.target.type !== "range")) return;
    const nudge = d => { e.preventDefault(); T = Math.max(FROM, Math.min(TO, T + d)); slider.value = T; hidePick(); dirty = true; };
    if (e.code === "Space") { e.preventDefault(); $("stPlay").click(); }
    else if (e.key === "ArrowRight" && e.target !== slider) nudge(5);
    else if (e.key === "ArrowLeft" && e.target !== slider) nudge(-5);
  });

  return {
    addFiles, addRaw,
    get isOpen() { return open; },
    get size() { return matches.length; },
    show() {
      open = true; document.body.classList.remove("empty"); document.body.classList.add("stacking");
      refresh(); resize(); cancelAnimationFrame(raf); raf = requestAnimationFrame(t => { last = t; frame(t); });
    },
    hide() {
      open = false; playing = false; $("stPlay").textContent = "▶"; hidePick(); cancelAnimationFrame(raf);
      document.body.classList.remove("stacking");
    },
  };
}
