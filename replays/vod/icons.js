// Two small networks, trained on the game's own art drawn the way the minimap shows it, over real
// minimap backgrounds: which ability an icon on the minimap is (or none at all), and which agent a
// player's portrait is. Plain arrays, so it runs anywhere without a library.
export const SIZE = 24;
export const NAMES = ["", "Astra Nova Pulse", "Astra Nebula", "Astra Gravity Well", "Breach Aftershock", "Breach Fault Line", "Breach Rolling Thunder", "Brimstone Stim Beacon", "Brimstone Incendiary", "Brimstone Orbital Strike", "Chamber Trademark", "Chamber Rendezvous", "Clove Meddle", "Cypher Trapwire", "Cypher Cyber Cage", "Cypher Spycam", "Deadlock GravNet", "Deadlock Sonic Sensor", "Deadlock Barrier Mesh", "Fade Prowler", "Fade Haunt", "Fade Seize", "Gekko Wingman", "Gekko Dizzy", "Gekko Mosh Pit", "Gekko Thrash", "Harbor Storm Surge", "Hush Displacement", "Hush Flow", "Iso Contingency", "KAY/O FRAG/ment", "KAY/O ZERO/point", "KAY/O NULL/cmd", "Killjoy Alarmbot", "Killjoy Turret", "Killjoy Nanoswarm", "Killjoy Lockdown", "Miks M-pulse", "Neon Relay Bolt", "Phoenix Hot Hands", "Phoenix Run it Back", "Raze Blast Pack", "Raze Paint Shells", "Raze Boom Bot", "Reyna Leer", "Sage Slow Orb", "Skye Trailblazer", "Skye Guiding Light", "Skye Seekers", "Sova Recon Bolt", "Sova Shock Bolt", "Sova Owl Drone", "Tejo Stealth Drone", "Tejo Special Delivery", "Tejo Guided Salvo", "Veto Interceptor", "Veto Chokehold", "Veto Crosscut", "Viper Snake Bite", "Viper Poison Cloud", "Vyse Arc Rose", "Vyse Razorvine", "Vyse Shear", "Waylay Refract", "Waylay Saturate", "Yoru Gatecrash", "Yoru Fakeout", "Astra Star", "Omen Dark Cover"];

export const AGENTS = ["", "Astra", "Breach", "Brimstone", "Chamber", "Clove", "Cypher", "Deadlock", "Fade", "Gekko", "Harbor", "Hush", "Iso", "Jett", "KAY/O", "Killjoy", "Miks", "Neon", "Omen", "Phoenix", "Raze", "Reyna", "Sage", "Skye", "Sova", "Tejo", "Veto", "Viper", "Vyse", "Waylay", "Yoru"];

const shapes = n => [[24, 3, 3, 3], [24], [48, 24, 3, 3], [48], [96, 48, 3, 3], [96], [128, 864], [128], [n, 128], [n]];
function weights(buffer, n) {
  const all = new Float32Array(buffer);
  let at = 0;
  const net = shapes(n).map(s => all.subarray(at, at += s.reduce((a, b) => a * b, 1)));
  if (at !== all.length) throw new Error("reader model is the wrong size");
  return net;
}
let icons = null, faces = null;
export const setModel = buffer => { icons = weights(buffer, NAMES.length); };
export const setFaces = buffer => { faces = weights(buffer, AGENTS.length); };
export const ready = () => !!icons;
export const facesReady = () => !!faces;

// 3x3 convolution (zero padded), ReLU, then 2x2 max pooling.
function layer(input, ci, n, weights, bias) {
  const co = bias.length, full = new Float32Array(co * n * n), half = n / 2, out = new Float32Array(co * half * half);
  for (let o = 0; o < co; o++) {
    const base = o * n * n;
    full.fill(bias[o], base, base + n * n);
    for (let i = 0; i < ci; i++) for (let ky = 0; ky < 3; ky++) for (let kx = 0; kx < 3; kx++) {
      const w = weights[((o * ci + i) * 3 + ky) * 3 + kx], dy = ky - 1, dx = kx - 1;
      for (let y = Math.max(0, -dy); y < Math.min(n, n - dy); y++) {
        const from = i * n * n + (y + dy) * n + dx, to = base + y * n;
        for (let x = Math.max(0, -dx); x < Math.min(n, n - dx); x++) full[to + x] += w * input[from + x];
      }
    }
    for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
      const k = base + y * 2 * n + x * 2;
      out[o * half * half + y * half + x] = Math.max(0, full[k], full[k + 1], full[k + n], full[k + n + 1]);
    }
  }
  return out;
}

function dense(input, weights, bias) {
  const out = new Float32Array(bias.length), n = input.length;
  for (let o = 0; o < bias.length; o++) { let s = bias[o]; for (let i = 0; i < n; i++) s += weights[o * n + i] * input[i]; out[o] = s; }
  return out;
}

// patch: SIZE x SIZE RGB bytes, upright. Returns a chance for every output of the network.
function run(net, patch) {
  const x = new Float32Array(3 * SIZE * SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) for (let c = 0; c < 3; c++) x[c * SIZE * SIZE + i] = (patch[i * 3 + c] / 255 - 0.45) * 4;
  let h = layer(x, 3, 24, net[0], net[1]);
  h = layer(h, 24, 12, net[2], net[3]);
  h = layer(h, 48, 6, net[4], net[5]);
  h = dense(h, net[6], net[7]).map(v => Math.max(0, v));
  const z = dense(h, net[8], net[9]);
  const top = Math.max(...z), e = z.map(v => Math.exp(v - top)), sum = e.reduce((a, b) => a + b, 0);
  return e.map(v => v / sum);
}
// A chance for every entry of NAMES ([0] is "none"), and of AGENTS for a player's portrait.
export const classify = patch => run(icons, patch);
export const face = patch => run(faces, patch);
