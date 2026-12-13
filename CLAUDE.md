# CLAUDE.md — `webos` branch

**This branch contains ONLY the LG webOS TV app** (the desktop React renderer in a webOS web-app
package). Created 2026-12-13.

- Right branch for: `app/appinfo.json`, `web-shim/`, `scripts/`, webOS packaging (`.ipk`), the
  webOS Node service (`service/`, when added).
- WRONG branch for phone (`main`), desktop (`desktop`), Android TV (`android-tv`). The `pwa` branch
  is abandoned: never touch it. Do not add other platforms' folders here.
- UI source is NOT in this branch: `scripts/build-web.sh` builds the `desktop` branch renderer from
  a sibling worktree `../FantasyFlix-desktop` (override with `FLIX_DESKTOP_DIR`).
- pnpm only. Exports go to `exports/webos/`, latest only (scripts/package-ipk.sh does this).
- No merges between platform branches; cherry-pick or copy shared fixes by hand (see BRANCHES.md).
