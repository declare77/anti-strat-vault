// "Usual spots": where a team puts each ability, counted over every round that passes the
// filters. Pure data (no page, no drawing), so it can be checked in Node.
import { buyEnd, isDead, stateAt, wallRuns } from "./replay.js?v=20261231d";

// Only abilities whose replay object marks where they were put (or where they landed).
// kind "move" is something that travels: counted where it was sent from, drawn with its path.
// size: radius drawn on the map; group: how close two uses must be to count as one spot
// (game units, 100 = 1 m). held: something that stays out and can be picked up again.
const A = (agent, name, re, kind, size, group, held) => ({ id: `${agent}|${name}`, agent, name, re, kind, size, group, held: !!held });
export const CATALOG = [
  A("Chamber", "Trademark", /Deadeye_E_Trap$/, "device", 0, 250, true),
  A("Chamber", "Rendezvous", /Deadeye_E_Teleporter_Tether$/, "device", 0, 300, true),
  A("Cypher", "Trapwire", /Gumshoe_4_TripWire$/, "wire", 0, 250, true),
  A("Cypher", "Cyber Cage", /Gumshoe_Q_CageTrap$/, "device", 0, 250, true),
  A("Cypher", "Spycam", /Gumshoe_E_PossessableCamera$/, "device", 0, 200, true),
  A("Cypher", "Neural Theft", /Gumshoe_X_InterrogateHat$/, "device", 0, 500),
  A("Killjoy", "Alarmbot", /Killjoy_Q_StealthAlarmbot$/, "device", 0, 300, true),
  A("Killjoy", "Turret", /Killjoy_E_Turret$/, "device", 0, 300, true),
  A("Killjoy", "Nanoswarm (set off)", /Killjoy_4_BeeSwarm_Damage$/, "area", 450, 300),
  A("Killjoy", "Lockdown", /Killjoy_X_Bomb$/, "device", 0, 500),
  A("Deadlock", "Sonic Sensor", /StealthingTrap_SoundSensor$/, "device", 0, 250, true),
  A("Deadlock", "Barrier Mesh", /CableJamRoot$/, "device", 0, 350),
  A("Deadlock", "GravNet", /Patch_Cable_4_NetToss$/, "area", 450, 400),
  A("Deadlock", "Annihilation", /FishingHook_CageSphere$/, "device", 0, 500),
  A("Vyse", "Razorvine", /Nox_BarbedWire$/, "device", 0, 350),
  A("Vyse", "Arc Rose", /Nox_StealthingTrap_Flash/, "device", 0, 300, true),
  A("Vyse", "Shear", /Nox_WallTrap$/, "device", 0, 300, true),
  A("Veto", "Crosscut", /Pine_4_UsableTeleport$/, "device", 0, 300, true),
  A("Veto", "Chokehold", /Pine_Q_SeizeTrap$/, "device", 0, 350),
  A("Veto", "Interceptor", /Pine_E_RadEater$/, "device", 0, 350),
  A("Brimstone", "Sky Smoke", /Sarge_4_Smoke_ProductionNEW$/, "smoke", 415, 350),
  A("Brimstone", "Incendiary", /Patch_Sarge_Q_Molotov/, "area", 400, 350),
  A("Brimstone", "Stim Beacon", /Sarge_E_SpeedStim$/, "device", 0, 350),
  A("Brimstone", "Orbital Strike", /Sarge_X_OrbitalStrike/, "area", 900, 600),
  A("Omen", "Dark Cover", /Zone_Wraith_4_Smoke$/, "smoke", 410, 350),
  A("Clove", "Ruse", /Smonk_NewSmoke(_PDS)?$/, "smoke", 400, 350),
  A("Clove", "Meddle", /Smonk_Q_DecayExplosion$/, "area", 450, 400),
  A("Jett", "Cloudburst", /Wushu_4_SmokeZone$/, "smoke", 335, 300),
  A("Astra", "Nebula", /Rift_.*(Smoke|Nebula)/, "smoke", 475, 350),
  A("Astra", "Gravity Well", /Rift_4_BlackHole$/, "area", 475, 400),
  A("Astra", "Nova Pulse", /Rift_Q_FlashBurst$/, "area", 475, 400),
  A("Harbor", "High Tide", /Mage_Q_WallManager$/, "wall", 0, 500),
  A("Harbor", "Reckoning", /Mage_X_TidalWave$/, "wall", 0, 500),
  A("Harbor", "Cove", /Mage_.*(Cove|WorldSmoke)/, "smoke", 460, 350),
  A("Harbor", "Storm Surge", /Mage_4_SplashGrenade$/, "area", 450, 400),
  A("Miks", "Waveform", /Iris_E_Smoke$/, "smoke", 472, 350),
  A("Miks", "M-pulse", /Thumper_(Concuss|Heal)$/, "area", 400, 400),
  A("Miks", "Bassquake", /Iris_X_SonicWave$/, "device", 0, 600),
  A("Viper", "Poison Cloud", /Pandemic_4_SmokeZone$/, "smoke", 450, 250),
  A("Viper", "Toxic Screen", /Pandemic_E_SmokeScreenManager$/, "wall", 0, 500),
  A("Viper", "Snake Bite", /Pandemic_AcidMolotov/, "area", 450, 350),
  A("Viper", "Viper's Pit", /Pandemic_X_Circular$/, "area", 900, 600),
  A("Sage", "Barrier Orb", /Thorne_E_Wall_Fortifying$/, "wall", 0, 350),
  A("Sage", "Slow Orb", /Patch_Thorne_4_SlowField/, "area", 450, 400),
  A("Phoenix", "Blaze", /Phoenix_Q_FlameWallManager/, "wall", 0, 500),
  A("Phoenix", "Hot Hands", /Patch_Phoenix_MolotovFire$/, "area", 400, 350),
  A("Phoenix", "Run it Back", /Phoenix_X_ResTarget/, "device", 0, 400),
  A("Neon", "Fast Lane", /Sprinter_4_Tunnel$/, "wall", 0, 500),
  A("Neon", "Relay Bolt", /Sprinter_Q_ElectricSphere$/, "area", 500, 400),
  A("Sova", "Recon Bolt", /Hunter_Q_SonarBolt$/, "device", 0, 350),
  A("Sova", "Shock Bolt", /Hunter_4_ExplosiveBolt_Explosion/, "area", 400, 350),
  A("Sova", "Owl Drone", /Hunter_E_Drone$/, "move", 0, 400),
  A("Fade", "Haunt", /BountyHunter_E_LoSReveal/, "device", 0, 400),
  A("Fade", "Seize", /BountyHunter_Tether_SphereExpansion$/, "area", 650, 450),
  A("Fade", "Prowler", /BountyHunter_4_WolfHound$/, "move", 0, 450),
  A("Fade", "Nightfall", /BountyHunter_X_WaveForm$/, "device", 0, 600),
  A("Breach", "Aftershock", /Breach_4_FusionBlast$/, "area", 300, 350),
  A("Breach", "Fault Line", /Breach_E_SweetSpotFissure$/, "device", 0, 400),
  A("Breach", "Rolling Thunder", /Breach_X_Shockwave$/, "device", 0, 600),
  A("Gekko", "Mosh Pit", /Patch_Aggrobot_C_ExplodeyPatch$/, "area", 620, 400),
  A("Gekko", "Dizzy", /Aggrobot_Reclaim_Orb_Turret$/, "device", 0, 400),
  A("Gekko", "Wingman", /Pawn_Aggrobot_SeekerNade$/, "move", 0, 450),
  A("Gekko", "Thrash", /Aggrobot_RollyPolly$/, "move", 0, 600),
  A("Skye", "Guiding Light", /Guide_E_HawkFlash_FlashSource$/, "device", 0, 450),
  A("Skye", "Trailblazer", /Guide_Q_PossessableScout$/, "move", 0, 450),
  A("Skye", "Seekers", /Guide_X_Pack$/, "move", 0, 600),
  A("Reyna", "Leer", /Vampire_4_NearsightAOE_Source$/, "device", 0, 350),
  A("Raze", "Blast Pack", /Clay_Q_Explosion$/, "area", 300, 400),
  A("Raze", "Boom Bot", /Clay_E_Boomba$/, "move", 0, 450),
  A("Waylay", "Saturate", /Terra_C_TimeSlowGrenade_Explosion$/, "area", 500, 400),
  A("Waylay", "Refract", /Terra_E_RewindTime_RewindTarget$/, "device", 0, 350),
  A("Waylay", "Convergent Paths", /Terra_X_DelayedBeam_Beam$/, "device", 0, 600),
  A("Hush", "Displacement", /Paprika_4_PullBlast$/, "area", 500, 400),
  A("Hush", "Suspension", /Paprika_X_LevitateZone$/, "area", 600, 500),
  A("Iso", "Contingency", /Sequoia_4_MovingCover$/, "move", 0, 450),
  A("Iso", "Kill Contract", /Sequoia_X_LineCapture$/, "device", 0, 600),
  A("Tejo", "Special Delivery", /Cashew_Q_ShellShockGrenade$/, "area", 525, 400),
  A("Tejo", "Guided Salvo", /Cashew_E_Explosion$/, "area", 500, 400),
  A("Tejo", "Stealth Drone", /Cashew_4_Spider/, "move", 0, 450),
  A("Tejo", "Armageddon", /Cashew_X_SegmentManager$/, "device", 0, 600),
  A("Yoru", "Fakeout", /Stealth_4_Decoy_V2$/, "move", 0, 400),
  A("Yoru", "Gatecrash", /Stealth_E_Teleporter(Moving|Stationary)_FakeTP$/, "move", 0, 400),
];
const BY_ID = new Map(CATALOG.map(d => [d.id, d]));
export const ability = id => BY_ID.get(id);
// The game's own picture of an ability ("" for things a VOD can't put a name to).
export const iconOf = d => (d.agent === "VOD" ? "" : `img/ability/${`${d.agent} ${d.name.replace(/ \(.*/, "")}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.png`);

const roundOf = (r, t) => { let hit = null; for (const x of r.rounds) { if (x.start - 0.5 <= t) hit = x; else break; } return hit && t <= hit.end + 0.5 ? hit : null; };

// Every ability use in one replay: who, which round, where, and how many seconds after the
// buy phase it went down (negative = during buy). Worked out once per replay.
export function usesOf(replay) {
  if (replay._uses) return replay._uses;
  const out = [], placed = replay.placed || [], seen = new Map();
  const plants = replay.events.filter(e => e.type === "plant");
  for (const p of placed) {
    const def = CATALOG.find(d => d.re.test(p.cls));
    if (!def) continue;
    const rd = roundOf(replay, p.t0);
    if (!rd) continue;
    let by = p.by;
    if (!by && /NewSmoke_PDS$/.test(p.cls)) {
      // Clove's smoke from the dead has no owner in the replay: it's theirs only if exactly one
      // Clove is dead at that moment (with one on each team both dead, it's left out).
      const dead = replay.players.filter(q => q.agent === def.agent && isDead(replay, q.id, rd, p.t0));
      if (dead.length === 1) by = dead[0].id;
    }
    const owner = by && replay.byId[by];
    if (!owner || owner.agent !== def.agent) continue;
    // Put down and picked up again before the round started: not where it ended up.
    if (def.held && p.t1 != null && p.t1 < buyEnd(rd) - 0.25) continue;
    let x = p.x, y = p.y, lines = null;
    if (def.kind === "move") {
      // A drone or a dog: the spot is where it was sent from, the line is where it went.
      if (p.path?.length > 1) lines = [p.path.map(q => [q[1], q[2]])];
    } else if (def.kind === "wire") {
      const q = placed.find(q => q.by === p.by && /TripWire_SecondWire$/.test(q.cls) && Math.abs(q.t0 - p.t0) <= 0.3);
      if (q) { lines = [[[p.x, p.y], [q.x, q.y]]]; x = (p.x + q.x) / 2; y = (p.y + q.y) / 2; }
    } else if (def.kind === "wall") {
      if (p.pts?.length > 1) {
        const runs = wallRuns(p.pts, Infinity, /Mage_Q_/.test(p.cls) ? 3000 : undefined);
        lines = runs.map(run => run.map(q => [q[1], q[2]]));
        const all = lines.flat(), mid = all[Math.floor(all.length / 2)];
        x = mid[0]; y = mid[1];
      } else if (p.yaw != null) {
        const dir = (p.yaw + 90) * Math.PI / 180, h = 520;
        lines = [[[p.x - Math.cos(dir) * h, p.y - Math.sin(dir) * h], [p.x + Math.cos(dir) * h, p.y + Math.sin(dir) * h]]];
      }
    }
    if (!x && !y) continue;
    // The same player's same ability on the same spot twice in a round (Viper's orb off and on
    // again, a re-placed trap) is one use.
    const k = `${def.id}|${by}|${rd.index}`, list = seen.get(k) || [];
    if (list.some(u => Math.hypot(u.x - x, u.y - y) < 150)) continue;
    const plant = plants.find(e => e.t >= rd.start && e.t < rd.end);
    const use = { ab: def.id, round: rd.index, by, team: owner.team, x, y, lines, at: p.t0, t: p.t0 - buyEnd(rd), post: !!plant && p.t0 >= plant.t };
    list.push(use); seen.set(k, list); out.push(use);
  }
  return (replay._uses = out);
}

export const WHEN = {
  any: () => true,
  early: u => !u.post && u.t <= 10,
  mid: u => !u.post && u.t > 10,
  post: u => u.post,
};
const planted = (replay, rd) => replay.events.some(e => e.type === "plant" && e.t >= rd.start && e.t < rd.end);

// Group nearby uses into spots: the point with the most rounds around it becomes a spot, takes
// everything within reach, and the same again with what's left.
export function cluster(uses, reach) {
  const left = uses.slice(), spots = [];
  const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= reach;
  while (left.length) {
    let best = null, score = -1, spread = Infinity;
    for (const c of left) {
      const group = left.filter(u => near(u, c));
      const n = new Set(group.map(u => u.key)).size;
      const d = group.reduce((s, u) => s + Math.hypot(u.x - c.x, u.y - c.y), 0) / group.length;
      if (n > score || (n === score && d < spread)) { best = group; score = n; spread = d; }
    }
    const x = best.reduce((s, u) => s + u.x, 0) / best.length, y = best.reduce((s, u) => s + u.y, 0) / best.length;
    const rep = best.reduce((m, u) => Math.hypot(u.x - x, u.y - y) < Math.hypot(m.x - x, m.y - y) ? u : m, best[0]);
    const times = best.map(u => u.t).filter(t => t != null).sort((a, b) => a - b);
    // One entry per round, first use first.
    const byRound = new Map();
    for (const u of [...best].sort((a, b) => a.at - b.at)) if (!byRound.has(u.key)) byRound.set(u.key, u);
    spots.push({ x, y, rep, uses: best, rounds: score, seen: [...byRound.values()], t: times.length ? times[Math.floor(times.length / 2)] : null });
    for (const u of best) left.splice(left.indexOf(u), 1);
  }
  return spots.sort((a, b) => b.rounds - a.rounds || (a.t ?? 1e9) - (b.t ?? 1e9));
}

// list: the rounds that pass the side/buy filters, each { m: { id, r, team }, r: round }.
// Returns one entry per ability the followed team used in them. "of" is the number of those
// rounds where the team had that agent (after the plant only counts rounds with a plant).
// vods: what each VOD read gives for the same side (see vodspots.js). A VOD doesn't say who is
// playing what, so it counts towards an ability's rounds only when that ability shows up in it.
export function summarize(list, when = "any", vods = []) {
  const found = new Map(), defs = new Map(CATALOG.map(d => [d.id, d]));
  for (const v of vods) for (const u of v.uses) {
    defs.set(u.ab, u.def);
    const l = found.get(u.ab) || [];
    l.push(u); found.set(u.ab, l);
  }
  for (const { m, r } of list) {
    for (const u of usesOf(m.r)) {
      if (u.round !== r.index || u.team !== m.team || !WHEN[when](u)) continue;
      const l = found.get(u.ab) || [];
      l.push({ ...u, m, r, key: `${m.id}:${r.index}` });
      found.set(u.ab, l);
    }
  }
  const out = [];
  for (const def of defs.values()) {
    const uses = found.get(def.id);
    if (!uses) continue;
    const had = list.filter(({ m, r }) => m.r.players.some(p => p.team === m.team && p.agent === def.agent) && (when !== "post" || planted(m.r, r)));
    const seenIn = vods.filter(v => v.uses.some(u => u.ab === def.id));
    const of = had.length + seenIn.reduce((n, v) => n + v.keys.length, 0);
    const spots = cluster(uses, def.group);
    for (const s of spots) s.pct = of ? s.rounds / of : 0;
    out.push({ def, uses, spots, used: new Set(uses.map(u => u.key)).size, of, matches: new Set(had.map(h => h.m.id)).size + seenIn.length });
  }
  return out;
}
