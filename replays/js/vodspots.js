// VOD reads (made by ../vod/) turned into the same "uses" Scout counts for replays. Pure data.
// A read is { id, name, map, broadcast, rounds: [{ start, side }], uses: [...] }, with every
// position on the minimap picture (0..1).
import { CATALOG } from "./spots.js?v=20261230e";

export const VOD_KEY = "vsb-vod-matches";

const def = (agent, name, kind, group, size = 0) => ({ id: `${agent}|${name}`, agent, name, kind, size, group });
// Things a VOD shows without saying whose they are.
const SMOKE = def("VOD", "smoke", "smoke", 350, 415);
const WALL = def("VOD", "wall", "wall", 500);
const CURVED = def("VOD", "curved wall", "wall", 500);
const SHORT = def("VOD", "short wall or trip", "wall", 250);
const extra = new Map();

function abilityFor(u) {
  if (u.kind === "smoke" && !u.name) return SMOKE;
  if (u.kind === "wall" && !u.name) return u.curved ? CURVED : WALL;
  if (u.kind === "line") return SHORT;
  const full = u.kind === "trip" ? "Cypher Trapwire" : u.name;
  if (!full) return null;
  const known = CATALOG.find(d => `${d.agent} ${d.name}` === full || `${d.agent} ${d.name}`.startsWith(`${full} (`));
  if (known) return known;
  const at = full.indexOf(" ");
  if (!extra.has(full)) extra.set(full, def(full.slice(0, at), full.slice(at + 1), "device", 300));
  return extra.get(full);
}

// The inverse of a map's game -> minimap transform (it is affine).
export function toGameFrom(toUV) {
  const o = toUV(0, 0), a = toUV(1000, 0), b = toUV(0, 1000);
  const ax = (a[0] - o[0]) / 1000, ay = (a[1] - o[1]) / 1000, bx = (b[0] - o[0]) / 1000, by = (b[1] - o[1]) / 1000;
  const d = ax * by - bx * ay;
  return ([u, v]) => [((u - o[0]) * by - (v - o[1]) * bx) / d, ((v - o[1]) * ax - (u - o[0]) * ay) / d];
}

// What one VOD gives for a side ("atk", "def", or null for both).
// A broadcast colours by side (green defends, red attacks) and shows both teams. A player's own
// screen colours by team, so one team is followed: theirs, or the other one when flipped.
export function vodSide(m, side, toGame) {
  const read = m.read, mine = m.flip ? 1 : 0;
  const followed = r => (m.flip ? (r.side === "atk" ? "def" : "atk") : r.side);
  const rounds = read.rounds.map((r, index) => ({ r, index }))
    .filter(({ r }) => read.broadcast || !side || followed(r) === side);
  const keep = new Set(rounds.map(x => x.index)), uses = [], seen = [];
  for (const u of read.uses) {
    const d = abilityFor(u);
    if (!d || !keep.has(u.round)) continue;
    if (read.broadcast) {
      if (side && u.team != null && (u.team === 1 ? "atk" : "def") !== side) continue;
    } else if (u.team != null && u.team !== mine) continue;
    const [x, y] = toGame(u.at);
    // The same thing on the same spot twice in a round is one use.
    if (seen.some(s => s.ab === d.id && s.round === u.round && s.team === u.team && Math.hypot(s.x - x, s.y - y) < 150)) continue;
    const pts = u.pts?.map(toGame);
    seen.push({
      ab: d.id, def: d, round: u.round, team: u.team, x, y, at: u.t0, t: null, post: false, vod: true,
      // A screen is straight lines, the way replays draw it. Other walls can bend: dots.
      lines: u.segs ? u.segs.map(s => s.map(toGame)) : u.kind === "line" && pts ? [pts] : null,
      cloud: u.kind === "wall" && !u.segs && pts ? pts : null,
      key: `v${m.id}:${u.round}`, m, r: { index: u.round },
    });
  }
  uses.push(...seen);
  return { m, uses, keys: rounds.map(x => `v${m.id}:${x.index}`) };
}
