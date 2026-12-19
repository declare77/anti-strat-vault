// Replays kept in this browser's Vault (IndexedDB). Only the parsed match is kept, gzipped,
// so a 60 MB replay file becomes a small record that still opens after Valorant deletes the file.
const DB = "antiStratVault_replays";
let dbP = null;

function db() {
  dbP ??= new Promise((res, rej) => {
    const q = indexedDB.open(DB, 1);
    q.onupgradeneeded = () => {
      const d = q.result;
      d.createObjectStore("meta", { keyPath: "id" });
      d.createObjectStore("data");
    };
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
  return dbP;
}
const done = tx => new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error); });
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function gzip(obj) {
  const s = new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream("gzip"));
  return await new Response(s).blob();
}
export async function gunzip(blob) {
  const s = blob.stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(s).text());
}

// Same match saved twice is one record: keyed on the map, round count and match length.
export function matchKey(raw) {
  const end = Math.max(...raw.rounds.map(r => r.end));
  return [raw.map?.mapUrl || raw.map?.name || "map", raw.rounds.length, Math.round(end), raw.players.length].join("|");
}

export async function list() {
  const d = await db();
  const all = await req(d.transaction("meta").objectStore("meta").getAll());
  return all.sort((a, b) => b.savedAt - a.savedAt);
}

export async function has(raw) {
  const d = await db();
  return !!(await req(d.transaction("meta").objectStore("meta").get(matchKey(raw))));
}

export async function save(raw, info) {
  const d = await db(), id = matchKey(raw), blob = await gzip(raw);
  const meta = { id, savedAt: Date.now(), bytes: blob.size, ...info };
  const tx = d.transaction(["meta", "data"], "readwrite");
  tx.objectStore("meta").put(meta);
  tx.objectStore("data").put(blob, id);
  await done(tx);
  return meta;
}

export async function load(id) {
  const d = await db();
  const blob = await req(d.transaction("data").objectStore("data").get(id));
  if (!blob) throw new Error("This saved replay is missing from this browser.");
  return gunzip(blob);
}

export async function remove(id) {
  const d = await db(), tx = d.transaction(["meta", "data"], "readwrite");
  tx.objectStore("meta").delete(id);
  tx.objectStore("data").delete(id);
  await done(tx);
}
