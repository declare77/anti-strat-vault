// 3D Replay (test): a VALORANT replay played back inside the real map in 3D.
//
// The maps come from Sheepu's aim trainer (used with his and Riot's permission). They are in
// the game's own coordinates: a point in the replay (Unreal centimetres, x/y/z) lands in the
// map as (y, z, -x) / 100 metres, the same conversion the map file's root node applies. So
// players need no lining up by hand.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { parseVrf } from "../js/vrf.js?v=20261221c";
import { normalize, stateAt, isDead, eventsIn, roleColor, killSource } from "../js/replay.js?v=20261221c";
import { agentDisplayNames, agentIcons, weaponInfo, squash } from "../js/assets.js?v=20261221c";

const $ = id => document.getElementById(id);
// ?still: no animation loop, a frame is drawn only when asked (for automated checks on slow GPUs).
const STILL = new URLSearchParams(location.search).has("still");
const MAPS = { triad: "maps/triad/triad" }; // maps with 3D in this test, by the replay's map name
const toWorld = (x, y, z) => new THREE.Vector3(y / 100, z / 100, -x / 100);
const dirWorld = (yawDeg, pitchDeg) => {
  const yaw = yawDeg * Math.PI / 180, p = (pitchDeg > 180 ? pitchDeg - 360 : pitchDeg) * Math.PI / 180;
  const dx = Math.cos(p) * Math.cos(yaw), dy = Math.cos(p) * Math.sin(yaw), dz = Math.sin(p);
  return new THREE.Vector3(dy, dz, -dx);
};

// ---------- Scene ----------
const canvas = $("view");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !STILL, powerPreference: "high-performance", preserveDrawingBuffer: STILL });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fb4c8);
const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 3000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
const hemi = new THREE.HemisphereLight(0xdde8ff, 0x4a4036, 1.2); // used only if the baked light can't load
scene.add(hemi);
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener("resize", resize); resize();

// ---------- Map ----------
const ktx2 = new KTX2Loader().setTranscoderPath("./vendor/jsm/libs/basis/").detectSupport(renderer);
const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx2);

// The map's baked lighting (from Sheepu's files): an irradiance atlas and an L1 spherical-
// harmonics atlas, each object reading its own patch of them through its second UV set:
//   uv = uv1 * cs + cb;  irradiance(N) = irr * K * (dot(sh, N.yzx) + L0) / L0
// with sh stored mapped from ±shRange, and N the world normal (in y,z,x order).
async function loadLighting(base) {
  const info = await (await fetch(base + ".lightmaps.json")).json();
  const atlas = info.atlases["0"];
  const tl = new THREE.TextureLoader();
  const dir = base.slice(0, base.lastIndexOf("/") + 1);
  const [irr, sh] = await Promise.all([atlas.irr, atlas.sh].map(f => tl.loadAsync(dir + f)));
  irr.colorSpace = THREE.SRGBColorSpace; sh.colorSpace = THREE.NoColorSpace;
  for (const t of [irr, sh]) { t.flipY = false; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter; }
  return { info, irr, sh };
}

