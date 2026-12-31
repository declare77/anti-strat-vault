// The test page: get frames (video file, shared tab or screenshots), find the still minimap,
// read it, and count usual spots over every VOD kept in this browser.
import * as P from "./parse.js?v=20261231e";
import * as F from "./find.js?v=20261231e";
import * as E from "./events.js?v=20261231e";
import * as ICONS from "./icons.js?v=20261231e";
import * as COMPS from "./comps.js?v=20261231e";
import { makeReader } from "./reader.js?v=20261231e";
import { cluster } from "../js/spots.js?v=20261231e";

const $ = id => document.getElementById(id);
// Opened from Scout: no results of its own, just hand back what was read.
const embed = new URLSearchParams(location.search).has("embed");
if (embed) document.documentElement.classList.add("embed");
const tellScout = id => { if (embed) parent.postMessage({ type: "vsb-vod-done", id }, location.origin); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clock = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s % 60).padStart(2, "0"); };
const seconds = t => t.trim().split(":").reduce((a, p) => a * 60 + (parseFloat(p) || 0), 0);
const cap = s => s[0].toUpperCase() + s.slice(1);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const COLOURS = ["#35e0c0", "#ff4655"], NEUTRAL = "#d5dde5";

let source = null;            // { kind: "file" | "tab" | "shots", el, w, h }
let box = null;               // where the top left of the game is on the source, in source pixels
let models = {}, pictures = {};
let stop = false, label = "";

const video = document.createElement("video");
video.muted = true; video.playsInline = true; video.preload = "auto";

for (const m of P.MAPS) $("map").add(new Option(cap(m), m));
// Only agents with something that shows as a marker on the minimap matter.
for (const name of new Set(ICONS.NAMES.slice(1).map(n => n.split(" ")[0]))) {
  const l = el("label"), c = document.createElement("input");
  c.type = "checkbox"; c.value = name; l.append(c, el("span", "", name)); $("agents").append(l);
}

// --- the source and the box on it ----------------------------------------------------
const boxH = () => box.w * F.RH / F.RW;
const panelOnly = () => source.kind === "shots" && Math.abs(source.w / source.h - P.W / P.H) < 0.06;
function useSource(kind, element, w, h) {
  source = { kind, el: element, w, h };
  box = { x: 0, y: 0, w: F.RW * w / 1920 };
  $("setup").classList.remove("hide");
  $("seekRow").classList.toggle("hide", kind === "tab");
  $("rangeRow").classList.toggle("hide", kind !== "file");
  $("coresRow").classList.toggle("hide", kind !== "file" || LANES < 2);
  $("status").textContent = "";
  $("crop").getContext("2d").clearRect(0, 0, P.W, P.H);
  draw();
}
function draw() {
  if (!source) return;
  const c = $("frame");
  if (c.width !== source.w) { c.width = source.w; c.height = source.h; }
  const g = c.getContext("2d");
  g.drawImage(source.el, 0, 0, source.w, source.h);
  if (panelOnly()) return;
  g.strokeStyle = "#ff4655"; g.lineWidth = Math.max(2, source.w / 500); g.strokeRect(box.x, box.y, box.w, boxH());
}
{
  const c = $("frame");
  const at = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
  let grab = null;
  c.addEventListener("pointerdown", e => { const [x, y] = at(e); grab = [x - box.x, y - box.y]; if (grab[0] < 0 || grab[1] < 0 || grab[0] > box.w || grab[1] > boxH()) grab = [box.w / 2, boxH() / 2]; c.setPointerCapture(e.pointerId); box.x = x - grab[0]; box.y = y - grab[1]; draw(); });
  c.addEventListener("pointermove", e => { if (!grab) return; const [x, y] = at(e); box.x = x - grab[0]; box.y = y - grab[1]; draw(); });
  c.addEventListener("pointerup", () => grab = null);
  c.addEventListener("wheel", e => { e.preventDefault(); box.w *= e.deltaY < 0 ? 1.01 : 0.99; draw(); }, { passive: false });
}

const seekTo = (t, v = video) => new Promise(done => {
  let finished = false, timer = 0;
  const end = () => { if (finished) return; finished = true; clearTimeout(timer); v.removeEventListener("seeked", end); done(); };
  v.addEventListener("seeked", end); v.currentTime = t; timer = setTimeout(end, 15000);
});

