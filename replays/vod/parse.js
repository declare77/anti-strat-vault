// Reads a VCT broadcast minimap (the panel top left of the video) frame by frame.
// Pure functions on RGBA pixels, so the same code runs in the page and in a test.
// Every frame is the broadcast's minimap panel scaled to W x H.
export const W = 480, H = 440;
// Where that panel sits in a 1920 x 1080 VCT broadcast.
export const VCT_PANEL = { x: 20, y: 30, w: 480, h: 440 };
export const MAPS = ["abyss", "ascent", "bind", "breeze", "corrode", "fracture", "haven", "icebox", "lotus", "pearl", "split", "summit", "sunset"];
const REF = 1024; // size of our minimap pictures

const lum = (r, g, b) => (r + g + b) / 3;
const spread = (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b);
const isOutline = (r, g, b) => Math.min(r, g, b) > 145 && spread(r, g, b) < 55;
const isFloor = (r, g, b) => spread(r, g, b) < 30 && lum(r, g, b) > 92 && lum(r, g, b) < 185;

// --- which map is this, and where on the panel ------------------------------------
const every = (list, n) => list.filter((_, i) => i % Math.max(1, Math.floor(list.length / n)) === 0);

// From one of our minimap pictures (1024 x 1024 RGBA): points on its outline and on its floor.
export function mapModel(name, data) {
  const floor = [], edge = [], mask = new Uint8Array(REF * REF);
  for (let y = 1; y < REF - 1; y++) for (let x = 1; x < REF - 1; x++) {
    const i = (y * REF + x) * 4, v = data[i + 3] > 128 ? lum(data[i], data[i + 1], data[i + 2]) : 0;
    if (v > 60) mask[y * REF + x] = 1;
    if (v > 215) edge.push([x, y]);
    else if (v > 92 && v < 190 && x % 9 === 0 && y % 9 === 0) floor.push([x, y]);
  }
  const full = { name, mask, floor: every(floor, 260), edge: every(edge, 420) };
  full.rough = { floor: every(floor, 80), edge: every(edge, 130) };
  return full;
}

function fitScore(px, model, s, ox, oy, reach) {
  let f = 0, e = 0;
  for (const [x, y] of model.floor) {
    const u = Math.round(x * s + ox), v = Math.round(y * s + oy);
    if (u < 0 || v < 0 || u >= W || v >= H) continue;
    const i = (v * W + u) * 4;
    if (isFloor(px[i], px[i + 1], px[i + 2])) f++;
  }
  for (const [x, y] of model.edge) {
    const u = Math.round(x * s + ox), v = Math.round(y * s + oy);
    let hit = false;
    for (let dv = -reach; dv <= reach && !hit; dv++) for (let du = -reach; du <= reach; du++) {
      const a = u + du, b = v + dv;
      if (a < 0 || b < 0 || a >= W || b >= H) continue;
      const i = (b * W + a) * 4;
      if (isOutline(px[i], px[i + 1], px[i + 2])) { hit = true; break; }
    }
    if (hit) e++;
  }
  return 0.5 * f / model.floor.length + 0.5 * e / model.edge.length;
}

// Best placement of one map on a frame: { name, s, ox, oy, score }. frame = map picture * s + offset.
export function fitMap(px, model) {
  let best = { s: 0.4, ox: 20, oy: 10, score: -1 };
  const tryAt = (s, ox, oy, reach, points = model) => {
    const score = fitScore(px, points, s, ox, oy, reach);
    if (score > best.score) best = { s, ox, oy, score };
  };
  for (let s = 0.34; s <= 0.461; s += 0.006) for (let ox = -4; ox <= 56; ox += 4) for (let oy = -12; oy <= 44; oy += 4) tryAt(s, ox, oy, 2, model.rough);
  for (const [ds, step, d, reach] of [[0.0015, 1, 3, 1], [0.0005, 0.5, 1.5, 0]]) {
    const c = best; best = { ...c, score: -1 };
    for (let s = c.s - 3 * ds; s <= c.s + 3 * ds + 1e-9; s += ds) for (let ox = c.ox - d; ox <= c.ox + d; ox += step) for (let oy = c.oy - d; oy <= c.oy + d; oy += step) tryAt(s, ox, oy, reach);
  }
  return { name: model.name, ...best };
}