function addLighting(root, lm) {
  const shared = { lmIrr: { value: lm.irr }, lmSh: { value: lm.sh }, lmK: { value: lm.info.K },
    lmRange: { value: lm.info.shRange }, lmL0: { value: lm.info.shL0 ?? 0.28209479 } };
  const patched = new Set();
  let lit = 0, unlit = 0;
  root.traverse(o => {
    if (!o.isMesh) return;
    // The instance node above the mesh is named "<asset>#<id>"; the id picks its lightmap patch.
    const owner = o.parent && /#\d+$/.test(o.parent.name) ? o.parent : /#\d+$/.test(o.name) ? o : null;
    const id = owner && owner.name.match(/#(\d+)$/)[1];
    const inst = id != null ? lm.info.inst[id] : null;
    if (!inst || !o.geometry.attributes.uv1) { unlit++; return; }
    o.userData.lm = new THREE.Vector4(inst.cs[0], inst.cs[1], inst.cb[0], inst.cb[1]);
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (patched.has(m)) continue;
      patched.add(m);
      m.aoMap = null; // the file points every material at a placeholder; the baked light replaces it
      m.userData.lmUni = { lmST: { value: new THREE.Vector4(1, 1, 0, 0) } };
      m.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, shared, m.userData.lmUni);
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\n#ifndef USE_UV1\nattribute vec2 uv1;\n#endif\nuniform vec4 lmST;\nvarying vec2 vLmUv;")
          .replace("#include <uv_vertex>", "#include <uv_vertex>\nvLmUv = uv1 * lmST.xy + lmST.zw;");
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", "#include <common>\nuniform sampler2D lmIrr, lmSh;\nuniform float lmK, lmRange, lmL0;\nvarying vec2 vLmUv;")
          .replace("#include <lights_fragment_maps>", `#include <lights_fragment_maps>
            {
              vec3 nW = normalize(inverseTransformDirection(normal, viewMatrix));
              vec3 shc = (texture2D(lmSh, vLmUv).rgb * 2.0 - 1.0) * lmRange;
              float shTerm = max(0.0, (dot(shc, nW.yzx) + lmL0) / lmL0);
              irradiance += texture2D(lmIrr, vLmUv).rgb * lmK * shTerm * PI;
            }`);
      };
      m.customProgramCacheKey = () => "lm1";
      m.needsUpdate = true;
    }
    // Each object has its own patch of the atlas: set it just before it's drawn.
    o.onBeforeRender = (r, s, c, g, material) => {
      const u = material.userData.lmUni; if (!u) return;
      u.lmST.value.copy(o.userData.lm);
      material.uniformsNeedUpdate = true;
    };
    lit++;
  });
  return { lit, unlit };
}

let mapRoot = null;
async function loadMap(key, onProgress) {
  const base = MAPS[key];
  const [gltf, lm] = await Promise.all([
    gltfLoader.loadAsync(base + ".glb", e => e.total && onProgress(e.loaded / e.total)),
    loadLighting(base).catch(e => { console.warn("baked light not loaded", e); return null; }),
  ]);
  mapRoot = gltf.scene;
  if (new URLSearchParams(location.search).has("ds")) mapRoot.traverse(o => { if (o.isMesh) for (const m of [].concat(o.material)) m.side = THREE.DoubleSide; });
  let stats = null;
  if (lm) { stats = addLighting(mapRoot, lm); hemi.intensity = 0.15; }
  scene.add(mapRoot);
  return stats;
}

// ---------- Players ----------
const players = new Map(); // id -> { p, group, body, ray, label }
// The replay's position is the middle of the player's capsule: 1.00 m above the floor (checked
// against the map under every player in a Haven replay). Eye height is from there.
const FEET = -1.0, EYE = 0.6;
function makeLabel(text, color, icon) {
  const c = document.createElement("canvas"); c.width = 256; c.height = 96;
  const g = c.getContext("2d");
  const draw = img => {
    g.clearRect(0, 0, 256, 96);
    g.fillStyle = "rgba(10,12,16,0.75)"; g.beginPath(); g.roundRect(4, 52, 248, 38, 10); g.fill();
    g.fillStyle = color; g.font = "600 24px system-ui,sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text.slice(0, 16), 128, 72);
    if (img) { g.save(); g.beginPath(); g.arc(128, 26, 24, 0, 7); g.clip(); g.drawImage(img, 104, 2, 48, 48); g.restore();
      g.strokeStyle = color; g.lineWidth = 4; g.beginPath(); g.arc(128, 26, 24, 0, 7); g.stroke(); }
    tex.needsUpdate = true;
  };
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  draw(null);
  if (icon) { const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => draw(im); im.src = icon; }
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sp.scale.set(1.6, 0.6, 1); sp.renderOrder = 10;
  return sp;
}
function buildPlayers(R, icons) {
  for (const p of R.players) {
    const group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, emissive: 0x000000 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 1.12, 6, 12), mat);
    body.position.y = FEET + 0.88; // capsule's bottom on the floor
    group.add(body);
    const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
    const ray = new THREE.Line(rayGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 }));
    ray.scale.setScalar(6); ray.position.y = EYE;
    group.add(ray);
    scene.add(group);
    players.set(p.id, { p, group, body, ray, label: null, icon: icons?.[p.agent]?.src });
  }
}