$("videoFile").addEventListener("change", async e => {
  const file = e.target.files[0]; if (!file) return;
  stopShare();
  video.srcObject = null; video.src = URL.createObjectURL(file);
  try { await new Promise((ok, no) => { video.onloadeddata = ok; video.onerror = no; }); }
  catch { $("setup").classList.remove("hide"); $("status").textContent = "This browser can't play that video."; return; }
  label = file.name;
  $("seek").max = video.duration; $("seek").value = 0;
  $("from").value = "0:00"; $("to").value = clock(video.duration);
  useSource("file", video, video.videoWidth, video.videoHeight);
});

function stopShare() { if (video.srcObject) for (const t of video.srcObject.getTracks()) t.stop(); }
$("shareBtn").addEventListener("click", async () => {
  if (!navigator.mediaDevices?.getDisplayMedia) { alert("This browser can't share a tab. Use Chrome or Edge on a computer."); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }); }
  catch { return; }
  stopShare();
  video.removeAttribute("src"); video.srcObject = stream; await video.play();
  stream.getVideoTracks()[0].addEventListener("ended", () => stop = true);
  label = "Shared tab " + new Date().toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  useSource("tab", video, video.videoWidth, video.videoHeight);
});
// A shared tab changes under us: keep the preview fresh until reading starts.
setInterval(() => { if (source?.kind === "tab" && $("stopBtn").classList.contains("hide")) { source.w = video.videoWidth; source.h = video.videoHeight; draw(); } }, 700);

let shots = [];
$("shots").addEventListener("change", async e => {
  const files = [...e.target.files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!files.length) return;
  stopShare();
  shots = await Promise.all(files.map(f => createImageBitmap(f)));
  label = files[0].name;
  $("seek").max = shots.length - 1; $("seek").step = 1; $("seek").value = 0;
  useSource("shots", shots[0], shots[0].width, shots[0].height);
});

$("seek").addEventListener("input", async () => {
  const v = +$("seek").value;
  if (source.kind === "shots") { source.el = shots[v]; $("seekAt").textContent = `${v + 1} of ${shots.length}`; }
  else { await seekTo(v); $("seekAt").textContent = clock(v); }
  draw();
});
$("fromHere").onclick = () => $("from").value = clock(+$("seek").value);
$("toHere").onclick = () => $("to").value = clock(+$("seek").value);

// --- reading ------------------------------------------------------------------------------
const picture = name => pictures[name] ||= new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = `../../minimap-${name}.png`; });
async function model(name) {
  if (models[name]) return models[name];
  const c = document.createElement("canvas"); c.width = c.height = 1024;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(await picture(name), 0, 0, 1024, 1024);
  return models[name] = P.mapModel(name, g.getImageData(0, 0, 1024, 1024).data);
}

const work = document.createElement("canvas"); work.width = F.RW; work.height = F.RH;
const workG = work.getContext("2d", { willReadFrequently: true });
function pixels(from = source.el) {
  workG.fillStyle = "#000"; workG.fillRect(0, 0, F.RW, F.RH);
  // A screenshot of only the minimap goes where a broadcast would have it.
  if (panelOnly()) workG.drawImage(from, 20, 30, P.W, P.H);
  else workG.drawImage(from, box.x, box.y, box.w, boxH(), 0, 0, F.RW, F.RH);
  return workG.getImageData(0, 0, F.RW, F.RH).data;
}
// Pieces of a broadcast's picture, given where they sit on a full 1920x1080 one.
const full = document.createElement("canvas"); full.width = 1920; full.height = 1080;
const fullG = full.getContext("2d", { willReadFrequently: true });
function regions(from, rects) {
  const scale = box.w / F.RW;
  return rects.map(s => {
    fullG.fillStyle = "#000"; fullG.fillRect(s.x, s.y, s.w, s.h);
    fullG.drawImage(from, box.x + s.x * scale, box.y + s.y * scale, s.w * scale, s.h * scale, s.x, s.y, s.w, s.h);
    return fullG.getImageData(s.x, s.y, s.w, s.h).data;
  });
}
// Everything read off one frame: the game's corner, the team lists down both sides (only now and
// then), the ability charges on them and the two score numbers.
function grab(from, wantHud) {
  const panel = panelOnly();
  return { px: pixels(from), hud: !panel && wantHud ? regions(from, COMPS.STRIPS) : null, pips: panel ? null : regions(from, COMPS.PIPS), score: panel ? null : regions(from, COMPS.SCORES) };
}
function preview(flat) { $("crop").getContext("2d").putImageData(new ImageData(flat, P.W, P.H), 0, 0); }

