// Stacked rounds: every round from several matches on one map, played on one clock, so a
// team's habits show up (where they stand, what utility they use). Everything stays in this
// browser; nothing about the replays is sent anywhere.
import { normalize, stateAt, trail, isDead, buyEnd, weaponAt, placedAt, placedStyle, placedAbility, placedPos, placedArt, wallRuns, wallGroup, WALL_GAP } from "./replay.js?v=20261230e";
import { findMap, agentIcons } from "./assets.js?v=20261230e";
import { gzip, gunzip } from "./library.js?v=20261230e";
import { CATALOG, summarize, iconOf } from "./spots.js?v=20261230e";
import { VOD_KEY, vodSide, toGameFrom } from "./vodspots.js?v=20261230e";

const MAX_MATCHES = 20;
const FROM = -15, TO = 100; // seconds around the end of the buy phase
const PALETTE = ["#ffd23f", "#4fc3ff", "#ff6b6b", "#7ee081", "#c08cff", "#ff9f43", "#40e0d0", "#ff7ac8", "#b8e04a", "#8ea2ff", "#ffffff", "#c68a62", "#2fbf71", "#ff2e88", "#5b6cff", "#ffe9a8"];
const OTHER = "#8b98a5";
const BUY_NAME = { pistol: "Pistol", eco: "Eco", half: "Half buy", full: "Full buy" };

