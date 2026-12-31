// Turns frame-by-frame readings into rounds (with the side played) and ability uses, placed in
// map coordinates (0..1 on the minimap picture). Pure data, so it can be checked in Node.
import * as P from "./parse.js?v=20261230c";
import { CANON } from "./find.js?v=20261230c";

// Attacker and defender spawn on each minimap picture (from valorant-api's callouts).
export const SPAWNS = {
  abyss: [[0.901, 0.423], [0.073, 0.423]], ascent: [[0.817, 0.569], [0.132, 0.434]], bind: [[0.582, 0.958], [0.517, 0.104]],
  breeze: [[0.434, 0.873], [0.712, 0.21]], corrode: [[0.923, 0.502], [0.124, 0.499]], fracture: [[0.483, 0.817], [0.504, 0.442]],
  haven: [[0.895, 0.512], [0.14, 0.422]], icebox: [[0.14, 0.587], [0.97, 0.575]], lotus: [[0.511, 0.817], [0.577, 0.22]],
  pearl: [[0.434, 0.959], [0.51, 0.051]], split: [[0.847, 0.549], [0.143, 0.53]], summit: [[0.04, 0.896], [0.511, 0.073]],
  sunset: [[0.469, 0.986], [0.345, 0.219]],
};
const panel = ([u, v]) => [u * 1024 * CANON.s + CANON.ox, v * 1024 * CANON.s + CANON.oy];
const map = (x, y) => P.toMap(CANON, x, y);

// Is a whole team standing in one spawn? Returns { team, side } or null. "side" is teal's side.
export function atSpawn(flat, model) {
  const mass = SPAWNS[model.name].map(s => P.teamMass(flat, ...panel(s), model, CANON));
  let best = null;
  for (let team = 0; team < 2; team++) for (let s = 0; s < 2; s++) {
    const n = mass[s][team];
    if (n >= 450 && mass[1 - s][team] < n * 0.2 && (!best || n > best.n || (team === 0 && best.team === 1))) best = { team, s, n };
  }
  if (!best) return null;
  const teal = best.team === 0 ? best.s : 1 - best.s;
  return { side: teal === 0 ? "atk" : "def" };
}

// A broadcast shows both teams at once nearly all the time. A player's own screen only shows the
// enemies someone can see. It matters because a broadcast colours by side (green defends, red
// attacks), while a player's screen always makes their own team green.
export function isBroadcast(frames) {
  const seen = frames.filter(f => f.players?.length);
  const both = seen.filter(f => [0, 1].every(t => f.players.filter(p => p.team === t).length >= 3));
  return seen.length >= 4 && both.length > seen.length * 0.4;
}

// A new round starts when a team is back in spawn after having been away for a while.
export function findRounds(frames) {
  const rounds = [];
  let last = -1e9;
  for (const f of frames) {
    if (!f.spawn) continue;
    const r = rounds[rounds.length - 1];
    if (!r || f.t - last > 45 || r.side !== f.spawn.side) rounds.push({ start: f.t, side: f.spawn.side });
    last = f.t;
  }
  return rounds;
}

// Lines that show while a team waits in spawn are the buy phase barriers, not abilities.
function barriers(frames, rounds) {
  const out = [];
  for (const f of frames) if (f.spawn || rounds.some(r => f.t >= r.start && f.t - r.start < 12)) for (const w of f.wires || []) out.push(w);
  return out;
}

function trackWires(frames, blocked) {
  const tracks = [];
  for (const f of frames) for (const w of f.wires || []) {
    const hit = tracks.find(k => k.team === w.team && f.t - k.t1 <= 12 && Math.hypot(k.x - w.x, k.y - w.y) < 6);
    if (hit) { hit.t1 = f.t; hit.seen++; if (w.len > hit.len) { hit.len = w.len; hit.angle = w.angle; } }
    else tracks.push({ ...w, t0: f.t, t1: f.t, seen: 1 });
  }
  return tracks.filter(k => k.seen >= 3 && k.t1 - k.t0 >= 3 && !blocked.some(b => Math.hypot(b.x - k.x, b.y - k.y) < 9));
}

// Which agents are in this game, from the portraits read off the minimap over the whole video.
export function agentsIn(frames) {
  const n = new Map();
  for (const f of frames) for (const p of f.players || []) if (p.agent) n.set(p.agent, (n.get(p.agent) || 0) + 1);
  const list = [...n].sort((a, b) => b[1] - a[1]);
  if (!list.length) return [];
  // Ten at most. A real one turns up far more often than a misread does.
  const least = Math.max(3, list[0][1] * 0.012, list[Math.min(list.length, 6) - 1][1] * 0.12);
  return list.filter(([, c]) => c >= least).slice(0, 10).map(([a]) => a);
}

