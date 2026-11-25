# CLAUDE.md — `android-tv` branch

**This branch contains ONLY the Android TV app** (Kotlin + Gradle).
Formerly `Flix_AndTV/` on `main`; now at the repository root.

- You are on the right branch for: Leanback/TV UI, `app/src/main/java/app/fantasyflix/tv/`,
  the extraction bridge (`bridge/ExtractBridge.kt`, `StreamProxy.kt`, `StreamSniffer.kt`),
  `web-shim/`, Gradle config, TV signing and release APKs.
- You are on the WRONG branch for phone (`main`), desktop (`desktop`), PWA (`pwa`).
  Switch branches — do not add those platforms here.
- Build with `./gradlew`. Signing keys live outside the repo and are gitignored — never commit
  `keystore.properties`, `local.properties`, `*.jks`, or `FantasyFlix-TV-Signing/`.
- Read `BRANCHES.md` for the full platform/branch map and the no-merge rule.
