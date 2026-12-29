// The test page around parse.js: get frames (file, shared tab or screenshots), read them, show what was found.
import * as P from "./parse.js?v=20261229j";

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clock = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s % 60).padStart(2, "0"); };
const seconds = t => t.trim().split(":").reduce((a, p) => a * 60 + (parseFloat(p) || 0), 0);
const COLOURS = { teal: "#35e0c0", red: "#ff4655" };

let source = null;            // { kind: "file" | "tab" | "shots", el, w, h }
let box = null;               // the minimap on the source frame, in source pixels
let models = {}, pictures = {};
let result = null, stop = false, playing = null;

const video = document.createElement("video");
video.muted = true; video.playsInline = true; video.preload = "auto";

for (const m of P.MAPS) $("map").add(new Option(m[0].toUpperCase() + m.slice(1), m));

// --- the source and the box on it ----------------------------------------------------
function useSource(kind, el, w, h) {
  source = { kind, el, w, h };
  const k = w / 1920;
  box = { x: P.VCT_PANEL.x * k, y: P.VCT_PANEL.y * k, w: P.VCT_PANEL.w * k };
  $("setup").classList.remove("hide");
  $("seekRow").classList.toggle("hide", kind === "tab");
  $("rangeRow").classList.toggle("hide", kind !== "file");
  $("status").textContent = "";
  draw();
}
const boxH = () => box.w * P.H / P.W;
function draw() {
  if (!source) return;
  const c = $("frame");
  if (c.width !== source.w) { c.width = source.w; c.height = source.h; }
  const g = c.getContext("2d");
  g.drawImage(source.el, 0, 0, source.w, source.h);
  $("crop").getContext("2d").drawImage(source.el, box.x, box.y, box.w, boxH(), 0, 0, P.W, P.H);
  g.strokeStyle = "#ff4655"; g.lineWidth = Math.max(2, source.w / 500); g.strokeRect(box.x, box.y, box.w, boxH());
}
{
  const c = $("frame");
  const at = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
  let grab = null;
  c.addEventListener("pointerdown", e => { const [x, y] = at(e); grab = [x - box.x, y - box.y]; if (grab[0] < 0 || grab[1] < 0 || grab[0] > box.w || grab[1] > boxH()) grab = [box.w / 2, boxH() / 2]; c.setPointerCapture(e.pointerId); box.x = x - grab[0]; box.y = y - grab[1]; draw(); });
  c.addEventListener("pointermove", e => { if (!grab) return; const [x, y] = at(e); box.x = x - grab[0]; box.y = y - grab[1]; draw(); });
  c.addEventListener("pointerup", () => grab = null);
  c.addEventListener("wheel", e => { e.preventDefault(); const k = e.deltaY < 0 ? 1.01 : 0.99; const cx = box.x + box.w / 2, cy = box.y + boxH() / 2; box.w *= k; box.x = cx - box.w / 2; box.y = cy - boxH() / 2; draw(); }, { passive: false });
}

const seekTo = t => new Promise(done => {
  let finished = false;
  const end = () => { if (finished) return; finished = true; video.removeEventListener("seeked", end); done(); };
  video.addEventListener("seeked", end); video.currentTime = t; setTimeout(end, 5000);
});