// Is this frame still showing that map in that place? (Cuts, replays and overlays do not.)
export const fitCheck = (px, model, fit) => fitScore(px, model, fit.s, fit.ox, fit.oy, 1);

export const toMap = (fit, x, y) => [(x - fit.ox) / fit.s / REF, (y - fit.oy) / fit.s / REF];
const onMap = (model, fit, x, y) => {
  const u = Math.round((x - fit.ox) / fit.s), v = Math.round((y - fit.oy) / fit.s);
  return u >= 0 && v >= 0 && u < REF && v < REF && model.mask[v * REF + u] === 1;
};

// --- players --------------------------------------------------------------------------
// Ring colours (soft, small) and wall colours (saturated, solid).
const ringTeam = [
  (r, g, b) => g > 110 && g - r > 16 && b - r > 6 && g >= b - 12,
  (r, g, b) => r > 80 && r - g > 17 && r - b > 10,
];
const wallTeam = [
  (r, g, b) => g > 140 && g - r > 40 && b - r > 22 && g >= b,
  (r, g, b) => r > 120 && r - g > 62 && r - b > 52,
];
export const TEAMS = ["teal", "red"];

const ANGLES = Array.from({ length: 32 }, (_, i) => [Math.cos(i * Math.PI / 16), Math.sin(i * Math.PI / 16)]);

// Shrinks (all = true) or swells the set pixels of a mask by r in each direction.
function grow(m, r, all) {
  const pass = (src, step, along, across, stride) => {
    const out = new Uint8Array(src.length);
    for (let j = 0; j < across; j++) for (let i = r; i < along - r; i++) {
      const at = j * stride + i * step;
      let v = all ? 1 : 0;
      for (let d = -r; d <= r; d++) v = all ? v & src[at + d * step] : v | src[at + d * step];
      out[at] = v;
    }
    return out;
  };
  return pass(pass(m, 1, W, H, W), W, H, W, 1);
}

// Pixels that belong to a long thin run of solid team colour (a wall, not an icon's ring).
function longLines(px) {
  const out = new Uint8Array(W * H);
  for (let t = 0; t < 2; t++) {
    const m = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) if (wallTeam[t](px[i * 4], px[i * 4 + 1], px[i * 4 + 2])) m[i] = 1;
    for (const c of blobs(m)) if (c.size >= 55 && c.cells.length / c.size <= 11) for (const p of c.cells) out[p] = 1;
  }
  return out;
}

// Connected groups of set pixels, with the diagonal of the box round each. Uses up the mask.
function blobs(m) {
  const list = [];
  for (let start = 0; start < W * H; start++) {
    if (m[start] !== 1) continue;
    const cells = [start]; m[start] = 2;
    let x0 = W, x1 = 0, y0 = H, y1 = 0;
    for (let k = 0; k < cells.length; k++) {
      const p = cells[k], x = p % W, y = (p / W) | 0;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const q of [p - 1, p + 1, p - W, p + W, p - W - 1, p - W + 1, p + W - 1, p + W + 1]) if (q >= 0 && q < W * H && m[q] === 1) { m[q] = 2; cells.push(q); }
    }
    list.push({ cells, size: Math.hypot(x1 - x0, y1 - y0) });
  }
  return list;
}

