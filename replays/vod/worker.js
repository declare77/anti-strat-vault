// One core's share of a video: the page cuts the pixels out, this reads them.
import * as P from "./parse.js?v=20261231e";
import * as F from "./find.js?v=20261231e";
import * as ICONS from "./icons.js?v=20261231e";
import * as COMPS from "./comps.js?v=20261231e";
import { makeReader } from "./reader.js?v=20261231e";

const weights = name => fetch(`icons/${name}.bin?v=20261231e`).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); });
let reader = null;

onmessage = async ({ data }) => {
  try {
    if (data.map) {
      await Promise.all([weights("model").then(ICONS.setModel), weights("faces").then(ICONS.setFaces), weights("hud").then(COMPS.setHud)]);
      const models = { [data.map]: P.mapModel(data.map, data.picture) };
      reader = makeReader(models, (px, last) => F.findMinimap(px, models, { name: last.name, rots: [last.rot, (last.rot + 2) % 4] }), data.fit);
      postMessage({ ready: true });
    } else {
      const out = await reader.read(data.raw, data.t);
      postMessage({ frame: out?.frame || null, flat: out && data.preview ? out.flat : null });
    }
  } catch (err) { postMessage({ error: String(err?.message || err) }); }
};
