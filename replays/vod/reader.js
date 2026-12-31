// Reading one frame after another: keeps hold of the minimap and reads what's on it. The page
// uses one of these, or one inside each worker when more cores are on.
import * as P from "./parse.js?v=20261231e";
import * as F from "./find.js?v=20261231e";
import * as E from "./events.js?v=20261231e";
import * as COMPS from "./comps.js?v=20261231e";

// `locate(px, last)` finds the minimap. `start` is a minimap already found somewhere else in the video.
export function makeReader(models, locate, start = null) {
  // Handed a minimap, look again at the first miss: the sides may have swapped by here.
  let fit = start, missed = start ? 2 : 0, wait = 0, kept = 0;
  return {
    get fit() { return fit; },
    // `raw` is the pixels cut out of the frame. Null back means there was no minimap to read.
    async read(raw, t, repeat = true) {
      if (!fit) {
        // A menu or agent select has no minimap: try again a little later, not every frame.
        if (wait-- > 0) return null;
        fit = await locate(raw.px);
        if (!fit) { wait = repeat ? 15 : 0; return null; }
      } else if (F.checkFit(raw.px, models, fit) < 0.5) {
        // Gone for a few frames: it may have flipped at the side swap.
        const again = ++missed % 20 === 3 ? await locate(raw.px, fit) : null;
        if (!again) return null;
        fit = again;
      }
      missed = 0; kept++;
      const flat = F.straighten(raw.px, fit);
      return {
        flat,
        frame: { t, hud: raw.hud ? COMPS.readHud(raw.hud) : null, pips: raw.pips ? COMPS.readPips(raw.pips) : null, score: raw.score ? COMPS.scoreBits(raw.score) : null, spawn: E.atSpawn(flat, models[fit.name]), ...P.readFrame(flat, models[fit.name], { ...F.CANON, name: fit.name, rot: fit.rot }) }
      };
    }
  };
}
