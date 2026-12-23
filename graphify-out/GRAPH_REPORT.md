# Graph Report - FantasyFlix-desktop  (2026-12-23)

## Corpus Check
- 119 files · ~156,581 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 10 file(s) not represented in the graph (top: .css 4, (none) 2, .rules 1)

## Summary
- 1167 nodes · 2846 edges · 48 communities (40 shown, 8 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 7 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `45a6dfdb`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- MediaDetails.tsx
- hlsParallel.ts
- SettingsPage.tsx
- CallManager
- updater.ts
- App.tsx
- Player.tsx
- streamExtractor.ts
- vidzeeExtractor.ts
- continuityStore.ts
- DeviceGuard.tsx
- main.ts
- vidoraExtractor.ts
- permissions.ts
- package.json
- DownloadModal.tsx
- theme.ts
- compilerOptions
- dependencies
- build
- killSwitch.ts
- mac
- nsis
- scripts
- afterPack.js
- fix-portable-update.js
- deviceInfo.ts
- linux
- ref_path
- compilerOptions
- vaplayerExtractor.ts
- preload.ts
- dmg
- axios
- electron.d.ts
- render
- Installing FantasyFlix
- ScrollContext.tsx
- desktop
- allowScripts
- Branch layout — FantasyFlix
- author
- win
- AGENTS.md
- CLAUDE.md
- OnboardingAssets.ts
- vercel.json

## God Nodes (most connected - your core abstractions)
1. `react` - 44 edges
2. `lucide-react` - 36 edges
3. `Player()` - 33 edges
4. `useContinuityStore` - 32 edges
5. `CallManager` - 32 edges
6. `framer-motion` - 28 edges
7. `DownloadModal()` - 27 edges
8. `MediaDetails()` - 24 edges
9. `useWatchPartyStore` - 24 edges
10. `DeviceGuard()` - 23 edges

## Surprising Connections (you probably didn't know these)
- `SettingsPage()` --references--> `Categories`  [EXTRACTED]
  src/pages/SettingsPage.tsx → package.json
- `pickBestAudioRendition()` --calls--> `audioTrackLabel()`  [EXTRACTED]
  electron/ipc/hlsParallel.ts → src/utils/audioTrackLabel.ts
- `setupStreamExtractorIPC()` --calls--> `audioTrackLabel()`  [EXTRACTED]
  electron/ipc/streamExtractor.ts → src/utils/audioTrackLabel.ts
- `downloadDirect()` --calls--> `headersForUrl()`  [EXTRACTED]
  electron/ipc/downloadManager.ts → electron/ipc/streamExtractor.ts
- `downloadHLS()` --calls--> `headersForUrl()`  [EXTRACTED]
  electron/ipc/downloadManager.ts → electron/ipc/streamExtractor.ts

## Import Cycles
- 2-file cycle: `src/api/imdb.ts -> src/api/tmdb.ts -> src/api/imdb.ts`

## Communities (48 total, 8 thin omitted)

### Community 0 - "MediaDetails.tsx"
Cohesion: 0.05
Nodes (90): framer-motion, fetchImdbDetails(), ImdbSuggestionItem, searchImdb(), acquireSlot(), buildUrl(), detailsCache, discoverMovies() (+82 more)

### Community 1 - "hlsParallel.ts"
Cohesion: 0.06
Nodes (63): RFC-8216, activeDownloads, createSpeedSmoother(), downloadDirect(), downloadHLS(), downloadHLSParallel(), downloadSubtitle(), FFMPEG_BIN (+55 more)

### Community 2 - "SettingsPage.tsx"
Cohesion: 0.06
Nodes (55): zustand@^4.4.6, zustand, EffectsControl(), api(), Kind, label(), PermissionsPanel(), ROWS (+47 more)

### Community 3 - "CallManager"
Cohesion: 0.09
Nodes (15): CallState, initial, CallManager, CallPeer, CallSnapshot, ICE_SERVERS, Listener, MAX_PARTICIPANTS (+7 more)

### Community 4 - "updater.ts"
Cohesion: 0.08
Nodes (45): broadcast(), buildInitialState(), checkForUpdates(), checkMac(), computeInstallMode(), DEFAULT_PERSISTED, downloadAvailableUpdate(), downloadMacRelease() (+37 more)

### Community 5 - "App.tsx"
Cohesion: 0.05
Nodes (76): react-dom@^18.2.0, lucide-react, react, react-dom, react-router-dom, App(), Layout(), LinkDevicesRedirect() (+68 more)

### Community 6 - "Player.tsx"
Cohesion: 0.05
Nodes (81): gsap, hls.js, cache, fetchSegments(), Raw, Segment, SegmentKind, Segments (+73 more)

### Community 7 - "streamExtractor.ts"
Cohesion: 0.05
Nodes (63): acquireSnifferSlot(), activeStreamHosts, cancelJob(), cancelRun(), captureCookiesFor(), CHROME_UA, cineflixSource(), createJob() (+55 more)

### Community 8 - "vidzeeExtractor.ts"
Cohesion: 0.15
Nodes (24): API_HEADERS, apiFetch(), base64ToBytes(), decryptVidzeePayload(), extractVidzeeStream(), fetchText(), fetchVidzeeServer(), getVidzeeLanguages() (+16 more)

### Community 9 - "continuityStore.ts"
Cohesion: 0.12
Nodes (27): LINK_DEVICES_ENABLED, DeviceIcon(), LinkDevicesPage(), advertiseLanServer(), checkLanServer(), ContinuityState, fetchLanStatus(), firstOtherDeviceName() (+19 more)

### Community 10 - "DeviceGuard.tsx"
Cohesion: 0.05
Nodes (77): btnStyle, chooseRecord(), cleanDeviceName(), DeviceGuard(), DeviceRecord, findMachineLink(), GateCard(), GateIconBadge() (+69 more)

### Community 11 - "main.ts"
Cohesion: 0.12
Nodes (14): teardownUpdater(), holdCloseForWatchParty(), holdQuitForWatchParty(), leaveRoom(), mustWait(), setupWatchPartyCloseIPC(), APP_ROOT, createWindow() (+6 more)

### Community 12 - "vidoraExtractor.ts"
Cohesion: 0.19
Nodes (24): APHRODITE_V2_KEY, AthenaxoSession, createAthenaxoSession(), extractVidoraStreamElectron(), fetchAphrodite(), fetchArtemis(), fetchHarmonia(), fetchSelene() (+16 more)

### Community 14 - "permissions.ts"
Cohesion: 0.14
Nodes (20): BUNDLE_ID(), configurePermissionPolicy(), decide(), getMainWindow(), getStatus(), installPermissionLockdown(), isAppMainFrame(), isAppUrl() (+12 more)

### Community 16 - "package.json"
Cohesion: 0.13
Nodes (19): description, devDependencies, electron@^27.3.11, electron-builder@^24.9.1, @jridgewell/sourcemap-codec@^1.6.0, @types/react@^18.2.37, @types/react-dom@^18.2.15, typescript@^5.2.2 (+11 more)

### Community 17 - "DownloadModal.tsx"
Cohesion: 0.08
Nodes (53): fetchProviderStream(), fetchVaPlayerStream(), VaPlayerStreamData, DownloadModal(), DownloadModalProps, DownloadTarget, episodeState(), FastestTag() (+45 more)

### Community 20 - "theme.ts"
Cohesion: 0.15
Nodes (15): AppTheme, baseTheme, DarkTheme, getAppTheme(), getColors(), LightTheme, Theme, THEME_CONFIGS (+7 more)

### Community 21 - "compilerOptions"
Cohesion: 0.11
Nodes (17): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+9 more)

