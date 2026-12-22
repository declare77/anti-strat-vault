import { normalize, eventsIn, isDead, stateAt, trail, score, roleOf, kdAt, roundClock, ultAt, weaponAt, creditsAt, assistsAt, armorAt, roundAt, playerMarks, sideSwaps, buyEnd, isOvertime, matchState, matchWinner, abilitySlots, abilitiesAt, placedAt, placedStyle, placedAbility, placedPos, wallRuns, WALL_GAP, trapPair, cypherName, killSource } from "./replay.js?v=20261221b";
import { ULT_COST, GUNS, OT_CREDITS } from "./agents-data.js?v=20261221b";
import { makeRenderer } from "./render.js?v=20261221b";
import { findMap, agentIcons, agentDisplayNames, weaponInfo, squash, spikeIcon, mapName } from "./assets.js?v=20261221b";
import { sniffVrf, parseVrf } from "./vrf.js?v=20261221b";
import * as Lib from "./library.js?v=20261221b";

const $ = id => document.getElementById(id);
const canvas = $("map"), renderer = makeRenderer(canvas);
const S = { replay: null, view: {}, time: 0, playing: false, speed: 1, round: null, last: 0, feedKey: "", sel: "" };
const opts = { trails: true, names: false, cones: true };
// Sword for attack, shield for defense, in place of team logos.
const ICON = {
  atk: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.5 2.5 14 3.6 5.9 11.7l6.4 6.4L20.4 10z"/><path d="M3.4 13.1l1.4-1.4 7.5 7.5-1.4 1.4z"/><path d="M6.3 16.4l1.4 1.4-3.6 3.6a1 1 0 0 1-1.4-1.4z"/></svg>`,
  def: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2 20 5v6.2c0 5-3.4 9.4-8 10.8-4.6-1.4-8-5.8-8-10.8V5z"/><path d="M12 4.2v15.6c3.4-1.3 6-4.8 6-8.6V6.4z" fill="#0008"/></svg>`,
};
const ROLE_NAME = { atk: "Attack", def: "Defense" };
// Small card icons: armour (shield) and credits.
const ARMOR_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 20 5v6.2c0 5-3.4 9.4-8 10.8-4.6-1.4-8-5.8-8-10.8V5z"/></svg>`;
const CREDIT_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M12 7.5v9" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>`;
const ARMOR_NAME = { light: "Light armor", heavy: "Heavy armor", regen: "Regen shield" };
// Timeline icons: a four-point sparkle for an ultimate, two arrows for a side swap.
const STAR = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1.5c.7 5.6 4.9 9.8 10.5 10.5-5.6.7-9.8 4.9-10.5 10.5C11.3 16.9 7.1 12.7 1.5 12 7.1 11.3 11.3 7.1 12 1.5z"/></svg>`;
const SWAP = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h14M14 4l4 4-4 4"/><path d="M20 16H6M10 12l-4 4 4 4"/></svg>`;
const hms = s => { s = Math.max(0, Math.floor(s)); return [s / 3600, s % 3600 / 60, s % 60].map(v => String(Math.floor(v)).padStart(2, "0")).join(":"); };
// The kill feed's middle: what the kill was made with, pointing at the player killed, as in
// the game. A gun's kill-feed picture, the ability's icon, or the spike / a fall.
const FALL_ICON = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 24"><g fill="none" stroke="#e8e8ea" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3v12"/><path d="M9 10l5 5 5-5"/><path d="M4 21h20"/><path d="M27 21l4-6 3 3 4-7"/></g></svg>');
function killIcon(src, killer) {
  const box = document.createElement("span"); box.className = "kw";
  const img = (url, alt, title) => { const im = document.createElement("img"); im.src = url; if (alt) im.dataset.alt = alt; im.alt = ""; box.title = title; box.append(im); };
  if (src?.kind === "gun" && S.guns?.[src.key]) { box.classList.add("gun"); img(S.guns[src.key].src, null, S.guns[src.key].name); return box; }
  if (src?.kind === "ability") {
    const ic = S.view.icons?.[src.agent || killer?.agent];
    const art = src.name ? ic?.abil?.[squash(src.name)] : null;
    if (art) { box.classList.add("ab"); img(art.src, art.alt, src.name); return box; }
    if (src.ult && ic?.ult) { box.classList.add("ab"); img(ic.ult, ic.ultAlt, "Ultimate"); return box; }
  }
  if (src?.kind === "fall") { box.classList.add("fall"); img(FALL_ICON, null, "Fall damage"); return box; }
  if (src?.kind === "spike" && S.view.spike) { box.classList.add("ab"); img(S.view.spike.src, null, "Spike"); return box; }
  box.classList.add("arrow"); box.textContent = "➜"; return box;
}
const fmt = s => { s = Math.max(0, s); return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`; };

function toast(msg, ms = 6000) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); if (ms) toast.h = setTimeout(() => (t.hidden = true), ms);
}

// Without the map's own transform, fit every position into the square (same axis swap).
function fitToBox(r) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const id in r.tracks) for (let i = 0; i < r.tracks[id].x.length; i++) {
    const x = r.tracks[id].x[i], y = r.tracks[id].y[i];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const span = Math.max(x1 - x0, y1 - y0, 1) * 1.08, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return (x, y) => [0.5 + (y - cy) / span, 0.5 - (x - cx) / span];
}

// Usage count: each replay file opened adds 1 to a counter on the site, and the first one in
// a browser also adds 1 to "new people". Only the event's name is sent, never the replay or
// anything about the player. Only on the live site.
function countUse() {
  if (!/(^|\.)valostratbook\.pages\.dev$/.test(location.hostname) || !navigator.sendBeacon) return;
  let first = false;
  try { first = !localStorage.getItem("antiStratVault_triedReplay"); if (first) localStorage.setItem("antiStratVault_triedReplay", "1"); } catch {}
  navigator.sendBeacon("/e?n=replay");
  if (first) navigator.sendBeacon("/e?n=replay-first");
}

async function load(raw) {
  const r = normalize(raw);
  // Work out the map first, and only then swap the new match in, so the screen never draws
  // the new match with the old match's cards and round while the minimap picture loads.
  S.playing = false;
  let view = {};
  if (r.map.coord === "game") {
    const m = await findMap(r.map.mapUrl || r.map.name);
    if (m) { view = { image: m.image, toUV: m.toUV }; if (m.name) r.map.name = m.name; }
    if (!m || !m.image) toast("Couldn't load this map's minimap picture, so players move on a plain grid.");
    if (!m) view.toUV = fitToBox(r);
  } else if (r.map.image) {
    // allow uv data to name a real map for its background
    const m = await findMap(r.map.image); if (m) view.image = m.image;
  }
  S.raw = raw; $("saveBtn").hidden = raw.source !== "vrf"; $("keepBtn").hidden = raw.source !== "vrf"; $("shareBtn").hidden = raw.source !== "vrf";
  S.kept = false; refreshKeep();
  if (raw.source === "vrf") countUse();
  S.replay = r; S.view = view; S.playing = false;
  // First replay: swap the landing page for the viewer, then size the map to its new box.
  document.body.classList.remove("empty");
  tellStratbook(true);
  renderer.resize();
  agentIcons([...new Set(r.players.map(p => p.agent))]).then(icons => { S.view.icons = icons; buildRoster(); });
  spikeIcon().then(img => { if (img && S.replay === r) S.view.spike = img; });
  weaponInfo().then(w => { S.guns = w; S.feedKey = ""; for (const c of document.querySelectorAll(".card")) c.dataset.key = ""; });
  $("matchInfo").textContent = `${r.map.name} · ${r.rounds.length} rounds · ${r.players.length} players` +
    (r.source === "sample" ? " · sample data" : "");
  S.sel = ""; buildAgentPicker(); buildTimeline(); buildRoster();
  // Open on the first moment anyone is on the map: the very start of round 1 can be empty.
  const r0 = r.rounds[0].start;
  let t0 = r0;
  for (let t = r0; t < r0 + 15; t += 0.25) if (r.players.some(p => stateAt(r, p.id, t))) { t0 = t; break; }
  S.round = null; seekTime(t0);
}

// The whole match on one bar: the bar runs from round 1's start to the last round's end.
// On phones and tablets held upright the bar shows only the current round (the round buttons
// move between rounds), so a short bar can still be dragged to the second.
const ROUND_BAR = window.matchMedia("(max-width: 900px), (orientation: portrait) and (max-width: 1100px)");
const span = () => { const R = S.replay; return [R.rounds[0].start, R.duration]; };
const barSpan = () => (ROUND_BAR.matches && S.round ? [S.round.start, S.round.end] : span());
const pct = t => { const [a, b] = barSpan(); return `${((t - a) / (b - a) * 100).toFixed(3)}%`; };
const where = t => { const r = roundAt(S.replay, t); return `Round ${r.index + 1} · ${fmt(t - r.start)}`; };
const PHASE_NAME = { buy: "Buy Phase", combat: "Live Round", spike: "Spike Planted", over: "Round Over" };
const phaseAt = t => { const r = roundAt(S.replay, t); return roundClock(S.replay, r, t).phase; };

// Grey block per round (a thin underline in the winning side's colour), plus side-swap icons.
function buildTimeline() {
  const R = S.replay, el = $("chapters"); el.innerHTML = "";
  for (const r of R.rounds) {
    if (ROUND_BAR.matches && S.round && r !== S.round) continue; // the round bar: this round only
    const b = document.createElement("b"), wr = r.winner ? roleOf(r, r.winner) : "";
    b.style.left = pct(r.start); b.style.width = `calc(${pct(r.end)} - ${pct(r.start)} - 3px)`;
    if (wr) b.style.setProperty("--w", `var(--${wr})`);
    const ot = isOvertime(r), be = buyEnd(r);
    b.dataset.i = r.index; b.classList.toggle("ot", ot);
    b.title = `Round ${r.index + 1}` + (ot ? ` (overtime ${r.index + 2 - 25})` : "") +
      (wr ? ` · ${ROLE_NAME[wr].toLowerCase()} won (${r.winner === "A" ? "left" : "right"} team)` : "") +
      ` · buy phase ${Math.round(be - r.start)} s` + (r.combat == null ? " (standard length)" : "");
    b.appendChild(document.createElement("i"));
    // The buy phase: a tinted strip at the start of the block, ending in a thin tick.
    const buy = document.createElement("s");
    buy.style.width = `${((be - r.start) / (r.end - r.start) * 100).toFixed(2)}%`;
    b.appendChild(buy);
    el.appendChild(b);
  }
  $("timeline").classList.toggle("round", ROUND_BAR.matches);
  $("timeline").setAttribute("aria-valuemax", Math.round(span()[1] - span()[0]));
  buildMarks();
}

// Markers for the picked player, drawn lowest first: deaths, kills, ultimates, then side swaps.
function buildMarks() {
  const R = S.replay, el = $("tlMarks"); el.innerHTML = "";
  const [b0, b1] = barSpan();
  const add = (cls, t, title, html = "") => {
    if (t < b0 || t > b1) return document.createElement("span"); // off this bar
    const m = document.createElement("span"); m.className = cls; m.style.left = pct(t); m.title = title; m.innerHTML = html;
    el.appendChild(m); return m;
  };
  const p = R.byId[S.sel];
  if (p) {
    const { kills, deaths, ults } = playerMarks(R, p.id), name = p.name === p.agent ? p.agent : p.name;
    for (const e of deaths) add("death", e.t, `${where(e.t)}: ${name} killed by ${R.byId[e.killer]?.name || "the world"}`);
    // Kills close together (multi-kills) share one dot with a count, so dots don't pile up.
    const near = (span()[1] - span()[0]) * 0.004;
    for (let i = 0; i < kills.length;) {
      let j = i + 1; while (j < kills.length && kills[j].t - kills[j - 1].t < near) j++;
      const g = kills.slice(i, j), m = add("kill", g[0].t, `${where(g[0].t)}: ${name} killed ` + g.map(e => R.byId[e.victim]?.name || "?").join(", "));
      if (g.length > 1) m.dataset.n = g.length;
      i = j;
    }
    for (const t of ults) add("ult", t, `${where(t)}: ${name} used their ultimate`, STAR);
  }
  for (const r of sideSwaps(R)) add("swap", r.start, `Round ${r.index + 1}: sides swap`, SWAP);
  for (const c of document.querySelectorAll(".card")) c.classList.toggle("sel", c.dataset.id === S.sel);
}

function buildAgentPicker() {
  const R = S.replay, sel = $("agentSel"); sel.innerHTML = `<option value="">No player</option>`;
  for (const team of ["A", "B"]) {
    const g = document.createElement("optgroup"); g.label = team === "A" ? "Left team" : "Right team";
    for (const p of R.players.filter(p => p.team === team)) {
      const o = document.createElement("option"); o.value = p.id;
      o.textContent = p.name === p.agent ? p.agent : `${p.name} · ${p.agent}`; g.appendChild(o);
    }
    sel.appendChild(g);
  }
  sel.value = "";
}

function pickPlayer(id) { S.sel = id || ""; $("agentSel").value = S.sel; buildMarks(); }

// Ult orb: the ultimate's icon inside a ring of one dash per point; filled dashes are points earned.
function ultOrb(cost, icon, alt) {
  const r = 44, C = 2 * Math.PI * r, gap = cost > 1 ? 7 : 0, seg = C / cost - gap;
  const dashes = Array.from({ length: cost }, (_, i) =>
    `<circle class="d" data-i="${i}" r="${r}" cx="50" cy="50" transform="rotate(-90 50 50)" stroke-dasharray="${seg.toFixed(2)} ${(C - seg).toFixed(2)}" stroke-dashoffset="${(-i * C / cost - gap / 2).toFixed(2)}"/>`).join("");
  return `<svg viewBox="0 0 100 100">${dashes}<circle class="core" r="33" cx="50" cy="50"/>` +
    (icon ? `<image href="${icon}"${alt ? ` data-alt="${alt}"` : ""} x="28" y="28" width="44" height="44"/>` : `<text x="50" y="57" text-anchor="middle">X</text>`) +
    `</svg><span class="un"></span>`;
}

// One card per player, left team on the left of the map, right team on the right.
function buildRoster() {
  if (!S.replay) return;
  for (const team of ["A", "B"]) {
    const el = $(`cards${team}`); el.innerHTML = "";
    for (const p of S.replay.players.filter(p => p.team === team)) {
      const c = document.createElement("div"); c.className = "card"; c.dataset.id = p.id;
      const ic = S.view.icons?.[p.agent];
      c.innerHTML = `<div class="por">${ic ? `<img crossorigin="anonymous" src="${ic.src}" alt="">` : `<span class="ini"></span>`}</div>
        <div class="info"><div class="row1"><span class="nm"></span><span class="kd"></span></div>
        <div class="hpline"><div class="bar"><i></i></div><span class="hp"></span><span class="arm" hidden>${ARMOR_ICON}<b></b></span></div>
        <div class="row3"><span class="gun"><img alt="" hidden><span class="gn"></span><span class="st"></span></span><span class="cr" hidden title="Credits">${CREDIT_ICON}<b></b></span></div>
        <div class="abil"></div></div>
        <div class="ult" title="Ultimate points">${ultOrb(ULT_COST[p.agent] || 8, ic?.ult, ic?.ultAlt)}</div>`;
      if (!ic) c.querySelector(".ini").textContent = p.agent.slice(0, 2);
      buildAbilities(c.querySelector(".abil"), p, ic);
      c.querySelector(".nm").textContent = p.name;
      c.title = (p.name === p.agent ? p.agent : `${p.name} · ${p.agent}`) + " (click to mark on the timeline)";
      c.classList.toggle("sel", p.id === S.sel);
      c.onclick = () => pickPlayer(S.sel === p.id ? "" : p.id);
      if (S.round) c.style.setProperty("--c", `var(--${roleOf(S.round, team)})`);
      el.appendChild(c);
    }
  }
  S.feedKey = "";
}

// Basic and signature abilities under each card: icon, a white pip per charge, and a
// cooldown sweep with seconds left. Ordered C, Q, E where the icons say which key is which.
const KEY_ORDER = { C: 0, Q: 1, E: 2 };
function buildAbilities(el, p, ic) {
  const slots = abilitySlots(S.replay, p.id).map((s, i) => ({ s, i, art: ic?.abil?.[squash(s.name)] }));
  slots.sort((a, b) => (KEY_ORDER[a.art?.key] ?? 3 + a.i) - (KEY_ORDER[b.art?.key] ?? 3 + b.i));
  el.innerHTML = "";
  el.hidden = !slots.length;
  for (const { s, i, art } of slots) {
    const ab = document.createElement("span"); ab.className = "ab"; ab.dataset.i = i;
    ab.innerHTML = `<span class="ic">${art ? `<img src="${art.src}"${art.alt ? ` data-alt="${art.alt}"` : ""} alt="">` : `<span class="lt"></span>`}<b class="cdn"></b></span><span class="pips"></span>`;
    if (!art) ab.querySelector(".lt").textContent = s.name.slice(0, 2);
    el.appendChild(ab);
  }
}
const TYPE_NAME = {
  none: "Spent charges stay gone for the round", timer: "Comes back on a timer after use",
  conditional_timer: "Comes back sooner if picked up or recalled than if destroyed",
  kill_reset: "Comes back after kills", always_on: "Always available",
};
function updateAbilities(c, id, dead) {
  const el = c.querySelector(".abil");
  if (!el || el.hidden) return;
  const st = abilitiesAt(S.replay, id, S.time);
  const key = st.map(a => `${a.charges}/${a.max}/${a.cooling ? Math.ceil(a.cooling.remaining) : ""}/${a.kills?.have ?? ""}`).join("|") + dead;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  for (const ab of el.children) {
    const a = st[+ab.dataset.i];
    if (!a) continue;
    const pips = ab.querySelector(".pips"), max = a.type === "always_on" ? 0 : Math.min(a.max, 8);
    if (pips.childElementCount !== max) pips.innerHTML = "<i></i>".repeat(max);
    [...pips.children].forEach((d, j) => d.classList.toggle("on", a.charges != null && j < a.charges));
    const cool = a.cooling, cdn = ab.querySelector(".cdn");
    ab.classList.toggle("cool", !!cool);
    ab.classList.toggle("empty", a.type !== "always_on" && a.charges === 0 && !cool);
    ab.classList.toggle("unknown", !a.recorded && a.type !== "always_on");
    if (cool) {
      const total = Math.max(1, cool.readyAt - cool.start);
      ab.style.setProperty("--p", `${Math.min(100, (S.time - cool.start) / total * 100).toFixed(1)}%`);
      cdn.textContent = Math.ceil(cool.remaining);
    } else cdn.textContent = "";
    const lines = [`${a.name}${a.guessed ? " (name not confirmed)" : ""}`, TYPE_NAME[a.type] + (a.cd ? `, ${a.cd} s` : "") + (a.note ? ` (${a.note})` : "")];
    if (a.type === "always_on") lines.push("Ready");
    else if (!a.recorded) lines.push("Not recorded in this replay");
    else lines.push(`Charges: ${a.charges} of ${a.max}`);
    if (a.lastUse != null) lines.push(`Last used ${where(a.lastUse)}`);
    if (cool) lines.push(cool.cut
      ? `Cooling down since ${where(cool.start)}; the round ends before it's back (it would be at ${where(cool.readyAt)})`
      : `Cooling down since ${where(cool.start)}, back at ${where(cool.readyAt)} (${Math.ceil(cool.remaining)} s left)`);
    if (a.kills) lines.push(`Kills towards a charge: ${a.kills.have} of ${a.kills.need}`);
    ab.title = lines.join("\n");
  }
}

