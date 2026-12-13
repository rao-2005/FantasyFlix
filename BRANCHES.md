# Branch layout — FantasyFlix

This repo is **one repo, one platform per branch**. Each branch holds exactly one
platform, with that platform's project at the repository root. Branches are *parallel*,
not meant to be merged into each other.

| Branch       | Platform              | Stack                      | Was (pre-split path) |
|--------------|-----------------------|----------------------------|----------------------|
| `main`       | Phone app (iOS/Android) | React Native + Expo      | repo root            |
| `desktop`    | Windows/macOS desktop | Electron + Vite + React    | `Flix_Win/`          |
| `android-tv` | Android TV            | Kotlin + Gradle            | `Flix_AndTV/`        |
| `pwa`        | Progressive web app   | Vite + React (ABANDONED 2026-12-04) | `Flix_PWA/` |
| `webos`      | LG webOS TV           | Desktop renderer + Node JS service | new 2026-12-13 |

## Rules for AI agents and contributors

1. **Pick the branch by platform before you edit anything.** Desktop work belongs on
   `desktop`, never on `main`. Run `git branch --show-current` first.
2. **Never re-add another platform's folder.** `Flix_Win/`, `Flix_AndTV/` and `Flix_PWA/`
   no longer exist on any branch; that code is now at the root of its own branch.
3. **Do not merge platform branches into `main` or into each other.** They have disjoint
   trees — a merge would delete the other platform. Cherry-pick shared fixes instead.
4. **Shared changes** (provider configs, extraction logic reused across platforms) are
   applied per branch, by cherry-pick or by hand. There is no shared-code branch.
5. **pnpm only** — never `npm install` / `yarn` / `bun install`. No `package-lock.json`.
6. **Exports** go to `exports/<platform>/`; keep only the latest per platform and delete
   the previous export on every new one.
7. Split performed 2026-11-25 from `main` at `5eae5a9`; full pre-split history is reachable
   from every branch, so `git log --follow <file>` still works across the move.