// Agent icons: a round, detailed patch about 9 px in radius on the grey floor,
// with its team's colour around the edge.
export function findPlayers(px, model, fit) {
  const team = TEAMS.map((_, t) => {
    const m = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) if (ringTeam[t](px[i * 4], px[i * 4 + 1], px[i * 4 + 2])) m[i] = 1;
    return m;
  });
  const busy = new Uint8Array(W * H), inMap = new Uint8Array(W * H), walls = longLines(px);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = y * W + x, r = px[k * 4], g = px[k * 4 + 1], b = px[k * 4 + 2];
    inMap[k] = onMap(model, fit, x, y) ? 1 : 0;
    busy[k] = (isFloor(r, g, b) && spread(r, g, b) < 20) || walls[k] ? 0 : 1;
  }
  // Lines (walls, outlines, view cones) are thinner than an icon: shave them off.
  const solid = grow(grow(busy, 2, true), 2, false);
  const disc = [];
  for (let dy = -7; dy <= 7; dy++) for (let dx = -7; dx <= 7; dx++) if (dx * dx + dy * dy <= 49) disc.push(dy * W + dx);
  const found = [];
  for (let y = 13; y < H - 13; y++) for (let x = 13; x < W - 13; x++) {
    const k = y * W + x;
    if (!inMap[k] || !solid[k]) continue;
    let fill = 0, sum = 0, sq = 0;
    for (const d of disc) {
      fill += solid[k + d];
      const i = (k + d) * 4, v = lum(px[i], px[i + 1], px[i + 2]); sum += v; sq += v * v;
    }
    fill /= disc.length;
    if (fill < 0.72) continue;
    const dev = Math.sqrt(Math.max(0, sq / disc.length - (sum / disc.length) ** 2));
    if (dev < 24) continue;
    for (let t = 0; t < 2; t++) {
      let ring = 0, own = 0;
      for (const [c, s] of ANGLES) for (const r of [8, 9, 10, 11]) {
        const n = Math.round(y + s * r) * W + Math.round(x + c * r);
        if (team[t][n]) { ring++; break; }
      }
      if (ring < 13) continue;
      for (const d of disc) own += team[t][k + d];
      own /= disc.length;
      if (own > 0.8) continue;
      found.push({ x, y, team: t, score: fill + ring / 40 + Math.min(dev, 60) / 200 - own / 5 });
    }
  }
  found.sort((a, b) => b.score - a.score);
  const out = [];
  for (const p of found) {
    if (out.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 13)) continue;
    if (out.filter(q => q.team === p.team).length < 5) out.push(p);
  }
  return out;
}

// --- walls (Viper's screen, Harbor's High Tide and his wave) --------------------------
// Long thin runs of solid team colour. Kept as a cloud of points along them, so any
// shape (curved, looped, crossing) comes through as it is drawn.
export function findWalls(px, model, fit, players = []) {
  const out = [];
  for (let t = 0; t < 2; t++) {
    const m = new Uint8Array(W * H);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = (y * W + x) * 4;
      if (!wallTeam[t](px[i], px[i + 1], px[i + 2])) continue;
      if (players.some(p => Math.hypot(p.x - x, p.y - y) < 12)) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) m[(y + dy) * W + x + dx] = 1;
    }
    const parts = [];
    for (const { cells, size } of blobs(m)) {
      if (cells.length < 60) continue;
      // Thin: a line fills little of the space its length could cover.
      if (size < 22 || cells.length / size > 11) continue;
      const on = cells.filter(p => onMap(model, fit, p % W, (p / W) | 0)).length;
      if (on / cells.length < 0.45) continue;
      // Thin it to one point per 4 px square.
      const bins = new Map();
      for (const p of cells) {
        const x = p % W, y = (p / W) | 0, key = (x >> 2) + "," + (y >> 2);
        const b = bins.get(key) || [0, 0, 0]; b[0] += x; b[1] += y; b[2]++; bins.set(key, b);
      }
      parts.push({ team: t, size, pts: [...bins.values()].filter(b => b[2] >= 3).map(b => [b[0] / b[2], b[1] / b[2]]) });
    }
    // An icon or a gap cuts a wall in pieces: short leftovers count only beside a long one.
    for (const p of parts) if (p.size >= 45 || parts.some(q => q !== p && q.size >= 45 && nearest(p.pts, q.pts) < 28)) out.push(p);
  }
  return out;
}
const nearest = (a, b) => { let d = 1e9; for (const [x, y] of a) for (const [u, v] of b) d = Math.min(d, Math.hypot(x - u, y - v)); return d; };