// ---------- Playback ----------
const S = { R: null, round: null, time: 0, playing: false, speed: 1, pov: "", last: 0, feedKey: "", guns: null, icons: null };
function setRound(i) {
  S.round = S.R.rounds[i];
  S.time = (S.round.combat ?? S.round.start + 30) - 3;
  S.feedKey = "";
}
const fmt = s => { s = Math.max(0, s); return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`; };
const tmpQ = new THREE.Quaternion(), fwd = new THREE.Vector3(0, 0, -1);

function update() {
  const R = S.R, r = S.round, t = S.time;
  for (const [id, o] of players) {
    const st = stateAt(R, id, t), tr = R.tracks[id];
    const show = st && t >= r.start && t <= r.end + 2 && !isDead(R, id, r, t);
    o.group.visible = !!show && S.pov !== id;
    if (!show) continue;
    // Height and up/down aim from the nearest sample (the 2D view never needed them).
    let i = 0, lo = 0, hi = tr.t.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (tr.t[m] <= t) { i = m; lo = m + 1; } else hi = m - 1; }
    const j = Math.min(i + 1, tr.t.length - 1), span = tr.t[j] - tr.t[i];
    const f = span > 0 && span < 1 ? (t - tr.t[i]) / span : 0;
    const z = tr.z ? tr.z[i] + (tr.z[j] - tr.z[i]) * f : 0;
    const pitch = tr.pitch ? tr.pitch[i] : 0;
    o.group.position.copy(toWorld(st.x, st.y, z));
    const col = roleColor(r, o.p.team);
    o.body.material.color.set(col);
    if (!o.label || o.labelCol !== col) {
      if (o.label) o.group.remove(o.label);
      o.label = makeLabel(o.p.name, col, o.icon); o.labelCol = col;
      o.label.position.y = 1.45; o.group.add(o.label);
    }
    const d = dirWorld(st.yaw, pitch);
    o.ray.quaternion.setFromUnitVectors(fwd, d);
    o.ray.material.color.set(col);
    o.state = { pos: o.group.position.clone(), dir: d };
  }
  // A player's own view.
  if (S.pov) {
    const o = players.get(S.pov);
    if (o?.state && o.group.position) {
      const eye = o.state.pos.clone(); eye.y += EYE;
      camera.position.copy(eye);
      camera.lookAt(eye.clone().add(o.state.dir));
    }
  }
  $("clock").textContent = fmt(t - r.start);
  $("scrub").value = String(Math.round(1000 * (t - r.start) / Math.max(1, r.end - r.start)));
  updateFeed();
}

function updateFeed() {
  const R = S.R, r = S.round;
  const evs = eventsIn(R, r.start, S.time).filter(e => e.type === "kill");
  const key = evs.length + ":" + r.index + ":" + !!S.guns;
  if (key === S.feedKey) return;
  S.feedKey = key;
  const feed = $("feed"); feed.innerHTML = "";
  for (const e of evs.slice(-6).reverse()) {
    const li = document.createElement("li");
    const k = R.byId[e.killer], v = R.byId[e.victim], src = killSource(R, e);
    const nm = p => { const b = document.createElement("b"); b.textContent = p ? p.name : "World"; if (p) b.style.color = roleColor(r, p.team); return b; };
    const w = document.createElement("span"); w.className = "kw";
    if (src?.kind === "gun" && S.guns?.[src.key]) { const im = new Image(); im.src = S.guns[src.key].src; w.append(im); }
    else if (src?.kind === "ability") { const a = S.icons?.[src.agent]?.abil?.[squash(src.name || "")]; if (a) { w.classList.add("ab"); const im = new Image(); im.src = a.src; if (a.alt) im.onerror = () => { im.onerror = null; im.src = a.alt; }; w.append(im); } else w.textContent = "➜"; }
    else w.textContent = src?.kind === "fall" ? "↓" : src?.kind === "spike" ? "✸" : "➜";
    if (src?.kind !== "fall" && src?.kind !== "spike") li.append(nm(k));
    li.append(w, nm(v));
    feed.append(li);
  }
}

// From above, roofs and upper floors hide the players: everything higher than a few metres
// over the players is cut away (in a player's own view nothing is cut).
const cut = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
function setCut(on) {
  if (!on) { renderer.clippingPlanes = []; return; }
  const ys = [...players.values()].filter(o => o.group.visible).map(o => o.group.position.y).sort((a, b) => a - b);
  const mid = ys.length ? ys[ys.length >> 1] : 0;
  cut.constant = mid + 3.2; // keeps walls to about head height and a bit more
  renderer.clippingPlanes = [cut];
}
function overview() {
  S.pov = ""; $("pov").value = "";
  controls.enabled = true;
  setCut(true);
  // Above the middle of where this round's players were, looking down at an angle.
  const box = new THREE.Box3();
  for (const o of players.values()) if (o.group.visible) box.expandByPoint(o.group.position);
  const c = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
  controls.target.copy(c);
  camera.position.set(c.x + 25, c.y + 70, c.z + 45);
  controls.update();
}

function frame(now) {
  requestAnimationFrame(frame);
  if (!S.R) { renderer.render(scene, camera); return; }
  const dt = S.last ? Math.min(0.1, (now - S.last) / 1000) : 0; S.last = now;
  if (S.playing) { S.time += dt * S.speed; if (S.time > S.round.end + 2) { S.time = S.round.end + 2; S.playing = false; $("play").textContent = "▶"; } }
  update();
  if (!S.pov) controls.update();
  renderer.render(scene, camera);
}
if (!STILL) requestAnimationFrame(frame);
function still(time) { if (time != null) S.time = time; update(); controls.update(); renderer.render(scene, camera); }

// ---------- Opening a replay ----------
async function open(file) {
  const status = $("status"); status.className = "status";
  try {
    status.textContent = "Reading the replay…";
    const raw = await parseVrf(file, st => { if (st === "parsed") status.textContent = "Building the match…"; });
    const key = String(raw.map?.name || "").toLowerCase();
    if (!MAPS[key]) throw new Error(`This test only has Haven (Triad) in 3D; this replay is on ${raw.map?.name || "another map"}.`);
    const names = await agentDisplayNames().catch(() => ({}));
    for (const p of raw.players) {
      const d = names[p.agent.toLowerCase()]; if (d) { if (p.name.startsWith(p.agent)) p.name = d + p.name.slice(p.agent.length); p.agent = d; }
    }
    const R = normalize(raw);
    if (!Object.values(R.tracks).some(tr => tr.z)) throw new Error("This replay was read without height data. Refresh the page and try again.");
    status.textContent = "Loading Haven in 3D… 0%";
    const stats = await loadMap(key, f => (status.textContent = `Loading Haven in 3D… ${Math.round(f * 100)}%`));
    console.log("[3d] lightmapped objects", stats);
    S.icons = await agentIcons([...new Set(R.players.map(p => p.agent))]).catch(() => null);
    weaponInfo().then(w => { S.guns = w; S.feedKey = ""; }).catch(() => {});
    buildPlayers(R, S.icons);
    S.R = R;
    const rs = $("round"); rs.innerHTML = "";
    R.rounds.forEach((r, i) => rs.append(new Option(`Round ${i + 1}`, i)));
    const pov = $("pov");
    for (const p of R.players) pov.append(new Option(p.name, p.id));
    setRound(0);
    $("info").textContent = `${R.map.name} · ${R.rounds.length} rounds`;
    $("drop").hidden = true; $("hud").hidden = false;
    update(); overview();
  } catch (err) {
    console.error(err);
    status.className = "status err"; status.textContent = err.message || String(err);
  }
}

$("file").addEventListener("change", e => e.target.files[0] && open(e.target.files[0]));
const drop = $("drop");
drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("over"); const f = e.dataTransfer.files[0]; if (f) open(f); });
$("play").onclick = () => { S.playing = !S.playing; $("play").textContent = S.playing ? "❚❚" : "▶"; };
$("round").onchange = e => { setRound(+e.target.value); };
$("scrub").oninput = e => { const r = S.round; S.time = r.start + (+e.target.value / 1000) * (r.end - r.start); };
$("speed").onchange = e => { S.speed = +e.target.value; };
$("camTop").onclick = overview;
$("pov").onchange = e => { S.pov = e.target.value; controls.enabled = !S.pov; if (!S.pov) overview(); else setCut(false); };
addEventListener("keydown", e => { if (e.key === " " && S.R) { e.preventDefault(); $("play").click(); } });

// For testing: the page's state.
window.__v3d = { setCut, S, scene, camera, players, THREE, update, overview, still, controls, renderer, get map() { return mapRoot; } };
