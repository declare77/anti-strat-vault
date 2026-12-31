import { stateAt, trail, isDead, cloveRevive, CLOVE_ULT_S, isClove, revivedSince, spikeAt, eventsIn, roleColor, placedAt, placedStyle, placedHealth, placedAbility, placedArt, placedPos, wallGroup, wallRuns, WALL_GAP, trapPair, cypherName, orbsOff } from "./replay.js?v=20261230e";
import { ARENA } from "./sample.js?v=20261230e";

export function makeRenderer(canvas) {
  const ctx = canvas.getContext("2d");
  let S = 800;
  const FULL = { x0: 0, y0: 0, w: 1, h: 1 };
  let shown = FULL; // the part of the minimap on screen (map fractions), see mapCrop
  // Ability icons drawn on the map, loaded once each.
  const imgs = new Map();
  const icon = (src, alt) => {
    if (!src) return null;
    let im = imgs.get(src);
    if (!im) {
      im = new Image(); im.crossOrigin = "anonymous";
      // If this copy fails (no copy in the Vault yet, or the browser hands this CORS request a cached
      // plain copy, seen with Chamber's icons), try the other copy, then a fresh address once.
      const tries = [alt, (alt || src) + ((alt || src).includes("?") ? "&" : "?") + "map=1"].filter(Boolean);
      im.onerror = () => { const next = tries.shift(); if (next) im.src = next; };
      im.src = src; imgs.set(src, im);
    }
    return im.complete && im.naturalWidth ? im : null;
  };
  const sq = x => String(x || "").toLowerCase().replace(/[^a-z]/g, "");

  // ---- Viper's Pit ----------------------------------------------------------------------
  // The replay gives only where the cloud was cast, not its shape. So the cloud is grown from
  // that point over the floor the minimap shows, up to the Pit's radius measured along the
  // floor: it stops at walls and the map's edge and wraps round corners, but it can't tell
  // floors apart where the map stacks them. Radius: 9 m, the official Valorant wiki's figure
  // (marked there as an estimate). It grows over its first 6 s (1 s cast, 5 s spreading).
  // Astra's stars before she turns them into something: her star (a four-point sparkle with a
  // ring, as on her ability icons), in the team's colour with her gold at the centre.
  // (the replay calls them Rift_X_Markers)
  const isAstraStar = p => /^rift$/i.test(p.code || "") && /markers?|star/i.test(p.cls) && !/smoke|nebula|pulse|gravity|well|divide|wall|blackhole|flash/i.test(p.cls);
  const stars = new Map();
  function starImg(col) {
    if (stars.has(col)) return stars.get(col);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="27" fill="#16121fcc" stroke="${col}" stroke-width="3.5"/><path d="M32 6 C34 24 40 30 58 32 C40 34 34 40 32 58 C30 40 24 34 6 32 C24 30 30 24 32 6Z" fill="#f4d58d" stroke="#fff6dc" stroke-width="1.2"/><circle cx="32" cy="32" r="4" fill="#fffbe9"/></svg>`;
    const im = new Image(); im.src = "data:image/svg+xml," + encodeURIComponent(svg);
    stars.set(col, im); return im;
  }
  const PIT_R = 900, PIT_GROW = 6, MW = 512;
  const masks = new Map(); // map name -> walkable floor at MW x MW, null while loading, false if missing
  function floorMask(name) {
    const k = sq(name); if (!k) return false;
    if (masks.has(k)) return masks.get(k);
    masks.set(k, null);
    const im = new Image();
    im.onload = () => {
      const c = document.createElement("canvas"); c.width = c.height = MW;
      const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(im, 0, 0, MW, MW);
      const d = g.getImageData(0, 0, MW, MW).data, walk = new Uint8Array(MW * MW);
      for (let i = 0; i < MW * MW; i++) walk[i] = d[i * 4 + 3] > 128 && d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2] > 150 ? 1 : 0;
      masks.set(k, walk);
    };
    im.onerror = () => masks.set(k, false);
    // The Vault's own copy of the minimap (same picture as the one drawn, same origin, so it can be read).
    im.src = new URL(`../../minimap-${k}.png`, import.meta.url).href;
    return null;
  }
  // Distance along the floor from the cast point to every pixel within reach (8-way steps).
  function pitField(walk, u, v, rPx) {
    let cx = Math.round(u * MW), cy = Math.round(v * MW);
    const inside = (x, y) => x >= 0 && y >= 0 && x < MW && y < MW;
    if (!inside(cx, cy)) return null;
    if (!walk[cy * MW + cx]) { // cast against a wall line: start from the nearest floor pixel
      let best = null;
      for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
        const x = cx + dx, y = cy + dy;
        if (inside(x, y) && walk[y * MW + x] && (!best || dx * dx + dy * dy < best[2])) best = [x, y, dx * dx + dy * dy];
      }
      if (!best) return null; [cx, cy] = best;
    }
    const R = Math.ceil(rPx) + 1, x0 = Math.max(0, cx - R), y0 = Math.max(0, cy - R);
    const bw = Math.min(MW, cx + R + 1) - x0, bh = Math.min(MW, cy + R + 1) - y0;
    const dist = new Float32Array(bw * bh).fill(Infinity);
    const heap = []; // [d, i] binary min-heap
    const push = (d, i) => { heap.push([d, i]); let n = heap.length - 1; while (n) { const m = (n - 1) >> 1; if (heap[m][0] <= d) break; [heap[m], heap[n]] = [heap[n], heap[m]]; n = m; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let n = 0;
      for (;;) { const l = 2 * n + 1, r = l + 1; let m = n; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === n) break; [heap[m], heap[n]] = [heap[n], heap[m]]; n = m; } } return top; };
    const s0 = (cy - y0) * bw + (cx - x0); dist[s0] = 0; push(0, s0);
    const steps = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    while (heap.length) {
      const [d, i] = pop(); if (d > dist[i]) continue;
      const bx = i % bw, by = (i / bw) | 0;
      for (const [dx, dy, c] of steps) {
        const nx = bx + dx, ny = by + dy; if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
        const j = ny * bw + nx, nd = d + c; if (nd > rPx || nd >= dist[j] || !walk[(ny + y0) * MW + nx + x0]) continue;
        dist[j] = nd; push(nd, j);
      }
    }
    return { dist, x0, y0, bw, bh, cnv: document.createElement("canvas") };
  }
  // Draws the Pit; returns false when it can't be shaped (no minimap copy yet), to fall back to a soft disc.
  function drawPit(p, mapName, u, v, rPx, cur) {
    const walk = floorMask(mapName); if (!walk) return false;
    if (!p._pit || p._pit.r !== rPx) { p._pit = pitField(walk, u, v, rPx); if (p._pit) p._pit.r = rPx; }
    const f = p._pit; if (!f) return false;
    const { dist, bw, bh, cnv } = f;
    if (cnv.width !== bw) { cnv.width = bw; cnv.height = bh; }
    const g = cnv.getContext("2d"), img = g.createImageData(bw, bh), o = img.data;
    for (let i = 0; i < dist.length; i++) {
      const d = dist[i]; if (!(d <= cur)) continue;
      const edge = Math.max(0, 1 - (cur - d) / 3); // a brighter rim where it's still spreading or meets nothing
      const n = ((i * 2654435761) >>> 0) % 997 / 997; // a little grain, so it reads as gas
      o[i * 4] = 60 + edge * 40; o[i * 4 + 1] = 205 + edge * 30; o[i * 4 + 2] = 95; o[i * 4 + 3] = (0.46 + 0.22 * edge + 0.06 * n) * 255;
    }
    g.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(cnv, f.x0 / MW * S, f.y0 / MW * S, bw / MW * S, bh / MW * S);
    return true;
  }

  // ---- Vision cones ----------------------------------------------------------------------
  // Like the in-game map, a cone stops where the agent can't see: rays go out across the
  // minimap's floor and each one ends at the first wall (or map edge) it meets. Uses the same
  // floor mask as Viper's Pit, so it can't tell floors apart where the map stacks them.
  // Smokes and Viper's wall block it too. Returns false (plain wedge) until the minimap copy has loaded.
  const CONE_L = 0.11, CONE_HALF = 0.5, CONE_RAYS = 56;
  function traceCone(mapName, x, y, ang, sight) {
    const walk = floorMask(mapName); if (!walk) return false;
    const k = MW / S, u0 = x * k, v0 = y * k, L = CONE_L * MW, step = 0.5;
    // Smokes and wall lines near enough to matter. Sight ends where a ray goes into a smoke,
    // or, for an agent standing inside one, where it comes out (they see only the smoke).
    const reach = CONE_L * S;
    const circles = (sight?.circles || []).filter(([cx, cy, r]) => Math.hypot(cx - x, cy - y) < reach + r);
    const walls = (sight?.walls || []).filter(([ax, ay, bx, by]) => Math.min(Math.hypot(ax - x, ay - y), Math.hypot(bx - x, by - y)) < reach + Math.hypot(bx - ax, by - ay));
    const inSmoke = (cx, cy) => circles.map(([a, b, r]) => (cx - a) ** 2 + (cy - b) ** 2 < r * r);
    const start = inSmoke(x, y);
    const nearWall = (cx, cy) => walls.some(([ax, ay, bx, by, w]) => {
      const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((cx - ax) * dx + (cy - ay) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(cx - ax - dx * t, cy - ay - dy * t) < w;
    });
    const startWall = walls.length ? nearWall(x, y) : false;
    const blocked = (u, v) => {
      if (!circles.length && !walls.length) return false;
      const cx = u / k, cy = v / k;
      if (circles.length) { const now = inSmoke(cx, cy); for (let i = 0; i < now.length; i++) if (now[i] !== start[i]) return true; }
      return !startWall && walls.length > 0 && nearWall(cx, cy);
    };
    const free = (u, v) => { const i = u | 0, j = v | 0; return i >= 0 && j >= 0 && i < MW && j < MW && walk[j * MW + i] && !blocked(u, v); };
    ctx.moveTo(x, y);
    for (let r = 0; r <= CONE_RAYS; r++) {
      const a = ang - CONE_HALF + (2 * CONE_HALF * r) / CONE_RAYS, dx = Math.cos(a), dy = Math.sin(a);
      let d = 0, started = false;
      // Standing right against a wall line puts the agent on a "wall" pixel: walk out of it first.
      for (; d < L; d += step) {
        const ok = free(u0 + dx * d, v0 + dy * d);
        if (ok) started = true; else if (started || d > 4) break;
      }
      d = Math.min(d, L);
      ctx.lineTo(x + dx * d / k, y + dy * d / k);
    }
    ctx.closePath();
    return true;
  }

  // The canvas takes the largest rectangle with the shown part's shape that fits its panel.
  // S stays the size of the whole minimap in canvas pixels, so every size given as a fraction
  // of S (agents, icons, lines) scales with the map.
  function resize() {
    const box = canvas.parentElement.getBoundingClientRect(), a = shown.w / shown.h;
    let cw = box.width, ch = cw / a;
    if (ch > box.height) { ch = box.height; cw = ch * a; }
    cw = Math.max(200, Math.floor(cw)); ch = Math.max(200, Math.floor(ch));
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = cw + "px"; canvas.style.height = ch + "px";
    canvas.width = Math.floor(cw * dpr); canvas.height = Math.floor(ch * dpr);
    S = canvas.width / shown.w;
  }

  // A copy of an image filled with one colour, kept per colour.
  const tints = new Map();
  function tinted(img, color) {
    const key = img.src + color;
    if (!tints.has(key)) {
      const c = document.createElement("canvas"); c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
      const g = c.getContext("2d"); g.drawImage(img, 0, 0); g.globalCompositeOperation = "source-in";
      g.fillStyle = color; g.fillRect(0, 0, c.width, c.height); tints.set(key, c);
    }
    return tints.get(key);
  }
  function drawGrid() {
    ctx.fillStyle = "#151c23"; ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = "#1f2831"; ctx.lineWidth = 1;
    for (let i = 1; i < 20; i++) { const p = i / 20 * S;
      ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, S); ctx.moveTo(0, p); ctx.lineTo(S, p); ctx.stroke(); }
  }
  function drawArena() {
    drawGrid();
    ctx.fillStyle = "#2b3640";
    for (const [x, y, w, h] of ARENA.walls) ctx.fillRect(x * S, y * S, w * S, h * S);
    for (const k of ["A", "B"]) { const [x, y] = ARENA.sites[k];
      ctx.fillStyle = "#ffd23f14"; ctx.beginPath(); ctx.arc(x * S, y * S, 0.09 * S, 0, 7); ctx.fill(); }
    ctx.fillStyle = "#56616c"; ctx.font = `700 ${0.022 * S}px system-ui`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const [t, x, y] of ARENA.labels) ctx.fillText(t, x * S, y * S);
  }

  function drawScene(replay, view, time, opts) {
    const P = view.toUV || ((x, y) => [x, y]);
    const px = (x, y) => { const [u, v] = P(x, y); return [u * S, v * S]; };
    const round = view.round;
    const COL = { A: roleColor(round, "A"), B: roleColor(round, "B") }; // attack red, defense blue this round

    if (view.image) { ctx.fillStyle = "#0f1419"; ctx.fillRect(0, 0, S, S); ctx.drawImage(view.image, 0, 0, S, S); }
    else if (replay.source === "sample") drawArena();
    else drawGrid(); // real map whose minimap image didn't load

    // What blocks sight for the vision cones (canvas pixels): smoke circles and Viper's wall lines.
    const sight = { circles: [], walls: [] };
    // Utility
    for (const u of replay.utility) {
      if (time < u.t0 || time > u.t1) continue;
      const [x, y] = px(u.x, u.y), r = (u.r || 0.03) * S;
      if (u.kind === "smoke") {
        sight.circles.push([x, y, r]);
        ctx.fillStyle = "#c9d2dccc"; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
        ctx.strokeStyle = COL[u.team]; ctx.lineWidth = 0.004 * S; ctx.stroke();
      } else if (u.kind === "molly") {
        ctx.fillStyle = "#ff8a3d88"; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
      } else if (u.kind === "wall" && u.x2 != null) {
        const [x2, y2] = px(u.x2, u.y2);
        ctx.strokeStyle = COL[u.team] + "cc"; ctx.lineWidth = 0.008 * S; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke();
      } else {
        ctx.strokeStyle = "#fff8"; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
      }
    }

    // Placed abilities: smokes, fire, traps, darts and the rest, with their icon, their
    // area and their real lifetime; a health bar when the replay reports damage to them.
    // The sample arena is in map fractions; game sizes are scaled to it (about 80 m across).
    const G = replay.source === "sample" ? 1 / 8000 : 1;
    const unit = (x, y, r) => { const [a, b] = px(x, y), [c, d] = px(x + r * G, y); return Math.hypot(c - a, d - b); };
    // Viper's orb while it's switched off: a hollow green ring the size of its cloud.
    for (const o of orbsOff(replay, round, time)) {
      const [x, y] = px(o.x, o.y), r = Math.max(unit(o.x, o.y, 450), 0.008 * S);
      ctx.strokeStyle = "#4fe885cc"; ctx.lineWidth = 0.003 * S; ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
    }
    const onMap = placedAt(replay, round, time);
    for (const pass of [0, 1]) for (const p of onMap) {
      const ab = placedAbility(replay, p), pit = ab.ult && (ab.agent === "Viper" || /pandemic/i.test(p.code || ""));
      const st = pit ? { kind: "icon", r: 0 } : placedStyle(p), art = pit ? null : placedArt(replay, p), pos = placedPos(p, time);
      const [x, y] = px(pos.x, pos.y), col = ab.team ? COL[ab.team] : "#ffffff", age = time - p.t0;
      if (isAstraStar(p)) { // a star waiting to be used: Astra's star, not a dot
        if (pass === 1) { const r = 0.011 * S; ctx.save(); ctx.shadowColor = "rgba(0,0,0,0.8)"; ctx.shadowBlur = 0.004 * S;
          // The replay doesn't always say whose star it is: then it's the Astra's (one per team at most).
          const astra = !ab.team && replay.players.filter(q => /^(rift|astra)$/i.test(q.agent));
          const c = ab.team ? col : astra && astra.length === 1 ? COL[astra[0].team] : col;
          ctx.drawImage(starImg(c), x - r, y - r, r * 2, r * 2); ctx.restore(); }
        continue;
      }
      if (pass === 0 && st.kind === "smoke") {
        // Blocks sight once it has formed (Cyber Cage grows in; most smokes are up as they land).
        const k = st.grow ? Math.min(1, Math.max(0, age / st.grow)) : 1;
        if (k > 0.5) sight.circles.push([x, y, unit(p.x, p.y, st.r) * (st.grow ? 0.6 + 0.4 * k : 1)]);
      }
      if (st.kind === "none") continue;
      if (st.kind === "wave") { // one piece of Harbor's ult, across the way it is being pushed
        if (pass !== 0) continue;
        const a = (pos.yaw + 90) * Math.PI / 180, h = st.r * G, dx = Math.cos(a) * h, dy = Math.sin(a) * h;
        const ends = [...px(pos.x - dx, pos.y - dy), ...px(pos.x + dx, pos.y + dy)];
        ctx.lineCap = "round";
        for (const [w, c] of [[Math.max(unit(p.x, p.y, 220), 0.016 * S), "#2fa8ff55"], [Math.max(unit(p.x, p.y, 80), 0.007 * S), "#6fcbffee"]]) {
          ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(ends[0], ends[1]); ctx.lineTo(ends[2], ends[3]); ctx.stroke();
        }
        continue;
      }
      if (pass === 0 && pos.moving) {
        // Moving pawns (drones, Wingman, Prowler): the last 3 s of their path as a faint trail.
        ctx.strokeStyle = col + "66"; ctx.lineWidth = 0.003 * S; ctx.setLineDash([0.004 * S, 0.004 * S]); ctx.beginPath();
        let first = true;
        for (const q of p.path) {
          if (q[0] < time - 3) continue; if (q[0] > time) break;
          const [a, b] = px(q[1], q[2]); first ? ctx.moveTo(a, b) : ctx.lineTo(a, b); first = false;
        }
        if (!first) { ctx.lineTo(x, y); ctx.stroke(); }
        ctx.setLineDash([]);
        continue;
      }
      if (pit && pass === 0) {
        const [u, v] = [x / S, y / S], rr = unit(p.x, p.y, PIT_R), k = Math.min(1, Math.max(0, age / PIT_GROW));
        const cur = rr * (0.15 + 0.85 * (1 - (1 - k) * (1 - k)));
        if (replay.source === "sample" || !drawPit(p, replay.map?.name, u, v, rr / S * MW, cur / S * MW)) {
          const g = ctx.createRadialGradient(x, y, 0, x, y, cur);
          g.addColorStop(0, "#3ccf5e88"); g.addColorStop(0.8, "#3ccf5e70"); g.addColorStop(1, "#3ccf5e00");
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, cur, 0, 7); ctx.fill();
        }
        continue;
      }
      const pair = !pit && trapPair(replay, p);
      if (pair) { // Cypher's Trapwire: the wire between its two anchors, one icon in the middle
        const [x2, y2] = px(pair.mate.x, pair.mate.y);
        if (pass === 0) {
          if (pair.lead) { ctx.strokeStyle = col + "dd"; ctx.lineWidth = 0.0035 * S; ctx.lineCap = "round";
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke(); }
          ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, 0.0035 * S, 0, 7); ctx.fill(); // this anchor
          continue;
        }
        if (!pair.lead) continue;
        const ic = view.icons?.[ab.agent || "Cypher"], tw = ic?.abil?.trapwire, im = icon(tw?.src, tw?.alt), d = 0.0081 * S;
        const mx = (x + x2) / 2, my = (y + y2) / 2;
        ctx.fillStyle = "#0f1419d9"; ctx.strokeStyle = col; ctx.lineWidth = 0.0025 * S;
        ctx.beginPath(); ctx.arc(mx, my, d, 0, 7); ctx.fill(); ctx.stroke();
        if (im) ctx.drawImage(im, mx - d * 0.72, my - d * 0.72, d * 1.44, d * 1.44);
        continue;
      }
      const artImg = art && icon(art.src);
      if (pass === 0 && st.kind === "viperwall") {
        // Viper's Toxic Screen: a straight green line. Drawn through the points the replay
        // records it was laid along; without them, 60 m from where it was cast, the way she faced.
        // Where it went through a teleporter it is cut there and picks up again at the exit.
        let lines = wallRuns(p.pts, time, (st.gap || WALL_GAP) * G).map(r => r.map(q => px(q[1], q[2])));
        if (!lines.length && p.yaw != null) {
          const a = p.yaw * Math.PI / 180, L = Math.min(1, age / 1.2) * st.r * G;
          lines = [[[x, y], px(p.x + Math.cos(a) * L, p.y + Math.sin(a) * L)]];
        }
        for (const line of lines) for (let i = 1; i < line.length; i++) sight.walls.push([...line[i - 1], ...line[i], Math.max(unit(p.x, p.y, 60), 0.003 * S)]);
        ctx.lineCap = "round"; ctx.lineJoin = "round";
        const [glow, core] = st.water ? ["#2fa8ff55", "#6fcbffee"] : ["#36d16a55", "#4fe885ee"];
        for (const [w, c] of [[Math.max(unit(p.x, p.y, 120), 0.009 * S), glow], [Math.max(unit(p.x, p.y, 45), 0.0045 * S), core]]) {
          ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath();
          for (const line of lines) {
            ctx.moveTo(...line[0]);
            if (line.length === 1) ctx.lineTo(line[0][0] + 0.01, line[0][1]); // a single point still shows as a dot
            for (const q of line.slice(1)) ctx.lineTo(...q);
          }
          ctx.stroke();
        }
        continue;
      }
      if (pass === 0 && art) { // the ability's own picture, at its real size
        if (art.wall) {
          const grp = wallGroup(replay, p);
          const dir = grp.n > 1 ? grp.dir : p.yaw != null ? (p.yaw + 90) * Math.PI / 180 : 0;
          const L = (grp.n > 1 ? art.len / 4 : art.len) * G, ex = Math.cos(dir) * L / 2, ey = Math.sin(dir) * L / 2;
          const [x1, y1] = px(p.x - ex, p.y - ey), [x2, y2] = px(p.x + ex, p.y + ey);
          const len = Math.hypot(x2 - x1, y2 - y1), ang = Math.atan2(y2 - y1, x2 - x1);
          if (artImg) {
            const th = Math.max(len * artImg.naturalHeight / artImg.naturalWidth * (grp.n > 1 ? 4 : 1), 0.006 * S);
            ctx.save(); ctx.translate((x1 + x2) / 2, (y1 + y2) / 2); ctx.rotate(ang);
            ctx.drawImage(artImg, grp.n > 1 ? (grp.i ?? 0) * artImg.naturalWidth / 4 : 0, 0, grp.n > 1 ? artImg.naturalWidth / 4 : artImg.naturalWidth, artImg.naturalHeight, -len / 2, -th / 2, len, th);
            ctx.restore();
          } else {
            ctx.strokeStyle = "#7fe0d0dd"; ctx.lineWidth = 0.008 * S; ctx.lineCap = "round";
            ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
          }
          continue;
        }
        if (art.reveal) {
          ctx.strokeStyle = col + "99"; ctx.lineWidth = 0.0025 * S; ctx.setLineDash([0.008 * S, 0.006 * S]);
          ctx.beginPath(); ctx.arc(x, y, unit(p.x, p.y, art.reveal), 0, 7); ctx.stroke(); ctx.setLineDash([]);
        }
        const r = Math.max(unit(p.x, p.y, art.r), art.eye ? 0.0081 * S : 0.006 * S);
        if (artImg) {
          ctx.globalAlpha = art.eye ? 1 : 0.88; ctx.drawImage(artImg, x - r, y - r, r * 2, r * 2); ctx.globalAlpha = 1;
          if (!art.eye) { ctx.strokeStyle = col; ctx.lineWidth = 0.0025 * S; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke(); }
        } else {
          ctx.fillStyle = "#c9d2dcb8"; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
        }
        continue;
      }
      if (st.kind === "recon") {
        // Sova's Recon Bolt, drawn like Haunt: its 30 m reveal range as a dashed ring while the
        // bolt is out, and a plain blue dot where it landed.
        if (pass === 0) {
          ctx.strokeStyle = col + "99"; ctx.lineWidth = 0.0025 * S; ctx.setLineDash([0.008 * S, 0.006 * S]);
          ctx.beginPath(); ctx.arc(x, y, unit(p.x, p.y, st.r), 0, 7); ctx.stroke(); ctx.setLineDash([]);
        } else {
          const d = 0.006 * S; ctx.fillStyle = "#3da5ff"; ctx.strokeStyle = "#0b1a2a"; ctx.lineWidth = 0.0015 * S;
          ctx.beginPath(); ctx.arc(x, y, d, 0, 7); ctx.fill(); ctx.stroke();
        }
        continue;
      }
      if (pass === 1 && art && !art.wall && !(placedHealth(p, time)?.max > 0)) continue; // the picture is the marker
      if (pass === 1 && st.kind === "viperwall") continue; // the wall line is the whole marker
      if (pass === 1 && art?.wall) { // health bar only, under the wall's middle
        const hl = placedHealth(p, time);
        if (hl && hl.max > 0) {
          const d = 0.013 * S, w = d * 2.2, f = Math.max(0, Math.min(1, hl.hp / hl.max));
          ctx.fillStyle = "#000a"; ctx.fillRect(x - w / 2, y + d * 0.8, w, d * 0.35);
          ctx.fillStyle = f > 0.5 ? "#7ee081" : f > 0.25 ? "#ffd23f" : "#ff5a5f"; ctx.fillRect(x - w / 2, y + d * 0.8, w * f, d * 0.35);
        }
        continue;
      }
      if (pass === 0) { // areas first, so every icon sits on top
        const r = unit(p.x, p.y, st.r);
        if (st.kind === "smoke") {
          // Fade in while it forms and out as it ends, where the style gives those times (Cyber Cage).
          let k = 1;
          if (st.grow) k = Math.min(k, Math.max(0, age / st.grow));
          if (st.fade && p.t1 != null) k = Math.min(k, Math.max(0, (p.t1 - time) / st.fade));
          ctx.globalAlpha = k;
          ctx.fillStyle = "#c9d2dcb8"; ctx.beginPath(); ctx.arc(x, y, r * (st.grow ? 0.6 + 0.4 * k : 1), 0, 7); ctx.fill();
          ctx.strokeStyle = col; ctx.lineWidth = 0.003 * S; ctx.stroke();
          ctx.globalAlpha = 1;
        } else if (st.kind === "area") {
          ctx.fillStyle = /Slow/.test(p.cls) ? "#7fd3ff55" : /Decay/.test(p.cls) ? "#d38bff55" : "#ff8a3d66";
          ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
        } else if (st.kind === "scan") {
          ctx.fillStyle = col + "14"; ctx.strokeStyle = col + "aa"; ctx.lineWidth = 0.0025 * S; ctx.setLineDash([0.008 * S, 0.006 * S]);
          ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
        } else if (st.kind === "pulse") {
          const life = Math.max(0.5, (p.t1 ?? p.t0 + 2) - p.t0), k = Math.min(1, age / life);
          ctx.strokeStyle = `rgba(255,255,255,${0.7 * (1 - k)})`; ctx.lineWidth = 0.004 * S;
          ctx.beginPath(); ctx.arc(x, y, r * k, 0, 7); ctx.stroke();
        } else if (st.kind === "burst") {
          const k = Math.min(1, age / 1.5);
          ctx.fillStyle = `rgba(255,220,120,${0.45 * (1 - k)})`; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
        } else if (st.kind === "wall" && p.yaw != null) {
          // Facing is recorded at spawn; the wall runs across it.
          const a = (p.yaw + 90) * Math.PI / 180, h = st.r * G;
          const [x1, y1] = px(p.x + Math.cos(a) * h, p.y + Math.sin(a) * h), [x2, y2] = px(p.x - Math.cos(a) * h, p.y - Math.sin(a) * h);
          ctx.strokeStyle = col + "dd"; ctx.lineWidth = 0.008 * S; ctx.lineCap = "round";
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        }
        continue;
      }
      if (st.kind === "pulse" || st.kind === "burst" || st.noIcon) continue;
      // Icon in a small team-coloured disc.
      const abName = cypherName(replay, p, ab.name), ic = view.icons?.[ab.agent], ar = !ab.ult && abName && ic?.abil?.[sq(abName)];
      const src = ab.ult ? ic?.ult : ar?.src, alt = ab.ult ? ic?.ultAlt : ar?.alt;
      // Ability badges are about three quarters of an agent marker (R = 0.0108 S), as on the in-game map.
      const im = icon(src, alt), d = (pos.moving ? 0.0092 : 0.0081) * S;
      if (pos.moving && pos.yaw != null) { // which way a drone faces: a small pointer on its disc
        const P2 = (x2, y2) => px(pos.x + x2, pos.y + y2), a = pos.yaw * Math.PI / 180, L = 1;
        const [fx, fy] = P2(Math.cos(a) * L, Math.sin(a) * L), ang = Math.atan2(fy - y, fx - x);
        ctx.fillStyle = col; ctx.beginPath();
        ctx.moveTo(x + Math.cos(ang) * d * 1.65, y + Math.sin(ang) * d * 1.65);
        ctx.lineTo(x + Math.cos(ang + 0.55) * d, y + Math.sin(ang + 0.55) * d);
        ctx.lineTo(x + Math.cos(ang - 0.55) * d, y + Math.sin(ang - 0.55) * d); ctx.fill();
      }
      ctx.fillStyle = "#0f1419d9"; ctx.strokeStyle = col; ctx.lineWidth = (pos.moving ? 0.0035 : 0.0025) * S;
      ctx.beginPath(); ctx.arc(x, y, d, 0, 7); ctx.fill(); ctx.stroke();
      if (im) ctx.drawImage(im, x - d * 0.72, y - d * 0.72, d * 1.44, d * 1.44);
      else { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, d * 0.35, 0, 7); ctx.fill(); }
      const hl = placedHealth(p, time);
      if (hl && hl.max > 0) {
        const w = d * 2.2, f = Math.max(0, Math.min(1, hl.hp / hl.max));
        ctx.fillStyle = "#000a"; ctx.fillRect(x - w / 2, y + d * 1.25, w, d * 0.35);
        ctx.fillStyle = f > 0.5 ? "#7ee081" : f > 0.25 ? "#ffd23f" : "#ff5a5f"; ctx.fillRect(x - w / 2, y + d * 1.25, w * f, d * 0.35);
      }
    }

    const rEv = eventsIn(replay, round.start, time);
    const plant = rEv.find(e => e.type === "plant");
    const over = rEv.find(e => e.type === "defuse" || e.type === "detonate");
    // Death markers
    // (gone once that player is brought back: Clove's own ult or a Sage's Resurrection)
    for (const e of rEv) {
      if (e.type !== "kill" || e.x == null) continue;
      if (revivedSince(replay, e, time)) continue;
      const v = replay.byId[e.victim]; const [x, y] = px(e.x, e.y), s = 0.0099 * S;
      ctx.strokeStyle = COL[v.team] + "aa"; ctx.lineWidth = 0.0045 * S;
      ctx.beginPath(); ctx.moveTo(x - s, y - s); ctx.lineTo(x + s, y + s); ctx.moveTo(x + s, y - s); ctx.lineTo(x - s, y + s); ctx.stroke();
      const age = time - e.t;
      if (age < 1.2) { ctx.strokeStyle = `rgba(255,255,255,${1 - age / 1.2})`; ctx.lineWidth = 0.0027 * S;
        ctx.beginPath(); ctx.arc(x, y, (0.0135 + age * 0.036) * S, 0, 7); ctx.stroke(); }
    }

    // Players, in two layers like the in-game map: every agent's trail, vision cone, dark disc,
    // team ring and facing tick first, then every portrait on top, so a neighbour's ring
    // never covers a portrait where agents stand close together.
    const alive = [];
    for (const p of replay.players) {
      if (isDead(replay, p.id, round, time)) continue;
      const st = stateAt(replay, p.id, time);
      if (!st) continue;
      const [x, y] = px(st.x, st.y), c = COL[p.team], R = 0.0108 * S;
      // yaw is in the same space as x/y; for game coords convert by projecting a step.
      let ang = st.yaw * Math.PI / 180;
      if (view.toUV) { const [a, b] = px(st.x + Math.cos(ang) * 100, st.y + Math.sin(ang) * 100); ang = Math.atan2(b - y, a - x); }
      alive.push({ p, x, y, c, R, ang });

      if (opts.trails) {
        const tr = trail(replay, p.id, time, 4);
        ctx.strokeStyle = c + "55"; ctx.lineWidth = 0.004 * S; ctx.beginPath();
        tr.forEach((s, i) => { const [a, b] = px(s.x, s.y); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }); ctx.stroke();
      }
      if (opts.cones) {
        const g = ctx.createRadialGradient(x, y, R, x, y, CONE_L * S);
        g.addColorStop(0, c + "55"); g.addColorStop(1, c + "00");
        ctx.fillStyle = g; ctx.beginPath();
        if (!(replay.source !== "sample" && traceCone(replay.map?.name, x, y, ang, sight))) { ctx.moveTo(x, y); ctx.arc(x, y, CONE_L * S, ang - CONE_HALF, ang + CONE_HALF); ctx.closePath(); }
        ctx.fill();
      }
    }
    for (const { x, y, c, R, ang } of alive) {
      ctx.fillStyle = "#0f1419"; ctx.beginPath(); ctx.arc(x, y, R, 0, 7); ctx.fill();
      ctx.strokeStyle = c; ctx.lineWidth = 0.004 * S; ctx.beginPath(); ctx.arc(x, y, R, 0, 7); ctx.stroke();
      // facing tick
      ctx.beginPath(); ctx.moveTo(x + Math.cos(ang) * R, y + Math.sin(ang) * R);
      ctx.lineTo(x + Math.cos(ang) * R * 1.6, y + Math.sin(ang) * R * 1.6); ctx.stroke();
    }
    // Clove back from Not Dead Yet: a ring that empties over its 10 s until she gets a kill
    // or an assist (then it's gone; she's alive for good).
    for (const { p, x, y, R } of alive) {
      if (!isClove(p.agent)) continue;
      const rv = cloveRevive(replay, p.id, round, time);
      if (!rv || time >= rv.until || (rv.keptAt && time >= rv.keptAt)) continue;
      // Full ring while she reforms and is intangible; it starts emptying when the 10 s start.
      const left = time < rv.from ? 1 : Math.max(0, (rv.until - time) / CLOVE_ULT_S);
      ctx.strokeStyle = "#ff9bd8"; ctx.lineWidth = 0.0045 * S; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(x, y, R * 1.55, -Math.PI / 2, -Math.PI / 2 + left * Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "#ff9bd8"; ctx.font = `700 ${R * 0.85}px system-ui`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(time < rv.from ? "10s" : Math.ceil(rv.until - time) + "s", x, y - R * 2.4);
      ctx.lineCap = "butt";
    }
    for (const { p, x, y, R } of alive) {
      const icon = view.icons?.[p.agent];
      if (icon) { ctx.save(); ctx.beginPath(); ctx.arc(x, y, R * 0.9, 0, 7); ctx.clip();
        ctx.drawImage(icon.img, x - R, y - R, R * 2, R * 2); ctx.restore(); }
      else { ctx.fillStyle = "#fff"; ctx.font = `700 ${R * 0.9}px system-ui`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(p.agent.slice(0, 2), x, y + 1); }
    }
    if (opts.names) for (const { p, x, y, R } of alive) {
      ctx.fillStyle = "#fff"; ctx.font = `600 ${0.016 * S}px system-ui`; ctx.textAlign = "center";
      ctx.textBaseline = "top"; ctx.fillText(p.name, x, y + R * 1.3);
    }

    // Spike before it's planted: a small badge on the carrier's portrait, or lying where it was
    // dropped until someone picks it up. Always the yellow icon.
    const sp = replay.source !== "sample" ? spikeAt(replay, round, time) : null;
    if (sp && view.spike) {
      const icon = tinted(view.spike, "#ffd84a");
      const draw = (cx, cy, w) => {
        const h = w * view.spike.height / view.spike.width;
        ctx.save(); ctx.shadowColor = "rgba(0,0,0,0.85)"; ctx.shadowBlur = 0.004 * S;
        ctx.drawImage(icon, cx - w / 2, cy - h / 2, w, h); ctx.restore();
      };
      if (sp.by) {
        const a = alive.find(o => o.p.id === sp.by);
        if (a) draw(a.x + a.R * 0.85, a.y + a.R * 0.8, a.R * 1.05);
      } else { const [x, y] = px(sp.x, sp.y); draw(x, y, 0.018 * S); }
    }

    // Spike, on top of the players so it's never hidden by the planter
    if (plant && plant.x != null && !(over?.type === "detonate")) {
      // Planted spike: a pulsing diamond while it ticks, a steady grey one once defused.
      const [x, y] = px(plant.x, plant.y), live = !over, s = (live ? 0.016 + 0.004 * Math.sin(time * 8) : 0.014) * S;
      if (live) { const k = (time * 0.8) % 1; ctx.strokeStyle = `rgba(255,216,74,${0.7 * (1 - k)})`; ctx.lineWidth = 0.004 * S;
        ctx.beginPath(); ctx.arc(x, y, s * (1 + 2.5 * k), 0, 7); ctx.stroke(); }
      if (view.spike) { // the game's own spike icon, tinted yellow (grey once defused), no disc or border
        const w = 0.02 * S, h = w * view.spike.height / view.spike.width;
        ctx.drawImage(tinted(view.spike, live ? "#ffd84a" : "#8a939c"), x - w / 2, y - h / 2, w, h);
      } else {
        ctx.fillStyle = live ? "#ff4655" : "#8a939c"; ctx.strokeStyle = "#fff"; ctx.lineWidth = 0.003 * S; ctx.beginPath();
        ctx.moveTo(x, y - s); ctx.lineTo(x + s, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s, y); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    }
  }

  // The map drawn as large as it can be: each minimap's empty border is cropped to the map's
  // own outline (wide maps come out wider than tall), so the map and everything on it scale up.
  const crops = new Map();
  function mapCrop(name) {
    const k = sq(name); if (crops.has(k)) return crops.get(k);
    const walk = floorMask(name); if (!walk) return null; // not loaded yet: show it whole this frame
    let x0 = MW, y0 = MW, x1 = -1, y1 = -1;
    for (let y = 0; y < MW; y++) for (let x = 0; x < MW; x++) if (walk[y * MW + x]) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    let c = null;
    if (x1 > x0 && y1 > y0) {
      const pad = Math.max(x1 - x0, y1 - y0) * 0.03;
      const a = Math.max(0, x0 - pad) / MW, b = Math.max(0, y0 - pad) / MW;
      c = { x0: a, y0: b, w: Math.min(1, (x1 + 1 + pad) / MW) - a, h: Math.min(1, (y1 + 1 + pad) / MW) - b };
    }
    crops.set(k, c); return c;
  }
  function draw(replay, view, time, opts) {
    const crop = (view.toUV && replay.source !== "sample" && mapCrop(replay.map?.name)) || FULL;
    if (crop !== shown) { shown = crop; resize(); }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#0f1419"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(1, 0, 0, 1, -crop.x0 * S, -crop.y0 * S);
    try { drawScene(replay, view, time, opts); } finally { ctx.setTransform(1, 0, 0, 1, 0, 0); }
  }

  window.addEventListener("resize", resize);
  if (window.ResizeObserver) new ResizeObserver(() => resize()).observe(canvas.parentElement);
  resize();
  return { draw, resize };
}