// Move to any moment of the match; the round, its HUD and colours follow.
function seekTime(t) {
  const [a, b] = span();
  S.time = Math.max(a, Math.min(b, t));
  const r = roundAt(S.replay, S.time);
  if (r !== S.round) enterRound(r);
}

function jumpRound(i) {
  const rs = S.replay.rounds; i = Math.max(0, Math.min(rs.length - 1, i));
  seekTime(rs[i].start);
}

function enterRound(r) {
  S.round = r;
  if (ROUND_BAR.matches) buildTimeline(); // the bar is this round's: lay it out again
  // Rounds already played read a shade lighter, like the in-game scrubber.
  for (const b of $("chapters").children) {
    b.classList.toggle("on", +b.dataset.i === r.index);
    b.firstChild.style.width = +b.dataset.i < r.index ? "100%" : "0%";
  }
  const sc = score(S.replay, r.index);
  for (const team of ["A", "B"]) {
    const role = roleOf(r, team), h = $(`hud${team}`);
    h.style.setProperty("--c", `var(--${role})`);
    h.querySelector(".emblem").innerHTML = ICON[role];
    h.querySelector(".role").textContent = ROLE_NAME[role];
    h.querySelector(".sc").textContent = sc[team];
    for (const c of $(`cards${team}`).children) c.style.setProperty("--c", `var(--${role})`);
  }
  $("hudRound").textContent = isOvertime(r) ? `OVERTIME · ROUND ${r.index + 1}` : `ROUND ${r.index + 1}`;
  $("hudRound").title = isOvertime(r) ? "Overtime: sides swap every round, and a team needs two rounds in a row to win" : "";
  $("rcount").innerHTML = `${r.index + 1} <small>/ ${S.replay.rounds.length}</small>`;
  S.feedKey = "";
}

