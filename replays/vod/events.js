// Turns frame-by-frame readings into rounds (with the side played) and ability uses, placed in
// map coordinates (0..1 on the minimap picture). Pure data, so it can be checked in Node.
import * as P from "./parse.js?v=20261231e";
import { CANON } from "./find.js?v=20261231e";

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

// How unlike two readings of the score are: 0 the same, 1 nothing in common.
function unlike(a, b) {
  let differ = 0, on = 0;
  for (let i = 0; i < a.length; i++) { differ += a[i] ^ b[i]; on += a[i] | b[i]; }
  return differ / Math.max(1, on);
}
// Rounds by the scoreboard: a pair of numbers not seen before, and holding still, is a new round.
function scoreRounds(frames) {
  const seen = [], starts = [];
  let held = null, count = 0;
  for (const f of frames) {
    if (!f.score) continue;
    if (held && unlike(held.bits, f.score) < 0.12) count++; else { held = { bits: f.score, t: f.t }; count = 1; }
    if (count !== 4 || seen.some(s => unlike(s, held.bits) < 0.12)) continue;
    seen.push(held.bits); starts.push(held.t);
  }
  // Too few changes to go by (a short clip, or no scoreboard).
  if (starts.length < 2) return null;
  const rounds = starts.flatMap((changed, i) => {
    const next = starts[i + 1] ?? Infinity;
    // The buy phase begins a few seconds after the number changes.
    const buy = frames.find(f => f.spawn && f.t >= changed && f.t < Math.min(next, changed + 30));
    // The clip can open part way through a round: without its buy phase, leave it out.
    return buy || i ? [{ start: buy ? buy.t : changed + 8, side: buy?.spawn.side || "def" }] : [];
  });
  // No round is over this soon: the earlier one was a replay or the tail of the round before.
  return rounds.filter((r, i) => !rounds[i + 1] || rounds[i + 1].start - r.start >= 35);
}

// Without a scoreboard: a new round starts when a team is back in spawn after having been away
// for a while.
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

// Which of an agent's three slots on the team lists is the smoke, and what it is called.
const CAST = { Astra: [2, "Nebula"], Brimstone: [2, "Sky Smoke"], Clove: [2, "Ruse"], Harbor: [2, "Cove"], Miks: [2, "Waveform"], Omen: [2, "Dark Cover"], Viper: [1, "Poison Cloud"] };

// Every smoke charge seen going out on the team lists: who, which colour, and when.
export function smokeCasts(frames) {
  const read = frames.filter(f => f.pips), casts = [];
  const lists = frames.filter(f => f.hud);
  if (!read.length || !lists.length) return casts;
  for (let side = 0; side < 2; side++) for (let row = 0; row < 5; row++) {
    // Who is on this card: the nearest team list that could be read there.
    const named = lists.filter(f => f.hud[side][row]);
    let at = 0;
    for (let i = 2; i < read.length - 1; i++) {
      const t = read[i].t;
      while (at + 1 < named.length && Math.abs(named[at + 1].t - t) <= Math.abs(named[at].t - t)) at++;
      const agent = named[at] && Math.abs(named[at].t - t) <= 60 ? named[at].hud[side][row] : null, slot = CAST[agent]?.[0];
      if (slot == null) continue;
      const four = [read[i - 2], read[i - 1], read[i], read[i + 1]];
      if (four[3].t - four[0].t > 8) continue;
      const [a, b, c, d] = four.map(f => f.pips[side][row].n[slot]);
      // A step down that holds. Two charges a second apart are two steps, one after the other.
      if (a < b || b <= c || d > c) continue;
      // Clove smokes while dead too; anyone else going grey is not a cast.
      if (agent !== "Clove" && four.slice(0, 3).some(f => f.pips[side][row].c == null)) continue;
      const colours = four[1].pips[side].map(p => p.c).filter(x => x != null);
      if (!colours.length) continue;
      casts.push({ t, agent, team: colours.filter(x => x === 1).length * 2 > colours.length ? 1 : 0, left: b - c });
    }
  }
  return casts.sort((a, b) => a.t - b.t);
}

// The domes look alike to the eye, but the disc is very faintly green or red: 0, 1 or can't say.
export const tintOf = s => { const w = s.seen ? s.warm / s.seen : 0; return w <= -4 ? 0 : w >= 1 ? 1 : null; };