$("videoFile").addEventListener("change", async e => {
  const file = e.target.files[0]; if (!file) return;
  stopShare();
  video.srcObject = null; video.src = URL.createObjectURL(file);
  try { await new Promise((ok, no) => { video.onloadeddata = ok; video.onerror = no; }); }
  catch { $("setup").classList.remove("hide"); $("status").textContent = "This browser can't play that video."; return; }
  $("seek").max = video.duration; $("seek").value = 0;
  $("to").value = clock(Math.min(100, video.duration));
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
  $("seek").max = shots.length - 1; $("seek").step = 1; $("seek").value = 0;
  useSource("shots", shots[0], shots[0].width, shots[0].height);
  // A screenshot of just the minimap is used whole.
  if (Math.abs(source.w / source.h - P.W / P.H) < 0.06) { box = { x: 0, y: 0, w: source.w }; draw(); }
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

const work = document.createElement("canvas"); work.width = P.W; work.height = P.H;
const workG = work.getContext("2d", { willReadFrequently: true });
function pixels() {
  workG.drawImage(source.el, box.x, box.y, box.w, boxH(), 0, 0, P.W, P.H);
  return workG.getImageData(0, 0, P.W, P.H).data;
}

async function findMap(px) {
  const names = $("map").value ? [$("map").value] : P.MAPS;
  let best = null;
  for (const [i, n] of names.entries()) {
    $("status").textContent = `Finding the map (${i + 1}/${names.length})`;
    await sleep(0);
    const fit = P.fitMap(px, await model(n));
    if (!best || fit.score > best.score) best = fit;
  }
  return best.score >= 0.55 ? best : null;
}

$("stopBtn").onclick = () => stop = true;
$("readBtn").addEventListener("click", async () => {
  if (!source) return;
  clearInterval(playing); playing = null; stop = false;
  $("readBtn").disabled = true; $("stopBtn").classList.remove("hide");
  const frames = [];
  let fit = null, skipped = 0;
  const take = async t => {
    const px = pixels();
    if (!fit) { fit = await findMap(px); if (!fit) { skipped++; return; } }
    if (P.fitCheck(px, models[fit.name], fit) < 0.55) { skipped++; return; }
    frames.push({ t, ...P.readFrame(px, models[fit.name], fit) });
  };
  try {
    if (source.kind === "shots") {
      for (const [i, s] of shots.entries()) { if (stop) break; source.el = s; await take(i * 2); $("status").textContent = `Read ${i + 1} of ${shots.length}`; await sleep(0); }
    } else if (source.kind === "file") {
      const from = seconds($("from").value), to = Math.min(seconds($("to").value), video.duration);
      for (let t = from; t <= to && !stop; t += 1) {
        await seekTo(t); await take(t); draw();
        $("status").textContent = `Reading ${clock(t)} of ${clock(to)}`;
      }
    } else {
      const start = performance.now();
      while (!stop && performance.now() - start < 20 * 60e3) {
        const tick = performance.now(), t = (tick - start) / 1000;
        source.w = video.videoWidth; source.h = video.videoHeight;
        await take(t); draw();
        $("status").textContent = fit ? `Reading ${clock(t)} (${fit.name}). Press Stop when the round ends.` : "Waiting for the minimap";
        await sleep(Math.max(0, 1000 - (performance.now() - tick)));
      }
    }
  } catch (err) {
    console.error(err); $("status").textContent = "Something broke while reading: " + err.message;
  }
  $("readBtn").disabled = false; $("stopBtn").classList.add("hide");
  if (!frames.length) { $("status").textContent = "No minimap found. Check the box sits on it, or pick the map."; return; }
  $("status").textContent = `Done. ${frames.length} frames read` + (skipped ? `, ${skipped} without a minimap.` : ".");
  await show(fit, frames);
});

// --- what was found --------------------------------------------------------------------------
async function show(fit, frames) {
  const walls = P.trackWalls(frames), smokes = P.trackSmokes(frames), waves = P.trackWaves(frames), trips = P.trackTrips(frames);
  const events = [
    ...walls.map(w => ({ kind: "wall", t0: w.t0, t1: w.t1, team: P.TEAMS[w.team], name: w.curved ? "Harbor wall (curved)" : "Wall", w })),
    ...trips.map(s => ({ kind: "trip", t0: s.t0, t1: s.t1, team: P.TEAMS[s.team], name: "Cypher trip", s })),
    ...smokes.map(s => ({ kind: "smoke", t0: s.t0, t1: s.t1, team: null, name: "Smoke", s })),
    ...waves.map(v => ({ kind: "wave", t0: v.t0, t1: v.t1, team: P.TEAMS[v.team], name: "Harbor wave", v })),
  ].sort((a, b) => a.t0 - b.t0);
  result = { fit, frames, events, picture: await picture(fit.name) };
  $("results").classList.remove("hide");
  $("summary").textContent = `${fit.name[0].toUpperCase() + fit.name.slice(1)}: ${walls.length} walls, ${smokes.length} smokes, ${trips.length} trips, ${waves.length} waves`;
  $("scrub").max = frames.length - 1; $("scrub").value = 0;
  $("events").replaceChildren(...events.map(ev => {
    const li = document.createElement("li"), dot = document.createElement("span"), when = document.createElement("b"), what = document.createElement("span");
    dot.className = "dot"; dot.style.background = ev.team ? COLOURS[ev.team] : "#9aa4ad";
    when.textContent = clock(ev.t0); what.textContent = `${ev.name}, ${Math.round(ev.t1 - ev.t0)}s`;
    li.append(dot, when, what);
    li.onclick = () => { $("scrub").value = Math.max(0, frames.findIndex(f => f.t >= (ev.t0 + ev.t1) / 2)); paint(); };
    return li;
  }));
  paint();
}

function paint() {
  if (!result) return;
  const { fit, frames, events } = result, f = frames[+$("scrub").value];
  const g = $("board").getContext("2d");
  g.clearRect(0, 0, 1024, 1024);
  g.drawImage(result.picture, 0, 0, 1024, 1024);
  const at = (x, y) => P.toMap(fit, x, y).map(v => v * 1024);
  const k = 1 / fit.s; // panel pixels to board pixels
  const cloud = (pts, colour, alpha) => { g.globalAlpha = alpha; g.fillStyle = colour; for (const [x, y] of pts) { g.beginPath(); g.arc(...at(x, y), 3 * k, 0, 7); g.fill(); } g.globalAlpha = 1; };
  const disc = (s, alpha) => { g.globalAlpha = alpha; g.fillStyle = "#d5dde5"; g.beginPath(); g.arc(...at(s.x, s.y), 11 * k, 0, 7); g.fill(); g.globalAlpha = 1; };
  const live = ev => f.t >= ev.t0 && f.t <= ev.t1;
  const wire = (s, colour) => {
    const [x, y] = at(s.x, s.y), dx = Math.cos(s.angle) * 6 * k, dy = Math.sin(s.angle) * 6 * k;
    g.strokeStyle = colour; g.fillStyle = colour; g.lineWidth = 5;
    g.beginPath(); g.moveTo(x - dx, y - dy); g.lineTo(x + dx, y + dy); g.stroke();
    for (const e of [-1, 1]) { g.beginPath(); g.arc(x + e * dx, y + e * dy, 8, 0, 7); g.fill(); }
  };
  for (const ev of events) {
    if (ev.kind === "trip" && ($("allTrips").checked || live(ev))) wire(ev.s, COLOURS[ev.team]);
    if (ev.kind === "smoke" && ($("allSmokes").checked || live(ev))) disc(ev.s, $("allSmokes").checked ? 0.28 : 0.6);
    if (ev.kind === "wall" && ($("allWalls").checked || live(ev))) cloud(ev.w.pts, COLOURS[ev.team], $("allWalls").checked ? 0.6 : 1);
    if (ev.kind === "wave" && live(ev)) { const s = [...ev.v.steps].reverse().find(s => s.t <= f.t) || ev.v.steps[0]; cloud(s.pts, "#7fd4ff", 1); }
  }
  if ($("showPlayers").checked) {
    for (const p of f.players) { g.fillStyle = COLOURS[P.TEAMS[p.team]]; g.strokeStyle = "#0f1923"; g.lineWidth = 4; g.beginPath(); g.arc(...at(p.x, p.y), 7 * k, 0, 7); g.fill(); g.stroke(); }
    if (f.spike) { const [x, y] = at(f.spike.x, f.spike.y); g.fillStyle = "#FFD447"; g.fillRect(x - 10, y - 10, 20, 20); }
  }
  $("scrubAt").textContent = clock(f.t);
}
for (const id of ["scrub", "allWalls", "allSmokes", "allTrips", "showPlayers"]) $(id).addEventListener("input", paint);
$("playBtn").onclick = () => {
  if (playing) { clearInterval(playing); playing = null; $("playBtn").textContent = "Play"; return; }
  $("playBtn").textContent = "Pause";
  playing = setInterval(() => { const s = $("scrub"); if (+s.value >= +s.max) { s.value = 0; } else s.value = +s.value + 1; paint(); }, 200);
};
$("exportBtn").onclick = () => {
  const { fit, frames, events } = result;
  const xy = (x, y) => P.toMap(fit, x, y).map(v => +v.toFixed(4));
  const data = {
    map: fit.name, note: "Positions are fractions of the minimap picture, x then y.",
    utility: events.map(ev => ({ kind: ev.kind, name: ev.name, team: ev.team, from: ev.t0, to: ev.t1,
      ...(ev.s ? { at: xy(ev.s.x, ev.s.y) } : { points: (ev.w ? ev.w.pts : ev.v.steps[0].pts).map(p => xy(...p)) }) })),
    frames: frames.map(f => ({ t: f.t, players: f.players.map(p => ({ team: P.TEAMS[p.team], at: xy(p.x, p.y) })), spike: f.spike ? xy(f.spike.x, f.spike.y) : null })),
  };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  a.download = `vod-${fit.name}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