// Looks for the minimap. Only the picked map, or the one already found, to keep it quick.
async function locate(px, last) {
  const names = last ? [last.name] : $("map").value ? [$("map").value] : P.MAPS;
  for (const n of names) await model(n);
  return F.findMinimap(px, models, last ? { name: last.name, rots: [last.rot, (last.rot + 2) % 4] } : $("map").value ? { name: $("map").value } : {},
    (i, n) => { if (!last) $("status").textContent = `Looking for the minimap (${i}/${n} maps)`; });
}

let loading = null;
const weights = name => fetch(`icons/${name}.bin?v=20261231e`).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); });
const iconModel = () => loading ||= Promise.all([weights("model").then(ICONS.setModel), weights("faces").then(ICONS.setFaces), weights("hud").then(COMPS.setHud)]).catch(e => { loading = null; throw e; });

// --- more cores ---------------------------------------------------------------------------
// The video is cut into pieces, each with its own copy of the player and its own worker.
const LANES = Math.min(6, (navigator.hardwareConcurrency || 2) - 2);
const CORES = "vsb-vod-cores";
try { $("cores").checked = localStorage.getItem(CORES) === "1"; } catch { /* storage blocked */ }
$("cores").onchange = () => { try { localStorage.setItem(CORES, $("cores").checked ? "1" : "0"); } catch { /* storage blocked */ } };

const ask = (worker, message, give) => new Promise((ok, no) => {
  worker.onmessage = ({ data }) => data.error ? no(new Error(data.error)) : ok(data);
  worker.onerror = e => no(new Error(e.message || "a worker stopped"));
  worker.postMessage(message, give || []);
});
const copyOfVideo = () => new Promise((ok, no) => {
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto";
  v.onloadeddata = () => ok(v); v.onerror = () => no(new Error("couldn't open a second copy of the video"));
  v.src = video.src;
});
async function readOnCores(times, status) {
  // Find the minimap once, so every piece reads the same map.
  let fit = null;
  for (let i = 0; i < times.length && !fit && !stop; i += 15) {
    $("status").textContent = "Looking for the minimap";
    await seekTo(times[i]); fit = await locate(pixels(video));
  }
  const frames = [], lists = [];
  if (!fit) return { frames, lists, fit, skipped: times.length };
  const c = document.createElement("canvas"); c.width = c.height = 1024;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(await picture(fit.name), 0, 0, 1024, 1024);
  const art = g.getImageData(0, 0, 1024, 1024).data;
  const count = Math.max(1, Math.min(LANES, Math.ceil(times.length / 20)));
  const each = Math.ceil(times.length / count);
  const workers = [], copies = [];
  let done = 0, skipped = 0, failed = null;
  const lane = async n => {
    const player = n ? await copyOfVideo() : video;
    if (n) copies.push(player);
    const worker = new Worker("worker.js?v=20261231e", { type: "module" });
    workers.push(worker);
    await ask(worker, { map: fit.name, picture: art, fit });
    let kept = 0;
    for (const t of times.slice(n * each, (n + 1) * each)) {
      if (stop) break;
      await seekTo(t, player);
      const raw = grab(player, kept % 10 === 0);
      const out = await ask(worker, { raw, t, preview: !n }, [raw.px.buffer]);
      if (out.frame) { kept++; frames.push(out.frame); if (out.frame.hud) lists.push(out.frame.hud); } else skipped++;
      if (out.flat) { preview(out.flat); draw(); }
      status(++done);
    }
  };
  try {
    await Promise.all(Array.from({ length: count }, (_, n) => lane(n).catch(err => { failed ||= err; stop = true; })));
  } finally {
    for (const w of workers) w.terminate();
    for (const v of copies) { v.removeAttribute("src"); v.load(); }
  }
  // A piece missing from the middle would skew the spots, so nothing is kept.
  if (failed) throw new Error(failed.message + ". Try it with more cores turned off.");
  frames.sort((a, b) => a.t - b.t);
  return { frames, lists, fit, skipped };
}