// The one agent in this colour who could have made a dome at this moment, going by the team lists.
export function smokerOf(frames, colour, t) {
  // The cards are covered in the buy phase, so a moment later counts before a moment earlier.
  const near = frames.filter(f => f.pips && Math.abs(f.t - t) <= 45).sort((a, b) => Math.abs(a.t - t - 5) - Math.abs(b.t - t - 5));
  for (const f of near) for (let side = 0; side < 2; side++) {
    const colours = f.pips[side].map(p => p.c).filter(x => x != null);
    if (colours.filter(x => x === colour).length < 3) continue;
    const lists = frames.filter(g => g.hud).sort((a, b) => Math.abs(a.t - f.t) - Math.abs(b.t - f.t));
    const team = [0, 1, 2, 3, 4].map(row => lists.find(g => g.hud[side][row])?.hud[side][row]);
    // Viper's orb is only a thin ring, so a dome is someone else's when there is someone else.
    let who = team.filter(a => CAST[a] && a !== "Viper");
    if (!who.length) who = team.filter(a => a === "Viper");
    return who.length === 1 ? `${who[0]} ${CAST[who[0]][1]}` : null;
  }
  return null;
}

// Pairs each smoke with the charge that went out just before it appeared, which says whose it is.
// Where two went out together, Omen's team-coloured marker on the spot settles it, then the tint.
export function castSmokes(smokes, casts, markers = []) {
  const pairs = [];
  smokes.forEach((s, i) => casts.forEach((c, j) => {
    const wait = s.t0 - c.t;
    if (wait < -2 || wait > 6) return;
    const mark = markers.find(m => Math.hypot(m.x - s.x, m.y - s.y) < 12 && m.t0 <= s.t0 + 1 && s.t0 - m.t0 < 8);
    const tint = tintOf(s);
    let cost = Math.abs(wait - 1);
    if (mark) cost += c.agent === "Omen" && mark.team === c.team ? -10 : 10;
    // A disc plainly in the other colour is not this charge: its own went unseen.
    else if (tint != null && tint !== c.team) return;
    pairs.push({ i, j, cost });
  }));
  const out = smokes.map(() => null), left = casts.map(c => c.left);
  for (const p of pairs.sort((a, b) => a.cost - b.cost)) if (!out[p.i] && left[p.j]) { left[p.j]--; out[p.i] = casts[p.j]; }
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

// The straight line through these points that the most of them sit on.
function bestLine(pts) {
  const step = Math.max(1, Math.floor(pts.length / 80)), some = pts.filter((_, i) => !(i % step));
  let best = null, most = 0;
  for (let i = 0; i < some.length; i++) for (let j = i + 1; j < some.length; j++) {
    const [ax, ay] = some[i], [bx, by] = some[j], d = Math.hypot(bx - ax, by - ay);
    if (d < 40) continue;
    let n = 0;
    for (const [x, y] of pts) if (Math.abs((bx - ax) * (y - ay) - (by - ay) * (x - ax)) < 4 * d) n++;
    if (n > most) { most = n; best = { cx: ax, cy: ay, angle: Math.atan2(by - ay, bx - ax) }; }
  }
  return best;
}
const fromLine = (l, [x, y]) => Math.abs(Math.cos(l.angle) * (y - l.cy) - Math.sin(l.angle) * (x - l.cx));
// Viper has one screen a round and it is a straight line. Its pieces show up broken and at
// different moments, so they are put back together: one line per team per round, drawn with
// gaps only where the map has them.
function screens(walls, live, rounds, mayBe) {
  const out = [], used = new Set();
  for (let round = rounds.length ? 0 : -1; round < rounds.length; round++) for (let team = 0; team < 2; team++) {
    if (!mayBe("Viper", team, round)) continue;
    // Every bit of this colour's walls that stayed put for a few frames of the round.
    const begins = rounds[round]?.start ?? -Infinity, ends = rounds[round + 1]?.start ?? Infinity, seen = new Map();
    for (const f of live) if (f.t >= begins && f.t < ends) for (const w of f.walls) if (w.team === team) for (const [x, y] of w.pts) {
      const k = `${x >> 2},${y >> 2}`, b = seen.get(k) || [x, y, 0, f.t, f.t];
      b[2]++; b[4] = f.t; seen.set(k, b);
    }
    const all = [...seen.values()].filter(b => b[2] >= 4);
    let line = bestLine(all);
    if (!line) continue;
    line = P.lineFit(all.filter(q => fromLine(line, q) < 5));
    const pts = all.filter(q => fromLine(line, q) < 5);
    const mine = walls.filter(w => w.team === team && w.round === round && w.pts.filter(q => fromLine(line, q) < 5).length >= w.pts.length * 0.5);
    const dx = Math.cos(line.angle), dy = Math.sin(line.angle);
    const along = pts.map(([x, y]) => (x - line.cx) * dx + (y - line.cy) * dy).sort((a, b) => a - b);
    const at = a => map(line.cx + a * dx, line.cy + a * dy), segs = [];
    let from = along[0], to = from, covered = 0;
    for (const a of [...along.slice(1), Infinity]) {
      if (a - to <= 12) { to = a; continue; }
      if (to - from > 6) { segs.push([at(from), at(to)]); covered += to - from; }
      from = to = a;
    }
    if (covered < 90) continue;
    for (const w of mine) used.add(w);
    out.push({ kind: "wall", team, name: "Viper Toxic Screen", at: at((along[0] + along[along.length - 1]) / 2), pts: segs.flat(), segs, curved: false, t0: Math.min(...pts.map(b => b[3])), t1: Math.max(...pts.map(b => b[4])) });
  }
  return { out, used };
}

// Five a side from the minimap portraits, for videos with no team lists on screen. Colours swap
// at half time, so each round's two colours are matched to whichever team they look like.
export function compsOf(frames, rounds) {
  const teams = [new Map(), new Map()], starts = rounds.length ? rounds.map(r => r.start) : [0];
  starts.forEach((start, i) => {
    const sides = [new Map(), new Map()], end = starts[i + 1] ?? Infinity;
    for (const f of frames) if ((f.t >= start || !i) && f.t < end) for (const p of f.players || []) if (p.agent) sides[p.team].set(p.agent, (sides[p.team].get(p.agent) || 0) + 1);
    const like = (side, team) => {
      const total = m => [...m.values()].reduce((a, b) => a + b, 0) || 1, a = total(sides[side]), b = total(teams[team]);
      return [...sides[side]].reduce((n, [k, v]) => n + Math.min(v / a, (teams[team].get(k) || 0) / b), 0);
    };
    const swap = like(0, 1) + like(1, 0) > like(0, 0) + like(1, 1);
    for (let t = 0; t < 2; t++) for (const [k, v] of sides[t]) { const m = teams[swap ? 1 - t : t]; m.set(k, (m.get(k) || 0) + v); }
  });
  return teams.map(m => {
    const list = [...m].sort((a, b) => b[1] - a[1]), least = Math.max(3, (list[0]?.[1] || 0) * 0.015);
    const five = list.filter(x => x[1] >= least).slice(0, 5).map(x => x[0]);
    return Array.from({ length: 5 }, (_, i) => five[i] ?? null);
  });
}

// kind: "broadcast", "player", or nothing to work it out.
export function analyze(input, kind, picked, listed) {
  const broadcast = kind ? kind === "broadcast" : isBroadcast(input);
  // Green is always the defense on a broadcast, so any other spawn reading there is a mistake.
  const frames = broadcast ? input.map(f => f.spawn && f.spawn.side !== "def" ? { ...f, spawn: null } : f) : input;
  const rounds = (broadcast && scoreRounds(frames)) || findRounds(frames);
  // Comps read off the broadcast's team lists are the surest word on who is in the game.
  const named = [...new Set((listed || []).flat().filter(Boolean))];
  const agents = picked?.length ? picked : listed?.flat().every(Boolean) ? named : [...new Set([...named, ...agentsIn(frames)])];
  const known = agents.length >= 4;
  const seen = trackIcons(frames, known || picked?.length ? agents : []);
  // Omen's marker is only his smoke on the way: it says whose a dome is, and isn't counted itself.
  const markers = seen.filter(i => i.name === "Omen Dark Cover"), icons = seen.filter(i => i.name !== "Omen Dark Cover");
  // A star doesn't count here: her smoke comes up right where one was.
  const by = (x, y) => icons.some(i => i.name !== "Astra Star" && Math.hypot(i.x - x, i.y - y) < 9);
  const blocked = barriers(frames, rounds);
  // Walls and lines are only looked for once the barriers are down: during the buy phase the
  // barriers themselves are drawn as short team-coloured lines.
  const live = frames.filter(f => !f.spawn && !rounds.some((r, i) => f.t >= r.start && f.t - r.start < (i ? 30 : 45)));
  const uses = [];
  const domes = P.trackSmokes(frames).filter(s => !by(s.x, s.y));
  // A dome where one of Astra's stars sat a moment before is that star, in that team's colour.
  const stars = icons.filter(i => i.name === "Astra Star");
  const starOf = s => stars.find(i => Math.hypot(i.x - s.x, i.y - s.y) < 9 && i.t1 <= s.t0 && s.t0 - i.t1 <= 10);
  for (const s of domes) if (starOf(s)) uses.push({ kind: "smoke", team: starOf(s).team, name: "Astra Nebula", at: map(s.x, s.y), t0: s.t0, t1: s.t1 });
  const smokes = domes.filter(s => !starOf(s));
  const casts = smokeCasts(frames), whose = castSmokes(smokes, casts, markers);
  smokes.forEach((s, i) => {
    const c = whose[i];
    let team = c ? c.team : null, name = c ? `${c.agent} ${CAST[c.agent][1]}` : null;
    if (!c && casts.length) {
      // The cards never showed this charge (they are covered as a round opens). Count it only
      // if it lasted like a real smoke and its colour says whose side it is.
      team = tintOf(s);
      if (team == null || s.t1 - s.t0 < 8) return;
      name = smokerOf(frames, team, s.t0);
    } else if (!c) { team = tintOf(s); name = known ? only(agents, SMOKES) : null; }
    if (name) uses.push({ kind: "smoke", team, name, at: map(s.x, s.y), t0: s.t0, t1: s.t1 });
  });
  const walls = [];
  for (const w of P.trackWalls(live)) {
    const fit = P.lineFit(w.pts);
    if (blocked.some(b => Math.hypot(b.x - fit.cx, b.y - fit.cy) < 9)) continue;
    let round = -1;
    while (round + 1 < rounds.length && rounds[round + 1].start <= w.t0 + 1) round++;
    walls.push({ ...w, round, fit, name: known ? wallName(agents, w) : null });
  }
  // Whether this colour has that agent around this round: a wall of the other team's can't be it.
  const mayBe = (agent, team, round) => {
    const from = rounds[Math.max(0, round - 2)]?.start ?? -Infinity, to = rounds[Math.max(0, round) + 3]?.start ?? Infinity, n = [0, 0];
    const near = frames.filter(f => f.t >= from && f.t < to).flatMap(f => f.players || []);
    for (const p of near) if (p.agent === agent) n[p.team]++;
    // With both team lists read, settle which list is which colour and go by that.
    if (listed?.flat().every(Boolean)) {
      let same = 0, swapped = 0;
      for (const p of near) for (let t = 0; t < 2; t++) if (p.agent && listed[t].includes(p.agent) && !listed[1 - t].includes(p.agent)) p.team === t ? same++ : swapped++;
      if (Math.abs(same - swapped) >= 5) return listed[same > swapped ? team : 1 - team].includes(agent);
    }
    return n[team] >= 3 && n[team] >= n[1 - team] * 0.25;
  };
  const screen = known && agents.includes("Viper") ? screens(walls, live, rounds, mayBe) : { out: [], used: new Set() };
  uses.push(...screen.out);
  for (const w of walls) {
    // With the comps known, a wall nobody there could have made is a misread.
    if (screen.used.has(w)) continue;
    let name = w.name === "Viper Toxic Screen" || (w.name && !mayBe(w.name.split(" ")[0], w.team, w.round)) ? null : w.name;
    // A straight wall that is soon gone, on the side with Neon, is her Fast Lane.
    // Its arrow tip can make it read as slightly bent.
    const bends = w.curved && (w.fit.off > 5 || mayBe("Phoenix", w.team, w.round) || mayBe("Harbor", w.team, w.round));
    const lane = !name && !bends && w.t1 - w.t0 <= 16 && w.fit.len >= 50 && agents.includes("Neon") && mayBe("Neon", w.team, w.round);
    if (lane) name = "Neon Fast Lane";
    if (!name) continue;
    const use = { kind: "wall", team: w.team, name, at: map(w.fit.cx, w.fit.cy), pts: w.pts.map(([x, y]) => map(x, y)), curved: !lane && w.curved, t0: w.t0, t1: w.t1 };
    if (lane) {
      const dx = Math.cos(w.fit.angle) * w.fit.len / 2, dy = Math.sin(w.fit.angle) * w.fit.len / 2;
      use.segs = [[map(w.fit.cx - dx, w.fit.cy - dy), map(w.fit.cx + dx, w.fit.cy + dy)]];
      use.pts = use.segs.flat();
    }
    uses.push(use);
  }
  // A short line is only worth naming when it can be Cypher's: otherwise it is a piece of a wall
  // already counted, or nothing.
  for (const w of agents.includes("Cypher") ? trackWires(live, blocked) : []) {
    const dx = Math.cos(w.angle) * w.len / 2, dy = Math.sin(w.angle) * w.len / 2;
    uses.push({ kind: "line", name: "Cypher Trapwire", team: w.team, at: map(w.x, w.y), pts: [map(w.x - dx, w.y - dy), map(w.x + dx, w.y + dy)], t0: w.t0, t1: w.t1 });
  }
  for (const s of P.trackTrips(frames)) if (!by(s.x, s.y) && agents.includes("Cypher")) uses.push({ kind: "trip", name: "Cypher Trapwire", team: s.team, at: map(s.x, s.y), t0: s.t0, t1: s.t1 });
  for (const i of icons) uses.push({ kind: "device", team: i.team, at: map(i.x, i.y), name: i.name, t0: i.t0, t1: i.t1 });
  for (const u of uses) {
    let n = -1;
    while (n + 1 < rounds.length && rounds[n + 1].start <= u.t0 + 1) n++;
    u.round = n;
    u.t = n < 0 ? u.t0 : u.t0 - rounds[n].start;
  }
  return { broadcast, rounds, agents, comps: listed || compsOf(frames, rounds), uses: uses.sort((a, b) => a.t0 - b.t0) };
}