// How far the points stray from a straight line (px, rms), and that line.
export function lineFit(pts) {
  const n = pts.length;
  let sx = 0, sy = 0; for (const [x, y] of pts) { sx += x; sy += y; }
  const cx = sx / n, cy = sy / n;
  let a = 0, b = 0, c = 0; for (const [x, y] of pts) { a += (x - cx) ** 2; b += (y - cy) ** 2; c += (x - cx) * (y - cy); }
  a /= n; b /= n; c /= n;
  const t = Math.hypot((a - b) / 2, c);
  return { cx, cy, angle: 0.5 * Math.atan2(2 * c, a - b), off: Math.sqrt(Math.max(0, (a + b) / 2 - t)), len: Math.sqrt(12 * ((a + b) / 2 + t)) };
}

// --- smokes -------------------------------------------------------------------------------
// A smoke is a flat, darker grey disc about 11 px in radius on the floor. Its colour does
// not say whose it is, so none is claimed.
export function findSmokes(px, model, fit) {
  const L = new Float32Array(W * H), grey = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    L[i] = lum(r, g, b);
    grey[i] = L[i] > 58 && L[i] < 114 && spread(r, g, b) < 24 ? 1 : 0;
  }
  const disc = [];
  for (let dy = -7; dy <= 7; dy++) for (let dx = -7; dx <= 7; dx++) if (dx * dx + dy * dy <= 49) disc.push(dy * W + dx);
  const found = [];
  for (let y = 16; y < H - 16; y++) for (let x = 16; x < W - 16; x++) {
    const k = y * W + x;
    if (!grey[k] || !onMap(model, fit, x, y)) continue;
    // A dark hole in the map is not a smoke: most of the disc has to be floor in the map picture.
    let ground = 0;
    for (const [c, s] of ANGLES) for (const r of [4, 8]) ground += onMap(model, fit, x + c * r, y + s * r) ? 1 : 0;
    if (ground < 45) continue;
    let n = 0, sum = 0, sq = 0;
    for (const d of disc) { if (grey[k + d]) { n++; sum += L[k + d]; sq += L[k + d] ** 2; } }
    if (n < disc.length * 0.82) continue;
    const mean = sum / n, dev = Math.sqrt(Math.max(0, sq / n - mean * mean));
    if (dev > 8) continue;
    // Lighter floor around it: otherwise it is just a shaded part of the map.
    let lighter = 0;
    for (const [c, s] of ANGLES) {
      const i = Math.round(y + s * 15) * W + Math.round(x + c * 15);
      if (L[i] > mean + 14 && L[i] < 185) lighter++;
    }
    if (lighter >= 14) found.push({ x, y, score: lighter - dev + n / disc.length });
  }
  found.sort((a, b) => b.score - a.score);
  const out = [];
  for (const p of found) if (!out.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 16)) out.push(p);
  return out.slice(0, 10);
}

// A smoke stays put for a while, then goes. Anything that never goes is part of the picture.
export function trackSmokes(frames, maxGap = 2.6) {
  const tracks = [];
  for (const f of frames) for (const m of f.smokes || []) {
    const hit = tracks.find(k => f.t - k.t1 <= maxGap && Math.hypot(k.x - m.x, k.y - m.y) < 7);
    if (hit) { hit.t1 = f.t; hit.seen++; } else tracks.push({ x: m.x, y: m.y, t0: f.t, t1: f.t, seen: 1 });
  }
  // Dark in most of the video: part of the picture, not a smoke.
  const fixed = k => frames.length > 20 && frames.filter(f => (f.smokes || []).some(m => Math.hypot(k.x - m.x, k.y - m.y) < 7)).length > frames.length * 0.6;
  return tracks.filter(k => k.seen >= 3 && k.t1 - k.t0 >= 5 && k.t1 - k.t0 <= 45 && !fixed(k));
}