function updateUI() {
  const r = S.round, R = S.replay, [m0, m1] = span();
  $("playhead").style.left = pct(S.time);
  // Played part of the current round's block.
  const on = $("chapters").querySelector(`[data-i="${r.index}"]`)?.firstChild;
  if (on) on.style.width = `${Math.min(100, (S.time - r.start) / (r.end - r.start) * 100).toFixed(2)}%`;
  const ck = `<b>${hms(S.time - m0)}</b> / ${hms(m1 - m0)}`;
  if ($("clock").innerHTML !== ck) $("clock").innerHTML = ck;
  const tl = $("timeline");
  tl.setAttribute("aria-valuenow", Math.round(S.time - m0)); tl.setAttribute("aria-valuetext", where(S.time));
  $("play").textContent = S.playing ? "❚❚" : "▶";

  const clk = roundClock(R, r, S.time), tm = $("hudTimer");
  tm.textContent = clk.phase === "over" ? "0:00" : fmt(Math.ceil(clk.left));
  tm.className = `timer ${clk.phase}`;
  tm.title = { buy: "Buy phase", combat: "Round time left", spike: "Spike planted: time until it detonates", over: "Round over" }[clk.phase];
  const ph = $("hudPhase"), phTxt = PHASE_NAME[clk.phase].toUpperCase();
  if (ph.textContent !== phTxt) { ph.textContent = phTxt; ph.className = `phase ${clk.phase}`; }
  // Overtime notes: the draw vote during the buy phase after a tied pair, and the result.
  const ms = matchState(R, r), won = clk.phase === "over" ? matchWinner(R, r) : null;
  let note = "";
  if (ms.vote && clk.phase === "buy") note = `Draw vote at ${ms.s.A}–${ms.s.B}: ${ms.vote} vote${ms.vote > 1 ? "s" : ""} needed`;
  else if (ms.ot && clk.phase === "buy") note = "Overtime: 5,000 credits each, win two in a row";
  if (won && r.index === R.rounds.length - 1) note = `${won === "A" ? "Left" : "Right"} team wins the match`;
  const vEl = $("hudNote");
  if (vEl.textContent !== note) { vEl.textContent = note; vEl.hidden = !note; }

  // Cards: only rebuild text when something visible changed.
  const kd = kdAt(R, S.time), cards = document.querySelectorAll(".card");
  for (const c of cards) {
    const id = c.dataset.id, dead = isDead(R, id, r, S.time);
    // A body reads 0 before its first spawn; alive and 0 means not reported yet.
    const st = stateAt(R, id, S.time), raw = st ? Math.round(st.hp) : 0, hp = dead ? 0 : raw > 0 ? raw : 100;
    const k = kd[id] || { k: 0, d: 0 };
    const pts = ultAt(R, id, S.time), gun = dead ? null : weaponAt(R, id, S.time);
    let cr = creditsAt(R, id, S.time);
    // Overtime rule when the replay has no credits: everyone starts each round on 5,000.
    if (cr == null && isOvertime(r) && clk.phase === "buy") cr = OT_CREDITS;
    const as = assistsAt(R, id, S.time), arm = dead ? null : armorAt(R, id, S.time);
    const key = `${dead}|${hp}|${k.k}|${k.d}|${as}|${pts}|${gun}|${cr}|${arm?.kind}|${arm?.value}`;
    updateAbilities(c, id, dead);
    if (c.dataset.key === key) continue;
    c.dataset.key = key;
    c.classList.toggle("dead", dead);
    c.querySelector(".kd").innerHTML = `${k.k} <small>/</small> ${k.d}` + (as == null ? "" : ` <small>/</small> ${as}`);
    c.querySelector(".kd").title = as == null ? "Kills / deaths" : "Kills / deaths / assists";
    // Armour beside health, and credits on the bottom row.
    const armEl = c.querySelector(".arm");
    armEl.hidden = !arm;
    if (arm) { armEl.className = `arm ${arm.kind}`; armEl.querySelector("b").textContent = arm.value; armEl.title = `${ARMOR_NAME[arm.kind]}: ${arm.value}`; }
    const crEl = c.querySelector(".cr");
    crEl.hidden = cr == null;
    if (cr != null) crEl.querySelector("b").textContent = cr.toLocaleString("en-US");
    c.querySelector(".bar i").style.width = (R.hasHp ? hp : dead ? 0 : 100) + "%";
    c.querySelector(".hp").textContent = dead ? "Dead" : R.hasHp ? hp : "Alive";
    let killer = "";
    if (dead) {
      const e = R.events.find(e => e.type === "kill" && e.victim === id && e.t >= r.start && e.t <= S.time);
      killer = e && R.byId[e.killer] ? `by ${R.byId[e.killer].name}` : "";
    }
    c.querySelector(".st").textContent = killer;
    // Gun: the primary if they have one, else the sidearm.
    const gi = gun && S.guns?.[gun], gimg = c.querySelector(".gun img");
    // The gun's picture says which gun it is; its name shows only when there's no picture
    // (and as the picture's tooltip).
    const gname = gun ? (gi?.name || GUNS[gun] || gun.split("/").pop()) : "";
    c.querySelector(".gn").textContent = gi?.src ? "" : gname;
    gimg.title = gimg.alt = gname;
    if (gi?.src) { if (gimg.getAttribute("src") !== gi.src) gimg.src = gi.src; gimg.hidden = false; } else gimg.hidden = true;
    // Ult points.
    const ultEl = c.querySelector(".ult");
    ultEl.hidden = pts == null;
    if (pts != null) {
      const p = R.byId[id], cost = ULT_COST[p.agent] || 8;
      ultEl.querySelectorAll(".d").forEach(d => d.classList.toggle("on", +d.dataset.i < pts));
      ultEl.classList.toggle("ready", pts >= cost);
      ultEl.querySelector(".un").textContent = pts >= cost ? "READY" : `${pts}/${cost}`;
      ultEl.title = `Ultimate: ${pts} of ${cost} points`;
    }
  }

  // Kill feed: newest on top, last 6 of this round.
  const evs = eventsIn(R, r.start, S.time).filter(e => e.type !== "roundStart");
  const key = evs.length + ":" + r.index;
  if (key !== S.feedKey) {
    S.feedKey = key;
    const feed = $("feed"); feed.innerHTML = "";
    for (const e of evs.slice(-6).reverse()) {
      const li = document.createElement("li"), by = R.byId;
      if (S.time - e.t < 3) li.className = "fresh";
      const who = p => {
        const s = document.createElement("b"); s.textContent = p ? p.name : "World";
        if (p) s.style.color = `var(--${roleOf(r, p.team)})`;
        const ic = p && S.view.icons?.[p.agent];
        if (!ic) return [s];
        const im = document.createElement("img"); im.crossOrigin = "anonymous"; im.src = ic.src; im.alt = "";
        return [im, s];
      };
      const t = document.createElement("span"); t.className = "t"; t.textContent = fmt(e.t - r.start);
      if (e.type === "kill") {
        const src = killSource(R, e);
        const killer = src?.kind === "fall" || src?.kind === "spike" ? [] : who(by[e.killer]);
        li.append(t, ...killer, killIcon(src, by[e.killer]), ...who(by[e.victim]));
      } else {
        const sp = document.createElement("span"); sp.className = "spike";
        sp.textContent = { plant: "Spike planted", defuse: "Spike defused", detonate: "Spike detonated" }[e.type] || e.type;
        li.append(t, sp);
        if (e.player && by[e.player]) li.append(...who(by[e.player]));
      }
      feed.appendChild(li);
    }
  }
}

