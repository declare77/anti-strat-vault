// The replay feature's name and plan rules, in one place for the Vault and the replay page.
// Change `name` here to rebrand it everywhere.
window.ASV_REPLAYS = {
  name: 'Replay Room',
  tagline: 'Rewatch your matches round by round on the minimap',
  // Which plan each replay feature needs: 'free' | 'solo' | 'team'.
  plans: {
    watch: 'free', stack: 'free',    // open a replay file and watch it (nothing kept)
    save: 'solo',     // keep replays in this browser's Vault, after Valorant deletes the file
    pin: 'solo',      // pin a moment to a strat as a map diagram (syncs to players on shared Team books)
    share: 'team'     // shared replay library for the whole roster
  },
  folder: '%LOCALAPPDATA%\\VALORANT\\Saved\\Demos'
};