// --- Cypher's trapwire ----------------------------------------------------------------------
// In a tight gap the wire is one dark disc holding both ends: two small team-coloured dots.
// In a wider one it is a disc at each end with the wire between them.
const tripDot = [
  (r, g, b) => g > 85 && g - r > 28 && b - r > 18,
  (r, g, b) => r > 105 && r - g > 58 && r - b > 45,
];
const tripShade = [
  (r, g, b) => lum(r, g, b) < 105 && g - r > 3,
  (r, g, b) => lum(r, g, b) < 108 && r - g > 14,
];
// A placed device: a dark disc in the team's colour with its symbol drawn bright in the same colour.
// A faded portrait is as red all round, but little of its middle is the full team colour.
export function findDevices(px, model, fit) {
  const out = [];
  for (let t = 0; t < 2; t++) {
    const glyph = new Uint8Array(W * H), tint = new Uint8Array(W * H), dark = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
      glyph[i] = tripDot[t](r, g, b) ? 1 : 0; tint[i] = glyph[i] || tripShade[t](r, g, b) ? 1 : 0; dark[i] = tint[i] && lum(r, g, b) < 100 ? 1 : 0;
    }
    const found = [];
    for (let y = 16; y < H - 16; y++) for (let x = 16; x < W - 16; x++) {
      let rim = 0, edge = 0, outside = 0, round = 0;
      for (const [c, s] of ANGLES) {
        rim += tint[Math.round(y + s * 8) * W + Math.round(x + c * 8)];
        edge += dark[Math.round(y + s * 8) * W + Math.round(x + c * 8)];
        if (onMap(model, fit, x + c * 14, y + s * 14)) { round++; outside += tint[Math.round(y + s * 14) * W + Math.round(x + c * 14)]; }
      }
      if (rim < 26 || edge < 18 || outside > round * 0.4 || !onMap(model, fit, x, y)) continue;
      let area = 0, in1 = 0, mid = 0, sym = 0;
      for (let dy = -8; dy <= 8; dy++) for (let dx = -8; dx <= 8; dx++) {
        const d = dx * dx + dy * dy, k = (y + dy) * W + x + dx;
        if (d > 64) continue;
        area++; in1 += tint[k];
        if (d <= 30) { mid++; sym += glyph[k]; }
      }
      if (in1 < area * 0.85 || sym < mid * 0.4 || sym > mid * 0.9) continue;
      found.push({ x, y, team: t, score: rim + edge + outside * -1 + in1 / 8 });
    }
    found.sort((a, b) => b.score - a.score);
    for (const p of found) if (!out.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 15)) out.push(p);
  }
  for (const p of out) p.patch = patchAt(px, fit, p.x, p.y);
  return out;
}

