// ValoStratbook moved from declare77.github.io/anti-strat-vault to valostratbook.pages.dev.
//
// Browsers keep saved data per address, so the move carries it along:
// - On the old address, this packs everything the app saved in this browser (the
//   antiStratVault_* keys: notes, license, device, theme, map rotation) into the link
//   to the new address, gzipped, after the # so it never reaches a server.
// - On the new address, it writes those keys before the app starts, never over a
//   key the new address already has, then reloads with a clean link.
// Add ?stay to the old address to open the old copy without moving.
// Saved replays (IndexedDB) are too big for a link and stay on the old address.
(function () {
  var NEW = "https://valostratbook.pages.dev";
  var OLD_HOST = "declare77.github.io";
  var PREFIX = "antiStratVault_";
  var TAG = "#vsb-move=";
  var MAX_LINK = 1500000; // characters; browsers take ~2 MB links

  function toB64u(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function fromB64u(s) {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function pipe(bytes, stream) {
    return new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }
  function hide() { document.documentElement.style.visibility = "hidden"; }
  function show() { document.documentElement.style.visibility = ""; }

  // ----- Old address: move to the new one, taking this browser's saved data along.
  if (location.hostname === OLD_HOST && !/[?&]stay\b/.test(location.search)) {
    var path = location.pathname.replace(/^\/anti-strat-vault/, "") || "/";
    var dest = NEW + path + location.search;
    var data = {}, n = 0;
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(PREFIX) === 0) { data[k] = localStorage.getItem(k); n++; }
      }
    } catch (e) { /* storage blocked: nothing to carry */ }
    if (!n || typeof CompressionStream === "undefined") { location.replace(dest + location.hash); return; }

    window.__vsbHold = true; // the app waits (see boot) while this runs
    hide();
    var json = JSON.stringify({ v: 1, hash: location.hash, ls: data });
    pipe(new TextEncoder().encode(json), new CompressionStream("gzip"))
      .then(function (gz) {
        var packed = toB64u(gz);
        if (packed.length > MAX_LINK) throw new Error("too big");
        location.replace(dest + TAG + packed);
      })
      .catch(function () {
        // Too much to fit in a link: stay here and ask for Export / Import instead.
        window.__vsbHold = false;
        show();
        if (typeof window.__vsbResume === "function") window.__vsbResume();
        window.__vsbTooBig = true;
        document.addEventListener("DOMContentLoaded", function () {
          var b = document.createElement("div");
          b.setAttribute("role", "status");
          b.style.cssText = "position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:9999;max-width:560px;" +
            "background:#1b2733;color:#e8edf2;border:1px solid #ff4655;border-radius:8px;padding:12px 16px;font:14px/1.45 system-ui,sans-serif;box-shadow:0 8px 30px #0008";
          b.innerHTML = "<b>ValoStratbook has moved</b> to <a style=\"color:#ff6b77\" href=\"" + NEW + "\">valostratbook.pages.dev</a>. " +
            "Your notes are too big to move by themselves: press <b>Export</b> in the sidebar here, then <b>Import</b> that file on the new site.";
          document.body.appendChild(b);
        });
      });
    return;
  }

  // ----- New address: bring in what the old address sent, then start clean.
  if (location.hash.indexOf(TAG) === 0) {
    window.__vsbHold = true;
    hide();
    var packed = location.hash.slice(TAG.length), back = "";
    var clean = function () { history.replaceState(null, "", location.pathname + location.search + back); location.reload(); };
    var p = typeof DecompressionStream === "undefined" ? Promise.reject(new Error("no gzip"))
      : pipe(fromB64u(packed), new DecompressionStream("gzip"));
    p.then(function (raw) {
      var msg = JSON.parse(new TextDecoder().decode(raw));
      back = typeof msg.hash === "string" && msg.hash.indexOf(TAG) !== 0 ? msg.hash : "";
      var ls = msg.ls || {};
      Object.keys(ls).forEach(function (k) {
        if (k.indexOf(PREFIX) !== 0 || typeof ls[k] !== "string") return;
        try { if (localStorage.getItem(k) === null) localStorage.setItem(k, ls[k]); } catch (e) { /* full or blocked */ }
      });
      try { localStorage.setItem(PREFIX + "movedFrom", OLD_HOST + " " + new Date().toISOString()); } catch (e) {}
    }).catch(function (e) { console.warn("ValoStratbook: couldn't bring saved data from the old address", e); })
      .then(clean);
  }
})();