$("stopBtn").onclick = () => stop = true;
$("readBtn").addEventListener("click", async () => {
  if (!source) return;
  stop = false;
  try { await iconModel(); } catch { $("status").textContent = "Couldn't load the icon reader. Try again."; return; }
  $("readBtn").disabled = true; $("stopBtn").classList.remove("hide");
  let frames = [], lists = [], fit = null, skipped = 0, broke = false;
  const reader = makeReader(models, locate);
  const take = async t => {
    const out = await reader.read(grab(source.el, frames.length % 10 === 0 || source.kind === "shots"), t, source.kind !== "shots");
    if (!out) { skipped++; return; }
    preview(out.flat); fit = reader.fit;
    if (out.frame.hud) lists.push(out.frame.hud);
    frames.push(out.frame);
  };
  try {
    if (source.kind === "shots") {
      for (const [i, s] of shots.entries()) { if (stop) break; source.el = s; await take(i); $("status").textContent = `Read ${i + 1} of ${shots.length}`; await sleep(0); }
    } else if (source.kind === "file") {
      const from = seconds($("from").value), to = Math.min(seconds($("to").value), video.duration);
      const times = [];
      for (let t = from; t <= to; t += 1) times.push(t);
      const began = performance.now();
      const status = n => {
        const left = (performance.now() - began) / n * (times.length - n) / 60000;
        $("status").textContent = `Read ${clock(n)} of ${clock(times.length)}` + (n > 30 ? `, about ${Math.max(1, Math.round(left))} min left` : "");
      };
      if ($("cores").checked && LANES > 1) ({ frames, lists, fit, skipped } = await readOnCores(times, status));
      else for (const [i, t] of times.entries()) {
        if (stop) break;
        await seekTo(t); await take(t); draw(); status(i + 1);
        await sleep(0);
      }
    } else {
      const start = performance.now();
      while (!stop && performance.now() - start < 90 * 60e3) {
        const tick = performance.now(), t = (tick - start) / 1000;
        source.w = video.videoWidth; source.h = video.videoHeight;
        await take(t); draw();
        $("status").textContent = fit ? `Reading ${clock(t)} (${cap(fit.name)}). Press Stop when you're done.` : "Waiting for a still minimap";
        await sleep(Math.max(0, 1000 - (performance.now() - tick)));
      }
    }
  } catch (err) {
    console.error(err); broke = true; frames = []; $("status").textContent = "Something broke while reading: " + err.message;
  }
  $("readBtn").disabled = false; $("stopBtn").classList.add("hide");
  if (broke) return;
  if (!frames.length) { $("status").textContent = "No still minimap found. It has to stay put (not spin or follow the player) and not be covered."; return; }
  const read = E.analyze(frames, $("kind").value, [...$("agents").querySelectorAll(":checked")].map(c => c.value), COMPS.hudComps(lists));
  const id = Date.now();
  const kept = keep({ id, name: label, map: fit.name, frames: frames.length, broadcast: read.broadcast, rounds: read.rounds, comps: read.comps, uses: read.uses });
  $("status").textContent = `Done: ${frames.length} frames, ${read.rounds.length} round${read.rounds.length === 1 ? "" : "s"}, ${read.uses.length} things found. ` + (read.comps.flat().some(Boolean) ? `Comps: ${read.comps.map(c => c.map(a => a || "?").join(", ")).join(" vs ")}. ` : "") + (read.broadcast ? "Read as a broadcast: green is defense, red is attack." : "Read as a player's screen: green is their team.") + (skipped ? ` ${skipped} frames had no minimap.` : "");
  view.map = fit.name; show();
  if (embed && !read.rounds.length) $("status").textContent = "No rounds found in that clip. Start it from a buy phase and include at least one full round.";
  else if (kept) tellScout(id);
});

