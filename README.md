# ValoStratbook (formerly Anti-Strat Vault)

A note-taking app for Valorant esports coaches to organize anti-strat notes on enemy teams, map by map, side by side (Attack/Defense).

- Pure static site — no server, no database, no monthly cost.
- Everything is saved in the browser's local storage on whatever device you're using it on.
- Use the **Export** button (bottom of the sidebar) to download a backup file, and **Import** to load it on another device or browser.

## Hosting

Live at **https://valostratbook.pages.dev**. GitHub Pages still builds the site from `main` (declare77.github.io/anti-strat-vault), and a Cloudflare Pages project (`valostratbook`) serves that build at the pages.dev address through a small Worker, so nothing needs redeploying on Cloudflare.

The old GitHub address forwards visitors to the new one; `move.js` carries their saved notes, license and settings (the `antiStratVault_*` keys, which keep that name) across in the link. Add `?stay` to the old address to open the old copy. Saved replays (IndexedDB) don't move.

`valreplays.pages.dev` is a separate Cloudflare Pages project: a landing page for the free Replay Room.

This is deployed as a free static site on GitHub Pages. To update it after Claude (or anyone) makes changes to `index.html`, `splash/`, or `minimaps/`, just commit and push to the `main` branch — Pages redeploys automatically within a minute or two.

## Local preview

No build step needed. From this folder, run:

```
python3 -m http.server 8000
```

then open `http://localhost:8000/` in a browser.

## Replays (`replays/`)

The Replays page plays VALORANT replay files (`.vrf`, from `%LOCALAPPDATA%\VALORANT\Saved\Demos`) on the minimap. It runs inside the Stratbook in a frame (`replays/index.html`), reads the file in the browser with [vrfkit](https://github.com/yakisoba0728/vrfkit) compiled to WebAssembly, and uploads nothing.

- **Name:** set in `replays/brand.js` (`name`), used by the sidebar, the welcome card and the replay page.
- **Plans:** also in `replays/brand.js` (`plans`). Free watches replays; Solo keeps them in the browser (IndexedDB, gzipped parsed match) and pins a moment to a strat as a map diagram; Team shares matches with a strat book's players.
- **Team library:** stored in Firestore under `sharedTeams/{code}/replays/{id}` with the gzipped match split into `chunks/{n}`. Publish `firestore.rules` from this repo in the Firebase console to turn it on.
- Source of the player: declare77/vrf-viewer (main, Dec 19 2026: Gekko's Dizzy and the other Gekko fixes). vrfkit is Apache-2.0; its licence and notice are in `replays/third_party/vrfkit/`.
