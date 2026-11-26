# AGENTS.md — `main` branch

**This branch contains ONLY the phone app** (React Native + Expo, iOS + Android).

- You are on the right branch for: `app/`, `components/`, `store/`, `hooks/`, `utils/`,
  `android/`, `ios/`, `app.json`, `eas.json`, OTA updates, `tmdb-proxy/`.
- You are on the WRONG branch for:
  - desktop (Electron) -> `git switch desktop`
  - Android TV (Kotlin) -> `git switch android-tv`
  - PWA (Vite web) -> `git switch pwa`
  The folders `Flix_Win/`, `Flix_AndTV/` and `Flix_PWA/` were removed from this branch on
  2026-11-25 and now live at the root of their own branches. **Do not recreate them here.**
- pnpm only (never npm/yarn/bun install). RN/Expo requires `node-linker=hoisted` in `.npmrc`.
- Exports go to `exports/<platform>/`; keep only the latest and delete the previous one.
- Read `BRANCHES.md` for the full platform/branch map and the no-merge rule.