export function findTrips(px, model, fit) {
  const out = [];
  for (let t = 0; t < 2; t++) {
    const dot = new Uint8Array(W * H), shade = new Uint8Array(W * H), L = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
      L[i] = lum(r, g, b); dot[i] = tripDot[t](r, g, b) ? 1 : 0; shade[i] = tripShade[t](r, g, b) || dot[i] ? 1 : 0;
    }
    const near = (x, y) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dot[(Math.round(y) + dy) * W + Math.round(x) + dx]) return 1; return 0; };
    const found = [];
    for (let y = 14; y < H - 14; y++) for (let x = 14; x < W - 14; x++) {
      // The disc: dark and tinted most of the way round, at its edge and not far beyond it.
      let rim = 0, outside = 0;
      for (const [c, s] of ANGLES) {
        if (shade[Math.round(y + s * 9) * W + Math.round(x + c * 9)]) rim++;
        if (shade[Math.round(y + s * 14) * W + Math.round(x + c * 14)]) outside++;
      }
      if (rim < 24 || outside > 16 || !onMap(model, fit, x, y)) continue;
      // A dark marker all through: a portrait has skin, hair and highlights in it.
      let area = 0, alien = 0, dim = 0;
      for (let dy = -8; dy <= 8; dy++) for (let dx = -8; dx <= 8; dx++) {
        if (dx * dx + dy * dy > 64) continue;
        const k = (y + dy) * W + x + dx; area++; if (!shade[k]) alien++; if (L[k] < 92) dim++;
      }
      if (alien > area * 0.22 || dim < area * 0.5) continue;
      // Two dots, one each side of the middle, with darker disc beside them.
      let best = null;
      for (let k = 0; k < 16; k++) {
        const [c, s] = ANGLES[k];
        let a = 0, b = 0;
        for (const d of [3.5, 4.5, 5.5]) { a += near(x + c * d, y + s * d); b += near(x - c * d, y - s * d); }
        if (a < 2 || b < 2) continue;
        let side = 0, ends = 0;
        for (const d of [-7, -6, 6, 7]) side += L[Math.round(y + c * d) * W + Math.round(x - s * d)] / 4;
        for (const d of [-5, -4, 4, 5]) ends += L[Math.round(y + s * d) * W + Math.round(x + c * d)] / 4;
        if (ends - side < 18) continue;
        // Two separate dots: much narrower between them than across either one.
        const width = d => { let n = 0; for (let e = -6; e <= 6; e++) n += dot[Math.round(y + s * d + c * e) * W + Math.round(x + c * d - s * e)]; return n; };
        const waist = Math.min(width(-1), width(0), width(1));
        if (waist + 2 > Math.min(Math.max(width(3.5), width(4.5), width(5.5)), Math.max(width(-3.5), width(-4.5), width(-5.5)))) continue;
        const score = ends - side + rim;
        if (!best || score > best.score) best = { x, y, team: t, angle: k * Math.PI / 16, score };
      }
      if (best) found.push(best);
    }
    found.sort((a, b) => b.score - a.score);
    for (const p of found) if (!out.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 16)) out.push(p);
  }
  return out;
}

// A trip does not move. It can sit all round, or vanish while someone is in it.
export function trackTrips(frames, maxGap = 12) {
  const tracks = [];
  for (const f of frames) for (const m of f.trips || []) {
    const hit = tracks.find(k => k.team === m.team && f.t - k.t1 <= maxGap && Math.hypot(k.x - m.x, k.y - m.y) < 6);
    if (hit) { hit.t1 = f.t; hit.seen++; } else tracks.push({ x: m.x, y: m.y, team: m.team, angle: m.angle, t0: f.t, t1: f.t, seen: 1 });
  }
  return tracks.filter(k => k.seen >= 5 && k.t1 - k.t0 >= 10);
}

// --- ability icons ----------------------------------------------------------------------
// Devices and deployables show as a small dark disc with a light symbol on it. Which ability
// it is comes from the symbol: the crop is kept so the same symbol can be grouped and named.
export const PATCH = 20;
export function findIcons(px, model, fit) {
  const L = new Float32Array(W * H), yellow = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    L[i] = lum(r, g, b); yellow[i] = r > 150 && g > 140 && b < 90 ? 1 : 0;
  }
  const disc = [];
  for (let dy = -7; dy <= 7; dy++) for (let dx = -7; dx <= 7; dx++) if (dx * dx + dy * dy <= 49) disc.push(dy * W + dx);
  const found = [];
  for (let y = 16; y < H - 16; y++) for (let x = 16; x < W - 16; x++) {
    const k = y * W + x;
    let rim = 0;
    for (const [c, s] of ANGLES) if (L[Math.round(y + s * 9) * W + Math.round(x + c * 9)] < 80) rim++;
    if (rim < 23 || !onMap(model, fit, x, y)) continue;
    // Not a hole in the map with its outline round it: the map picture has floor here.
    let ground = 0;
    for (const [c, s] of ANGLES) for (const r of [4, 8]) ground += onMap(model, fit, x + c * r, y + s * r) ? 1 : 0;
    if (ground < 45) continue;
    let dark = 0, light = 0, gold = 0, lx = 0, ly = 0;
    for (const d of disc) {
      const v = L[k + d];
      if (v < 75) dark++; else if (v > 125) { light++; lx += d - Math.round(d / W) * W; ly += Math.round(d / W); }
      gold += yellow[k + d];
    }
    if (dark < disc.length * 0.45 || light < disc.length * 0.055 || light > disc.length * 0.45 || gold > 5) continue;
    let outside = 0;
    for (const [c, s] of ANGLES) if (L[Math.round(y + s * 14) * W + Math.round(x + c * 14)] < 80) outside++;
    if (outside > 16) continue;
    found.push({ x, y, score: rim + dark / 8 - Math.hypot(lx / light, ly / light) * 3 });
  }
  found.sort((a, b) => b.score - a.score);
  const out = [];
  for (const p of found) if (!out.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 15)) out.push(p);
  for (const p of out) p.patch = patchAt(px, fit, p.x, p.y);
  return out;
}

