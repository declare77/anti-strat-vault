// Finds a still minimap anywhere in the top left of a video frame (stream, own recording or
// broadcast), at any size and turned any quarter, and straightens it for parse.js to read.
// Pure functions on RGBA pixels. "Region" = the top left 720 x 600 of the frame as it would be
// at 1920 x 1080.
import { W, H, MAPS } from "./parse.js?v=20261229o";
export const RW = 720, RH = 600;
export const CANON = { s: 0.405, ox: 21, oy: 11 };

// Quarter turns of a point on the 1024 map picture.
const turn = [(x, y) => [x, y], (x, y) => [1023 - y, x], (x, y) => [1023 - x, 1023 - y], (x, y) => [y, 1023 - x]];

// The outline is a thin line that is lighter than the floor beside it. It is not always white:
// in game the map lets the world show through, so it is judged against its neighbours.
function features(px) {
  const L = new Float32Array(RW * RH), grey = new Uint8Array(RW * RH), edge = new Uint8Array(RW * RH), floor = new Uint8Array(RW * RH);
  for (let i = 0; i < RW * RH; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    L[i] = (r + g + b) / 3;
    grey[i] = Math.max(r, g, b) - Math.min(r, g, b) < 42 ? 1 : 0;
    floor[i] = grey[i] && L[i] > 85 && L[i] < 190 ? 1 : 0;
  }
  for (let y = 3; y < RH - 3; y++) for (let x = 3; x < RW - 3; x++) {
    const k = y * RW + x, v = L[k];
    if (v < 135 || !grey[k]) continue;
    for (const s of [1, RW]) {
      const a = L[k - 3 * s], b = L[k + 3 * s];
      if (v - Math.max(a, b) > 8 && v - Math.min(a, b) > 28) { edge[k] = 1; break; }
    }
  }
  return { edge, floor };
}

const near = (m, r) => {
  const out = new Uint8Array(RW * RH);
  for (let y = r; y < RH - r; y++) for (let x = r; x < RW - r; x++) if (m[y * RW + x]) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) out[(y + dy) * RW + x + dx] = 1;
  return out;
};

function points(model, rot) {
  const map = l => l.map(([x, y]) => turn[rot](x, y));
  return { floor: map(model.floor), edge: map(model.edge), rough: { floor: map(model.rough.floor), edge: map(model.rough.edge) } };
}

// Half the score for floor under the floor points, half for a line under the outline points.
function score(f, pts, s, ox, oy) {
  let a = 0, b = 0;
  for (const [x, y] of pts.floor) {
    const u = (x * s + ox + 0.5) | 0, v = (y * s + oy + 0.5) | 0;
    if (u >= 0 && v >= 0 && u < RW && v < RH) a += f.floor[v * RW + u];
  }
  for (const [x, y] of pts.edge) {
    const u = (x * s + ox + 0.5) | 0, v = (y * s + oy + 0.5) | 0;
    if (u >= 0 && v >= 0 && u < RW && v < RH) b += f.edge[v * RW + u];
  }
  return 0.35 * a / pts.floor.length + 0.65 * b / pts.edge.length;
}

function search(f, pts, c, ds, dn, step, d) {
  let best = { ...c, score: -1 };
  for (let i = -dn; i <= dn; i++) {
    const s = c.s + i * ds;
    // Changing the size about the map's middle keeps the middle where it was.
    const mx = c.ox + (c.s - s) * 512, my = c.oy + (c.s - s) * 512;
    for (let ox = mx - d; ox <= mx + d; ox += step) for (let oy = my - d; oy <= my + d; oy += step) {
      const v = score(f, pts, s, ox, oy);
      if (v > best.score) best = { s, ox, oy, score: v };
    }
  }
  return best;
}

// models: { name: mapModel(...) }. only: { name, rots } to narrow the search. progress(done, of).
// Returns { name, rot, s, ox, oy, score } in region pixels, or null.
export async function findMinimap(px, models, only = {}, progress) {
  const f = features(px);
  const wide = { edge: near(f.edge, 4), floor: f.floor }, tight = { edge: near(f.edge, 2), floor: f.floor }, exact = { edge: near(f.edge, 1), floor: f.floor };
  const names = only.name ? [only.name] : MAPS, rots = only.rots || [0, 1, 2, 3];
  const top = [];
  let done = 0;
  for (const name of names) {
    for (const rot of rots) {
      const pts = points(models[name], rot);
      const found = [];
      // The middle of the map sits somewhere in the top left of the screen.
      for (let s = 0.22; s <= 0.62; s *= 1.035) for (let cx = 110; cx <= 450; cx += 6) for (let cy = 100; cy <= 400; cy += 6) {
        const ox = cx - 512 * s, oy = cy - 512 * s;
        const quick = score(wide, pts.rough, s, ox, oy);
        if (quick > 0.45 && (found.length < 6 || quick > found[5].score)) { found.push({ s, ox, oy, score: quick }); found.sort((a, b) => b.score - a.score); found.length = Math.min(found.length, 6); }
      }
      for (const c of found) top.push({ name, rot, pts, ...search(tight, pts, c, c.s * 0.009, 2, 2, 6) });
    }
    progress?.(++done, names.length);
    await new Promise(r => setTimeout(r, 0));
  }
  top.sort((a, b) => b.score - a.score);
  let best = null;
  for (const c of top.slice(0, 8)) {
    const fine = search(exact, c.pts, c, c.s * 0.0025, 3, 1, 3);
    if (!best || fine.score > best.score) best = { name: c.name, rot: c.rot, ...fine };
  }
  return best && best.score >= 0.5 ? best : null;
}

// Is the minimap still there, the same way up? (Menus, flashes and side swaps say no.)
export function checkFit(px, models, fit) {
  const f = features(px);
  return score({ edge: near(f.edge, 1), floor: f.floor }, points(models[fit.name], fit.rot), fit.s, fit.ox, fit.oy);
}

// The minimap redrawn north up at the size parse.js expects (W x H).
export function straighten(px, fit) {
  const out = new Uint8ClampedArray(W * H * 4);
  for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
    const [x, y] = turn[fit.rot]((u - CANON.ox) / CANON.s, (v - CANON.oy) / CANON.s);
    const sx = Math.max(0, Math.min(RW - 1.001, x * fit.s + fit.ox)), sy = Math.max(0, Math.min(RH - 1.001, y * fit.s + fit.oy));
    const x0 = sx | 0, y0 = sy | 0, ax = sx - x0, ay = sy - y0, k = (y0 * RW + x0) * 4, o = (v * W + u) * 4;
    for (let c = 0; c < 3; c++) out[o + c] = (px[k + c] * (1 - ax) + px[k + 4 + c] * ax) * (1 - ay) + (px[k + RW * 4 + c] * (1 - ax) + px[k + RW * 4 + 4 + c] * ax) * ay;
    out[o + 3] = 255;
  }
  return out;
}