// A marker stays put. Every look at it is a vote on what it is. Something long-lived has to be
// seen a few times; a flash or a dart is only there a moment, so two very sure looks will do.
function trackIcons(frames, agents) {
  const tracks = [];
  for (const f of frames) for (const i of f.icons || []) {
    const named = P.nameIcon(i.chances, agents);
    if (!named) continue;
    let hit = tracks.find(k => f.t - k.t1 <= 12 && k.team === i.team && Math.hypot(k.x - i.x, k.y - i.y) < 7);
    if (!hit) tracks.push(hit = { x: i.x, y: i.y, team: i.team, votes: {}, t0: f.t, t1: f.t, seen: 0 });
    hit.t1 = f.t; hit.seen++; hit.votes[named.name] = (hit.votes[named.name] || 0) + named.sure;
  }
  const out = [];
  for (const k of tracks) {
    const [name, sum] = Object.entries(k.votes).sort((a, b) => b[1] - a[1])[0];
    const sure = sum / k.seen;
    // Most looks have to agree, and be fairly sure of it.
    if (!(k.seen >= 3 && k.t1 - k.t0 >= 2 && sure >= 0.6) && !(k.seen === 2 && sure >= 0.85 && agents.length)) continue;
    out.push({ x: k.x, y: k.y, team: k.team, name, sure, t0: k.t0, t1: k.t1 });
  }
  return out;
}

// A smoke or a wall doesn't say whose it is, but the agents in the game often settle it.
const SMOKES = { Omen: "Dark Cover", Brimstone: "Sky Smoke", Clove: "Ruse", Astra: "Nebula", Miks: "Waveform", Harbor: "Cove" };
function only(agents, table) {
  const hit = Object.keys(table).filter(a => agents.includes(a));
  return hit.length === 1 ? `${hit[0]} ${table[hit[0]]}` : null;
}
// Only Viper's screen stays up this long (Blaze and High Tide are gone in seconds), even when
// its broken pieces make it look bent.
function wallName(agents, w) {
  if (w.t1 - w.t0 > 16) return agents.includes("Viper") ? "Viper Toxic Screen" : null;
  if (w.curved) return only(agents, { Harbor: "High Tide", Phoenix: "Blaze" });
  return P.lineFit(w.pts).len >= 110 ? only(agents, { Viper: "Toxic Screen", Harbor: "High Tide" }) : null;
}

// kind: "broadcast", "player", or nothing to work it out.
export function analyze(input, kind, picked) {
  const broadcast = kind ? kind === "broadcast" : isBroadcast(input);
  // Green is always the defense on a broadcast, so any other spawn reading there is a mistake.
  const frames = broadcast ? input.map(f => f.spawn && f.spawn.side !== "def" ? { ...f, spawn: null } : f) : input;
  const rounds = findRounds(frames);
  const agents = picked?.length ? picked : agentsIn(frames);
  const known = agents.length >= 4;
  const icons = trackIcons(frames, known || picked?.length ? agents : []);
  const by = (x, y) => icons.some(i => Math.hypot(i.x - x, i.y - y) < 9);
  const blocked = barriers(frames, rounds);
  // Walls and lines are only looked for once the barriers are down: during the buy phase the
  // barriers themselves are drawn as short team-coloured lines.
  const live = frames.filter(f => !f.spawn && !rounds.some((r, i) => f.t >= r.start && f.t - r.start < (i ? 30 : 45)));
  const uses = [];
  for (const s of P.trackSmokes(frames)) if (!by(s.x, s.y)) uses.push({ kind: "smoke", team: null, name: known ? only(agents, SMOKES) : null, at: map(s.x, s.y), t0: s.t0, t1: s.t1 });
  for (const w of P.trackWalls(live)) {
    const fit = P.lineFit(w.pts);
    if (blocked.some(b => Math.hypot(b.x - fit.cx, b.y - fit.cy) < 9)) continue;
    uses.push({ kind: "wall", team: w.team, name: known ? wallName(agents, w) : null, at: map(fit.cx, fit.cy), pts: w.pts.map(([x, y]) => map(x, y)), curved: w.curved, t0: w.t0, t1: w.t1 });
  }
  // With no one in the game who lays a wire, a short line is a piece of a wall already counted.
  for (const w of known && !agents.includes("Cypher") ? [] : trackWires(live, blocked)) {
    const dx = Math.cos(w.angle) * w.len / 2, dy = Math.sin(w.angle) * w.len / 2;
    uses.push({ kind: "line", team: w.team, at: map(w.x, w.y), pts: [map(w.x - dx, w.y - dy), map(w.x + dx, w.y + dy)], t0: w.t0, t1: w.t1 });
  }
  for (const s of P.trackTrips(frames)) if (!by(s.x, s.y) && (!known || agents.includes("Cypher"))) uses.push({ kind: "trip", team: s.team, at: map(s.x, s.y), t0: s.t0, t1: s.t1 });
  for (const i of icons) uses.push({ kind: "device", team: i.team, at: map(i.x, i.y), name: i.name, t0: i.t0, t1: i.t1 });
  for (const u of uses) {
    let n = -1;
    while (n + 1 < rounds.length && rounds[n + 1].start <= u.t0 + 1) n++;
    u.round = n;
    u.t = n < 0 ? u.t0 : u.t0 - rounds[n].start;
  }
  return { broadcast, rounds, agents, uses: uses.sort((a, b) => a.t0 - b.t0) };
}