// The symbol is drawn upright on screen: turn the straightened crop back the same way.
function patchAt(px, fit, x, y) {
  const patch = new Uint8Array(PATCH * PATCH * 3);
  for (let j = 0; j < PATCH; j++) for (let i = 0; i < PATCH; i++) {
    let u = i - PATCH / 2, v = j - PATCH / 2;
    for (let q = 0; q < (fit.rot || 0); q++) [u, v] = [v, -u - 1];
    const at = ((y + v) * W + x + u) * 4;
    patch.set([px[at], px[at + 1], px[at + 2]], (j * PATCH + i) * 3);
  }
  return patch;
}

// How alike two crops are, -1..1, allowing them to sit a pixel apart.
export function alike(a, b) {
  let best = -1;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
    for (let y = 4; y < PATCH - 4; y++) for (let x = 4; x < PATCH - 4; x++) {
      const i = (y * PATCH + x) * 3, j = ((y + dy) * PATCH + x + dx) * 3;
      const u = a[i] + a[i + 1] + a[i + 2], v = b[j] + b[j + 1] + b[j + 2];
      n++; sa += u; sb += v; aa += u * u; bb += v * v; ab += u * v;
    }
    const d = Math.sqrt((aa - sa * sa / n) * (bb - sb * sb / n));
    if (d > 0) best = Math.max(best, (ab - sa * sb / n) / d);
  }
  return best;
}

// --- short team-coloured lines: a wide trapwire, a short wall ------------------------------
// A wire is so thin that a compressed video washes it out more than it does a wall.
const wireTeam = [(r, g, b) => g > 122 && g - r > 25 && b - r > 15 && g >= b, wallTeam[1]];
export function findWires(px, model, fit, players = []) {
  const out = [];
  for (let t = 0; t < 2; t++) {
    const m = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) if (wireTeam[t](px[i * 4], px[i * 4 + 1], px[i * 4 + 2])) m[i] = 1;
    for (const { cells, size } of blobs(m)) {
      if (size < 16 || size >= 45 || cells.length < 22 || cells.length / size > 5.5) continue;
      const pts = cells.map(p => [p % W, (p / W) | 0]);
      const l = lineFit(pts);
      if (l.off > 1.7 || !onMap(model, fit, l.cx, l.cy) || players.some(p => Math.hypot(p.x - l.cx, p.y - l.cy) < 13)) continue;
      out.push({ team: t, x: l.cx, y: l.cy, angle: l.angle, len: size });
    }
  }
  return out;
}

// --- who is standing in a spawn (used to tell rounds and sides apart) ---------------------
// Only pixels on the map count: round the minimap is the game view, and a red-brown wall there is not a team.
export function teamMass(px, x, y, model, fit, r = 46) {
  const n = [0, 0];
  for (let v = Math.max(0, y - r | 0); v < Math.min(H, y + r); v++) for (let u = Math.max(0, x - r | 0); u < Math.min(W, x + r); u++) {
    if (Math.hypot(u - x, v - y) > r || !onMap(model, fit, u, v)) continue;
    const i = (v * W + u) * 4;
    for (let t = 0; t < 2; t++) if (ringTeam[t](px[i], px[i + 1], px[i + 2])) n[t]++;
  }
  return n;
}