function frame(now) {
  const dt = Math.min(0.1, (now - S.last) / 1000); S.last = now;
  if (S.replay) {
    if (S.playing) {
      const t = S.time + dt * S.speed;
      if (t >= S.replay.duration) S.playing = false;
      seekTime(t);
    }
    // One bad frame must never stop playback for good: keep going and say what broke, once.
    try {
      renderer.draw(S.replay, { ...S.view, round: S.round }, S.time, opts);
      updateUI();
    } catch (err) {
      if (!S.drawErr) { S.drawErr = true; console.error(err); toast(`Something went wrong drawing this moment: ${err.message}`, 10000); }
    }
  }
  requestAnimationFrame(frame);
}

// Controls
const step = d => S.replay && seekTime(S.time + d);
// Previous round: back to this round's start, or to the round before if already near it.
const prevRound = () => { const i = S.round.index; jumpRound(S.time - S.round.start > 3 ? i : i - 1); };
$("play").onclick = () => { if (S.time >= S.replay.duration) seekTime(span()[0]); S.playing = !S.playing; };
$("back5").onclick = () => step(-5);
$("fwd5").onclick = () => step(5);
$("prevRound").onclick = prevRound;
$("nextRound").onclick = () => jumpRound(S.round.index + 1);
$("agentSel").onchange = e => pickPlayer(e.target.value);
$("speed").onchange = e => { S.speed = +e.target.value; };
$("optTrails").onchange = e => (opts.trails = e.target.checked);
$("optNames").onchange = e => (opts.names = e.target.checked);
$("optCones").onchange = e => (opts.cones = e.target.checked);

