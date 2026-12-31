// Team comps, five a side. A VCT broadcast lists both teams down the sides of the screen, so
// the portraits there are compared with the game's own. Positions are for a 1920x1080 frame.
const NAMES = ["Astra", "Breach", "Brimstone", "Chamber", "Chamber", "Clove", "Cypher", "Deadlock", "Fade", "Gekko", "Harbor", "Hush", "Iso", "Jett", "KAY/O", "Killjoy", "Miks", "Neon", "Omen", "Phoenix", "Raze", "Reyna", "Sage", "Skye", "Sova", "Tejo", "Veto", "Viper", "Vyse", "Waylay", "Yoru"];
const S = 62, TOP = 17, H = 35, LEFT = 19, RIGHT = 1839, FIRST = 536, STEP = 106;
export const STRIPS = [{ x: 0, y: 520, w: 100, h: 520 }, { x: 1820, y: 520, w: 100, h: 520 }];

let templates = null;
export function setHud(buffer) {
  const all = new Uint8Array(buffer);
  // The right-hand list is drawn mirrored.
  templates = [false, true].map(flip => NAMES.map((name, n) => {
    const at = [], val = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < S; x++) {
      const i = n * 2 * S * H + y * S + (flip ? S - 1 - x : x);
      if (all[i + S * H]) { at.push(y * S + x); val.push(all[i]); }
    }
    const mean = val.reduce((a, b) => a + b, 0) / val.length, norm = Math.hypot(...val.map(v => v - mean));
    return { name, at: Int32Array.from(at), val: Float32Array.from(val, v => (v - mean) / norm) };
  }));
}

function bestAt(gray, width, x0, y0, list) {
  const scores = {};
  for (const dy of [-3, -1, 1, 3]) for (const dx of [-2, 0, 2]) {
    const base = (y0 + dy + TOP) * width + x0 + dx;
    for (const t of list) {
      let sum = 0, sq = 0, dot = 0;
      for (let k = 0; k < t.at.length; k++) {
        const i = t.at[k], v = gray[base + Math.floor(i / S) * width + (i % S)];
        sum += v; sq += v * v; dot += v * t.val[k];
      }
      // The template has zero mean, so the crop's own mean drops out of the product.
      const c = dot / Math.sqrt(Math.max(1, sq - sum * sum / t.at.length));
      if (!(scores[t.name] >= c)) scores[t.name] = c;
    }
  }
  const [a, b] = Object.entries(scores).sort((p, q) => q[1] - p[1]);
  return a[1] >= 0.65 && a[1] - b[1] >= 0.05 ? a[0] : null;
}

// strips: the RGBA pixels of the two STRIPS. Gives [[five names or null], [five]] left and right.
export function readHud(strips) {
  return strips.map((rgba, side) => {
    const { x, y, w } = STRIPS[side], gray = new Float32Array(rgba.length / 4);
    for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    return Array.from({ length: 5 }, (_, n) => bestAt(gray, w, (side ? RIGHT : LEFT) - x, FIRST + STEP * n - y, templates[side]));
  });
}

// The two score numbers at the top, as white-or-not pixels. They change once a round and at no
// other time, which tells rounds apart better than watching the spawns. Null when they're not there.
export const SCORES = [{ x: 795, y: 14, w: 64, h: 36 }, { x: 1060, y: 14, w: 64, h: 36 }];
export function scoreBits(boxes) {
  const bits = [];
  for (const rgba of boxes) {
    const n = rgba.length / 4;
    let white = 0;
    for (let i = 0; i < n; i++) {
      const on = Math.min(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]) > 175 ? 1 : 0;
      bits.push(on); white += on;
    }
    // A digit or two: not nothing, and not a bright scene where the scoreboard should be.
    if (white < n * 0.03 || white > n * 0.3) return null;
  }
  return bits;
}

// Many frames into two comps. A slot nobody could read stays null; nothing at all gives null.
export function hudComps(reads) {
  const teams = [new Map(), new Map()];
  const slots = Array.from({ length: 2 }, () => Array.from({ length: 5 }, () => new Map()));
  for (const r of reads) {
    const overlap = (side, team) => r[side].filter(a => a && teams[team].has(a)).length;
    const swap = overlap(0, 1) + overlap(1, 0) > overlap(0, 0) + overlap(1, 1);
    for (let t = 0; t < 2; t++) r[swap ? 1 - t : t].forEach((a, n) => {
      if (!a) return;
      slots[t][n].set(a, (slots[t][n].get(a) || 0) + 1);
      teams[t].set(a, 1);
    });
  }
  const need = Math.min(3, reads.length);
  const comps = slots.map(team => team.map(m => {
    const [top] = [...m].sort((a, b) => b[1] - a[1]), all = [...m.values()].reduce((a, b) => a + b, 0);
    return top && top[1] >= need && top[1] >= all * 0.6 ? top[0] : null;
  }));
  return comps.every(c => c.filter(Boolean).length >= 3) ? comps : null;
}