// --- kept in this browser -----------------------------------------------------------------
const KEY = "vsb-vod-matches";
// Reads saved by the earlier version kept blurry crops instead of names: those icons are dropped.
const tidy = list => list.map(m => ({ ...m, uses: m.uses.filter(u => u.kind !== "device" || u.name) }));
function load() { try { return tidy(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch { return []; } }
let matches = load();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(matches)); return true; }
  catch { $("status").textContent = "This browser is out of space. Remove an older VOD."; return false; }
}
function keep(match) { matches.push(match); return save(); }
// Two maps already read, so the results can be seen without a video.
$("exampleBtn").onclick = async () => {
  const res = await fetch("example-corrode.json?v=20261231e");
  if (!res.ok) { alert("Couldn't load the example."); return; }
  const list = [].concat(await res.json());
  matches = matches.filter(x => !list.some(m => m.id === x.id));
  view.map = list[0].map; view.side = ""; view.off.clear();
  if (list.map(keep).every(Boolean)) tellScout(list[0].id);
  show(); $("results").scrollIntoView({ behavior: "smooth" });
};

// --- usual spots ------------------------------------------------------------------------------
const view = { map: "", side: "", off: new Set() };
const REACH = { smoke: 0.03, wall: 0.05, line: 0.03, trip: 0.025, device: 0.022 };
const KIND = { smoke: "Smoke", wall: "Wall", line: "Trip line or short wall", trip: "Cypher trip" };

function collect() {
  const list = matches.filter(m => m.map === view.map), uses = [], flip = s => s === "atk" ? "def" : "atk";
  let rounds = 0;
  for (const m of list) {
    rounds += view.side && !m.broadcast ? m.rounds.filter(r => r.side === view.side).length : m.rounds.length;
    for (const u of m.uses) {
      const r = m.rounds[u.round];
      // A broadcast's colour is the side. On a player's screen red is the side opposite theirs, and
      // things with no colour go with the round.
      const side = m.broadcast ? (u.team == null ? null : u.team === 1 ? "atk" : "def") : r ? (u.team === 1 ? flip(r.side) : r.side) : null;
      if (view.side && side !== view.side) continue;
      uses.push({ ...u, x: u.at[0], y: u.at[1], at: u.t0, key: r ? `${m.id}:${u.round}` : `${m.id}:${u.t0}` });
    }
  }
  const kinds = new Map();
  for (const u of uses) {
    const id = u.name ? `${u.kind}:${u.name}` : u.kind === "wall" && u.curved ? "wall:curved" : u.kind;
    if (!kinds.has(id)) kinds.set(id, { id, kind: u.kind, name: u.name || (id === "wall:curved" ? "Curved wall" : KIND[u.kind]), uses: [] });
    kinds.get(id).uses.push(u);
  }
  const spots = [];
  for (const k of kinds.values()) for (const s of cluster(k.uses, REACH[k.kind])) spots.push({ ...s, what: k });
  spots.sort((a, b) => b.rounds - a.rounds || a.t - b.t);
  return { list, rounds, kinds: [...kinds.values()], spots };
}

// The game's own picture of the ability, ringed in the team's colour.
const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const arts = {};
const artOf = name => arts[name] ||= new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = `../img/ability/${slug(name)}.png`; });
function official(name, team) {
  const c = document.createElement("canvas"); c.width = c.height = 64; c.className = "icon";
  const g = c.getContext("2d");
  g.fillStyle = "#0c131a"; g.beginPath(); g.arc(32, 32, 30, 0, 7); g.fill();
  g.strokeStyle = team == null ? NEUTRAL : COLOURS[team]; g.lineWidth = 4; g.stroke();
  c.ready = artOf(name).then(img => { if (img) g.drawImage(img, 12, 12, 40, 40); return c; });
  return c;
}