// Click or drag anywhere on the timeline to seek; hover shows the round and time there.
const tl = $("timeline"), tip = $("tlTip");
const timeAtX = x => { const b = tl.getBoundingClientRect(), [a, z] = barSpan(); return a + Math.max(0, Math.min(1, (x - b.left) / (b.width || 1))) * (z - a); };
tl.addEventListener("pointerdown", e => {
  if (!S.replay || e.button > 0) return;
  tl.setPointerCapture?.(e.pointerId); tl.dataset.drag = "1"; seekTime(timeAtX(e.clientX)); e.preventDefault(); tl.focus();
});
tl.addEventListener("pointermove", e => {
  if (!S.replay) return;
  const t = timeAtX(e.clientX);
  if (tl.dataset.drag) seekTime(t);
  tip.hidden = false; tip.style.left = pct(t); tip.textContent = `${where(t)} · ${PHASE_NAME[phaseAt(t)]}`;
});
const endDrag = e => { delete tl.dataset.drag; tl.releasePointerCapture?.(e.pointerId); };
tl.addEventListener("pointerup", endDrag);
tl.addEventListener("pointercancel", endDrag);
tl.addEventListener("pointerleave", () => { if (!tl.dataset.drag) tip.hidden = true; });

window.addEventListener("keydown", e => {
  if (!S.replay || ["INPUT", "SELECT"].includes(e.target.tagName) && e.target.type !== "range") return;
  if (e.code === "Space") { e.preventDefault(); $("play").click(); }
  else if (e.key === "ArrowRight") { e.preventDefault(); step(5); }
  else if (e.key === "ArrowLeft") { e.preventDefault(); step(-5); }
  else if (e.key === "]") jumpRound(S.round.index + 1);
  else if (e.key === "[") prevRound();
  else if (e.target === tl && e.key === "Home") seekTime(barSpan()[0]);
  else if (e.target === tl && e.key === "End") seekTime(Math.min(barSpan()[1], span()[1]));
});