// --- spike ------------------------------------------------------------------------------
export function findSpike(px, model, fit) {
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (px[i] > 165 && px[i + 1] > 165 && px[i + 2] < 90 && onMap(model, fit, x, y)) { sx += x; sy += y; n++; }
  }
  return n >= 14 && n < 220 ? { x: sx / n, y: sy / n } : null;
}

export function readFrame(px, model, fit) {
  const players = findPlayers(px, model, fit);
  // A device says whose it is, so it wins over the plain icon read, and its symbol is not a Cypher trip.
  const devices = findDevices(px, model, fit), clear = o => !devices.some(d => Math.hypot(d.x - o.x, d.y - o.y) < 11);
  return { players, walls: findWalls(px, model, fit, players), smokes: findSmokes(px, model, fit), trips: findTrips(px, model, fit).filter(clear), icons: [...devices, ...findIcons(px, model, fit).filter(clear)], wires: findWires(px, model, fit, players).filter(clear), spike: findSpike(px, model, fit) };
}

// --- over time --------------------------------------------------------------------------
const share = (a, b) => a.filter(([x, y]) => b.some(([u, v]) => Math.abs(x - u) < 6 && Math.abs(y - v) < 6)).length / a.length;

// Joins the walls seen frame after frame into one wall each, then says what each looked like.
export function trackWalls(frames, maxGap = 14) {
  const tracks = [];
  for (const f of frames) for (const w of f.walls) {
    const hit = tracks.find(k => k.team === w.team && f.t - k.t1 <= maxGap && (share(w.pts, k.pts) > 0.5 || share(k.pts, w.pts) > 0.5));
    if (hit) {
      hit.t1 = f.t; hit.seen++;
      if (w.pts.length > hit.pts.length) hit.pts = w.pts;
    } else tracks.push({ team: w.team, t0: f.t, t1: f.t, seen: 1, pts: w.pts });
  }
  return tracks.filter(k => k.seen >= 2 && k.t1 - k.t0 >= 3).map(k => {
    const fit = lineFit(k.pts);
    // Only Harbor's wall bends. A straight one could be his or Viper's.
    return { ...k, curved: fit.off > 3.5 };
  });
}

// Harbor's wave: a short straight line that keeps sliding sideways.
export function trackWaves(frames, maxGap = 1.6) {
  const live = [], done = [];
  for (const f of frames) for (const w of f.walls) {
    const l = lineFit(w.pts);
    if (l.off > 3 || l.len < 28 || l.len > 90) continue;
    const hit = live.find(k => {
      const p = k.steps[k.steps.length - 1];
      if (k.team !== w.team || f.t <= p.t || f.t - p.t > maxGap) return false;
      let turn = Math.abs(p.angle - l.angle); turn = Math.min(turn, Math.PI - turn);
      const dx = l.cx - p.cx, dy = l.cy - p.cy, side = -Math.sin(l.angle) * dx + Math.cos(l.angle) * dy, along = Math.cos(l.angle) * dx + Math.sin(l.angle) * dy;
      return turn < 0.2 && Math.abs(along) < 14 && Math.abs(side) > 2 && Math.abs(side) < 34;
    });
    const step = { t: f.t, ...l, pts: w.pts };
    if (hit) hit.steps.push(step); else live.push({ team: w.team, steps: [step] });
  }
  for (const k of live) {
    const a = k.steps[0], b = k.steps[k.steps.length - 1];
    if (k.steps.length >= 3 && Math.hypot(b.cx - a.cx, b.cy - a.cy) > 25) done.push({ team: k.team, t0: a.t, t1: b.t, steps: k.steps });
  }
  return done;
}