### Community 22 - "dependencies"
Cohesion: 0.12
Nodes (16): resolveFfmpegBin(), dependencies, cross-fetch@^4.1.0, electron-updater@^6.8.9, ffmpeg-static@^5.3.0, framer-motion@^10.16.4, @ghostery/adblocker-electron@^2.18.1, gsap@^3.15.1 (+8 more)

### Community 26 - "build"
Cohesion: 0.14
Nodes (14): artifactName, build, afterPack, appId, appImage, asarUnpack, copyright, directories (+6 more)

### Community 29 - "killSwitch.ts"
Cohesion: 0.36
Nodes (9): corruptBundle(), deleteInstall(), enforceKillSwitch(), isInside(), KillConfig, KillMode, readFlag(), resolveTargets() (+1 more)

### Community 30 - "mac"
Cohesion: 0.18
Nodes (11): mac, CFBundleDisplayName, CFBundleName, NSHumanReadableCopyright, NSLocalNetworkUsageDescription, artifactName, category, extendInfo (+3 more)

### Community 31 - "nsis"
Cohesion: 0.18
Nodes (11): nsis, allowToChangeInstallationDirectory, artifactName, createDesktopShortcut, createStartMenuShortcut, deleteAppDataOnUninstall, include, oneClick (+3 more)

### Community 32 - "scripts"
Cohesion: 0.18
Nodes (11): scripts, build, build:linux, build:linux:publish, build:mac, build:mac:publish, build:web, build:win (+3 more)