// Files
async function openFile(file) {
  if (!file) return;
  if (file.name.toLowerCase().endsWith(".json")) {
    try { await load(JSON.parse(await file.text())); } catch (err) { toast(`Couldn't open that file: ${err.message}`); }
    return;
  }
  const info = await sniffVrf(file);
  $("toast").hidden = true; // loading shows in the middle of the screen; no message at the bottom
  if (info.newer) toast("This replay is from a newer patch than the parser knows, so some things may be missing.", 8000);
  busy(`Reading ${file.name}…`);
  try {
    const raw = await parseVrf(file, st => {
      if (st.stage === "parsed") busy("Building the minimap…");
    });
    if (!raw.players.length) throw new Error("No player movement was found in this replay.");
    const names = await agentDisplayNames();
    for (const p of raw.players) {
      const d = names[p.agent.toLowerCase()]; if (d) { if (p.name.startsWith(p.agent)) p.name = d + p.name.slice(p.agent.length); p.agent = d; }
    }
    raw.fileName = file.name;
    await load(raw);
  } catch (err) {
    toast(`Couldn't play ${file.name}: ${err.message}`, 0);
  } finally {
    busy("");
  }
}
// Progress inside the landing page's drop zone while a replay is read.
function busy(msg) {
  document.body.classList.toggle("busy", !!msg);
  if (msg) $("dzStatus").textContent = msg;
}
$("saveBtn").onclick = () => {
  const blob = new Blob([JSON.stringify(S.raw)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = (S.raw.fileName || "replay").replace(/\.vrf$/i, "") + ".json";
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
// Both file pickers (header and landing page); clear them so the same file can be reopened.
for (const id of ["fileInput", "fileInput2"]) $(id).onchange = e => { const f = e.target.files[0]; e.target.value = ""; openFile(f); };
// Where the file window opens. Browsers don't let a page open it at a folder by path, but
// Chrome and Edge can open it where the last replay came from: the first time someone opens a
// replay, the Demos folder's path goes to their clipboard so they can paste it into the window's
// address bar; after that it opens straight in that folder. Other browsers keep the plain picker.
const PICK_DB = "vsbReplayPicker";
function pickStore(mode, fn) {
  return new Promise((res, rej) => {
    const q = indexedDB.open(PICK_DB, 1);
    q.onupgradeneeded = () => q.result.createObjectStore("h");
    q.onerror = () => rej(q.error);
    q.onsuccess = () => {
      try { const tx = q.result.transaction("h", mode); const r = fn(tx.objectStore("h")); tx.oncomplete = () => res(r?.result); tx.onerror = () => rej(tx.error); }
      catch (e) { rej(e); } // e.g. a handle this browser can't store
    };
  });
}
const lastReplayHandle = () => pickStore("readonly", st => st.get("last")).catch(() => null);
const rememberReplay = h => pickStore("readwrite", st => st.put(h, "last")).catch(() => {});
// ----- The replays folder list: pick the Demos folder once, then pick a match from a list.
const getDir = () => pickStore("readonly", st => st.get("dir")).catch(() => null);
const fmtWhen = ms => new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
async function showFolder(dir) {
  const list = $("folderList"); list.innerHTML = "";
  const files = [];
  try { for await (const [name, h] of dir.entries()) if (h.kind === "file" && /\.vrf$/i.test(name)) files.push(await h.getFile()); }
  catch (e) { $("folderNote").textContent = "Couldn't read that folder. Connect it again."; return; }
  files.sort((a, b) => b.lastModified - a.lastModified);
  $("folderConnect").hidden = true; $("folderAllow").hidden = true; $("folderRefresh").hidden = false; $("folderChange").hidden = false;
  $("folderNote").textContent = files.length
    ? `${files.length} replay${files.length === 1 ? "" : "s"} in ${dir.name}. Click one to watch it.`
    : `No replays in ${dir.name} yet. Download one in VALORANT (Career → a match → replay), then press Refresh. Make sure this is the …\\VALORANT\\Saved\\Demos folder.`;
  const rows = files.slice(0, 40).map(f => {
    const li = document.createElement("li");
    const lm = document.createElement("div"); lm.className = "lm";
    const b = document.createElement("b"); b.textContent = "Replay"; const w = document.createElement("span"); w.className = "when"; w.textContent = fmtWhen(f.lastModified); b.append(w);
    const sub = document.createElement("span"); sub.textContent = `${(f.size / 1048576).toFixed(0)} MB · ${f.name}`;
    lm.append(b, sub);
    const go = document.createElement("button"); go.className = "lopen"; go.textContent = "Watch";
    li.append(lm, go);
    li.onclick = () => openFile(f);
    list.append(li);
    return { f, b, w };
  });
  // Map names, one file at a time (only the start of each file is read).
  for (const r of rows) {
    try { const info = await sniffVrf(r.f); const n = await mapName(info.map); if (n) { r.b.firstChild.textContent = n; } if (info.newer) r.w.textContent += " · newer patch"; } catch {}
  }
}
async function initFolder() {
  if (typeof window.showDirectoryPicker !== "function") return; // Chrome and Edge only
  $("folderBox").hidden = false;
  const dir = await getDir();
  if (dir) {
    let perm = "prompt"; try { perm = await dir.queryPermission({ mode: "read" }); } catch {}
    if (perm === "granted") return showFolder(dir);
    $("folderConnect").hidden = true; $("folderAllow").hidden = false; $("folderChange").hidden = false;
    $("folderNote").textContent = `Your replays folder (${dir.name}) is connected. Your browser asks again each visit before the site can see it.`;
  }
}
async function connectFolder() {
  const had = await getDir();
  if (!had) { try { await navigator.clipboard.writeText($("folderPath").textContent.trim()); toast("Replays folder path copied: press Ctrl+L in the window, then Ctrl+V and Enter, then Select Folder.", 9000); } catch {} }
  try {
    const dir = await window.showDirectoryPicker({ id: "vsb-replays", mode: "read", ...(had ? { startIn: had } : {}) });
    await pickStore("readwrite", st => st.put(dir, "dir")).catch(() => {});
    showFolder(dir);
  } catch (e) { if (e.name !== "AbortError") toast("Couldn't open that folder: " + e.message); }
}
$("folderConnect").onclick = connectFolder;
$("folderChange").onclick = connectFolder;
$("folderAllow").onclick = async () => {
  const dir = await getDir(); if (!dir) return connectFolder();
  try { if ((await dir.requestPermission({ mode: "read" })) === "granted") showFolder(dir); } catch (e) { connectFolder(); }
};
$("folderRefresh").onclick = async () => { const dir = await getDir(); if (dir) showFolder(dir); };
initFolder();

async function pickReplay(fallbackInput) {
  const last = (await lastReplayHandle()) || (await getDir());
  if (!last) {
    try { await navigator.clipboard.writeText($("folderPath").textContent.trim()); toast("Replays folder path copied: press Ctrl+L in the file window, then Ctrl+V and Enter. Next time it opens there by itself.", 9000); } catch {}
  }
  try {
    const opts = { id: "vsb-replays", types: [{ description: "VALORANT replays", accept: { "application/octet-stream": [".vrf"], "application/json": [".json"] } }], excludeAcceptAllOption: false };
    if (last) opts.startIn = last;
    let handles;
    try { handles = await window.showOpenFilePicker(opts); }
    catch (e) { if (e.name === "AbortError") return; if (last) { delete opts.startIn; handles = await window.showOpenFilePicker(opts); } else throw e; }
    const h = handles[0];
    rememberReplay(h);
    openFile(await h.getFile());
  } catch (e) {
    if (e.name === "AbortError") return;
    fallbackInput.click(); // picker not allowed here: the browser's usual one
  }
}
if (typeof window.showOpenFilePicker === "function") {
  for (const [labelSel, inputId] of [["label.btn:has(#fileInput)", "fileInput"], ["#dropzone", "fileInput2"]]) {
    const el = document.querySelector(labelSel);
    if (!el) continue;
    el.addEventListener("click", e => {
      if (e.target.id === inputId) return; // the fallback's own click
      e.preventDefault();
      pickReplay($(inputId));
    });
  }
}

// Drop a file anywhere on the page: the landing drop zone, or the map once a replay is open.
let dragDepth = 0;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes("Files");
window.addEventListener("dragenter", e => { if (!hasFiles(e)) return; dragDepth++; document.body.classList.add("dragging"); });
window.addEventListener("dragover", e => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener("dragleave", e => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragging"); } });
window.addEventListener("drop", e => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth = 0; document.body.classList.remove("dragging");
  openFile(e.dataTransfer.files[0]);
});

// Nothing loads until someone opens a replay from the landing page.
// A card icon that fails to load tries its other copy once (the Vault's own file, then the icon CDN).
document.addEventListener("error", e => {
  const el = e.target;
  if (!(el instanceof Element) || !el.dataset || !el.dataset.alt) return;
  const alt = el.dataset.alt; delete el.dataset.alt;
  if (el.tagName.toLowerCase() === "image") el.setAttribute("href", alt); else el.src = alt;
}, true);

// ---------- Inside the Vault: plans, saved replays and pinning moments ----------
const BRAND = window.ASV_REPLAYS || { name: "Replays", plans: {} };
const RANK = { free: 0, solo: 1, team: 2 }, PLAN_NAME = { free: "Free", solo: "Solo", team: "Team" };
let plan = "free";
const can = feature => RANK[plan] >= RANK[BRAND.plans?.[feature] || "free"];
const toVault = msg => { if (window.parent !== window) window.parent.postMessage(msg, location.origin); };
// Inside the Vault, the Vault's sidebar is a drawer over Replay Room; this button opens and closes it.
if (window.parent !== window) {
  $("vaultBtn").hidden = false; $("vaultBtn").onclick = () => toVault({ type: "asv-sidebar" });
  $("stratbookBtn").hidden = false; $("stratbookBtn").onclick = () => toVault({ type: "asv-stratbook" });
}
const FEATURE_TEXT = { save: "Keeping replays in your Stratbook", pin: "Pinning replay moments to strats", share: "Sharing replays with your team" };
const askUpgrade = feature => toVault({ type: "asv-upgrade", need: BRAND.plans?.[feature] || "solo", feature: FEATURE_TEXT[feature] || "This feature" });
for (const el of document.querySelectorAll("[data-brand=name]")) el.textContent = BRAND.name;

function applyPlan() {
  $("keepBtn").classList.toggle("locked", !can("save"));
  $("saveBtn").classList.toggle("locked", !can("save"));
  $("pinBtn").classList.toggle("locked", !can("pin"));
  $("shareBtn").classList.toggle("locked", !can("share"));
  const pitch = $("keepPitch");
  if (can("save")) pitch.textContent = "Press Save to Stratbook while you watch a match to keep it here.";
  else {
    pitch.innerHTML = `${PLAN_NAME[BRAND.plans.save]} and Team keep a copy in your Stratbook. <button type="button" id="seePlans">See plans</button>`;
    $("seePlans").onclick = () => askUpgrade("save");
  }
  renderLibrary();
}

window.addEventListener("message", e => {
  if (e.origin !== location.origin || e.source !== window.parent) return;
  const m = e.data || {};
  if (m.type === "asv-plan" && RANK[m.plan] != null) { plan = m.plan; applyPlan(); }
  else if (m.type === "asv-pin-done") toast(m.text, 6000);
  else if (m.type === "asv-shared-list") { sharedGroups = Array.isArray(m.groups) ? m.groups : []; renderShared(); }
  else if (m.type === "asv-shared-data") openSharedData(m);
});
toVault({ type: "asv-replays-ready" });

// Copy the replays folder path.
$("folderPath").textContent = BRAND.folder || $("folderPath").textContent;
$("copyPath").onclick = async () => {
  const b = $("copyPath"), text = $("folderPath").textContent;
  try { await navigator.clipboard.writeText(text); }
  catch {
    const r = document.createRange(); r.selectNodeContents($("folderPath"));
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); document.execCommand("copy");
  }
  b.textContent = "Copied"; b.classList.add("ok");
  setTimeout(() => { b.textContent = "Copy"; b.classList.remove("ok"); }, 1800);
};

// Back to the start page (the open match stays saved if it was kept).
$("closeBtn").onclick = () => {
  S.playing = false; S.replay = null; S.raw = null; $("toast").hidden = true;
  document.body.classList.add("empty");
  tellStratbook(false);
  $("matchInfo").textContent = "";
  renderLibrary();
};

// Saved replays on the start page.
const when = ts => new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
async function renderLibrary() {
  const box = $("library"), ul = $("libList");
  let items = [];
  try { items = await Lib.list(); } catch { /* storage blocked: nothing to show */ }
  box.hidden = !items.length;
  ul.innerHTML = "";
  for (const it of items) {
    const li = document.createElement("li");
    li.innerHTML = `<span class="lm"><b></b><span></span></span><button class="lopen">Watch</button><button class="ldel" title="Remove from this browser">Remove</button>`;
    li.querySelector("b").textContent = `${it.map} · ${it.score}`;
    li.querySelector(".lm span").textContent = `${it.rounds} rounds · saved ${when(it.savedAt)}` + (it.fileName ? ` · ${it.fileName}` : "");
    li.querySelector(".lopen").onclick = async () => {
      if (!can("save")) { askUpgrade("save"); return; }
      busy("Opening your saved match…");
      try { await load(await Lib.load(it.id)); S.kept = true; refreshKeep(); }
      catch (err) { toast(`Couldn't open that saved match: ${err.message}`, 8000); }
      finally { busy(""); }
    };
    li.querySelector(".ldel").onclick = async () => {
      if (!confirm(`Remove ${it.map} · ${it.score} from this browser? The replay file itself isn't touched.`)) return;
      await Lib.remove(it.id); renderLibrary();
    };
    ul.appendChild(li);
  }
}

function refreshKeep() {
  const b = $("keepBtn");
  b.classList.toggle("done", !!S.kept);
  b.querySelector(".lbl").textContent = S.kept ? "Saved in Stratbook" : "Save to Stratbook";
  if (S.raw && !S.kept) Lib.has(S.raw).then(h => { if (h && S.raw) { S.kept = true; refreshKeep(); } }).catch(() => {});
}

$("keepBtn").onclick = async () => {
  if (!S.raw || S.kept) return;
  if (!can("save")) { askUpgrade("save"); return; }
  const R = S.replay, sc = score(R, R.rounds.length);
  try {
    const meta = await Lib.save(S.raw, { map: R.map.name, rounds: R.rounds.length, score: `${sc.A}–${sc.B}`, fileName: S.raw.fileName || "" });
    S.kept = true; refreshKeep();
    toast(`Saved in your Stratbook (${(meta.bytes / 1048576).toFixed(1)} MB in this browser). It opens from the replay start page.`);
  } catch (err) { toast(`Couldn't save this match: ${err.message}`, 8000); }
};

// Pin: everyone alive at this moment, with the abilities and walls out on the map, as a Vault map diagram (no movement trails).
const SIDE_COLOR = { attack: "#FF4655", defense: "#4FA3FF" };
const r4 = v => Math.round(v * 10000) / 10000;
const inMap = ([u, v]) => u >= 0 && u <= 1 && v >= 0 && v <= 1;
function momentSnapshot() {
  const R = S.replay, r = S.round, t = S.time, P = S.view.toUV || ((x, y) => [x, y]);
  const agents = [], strokes = [], abilities = [], lines = [];
  for (const p of R.players) {
    if (isDead(R, p.id, r, t)) continue;
    const st = stateAt(R, p.id, t); if (!st) continue;
    const uv = P(st.x, st.y); if (!inMap(uv)) continue;
    const side = roleOf(r, p.team) === "atk" ? "attack" : "defense";
    agents.push({ id: `agent_${p.id}`, agent: squash(p.agent), side, x: r4(uv[0]), y: r4(uv[1]) });
  }
  // Abilities on the map at this moment, as the Vault's own ability icons (agent and key),
  // and Viper's wall (and other straight walls) as Vault lines. No movement trails.
  const UV = (x, y) => { const uv = P(x, y); return inMap(uv) ? [r4(uv[0]), r4(uv[1])] : null; };
  const addLine = (a, b) => {
    if (!a || !b || Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.012) return;
    lines.push({ cx: r4((a[0] + b[0]) / 2), cy: r4((a[1] + b[1]) / 2), ex: b[0], ey: b[1] });
  };
  for (const o of placedAt(R, r, t)) {
    const st = placedStyle(o), ab = placedAbility(R, o);
    if (!ab.agent || st.kind === "pulse" || st.kind === "burst") continue;
    const pos = placedPos(o, t);
    if (st.kind === "viperwall") {
      const runs = wallRuns(o.pts, t, WALL_GAP);
      if (runs.length) for (const run of runs) { if (run.length > 1) addLine(UV(run[0][1], run[0][2]), UV(run[run.length - 1][1], run[run.length - 1][2])); }
      else if (o.yaw != null) { const a = o.yaw * Math.PI / 180, L = Math.min(1, (t - o.t0) / 1.2) * st.r; addLine(UV(o.x, o.y), UV(o.x + Math.cos(a) * L, o.y + Math.sin(a) * L)); }
    } else if (st.kind === "wall" && o.yaw != null) {
      const a = (o.yaw + 90) * Math.PI / 180, h = st.r;
      addLine(UV(o.x - Math.cos(a) * h, o.y - Math.sin(a) * h), UV(o.x + Math.cos(a) * h, o.y + Math.sin(a) * h));
    }
    if (st.kind === "viperwall") continue; // Viper's wall goes on the strat as its line only, no icon
    const pair = trapPair(R, o);
    if (pair) { // Cypher's Trapwire: one line between its anchors and one Trapwire icon in the middle
      if (!pair.lead) continue;
      const a = UV(o.x, o.y), b = UV(pair.mate.x, pair.mate.y); addLine(a, b);
      if (a && b) abilities.push({ id: `ability_${abilities.length}`, agent: "cypher", key: "C", x: r4((a[0] + b[0]) / 2), y: r4((a[1] + b[1]) / 2) });
      continue;
    }
    const letter = (o.folder.match(/^Ability_(\w)/) || [])[1] || (o.cls.match(/_([CQEX4])_/) || [])[1];
    const abName = cypherName(R, o, ab.name), known = !ab.ult && abName && S.view.icons?.[ab.agent]?.abil?.[squash(abName)]?.key;
    const key = ab.ult ? "X" : known || (letter === "4" ? "C" : /^[CQE]$/.test(letter || "") ? letter : null);
    const at = UV(pos.x, pos.y);
    if (!key || !at) continue;
    const agent = squash(ab.agent);
    // One icon per ability where several pieces sit together (wall segments, globules).
    if (abilities.some(q => q.agent === agent && q.key === key && Math.hypot(q.x - at[0], q.y - at[1]) < 0.05)) continue;
    abilities.push({ id: `ability_${abilities.length}`, agent, key, x: at[0], y: at[1] });
  }
  // The spike, as a yellow dot, once planted.
  const plant = R.events.find(e => e.type === "plant" && e.t >= r.start && e.t <= t);
  if (plant && plant.x != null) { const uv = P(plant.x, plant.y); if (inMap(uv)) strokes.push({ color: "#FFD447", width: 14, mode: "draw", points: [[r4(uv[0]), r4(uv[1])]] }); }
  return { strokes, agents, abilities, lines };
}

$("pinBtn").onclick = () => {
  if (!S.replay) return;
  if (!can("pin")) { askUpgrade("pin"); return; }
  const R = S.replay, r = S.round;
  if (R.source === "sample") { toast("The sample match is on a made-up map, so its moments can't go on a Stratbook strat. Open one of your replays to pin a moment."); return; }
  if (!S.view.toUV) { toast("This replay's map couldn't be matched to a Stratbook map, so its moments can't be pinned."); return; }
  S.playing = false;
  const sc = score(R, r.index), atk = r.attackers, def = atk === "A" ? "B" : "A";
  const phase = PHASE_NAME[phaseAt(S.time)];
  toVault({
    type: "asv-pin",
    mapId: squash(R.map.name), mapName: R.map.name,
    snapshot: momentSnapshot(),
    round: r.index + 1, clock: fmt(S.time - r.start),
    note: `Replay moment: ${R.map.name}, round ${r.index + 1} at ${fmt(S.time - r.start)} into the round (${phase.toLowerCase()}), score before the round ${sc[atk]}–${sc[def]} to the attackers` + (S.raw?.fileName ? `, from ${S.raw.fileName}` : "") + "."
  });
};
// Download the parsed match: part of keeping replays.
const dl = $("saveBtn").onclick;
$("saveBtn").onclick = () => { if (!can("save")) { askUpgrade("save"); return; } dl(); };

// Team: matches shared through a strat book (the Vault stores them; this page shows and plays them).
let sharedGroups = [], sharedWaiting = null;
function renderShared() {
  const groups = sharedGroups.filter(g => g.items.length || g.own);
  $("sharedBox").hidden = !groups.length;
  const box = $("sharedGroups"); box.innerHTML = "";
  for (const g of groups) {
    const h = document.createElement("p"); h.className = "sg-head";
    h.textContent = g.own ? `${g.team} book · shared with your players` : `${g.team} book · shared with you`;
    box.appendChild(h);
    const ul = document.createElement("ul"); ul.className = "libList";
    if (!g.items.length) {
      const li = document.createElement("li"); li.className = "empty";
      li.textContent = "Nothing shared yet. Open a match and press Share with team.";
      ul.appendChild(li);
    }
    for (const it of g.items) {
      const li = document.createElement("li");
      li.innerHTML = `<span class="lm"><b></b><span></span></span><button class="lopen">Watch</button>` + (g.canDelete ? `<button class="ldel">Remove</button>` : "");
      li.querySelector("b").textContent = `${it.map} · ${it.score}`;
      li.querySelector(".lm span").textContent = `${it.rounds} rounds · shared ${when(it.savedAt)}` + (it.fileName ? ` · ${it.fileName}` : "");
      li.querySelector(".lopen").onclick = () => {
        sharedWaiting = it.id; busy("Downloading the shared match…");
        toVault({ type: "asv-shared-open", code: g.code, id: it.id });
      };
      const del = li.querySelector(".ldel");
      if (del) del.onclick = () => toVault({ type: "asv-shared-delete", code: g.code, id: it.id });
      ul.appendChild(li);
    }
    box.appendChild(ul);
  }
}
async function openSharedData(m) {
  if (m.id !== sharedWaiting) return;
  sharedWaiting = null;
  try {
    if (m.error) throw new Error(m.error);
    await load(await Lib.gunzip(m.blob));
  } catch (err) { toast(`Couldn't open the shared match: ${err.message}`, 8000); }
  finally { busy(""); }
}

$("shareBtn").onclick = async () => {
  if (!S.raw) return;
  if (!can("share")) { askUpgrade("share"); return; }
  const R = S.replay, sc = score(R, R.rounds.length);
  const key = Lib.matchKey(S.raw);
  let h = 0; for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const id = ("r" + h.toString(36) + key.length.toString(36) + Math.round(R.duration).toString(36)).padEnd(8, "0").slice(0, 40);
  const blob = await Lib.gzip(S.raw);
  toVault({ type: "asv-share", id, blob, info: { map: R.map.name, rounds: R.rounds.length, score: `${sc.A}–${sc.B}`, fileName: S.raw.fileName || "" } });
};

applyPlan();

requestAnimationFrame(t => { S.last = t; frame(t); });

// Inside the Stratbook: tell it whether a match is open, so it shows its sidebar next to
// the start page and folds the sidebar away (a drawer) while a match plays.
function tellStratbook(viewing) {
  if (window.parent !== window) window.parent.postMessage({ type: "asv-replays-view", viewing }, location.origin);
}

// Turning a tablet (or resizing a window) between the whole-match bar and the round bar.
ROUND_BAR.addEventListener?.("change", () => { if (S.replay) { buildTimeline(); const r = S.round; S.round = null; enterRound(r); } });