let focus = null;
async function paint(spots) {
  const g = $("board").getContext("2d"), art = await picture(view.map);
  g.clearRect(0, 0, 1024, 1024); g.drawImage(art, 0, 0, 1024, 1024);
  const line = (pts, colour, width) => { g.strokeStyle = colour; g.lineWidth = width; g.lineCap = "round"; g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x * 1024, y * 1024) : g.moveTo(x * 1024, y * 1024)); g.stroke(); };
  for (const [i, s] of [...spots.entries()].reverse()) {
    if (view.off.has(s.what.id)) continue;
    const u = s.rep, x = s.x * 1024, y = s.y * 1024, colour = u.team == null ? NEUTRAL : COLOURS[u.team];
    g.globalAlpha = focus == null || focus === i ? 1 : 0.2;
    if (u.kind === "smoke") { g.fillStyle = "#d5dde566"; g.strokeStyle = NEUTRAL; g.lineWidth = 3; g.beginPath(); g.arc(x, y, 27, 0, 7); g.fill(); g.stroke(); }
    else if (u.segs) { for (const seg of u.segs) line(seg, colour, 6); }
    else if (u.kind === "wall") { const cloud = u.pts; g.fillStyle = colour; for (const [a, b] of cloud) { g.beginPath(); g.arc(a * 1024, b * 1024, 6, 0, 7); g.fill(); } }
    else if (u.kind === "line") line(u.pts, colour, 7);
    else if (u.kind === "trip") { g.fillStyle = colour; g.beginPath(); g.arc(x, y, 14, 0, 7); g.fill(); }
    else {
      g.drawImage(await official(s.what.name, u.team).ready, x - 24, y - 24, 48, 48);
    }
    if (s.rounds > 1) { g.fillStyle = "#0c131a"; g.beginPath(); g.arc(x + 22, y - 22, 15, 0, 7); g.fill(); g.fillStyle = "#fff"; g.font = "600 20px system-ui"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(s.rounds, x + 22, y - 22); }
    g.globalAlpha = 1;
  }
}

function show() {
  const maps = [...new Set(matches.map(m => m.map))];
  $("results").classList.toggle("hide", !maps.length);
  if (!maps.length) return;
  if (!maps.includes(view.map)) view.map = maps[0];
  $("spotMap").replaceChildren(...maps.map(m => new Option(cap(m), m, false, m === view.map)));
  for (const b of $("side").children) b.classList.toggle("on", b.dataset.side === view.side);
  const { list, rounds, kinds, spots } = collect();
  focus = null;
  $("summary").textContent = `${list.length} VOD${list.length === 1 ? "" : "s"}, ${rounds} round${rounds === 1 ? "" : "s"}`;
  $("kinds").replaceChildren(...kinds.map(k => {
    const l = el("label"), c = document.createElement("input");
    c.type = "checkbox"; c.checked = !view.off.has(k.id);
    c.onchange = () => { c.checked ? view.off.delete(k.id) : view.off.add(k.id); show(); };
    l.append(c);
    if (k.kind === "device" || k.uses[0].name) l.append(official(k.uses[0].name || k.name, null));
    l.append(el("span", "", `${k.name} (${k.uses.length})`));
    return l;
  }));
  const shown = spots.map((s, i) => ({ s, i })).filter(({ s }) => !view.off.has(s.what.id));
  $("spots").replaceChildren(...shown.map(({ s, i }) => {
    const li = el("li");
    li.append(el("b", "", rounds ? `${s.rounds} of ${rounds}` : `${s.rounds}×`), el("span", "", s.what.name + (s.t > 0 && rounds ? `, around ${clock(s.t)} in` : "")));
    li.onclick = () => { focus = focus === i ? null : i; paint(spots); };
    return li;
  }));
  if (!shown.length) $("spots").append(el("li", "muted", "Nothing for these filters."));
  $("vods").replaceChildren(...list.map(m => {
    const li = el("li");
    li.append(el("span", "", `${m.name} · ${m.rounds.length} round${m.rounds.length === 1 ? "" : "s"}`));
    const b = el("button", "link", "remove"); b.type = "button";
    b.onclick = () => { matches = matches.filter(x => x !== m); save(); show(); };
    li.append(b);
    return li;
  }));
  paint(spots);
}
$("spotMap").onchange = e => { view.map = e.target.value; view.off.clear(); show(); };
for (const b of $("side").children) b.onclick = () => { view.side = b.dataset.side; show(); };
$("exportBtn").onclick = () => {
  const data = matches.filter(m => m.map === view.map);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
  a.download = `vod-${view.map}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
show();