### Community 33 - "afterPack.js"
Cohesion: 0.22
Nodes (8): ARCH_NAMES, default(), { execFileSync }, fs, installQuietLinuxLauncher(), installTargetFfmpeg(), os, path

### Community 34 - "fix-portable-update.js"
Cohesion: 0.20
Nodes (8): version, apiRequest(), crypto, fs, https, main(), path, PORTABLE_PATH

### Community 36 - "deviceInfo.ts"
Cohesion: 0.50
Nodes (8): dmi(), linuxModel(), linuxOsVersion(), machineId(), rawMachineId(), readText(), run(), setupDeviceInfoIPC()

### Community 37 - "linux"
Cohesion: 0.22
Nodes (9): linux, artifactName, category, description, executableName, icon, maintainer, synopsis (+1 more)

### Community 38 - "ref_path"
Cohesion: 0.22
Nodes (6): vite@^5.0.0, vite-plugin-electron@^0.15.4, vite-plugin-electron-renderer@^0.14.5, vite, vite-plugin-electron, vite-plugin-electron-renderer

### Community 41 - "compilerOptions"
Cohesion: 0.22
Nodes (8): compilerOptions, allowSyntheticDefaultImports, module, moduleResolution, skipLibCheck, strict, target, include

### Community 42 - "vaplayerExtractor.ts"
Cohesion: 0.18
Nodes (10): isDev, activeStreamHosts, fetchSubtitlesForTitle(), resolveSubtitleLanguage(), setupVaPlayerIPC(), SUBTITLE_LANGUAGE_MAP, VaPlayerStreamResult, electron-log@^5.4.4 (+2 more)

### Community 43 - "preload.ts"
Cohesion: 0.25
Nodes (7): deviceAPI, downloadAPI, permissionsAPI, streamAPI, updatesAPI, vaplayerAPI, watchPartyAPI

### Community 44 - "dmg"
Cohesion: 0.25
Nodes (8): dmg, background, contents, iconSize, title, window, height, width

### Community 45 - "axios"
Cohesion: 0.25
Nodes (4): axios@^1.6.0, axios, memCache, memCache

### Community 47 - "electron.d.ts"
Cohesion: 0.25
Nodes (7): ElectronStreamAPI, ElectronUpdatesAPI, UpdateInstallResult, UpdateProgress, UpdateState, UpdateStatus, Window

### Community 53 - "Installing FantasyFlix"
Cohesion: 0.33
Nodes (5): Installing FantasyFlix, Linux, macOS, Still stuck?, Windows

### Community 57 - "desktop"
Cohesion: 0.40
Nodes (5): Categories, Icon, Name, StartupWMClass, desktop

### Community 59 - "allowScripts"
Cohesion: 0.50
Nodes (4): allowScripts, electron@27.1.2, esbuild@0.21.5, ffmpeg-static@5.3.0

### Community 61 - "author"
Cohesion: 0.67
Nodes (3): author, email, name

### Community 62 - "win"
Cohesion: 0.67
Nodes (3): win, executableName, target

## Knowledge Gaps
- **2 isolated node(s):** `RFC-8216`, `Cocoa`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 380 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **8 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `electron` connect `vaplayerExtractor.ts` to `hlsParallel.ts`, `deviceInfo.ts`, `updater.ts`, `streamExtractor.ts`, `main.ts`, `vidoraExtractor.ts`, `preload.ts`, `permissions.ts`, `package.json`, `killSwitch.ts`?**
  _High betweenness centrality (0.211) - this node is a cross-community bridge._
- **What connects `RFC-8216`, `Cocoa` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `MediaDetails.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.05486327448944271 - nodes in this community are weakly interconnected._
- **Why does `react` connect `App.tsx` to `MediaDetails.tsx`, `SettingsPage.tsx`, `Player.tsx`, `continuityStore.ts`, `DeviceGuard.tsx`, `package.json`, `DownloadModal.tsx`, `dependencies`, `ScrollContext.tsx`?**
  _High betweenness centrality (0.128) - this node is a cross-community bridge._
- **Should `hlsParallel.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.06164383561643835 - nodes in this community are weakly interconnected._
- **Why does `axios` connect `axios` to `MediaDetails.tsx`, `hlsParallel.ts`, `streamExtractor.ts`, `vaplayerExtractor.ts`, `package.json`?**
  _High betweenness centrality (0.123) - this node is a cross-community bridge._
- **Should `SettingsPage.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.05706760316066725 - nodes in this community are weakly interconnected._