export function makeStack({ read, watch, onChange, toast }) {
  const $ = id => document.getElementById(id);
  const canvas = $("stCanvas"), ctx = canvas.getContext("2d");
  const matches = []; // { id, name, raw: gzipped Blob, r: replay, key, team, include }
  let vods = [];      // VOD reads: { id, read, key, include, flip }
  const F = { map: "", side: "def", buy: "", agent: "", util: true, trails: false, deaths: false, heat: false, opp: false, mode: "spots", picks: new Set(), when: "any", once: false };
  let T = 20, playing = false, last = 0, open = false, raf = 0, S = 800, dots = [], seq = 0;
  let spotsCache = null, spotsKey = "", abColors = new Map(), focus = null, hits = [], started = false;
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
  const vodsShown = (onlyIncluded = true) => vods.filter(m => m.key === F.map && (!onlyIncluded || m.include));
  const total = () => matches.length + vods.length;

  // ---- VODs ------------------------------------------------------------------------------
  // The reader keeps what it read in this browser; Scout picks it up from there.
  function loadVods() {
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem(VOD_KEY) || "[]"); } catch { /* storage blocked */ }
    const old = new Map(vods.map(v => [v.id, v]));
    vods = saved.filter(r => r?.map && r.rounds && r.uses)
      .map(read => ({ include: true, flip: false, ...old.get(read.id), id: read.id, key: read.map.toLowerCase(), read }));
    if (saved.some(r => String(r.id).startsWith("example-") && !(r.ver >= 2))) renewExample();
  }
  // An example kept from an earlier version of the reader: swap in the current one.
  let renewing = false;
  async function renewExample() {
    if (renewing) return;
    renewing = true;
    try {
      const res = await fetch("vod/example-corrode.json?v=20261230e");
      if (!res.ok) return;
      const fresh = new Map([].concat(await res.json()).map(r => [r.id, r]));
      localStorage.setItem(VOD_KEY, JSON.stringify(JSON.parse(localStorage.getItem(VOD_KEY) || "[]").map(r => fresh.get(r.id) || r)));
      loadVods(); viewKey = ""; refresh();
    } catch { /* offline or storage blocked: the old one still works */ }
  }
  function forgetVod(id) {
    try { localStorage.setItem(VOD_KEY, JSON.stringify(JSON.parse(localStorage.getItem(VOD_KEY) || "[]").filter(r => r.id !== id))); } catch { /* storage blocked */ }
    loadVods();
  }
  // Each VOD's uses for one side, in game units. Buy type and plant aren't known from a video,
  // so VODs sit out when rounds are filtered by either.
  function vodData(side) {
    if (!view?.toGame || (side && (F.buy || F.when !== "any"))) return [];
    return vodsShown().map(m => vodSide(m, side, view.toGame));
  }

  function openReader() {
    closeReader();
    const box = document.createElement("div");
    box.id = "stVodBox"; box.className = "st-vodbox";
    const bar = document.createElement("div"), title = document.createElement("b"), x = document.createElement("button");
    title.textContent = "Add a VOD"; x.type = "button"; x.className = "btn ghost"; x.textContent = "Close";
    x.onclick = closeReader;
    bar.append(title, x);
    const f = document.createElement("iframe");
    f.setAttribute("allow", "display-capture"); f.title = "VOD reader"; f.src = "vod/index.html?embed=1&v=20261230e";
    box.append(bar, f);
    document.body.appendChild(box);
  }
  function closeReader() { $("stVodBox")?.remove(); }
  window.addEventListener("message", e => {
    const frame = $("stVodBox")?.querySelector("iframe");
    if (e.origin !== location.origin || !frame || e.source !== frame.contentWindow || e.data?.type !== "vsb-vod-done") return;
    closeReader(); loadVods();
    const m = vods.find(v => v.id === e.data.id);
    if (!m) return;
    F.map = m.key; m.include = true; viewKey = ""; started = false; F.picks.clear(); refresh();
    const n = m.read.uses.length, rounds = m.read.rounds.length;
    toast(`VOD added: ${n} things found over ${rounds} ${rounds === 1 ? "round" : "rounds"}.`, 7000);
  });
  $("stVodBtn").onclick = openReader;

  // ---- comps -----------------------------------------------------------------------------
  // Both teams of a match, five agents each. A slot nobody could read shows a question mark.
  function compRows(sides) {
    const box = document.createElement("div"); box.className = "st-comps";
    for (const [who, agents] of sides) {
      const row = document.createElement("div"), name = document.createElement("span");
      name.textContent = who; name.title = who; row.appendChild(name);
      for (let i = 0; i < 5; i++) {
        const slot = document.createElement("i");
        slot.dataset.agent = agents[i] || ""; slot.title = agents[i] || "Couldn't tell";
        fillSlot(slot); row.appendChild(slot);
      }
      box.appendChild(row);
    }
    return box;
  }
  function fillSlot(slot) {
    const a = slot.dataset.agent, src = icons[a]?.src;
    if (!src) { slot.textContent = a ? a.slice(0, 2) : "?"; return; }
    const img = new Image(); img.src = src; img.alt = a; slot.replaceChildren(img);
  }
  const fillComps = () => { for (const slot of $("stMatches").querySelectorAll(".st-comps i")) fillSlot(slot); };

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
    if (!m0 && !vodsShown(false).length) { view = null; return; }
    if (viewKey === key && view) return;
    viewKey = key; view = null;
    let v = null;
    if (!m0 || m0.r.map.coord === "game") {
      const found = await findMap(m0 ? m0.r.map.mapUrl || m0.r.map.name : key);
      if (found) v = { image: found.image, toUV: found.toUV, toGame: toGameFrom(found.toUV), name: found.name };
      if (!found && !m0) { viewKey = ""; return; }
      if (!v) v = { toUV: fit() };
    } else v = { toUV: (x, y) => [x, y] };
    if (F.map !== key) return;
    view = v; dirty = true; heatKey = "";
    if (vods.length) { spotsKey = ""; renderMode(); }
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
        if (st.kind === "none") continue;
        if (st.kind === "wave") {
          const a = (pos.yaw + 90) * Math.PI / 180;
          ctx.strokeStyle = "#6fcbff88"; ctx.lineWidth = 0.007 * S; ctx.lineCap = "round"; ctx.beginPath();
          ctx.moveTo(...px(pos.x - Math.cos(a) * st.r, pos.y - Math.sin(a) * st.r));
          ctx.lineTo(...px(pos.x + Math.cos(a) * st.r, pos.y + Math.sin(a) * st.r)); ctx.stroke();
        } else if (st.kind === "smoke") {
          const rr = unit(p.x, p.y, st.r);
          ctx.fillStyle = "#c9d2dc26"; ctx.strokeStyle = col + "aa"; ctx.lineWidth = 0.0022 * S;
          ctx.beginPath(); ctx.arc(x, y, rr, 0, 7); ctx.fill(); ctx.stroke();
        } else if (st.kind === "area") {
          ctx.fillStyle = /Slow/.test(p.cls) ? "#7fd3ff2e" : /Decay/.test(p.cls) ? "#d38bff2e" : "#ff8a3d33";
          ctx.beginPath(); ctx.arc(x, y, unit(p.x, p.y, st.r), 0, 7); ctx.fill();
        } else if (st.kind === "viperwall") {
          ctx.strokeStyle = st.water ? "#6fcbff88" : "#4fe88588"; ctx.lineWidth = 0.004 * S; ctx.lineCap = "round"; ctx.beginPath();
          for (const run of wallRuns(p.pts, t, st.gap || WALL_GAP)) run.forEach((q, i) => { const [a, b] = px(q[1], q[2]); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); });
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

  // ---- usual spots -----------------------------------------------------------------------
  function spotsNow() {
    const key = [F.map, F.side, F.buy, F.when, shown().map(m => m.id + m.team).join(), vodsShown().map(m => m.id + (m.flip ? "f" : "")).join(), !!view?.toGame].join("|");
    if (key !== spotsKey) { spotsKey = key; spotsCache = summarize(rounds(), F.when, vodData(F.side)); focus = null; hidePick(); }
    return spotsCache;
  }
  // One-off spots are noise once an ability has been seen a few times.
  const visible = a => (F.once || a.used <= 3 ? a.spots : a.spots.filter(s => s.rounds > 1));
  const pc = s => Math.round(s.pct * 100) + "%";
  const hex = v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0");

  // Ability pictures, loaded once; the map redraws when one arrives.
  const arts = new Map();
  function artFor(def) {
    const src = iconOf(def);
    if (!src) return null;
    let img = arts.get(src);
    if (!img) { arts.set(src, img = new Image()); img.onload = () => { dirty = true; }; img.src = src; }
    return img.complete && img.naturalWidth ? img : null;
  }
  // A dark badge ringed in the ability's colour, with its picture on it.
  function badge(def, x, y, r, col, alpha) {
    const img = artFor(def);
    ctx.fillStyle = "#0b1118" + hex(0.92 * alpha); ctx.strokeStyle = col + hex(alpha); ctx.lineWidth = 0.0024 * S;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke();
    if (img) { ctx.globalAlpha = alpha; ctx.drawImage(img, x - r * 0.7, y - r * 0.7, r * 1.4, r * 1.4); ctx.globalAlpha = 1; }
  }
  function iconTag(def) {
    const src = iconOf(def);
    if (!src) return null;
    const i = new Image(); i.src = src; i.alt = ""; i.className = "ab-ico";
    return i;
  }

  function drawSpots() {
    hits = [];
    const data = spotsNow().filter(a => F.picks.has(a.def.id));
    const labels = [];
    const path = line => { ctx.beginPath(); line.forEach((q, i) => { const [a, b] = px(q[0], q[1]); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }); ctx.stroke(); };
    for (const a of data) {
      const col = abColors.get(a.def.id) || "#ffffff", kind = a.def.kind, list = visible(a);
      for (let n = list.length - 1; n >= 0; n--) {
        const s = list[n], i = a.spots.indexOf(s), on = !focus || (focus.ab === a.def.id && focus.i === i);
        const [x, y] = px(s.x, s.y), k = on ? 1 : 0.18;
        let top = y, hitR = 0.018 * S;
        ctx.lineCap = "round"; ctx.lineJoin = "round";
        if (kind === "smoke" || kind === "area") {
          const rr = unit(s.x, s.y, a.def.size);
          ctx.fillStyle = col + hex((0.06 + 0.34 * s.pct) * k); ctx.strokeStyle = col + hex((0.45 + 0.5 * s.pct) * k);
          ctx.lineWidth = 0.0025 * S; ctx.beginPath(); ctx.arc(x, y, rr, 0, 7); ctx.fill(); ctx.stroke();
          ctx.fillStyle = col + hex(0.9 * k);
          for (const u of s.uses) { const [a1, b1] = px(u.x, u.y); ctx.beginPath(); ctx.arc(a1, b1, 0.0028 * S, 0, 7); ctx.fill(); }
          if (iconOf(a.def)) badge(a.def, x, y, 0.0125 * S, col, k);
          top = y - rr * 0.5; hitR = Math.max(rr, hitR);
        } else if (s.rep.cloud) {
          ctx.fillStyle = col + hex(0.8 * k);
          for (const q of s.rep.cloud) { const [a1, b1] = px(q[0], q[1]); ctx.beginPath(); ctx.arc(a1, b1, 0.0038 * S, 0, 7); ctx.fill(); }
        } else if (s.rep.lines) {
          ctx.strokeStyle = col + hex(0.22 * k); ctx.lineWidth = 0.0018 * S;
          for (const u of s.uses) for (const line of u.lines || []) path(line);
          ctx.strokeStyle = col + hex(k); ctx.lineWidth = (0.0035 + 0.004 * s.pct) * S;
          for (const line of s.rep.lines) path(line);
          if (kind === "wire") for (const q of s.rep.lines[0]) { const [a1, b1] = px(q[0], q[1]); ctx.fillStyle = col + hex(k); ctx.beginPath(); ctx.arc(a1, b1, 0.0045 * S, 0, 7); ctx.fill(); }
          if (iconOf(a.def)) { const d = (0.011 + 0.004 * s.pct) * S; badge(a.def, x, y, d, col, k); top = y - d; hitR = Math.max(d, hitR); }
        } else {
          ctx.fillStyle = col + hex(0.55 * k);
          for (const u of s.uses) { const [a1, b1] = px(u.x, u.y); ctx.beginPath(); ctx.arc(a1, b1, 0.0032 * S, 0, 7); ctx.fill(); }
          const d = (0.011 + 0.006 * s.pct) * S;
          badge(a.def, x, y, d, col, k);
          top = y - d; hitR = Math.max(d, hitR);
        }
        hits.push({ x, y, r: hitR, ab: a.def.id, i });
        if (on && (n < 6 || focus)) labels.push({ x, y: top, col, text: pc(s), rank: n, ab: a.def.id, i });
      }
    }
    // Percentages last, best spots first, skipping any that would land on top of another.
    const taken = [], h = 0.023 * S;
    ctx.font = `700 ${Math.round(0.0155 * S)}px system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const l of labels.sort((a, b) => a.rank - b.rank)) {
      const w = ctx.measureText(l.text).width + 0.012 * S;
      const spot = [l.y - h * 0.8, l.y + h * 1.4, l.y - h * 1.9].map(cy => ({ x0: l.x - w / 2, y0: cy - h / 2, x1: l.x + w / 2, y1: cy + h / 2 }))
        .find(b => !taken.some(t => b.x0 < t.x1 && b.x1 > t.x0 && b.y0 < t.y1 && b.y1 > t.y0));
      if (!spot) continue;
      taken.push(spot);
      ctx.fillStyle = "#0b1118e6"; ctx.strokeStyle = l.col; ctx.lineWidth = 0.0016 * S;
      ctx.beginPath(); ctx.roundRect(spot.x0, spot.y0, w, h, h / 3); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#ffffff"; ctx.fillText(l.text, l.x, (spot.y0 + spot.y1) / 2 + 0.001 * S);
      hits.push({ x: l.x, y: (spot.y0 + spot.y1) / 2, r: Math.max(w, h) / 2, ab: l.ab, i: l.i });
    }
  }

  const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const usually = s => (s.uses.every(u => u.post) ? "after plant" : s.t == null ? "from VOD" : s.t < 0 ? "set in buy phase" : `around ${clock(s.t)} in`);

  function pickSpot(ab, i) {
    const a = spotsNow().find(x => x.def.id === ab), s = a?.spots[i];
    if (!s || (focus && focus.ab === ab && focus.i === i)) { focus = null; hidePick(); renderSpotList(); dirty = true; return; }
    focus = { ab, i };
    const box = $("stPick"); box.hidden = false; box.classList.add("spot");
    box.querySelector("b").textContent = `${a.def.agent} ${a.def.name}`;
    box.querySelector("span").textContent = `${s.rounds} of ${a.of} rounds · ${usually(s)}`;
    box.querySelector("button").hidden = true;
    const wrap = box.querySelector(".st-rounds"); wrap.innerHTML = "";
    const all = shown(false);
    const videos = vodsShown(false);
    for (const u of s.seen.slice(0, 12)) {
      if (u.vod) { // nothing to replay: say where in the video to look
        const n = document.createElement("span");
        n.textContent = `VOD ${videos.indexOf(u.m) + 1} at ${clock(u.at)}`;
        wrap.appendChild(n); continue;
      }
      const b = document.createElement("button"); b.type = "button";
      b.textContent = `M${all.indexOf(u.m) + 1} R${u.r.index + 1}`; b.title = "Watch this round";
      b.onclick = () => openRound(u.m, u.at + 1);
      wrap.appendChild(b);
    }
    if (s.seen.length > 12) wrap.appendChild(document.createTextNode(`+${s.seen.length - 12} more`));
    renderSpotList(); dirty = true;
  }

  async function openRound(m, time) {
    hidePick(); busy("Opening that round…");
    try { await watch(await gunzip(m.raw), time); } finally { busy(""); }
  }

  function renderSpotList() {
    const box = $("stSpotList");
    box.hidden = F.mode !== "spots" || !total();
    if (box.hidden) return;
    const data = spotsNow().filter(a => F.picks.has(a.def.id));
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const at = box.scrollTop; box.innerHTML = "";
    const data2 = vodData(F.side), vn = vodsShown().length;
    const n = shown().length + vn, side = F.side === "def" ? "defense" : "attack";
    box.appendChild(el("p", "sl-note" + (n < 3 ? " warn" : ""), n < 3
      ? `Only ${n} ${n === 1 ? "match" : "matches"} here. Add more before you trust a pattern.`
      : `${n} matches · ${side} · ${rounds().length + data2.reduce((t, v) => t + v.keys.length, 0)} rounds`));
    if (vn && (F.buy || F.when !== "any")) box.appendChild(el("p", "sl-note warn", "VODs are left out while you filter by buy or timing: a video doesn't say either."));
    else if (vn) box.appendChild(el("p", "sl-note", "VOD reading is early. Check it against the video." + (vodsShown().some(v => v.read.broadcast) ? " Broadcasts count both teams, by side, and smokes show under both sides." : "")));
    if (!data.length) box.appendChild(el("p", "sl-note", F.picks.size ? `Nothing found for that on ${side} with these filters.` : "Pick an ability to see where it usually goes."));
    for (const a of data) {
      const head = el("div", "sl-head"); head.style.setProperty("--c", abColors.get(a.def.id));
      const title = el("b", "", `${a.def.agent} ${a.def.name}`), ico = iconTag(a.def);
      if (ico) title.prepend(ico);
      head.appendChild(title);
      head.appendChild(el("span", "", a.def.agent === "VOD" ? `seen in ${a.used} of ${a.of} rounds` : `used in ${a.used} of ${a.of} ${side} rounds with ${a.def.agent}`));
      box.appendChild(head);
      const list = visible(a);
      list.slice(0, 8).forEach((s, k) => {
        const i = a.spots.indexOf(s), b = el("button", "sl-row" + (focus && focus.ab === a.def.id && focus.i === i ? " on" : ""));
        b.type = "button";
        b.appendChild(el("strong", "", pc(s)));
        b.appendChild(el("span", "", `${s.rounds} of ${a.of} rounds · ${usually(s)}`));
        b.onclick = () => pickSpot(a.def.id, i);
        box.appendChild(b);
      });
      if (!list.length) box.appendChild(el("p", "sl-note", "No spot used more than once. They mix it up."));
      const hidden = a.spots.length - list.length;
      if (hidden) box.appendChild(el("p", "sl-note", `${hidden} one-off ${hidden === 1 ? "spot" : "spots"} hidden`));
    }
    box.scrollTop = at;
  }

  // The ability buttons, grouped by agent. Colours stay with an ability whichever side is shown.
  function renderAbilities() {
    const ever = summarize(shown().flatMap(m => m.r.rounds.map(r => ({ m, r }))), "any", vodData(null));
    abColors = new Map(ever.map((a, i) => [a.def.id, PALETTE[i % PALETTE.length]]));
    const now = spotsNow();
    if (!started && now.length) { started = true; F.picks.add([...now].sort((a, b) => b.used - a.used)[0].def.id); }
    const have = new Set(now.map(a => a.def.id));
    const byAgent = new Map();
    for (const { def: d } of ever) if (have.has(d.id) || F.picks.has(d.id)) byAgent.set(d.agent, [...(byAgent.get(d.agent) || []), d]);
    const wrap = $("stAbils"); wrap.innerHTML = "";
    const redraw = () => { focus = null; hidePick(); renderAbilities(); renderSpotList(); dirty = true; };
    for (const [agent, defs] of byAgent) {
      const row = document.createElement("div"); row.className = "ab-row";
      const who = document.createElement("button"); who.type = "button"; who.className = "ab-agent"; who.textContent = agent; who.title = `Show or hide all of ${agent}'s`;
      who.onclick = () => { const all = defs.every(d => F.picks.has(d.id)); for (const d of defs) all ? F.picks.delete(d.id) : F.picks.add(d.id); redraw(); };
      row.appendChild(who);
      const chips = document.createElement("div"); chips.className = "chips";
      for (const d of defs) {
        const b = document.createElement("button"); b.type = "button"; b.className = "chip" + (F.picks.has(d.id) ? " on" : "") + (have.has(d.id) ? "" : " none");
        b.style.setProperty("--c", abColors.get(d.id)); b.textContent = d.name; b.setAttribute("aria-pressed", F.picks.has(d.id));
        const ico = iconTag(d);
        if (ico) b.prepend(ico);
        b.onclick = () => { F.picks.has(d.id) ? F.picks.delete(d.id) : F.picks.add(d.id); redraw(); };
        chips.appendChild(b);
      }
      row.appendChild(chips); wrap.appendChild(row);
    }
    const team = new Set(shown().flatMap(m => m.r.players.filter(p => p.team === m.team).map(p => p.agent)));
    const none = [...team].filter(a => !ever.some(e => e.def.agent === a));
    $("stNoData").textContent = none.length ? `Nothing to show for ${none.join(", ")}: no placements found in these replays.` : "";
    $("stClear").hidden = !F.picks.size;
  }

  function renderMode() {
    const spots = F.mode === "spots";
    for (const b of $("stMode").children) b.classList.toggle("on", b.dataset.mode === F.mode);
    $("stPlayOpts").hidden = spots; $("stSpotOpts").hidden = !spots; $("stClock").hidden = spots;
    $("stackView").classList.toggle("spots", spots);
    if (spots && total()) renderAbilities();
    renderSpotList();
  }

  function draw() {
    ctx.fillStyle = "#0f1419"; ctx.fillRect(0, 0, S, S);
    dots = [];
    if (!view) return;
    if (view.image) ctx.drawImage(view.image, 0, 0, S, S);
    if (F.mode === "spots") { drawSpots(); return; }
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
    for (const v of vods) maps.set(v.key, { name: maps.get(v.key)?.name || v.key[0].toUpperCase() + v.key.slice(1), n: (maps.get(v.key)?.n || 0) + 1 });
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
      const five = mine => m.r.players.filter(p => (p.team === m.team) === mine).map(p => p.agent);
      li.querySelector("b").textContent = `Match ${i + 1}` + (m.sure ? "" : " · check team");
      li.querySelector("b").title = m.name;
      li.querySelector(".lm span").textContent = m.name;
      li.appendChild(compRows([["Scouting", five(true)], ["Against", five(false)]]));
      li.querySelector(".stflip").onclick = () => { m.flip = !m.flip; refresh(); };
      li.querySelector(".strm").onclick = () => { matches.splice(matches.indexOf(m), 1); refresh(); };
      ul.appendChild(li);
    });

    vodsShown(false).forEach((m, i) => {
      const li = document.createElement("li");
      li.innerHTML = `<label><input type="checkbox"><span class="lm"><b></b><span></span></span></label><button type="button" class="stflip">Other team</button><button type="button" class="strm" title="Delete this VOD read">✕</button>`;
      const cb = li.querySelector("input"); cb.checked = m.include;
      cb.onchange = () => { m.include = cb.checked; refresh(); };
      li.querySelector("b").textContent = `VOD ${i + 1}` + (m.flip ? " · other team" : "");
      li.querySelector("b").title = m.read.name || "";
      li.querySelector(".lm span").textContent = `${m.read.broadcast ? "Broadcast" : "Player screen"} · ${m.read.rounds.length} rounds · ${m.read.name || ""}`;
      const flip = li.querySelector(".stflip");
      flip.hidden = m.read.broadcast;
      flip.onclick = () => { m.flip = !m.flip; refresh(); };
      li.querySelector(".strm").onclick = () => { if (confirm("Delete this VOD read? You'd have to read the video again.")) { forgetVod(m.id); refresh(); } };
      const comps = m.read.comps;
      if (comps?.flat().some(Boolean)) {
        // Broadcast lists name their teams; a player's own screen has their team first.
        const who = m.read.teams || (m.read.broadcast ? ["Team 1", "Team 2"] : m.flip ? ["Enemy", "Their team"] : ["Their team", "Enemy"]);
        li.appendChild(compRows(comps.map((c, i) => [who[i], c])));
      }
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
    spotsKey = ""; focus = null; renderMode();
    $("stEmpty").hidden = !!total();
    $("stBody").hidden = !total();
    $("stBusy").hidden = !busyMsg; $("stBusy").lastElementChild.textContent = busyMsg;
    onChange(total() ? `${maps.get(F.map)?.name || ""} · ${shown().length + vodsShown().length} of ${shown(false).length + vodsShown(false).length} matches` : "");
    const need = [...new Set([...matches.flatMap(m => m.r.players.map(p => p.agent)), ...vods.flatMap(m => (m.read.comps || []).flat())])].filter(a => a && !icons[a]);
    if (need.length) agentIcons(need).then(got => { if (!Object.keys(got).length) return; Object.assign(icons, got); dirty = true; fillComps(); });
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
    matches.push({ id: ++seq, sig, key: String(r.map.name || key).toLowerCase(), name, r, raw: await gzip(raw), include: true, flip: false });
    return true;
  }
  let queue = Promise.resolve();
  function addFiles(files) {
    queue = queue.then(async () => {
      const list = [...files];
      let skipped = 0;
      for (const [i, file] of list.entries()) {
        if (matches.length >= MAX_MATCHES) { toast(`Up to ${MAX_MATCHES} matches fit in Scout at once.`); break; }
        busy(list.length > 1 ? `Reading replay ${i + 1} of ${list.length}…` : "Reading the replay…");
        try {
          const raw = await read(file);
          if (!(await push(raw, file.name))) skipped++;
          else refresh();
        } catch (err) { toast(`Couldn't add ${file.name}: ${err.message}`, 8000); }
      }
      busy("");
      if (skipped) toast(skipped === 1 ? "That match is already in Scout." : `${skipped} matches were already in Scout.`);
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
  function hidePick() {
    const box = $("stPick"); box.hidden = true; box.classList.remove("spot");
    box.querySelector("button").hidden = false; box.querySelector(".st-rounds").innerHTML = "";
  }
  canvas.addEventListener("click", e => {
    const b = canvas.getBoundingClientRect(), x = (e.clientX - b.left) * canvas.width / b.width, y = (e.clientY - b.top) * canvas.height / b.height;
    if (F.mode === "spots") {
      let hit = null, near = Infinity;
      // The smallest thing under the finger wins, so a dot inside a big circle can still be picked.
      for (const h of hits) { const dist = Math.hypot(h.x - x, h.y - y); if (dist <= Math.max(h.r, 14 * (window.devicePixelRatio || 1)) && h.r + dist < near) { hit = h; near = h.r + dist; } }
      if (hit) pickSpot(hit.ab, hit.i); else { focus = null; hidePick(); renderSpotList(); dirty = true; }
      return;
    }
    let best = null, bd = Math.max(0.022 * S, 14 * (window.devicePixelRatio || 1));
    for (const d of dots) { const dist = Math.hypot(d.x - x, d.y - y); if (dist < bd) { best = d; bd = dist; } }
    if (!best) { hidePick(); return; }
    playing = false; $("stPlay").textContent = "▶";
    const box = $("stPick"), n = shown(false).indexOf(best.m) + 1;
    box.hidden = false;
    box.querySelector("b").textContent = `${best.p.agent}${best.mine ? "" : " (other team)"}`;
    box.querySelector("span").textContent = `Match ${n} · Round ${best.r.index + 1} · ${BUY_NAME[buyType(best.m, best.r, best.m.team)]}`;
    box.querySelector("button").onclick = () => openRound(best.m, clockOf(best.r));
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
  $("stBuy").onchange = e => { F.buy = e.target.value; hidePick(); focus = null; renderMode(); dirty = true; };
  for (const b of $("stMode").children) b.onclick = () => {
    F.mode = b.dataset.mode; playing = false; $("stPlay").textContent = "▶"; focus = null; hidePick(); renderMode(); dirty = true;
  };
  $("stWhen").onchange = e => { F.when = e.target.value; focus = null; hidePick(); renderMode(); dirty = true; };
  $("stOnce").onchange = e => { F.once = e.target.checked; focus = null; hidePick(); renderSpotList(); dirty = true; };
  $("stClear").onclick = () => { F.picks.clear(); focus = null; hidePick(); renderMode(); dirty = true; };
  for (const [id, k] of [["stUtil", "util"], ["stTrails", "trails"], ["stDeaths", "deaths"], ["stHeat", "heat"], ["stOpp", "opp"]]) {
    $(id).checked = F[k];
    $(id).onchange = e => { F[k] = e.target.checked; heatKey = ""; dirty = true; };
  }
  window.addEventListener("resize", () => { if (open) resize(); });
  new ResizeObserver(() => { if (open) resize(); }).observe($("stStage"));
  window.addEventListener("keydown", e => {
    if (!open || F.mode === "spots" || e.target.tagName === "SELECT" || e.target.tagName === "BUTTON" || (e.target.tagName === "INPUT" && e.target.type !== "range")) return;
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
      loadVods(); refresh(); resize(); cancelAnimationFrame(raf); raf = requestAnimationFrame(t => { last = t; frame(t); });
    },
    hide() {
      open = false; playing = false; $("stPlay").textContent = "▶"; hidePick(); closeReader(); cancelAnimationFrame(raf);
      document.body.classList.remove("stacking");
    },
  };
}
