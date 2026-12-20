# Graph Report - FantasyFlix-desktop  (2026-12-20)

## Corpus Check
- 118 files · ~147,027 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 9 file(s) not represented in the graph (top: .css 3, (none) 2, .rules 1)

## Summary
- 1102 nodes · 2640 edges · 68 communities (59 shown, 9 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 5 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `1fae4050`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- MediaDetails.tsx
- hlsParallel.ts
- SettingsPage.tsx
- CallManager
- updater.ts
- helpers.ts
- CustomVideoPlayer.tsx
- streamExtractor.ts
- react
- continuityStore.ts
- DeviceGuard.tsx
- main.ts
- vidoraExtractor.ts
- Player.tsx
- permissions.ts
- usageBudget.ts
- package.json
- DownloadModal.tsx
- firestoreRest.ts
- vidukiExtractor.ts
- theme.ts
- compilerOptions
- dependencies
- App.tsx
- watchPartyStore.ts
- RegionControl.tsx
- build
- providerStore.ts
- setupStreamExtractorIPC
- killSwitch.ts
- mac
- nsis
- scripts
- afterPack.js
- fix-portable-update.js
- HistoryPage.tsx
- deviceInfo.ts
- linux
- ref_path
- ErrorBoundary
- WatchPartyModal.tsx
- compilerOptions
- vaplayerExtractor.ts
- preload.ts
- dmg
- axios
- ScrubPreview.tsx
- electron.d.ts
- releaseGate.ts
- render
- logger.ts
- segmentsApi.ts
- ServerSearchScreen.tsx
- Installing FantasyFlix
- ScrollContext.tsx
- debugLog.ts
- probeOne
- desktop
- ThemeContext.tsx
- allowScripts
- Branch layout — FantasyFlix
- author
- win
- AGENTS.md
- CLAUDE.md
- OnboardingAssets.ts
- vercel.json

## God Nodes (most connected - your core abstractions)
1. `react` - 45 edges
2. `lucide-react` - 36 edges
3. `Player()` - 33 edges
4. `useContinuityStore` - 32 edges
5. `CallManager` - 32 edges
6. `framer-motion` - 28 edges
7. `MediaDetails()` - 24 edges
8. `useWatchPartyStore` - 24 edges
9. `DeviceGuard()` - 23 edges
10. `CustomVideoPlayer()` - 22 edges

## Surprising Connections (you probably didn't know these)
- `SettingsPage()` --references--> `Categories`  [EXTRACTED]
  FantasyFlix-desktop/src/pages/SettingsPage.tsx → FantasyFlix-desktop/package.json
- `setupStreamExtractorIPC()` --calls--> `extractFilmuStreamElectron()`  [EXTRACTED]
  FantasyFlix-desktop/electron/ipc/streamExtractor.ts → FantasyFlix-desktop/electron/ipc/filmuExtractor.ts
- `setupStreamExtractorIPC()` --calls--> `extractVidoraStreamElectron()`  [EXTRACTED]
  FantasyFlix-desktop/electron/ipc/streamExtractor.ts → FantasyFlix-desktop/electron/ipc/vidoraExtractor.ts
- `setupStreamExtractorIPC()` --calls--> `extractVidukiStreamElectron()`  [EXTRACTED]
  FantasyFlix-desktop/electron/ipc/streamExtractor.ts → FantasyFlix-desktop/electron/ipc/vidukiExtractor.ts
- `downloadMacRelease()` --calls--> `downloadRelease()`  [EXTRACTED]
  FantasyFlix-desktop/electron/ipc/updater.ts → FantasyFlix-desktop/electron/ipc/updaterMac.ts

## Import Cycles
- 2-file cycle: `FantasyFlix-desktop/src/api/imdb.ts -> FantasyFlix-desktop/src/api/tmdb.ts -> FantasyFlix-desktop/src/api/imdb.ts`

## Communities (68 total, 9 thin omitted)

### Community 0 - "MediaDetails.tsx"
Cohesion: 0.07
Nodes (67): fetchImdbDetails(), ImdbSuggestionItem, searchImdb(), acquireSlot(), buildUrl(), detailsCache, discoverMovies(), fetchByProvider() (+59 more)

### Community 1 - "hlsParallel.ts"
Cohesion: 0.07
Nodes (52): RFC-8216, activeDownloads, createSpeedSmoother(), downloadDirect(), downloadHLS(), downloadHLSParallel(), downloadSubtitle(), FFMPEG_BIN (+44 more)

### Community 2 - "SettingsPage.tsx"
Cohesion: 0.07
Nodes (44): zustand@^4.4.6, zustand, EffectsControl(), api(), Kind, label(), PermissionsPanel(), ROWS (+36 more)

### Community 3 - "CallManager"
Cohesion: 0.08
Nodes (19): BTN(), CallPanel(), MediaTile(), CallState, initial, useCallStore, CallManager, CallPeer (+11 more)

### Community 4 - "updater.ts"
Cohesion: 0.08
Nodes (46): broadcast(), buildInitialState(), checkForUpdates(), checkMac(), computeInstallMode(), DEFAULT_PERSISTED, downloadAvailableUpdate(), downloadMacRelease() (+38 more)

### Community 5 - "helpers.ts"
Cohesion: 0.11
Nodes (42): episodeLabel(), findOfflineCopy(), formatBytes(), formatSpeed(), getSavedWatchProgress(), isActiveStatus(), norm(), offlineNavigation() (+34 more)

### Community 6 - "CustomVideoPlayer.tsx"
Cohesion: 0.15
Nodes (30): gsap, BufferingIndicator(), canonLang(), convertToWebVttBlobUrl(), CustomVideoPlayer(), findAudioTrack(), KNOWN_LANGS, LANG_ALIASES (+22 more)

### Community 7 - "streamExtractor.ts"
Cohesion: 0.08
Nodes (27): acquireSnifferSlot(), activeStreamHosts, captureCookiesFor(), CHROME_UA, dropHeader(), ExtractedStreamResult, ExtractParams, hostCookies (+19 more)

### Community 8 - "react"
Cohesion: 0.16
Nodes (20): framer-motion, lucide-react, react, react-router-dom, etaLabel(), formatBytes(), UpdatePrompt(), DeviceIcon() (+12 more)

### Community 9 - "continuityStore.ts"
Cohesion: 0.13
Nodes (25): LINK_DEVICES_ENABLED, advertiseLanServer(), checkLanServer(), ContinuityState, fetchLanStatus(), firstOtherDeviceName(), generateDeviceId(), generateGroupId() (+17 more)

### Community 10 - "DeviceGuard.tsx"
Cohesion: 0.15
Nodes (26): btnStyle, chooseRecord(), cleanDeviceName(), DeviceGuard(), DeviceRecord, findMachineLink(), GateCard(), GateIconBadge() (+18 more)

### Community 11 - "main.ts"
Cohesion: 0.12
Nodes (15): isDev, holdCloseForWatchParty(), holdQuitForWatchParty(), leaveRoom(), mustWait(), setupWatchPartyCloseIPC(), APP_ROOT, createWindow() (+7 more)

### Community 12 - "vidoraExtractor.ts"
Cohesion: 0.19
Nodes (24): APHRODITE_V2_KEY, AthenaxoSession, createAthenaxoSession(), extractVidoraStreamElectron(), fetchAphrodite(), fetchArtemis(), fetchHarmonia(), fetchSelene() (+16 more)

### Community 13 - "Player.tsx"
Cohesion: 0.16
Nodes (21): fetchSegments(), applyProbeOrder(), cancelStreamRun(), ExtractedStreamData, fetchProviderStream(), fetchSubtitleContent(), fetchSubtitlesForTitle(), probeStream() (+13 more)

### Community 14 - "permissions.ts"
Cohesion: 0.14
Nodes (20): BUNDLE_ID(), configurePermissionPolicy(), decide(), getMainWindow(), getStatus(), installPermissionLockdown(), isAppMainFrame(), isAppUrl() (+12 more)

### Community 15 - "usageBudget.ts"
Cohesion: 0.19
Nodes (19): BLOCK_NEW_AT, BudgetLevel, END_ALL_AT, levelFor(), raise(), RANK, reportUsage(), resetTimeText() (+11 more)

### Community 16 - "package.json"
Cohesion: 0.13
Nodes (19): description, devDependencies, electron@^27.3.11, electron-builder@^24.9.1, @jridgewell/sourcemap-codec@^1.6.0, @types/react@^18.2.37, @types/react-dom@^18.2.15, typescript@^5.2.2 (+11 more)

### Community 17 - "DownloadModal.tsx"
Cohesion: 0.17
Nodes (18): measureStreamQuality(), detectQuality(), DownloadModal(), DownloadModalProps, DownloadTarget, FastestTag(), formatDownloadSize(), formatRuntime() (+10 more)

### Community 18 - "firestoreRest.ts"
Cohesion: 0.29
Nodes (19): useProviderStore, debugLog(), addToCounters(), commitDocuments(), deleteDocument(), deleteIdleDocuments(), DocResult, DocumentWrite (+11 more)

### Community 19 - "vidukiExtractor.ts"
Cohesion: 0.20
Nodes (16): clearSession(), decodeWire(), extractVidukiStreamElectron(), getAltcha(), getRandomBytes(), getSession(), getWasm(), hexToBytes() (+8 more)

### Community 20 - "theme.ts"
Cohesion: 0.15
Nodes (15): AppTheme, baseTheme, DarkTheme, getAppTheme(), getColors(), LightTheme, Theme, THEME_CONFIGS (+7 more)

### Community 21 - "compilerOptions"
Cohesion: 0.11
Nodes (18): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+10 more)

### Community 22 - "dependencies"
Cohesion: 0.12
Nodes (17): resolveFfmpegBin(), dependencies, cross-fetch@^4.1.0, electron-updater@^6.8.9, ffmpeg-static@^5.3.0, framer-motion@^10.16.4, @ghostery/adblocker-electron@^2.18.1, gsap@^3.15.1 (+9 more)

### Community 23 - "App.tsx"
Cohesion: 0.27
Nodes (14): App(), Layout(), LinkDevicesRedirect(), NAV_ITEMS, NavigationRail(), NetworkStatusGuard(), WatchPartyRedirect(), ContinuityBanner() (+6 more)

### Community 24 - "watchPartyStore.ts"
Cohesion: 0.17
Nodes (13): Props, ROW, WatchPartyNotice(), WatchPartyPage(), FAST_PLAYBACK, roomDocument(), RoomDocument, SavedRoom (+5 more)

### Community 25 - "RegionControl.tsx"
Cohesion: 0.30
Nodes (12): OPTIONS, RegionControl(), clearRegionalCache(), RegionMode, RegionState, resolveRegion(), useRegionStore, COUNTRIES (+4 more)

### Community 26 - "build"
Cohesion: 0.14
Nodes (14): artifactName, build, afterPack, appId, appImage, asarUnpack, copyright, directories (+6 more)

### Community 27 - "providerStore.ts"
Cohesion: 0.24
Nodes (8): arrangeProviders(), DEFAULT_PROVIDER_ID, HIDDEN_PROVIDER_IDS, PINNED_FIRST_PROVIDER_IDS, PROVIDER_CONFIG_URL, ProviderConfig, ProviderRemoteConfig, ProviderState

### Community 28 - "setupStreamExtractorIPC"
Cohesion: 0.20
Nodes (11): cancelJob(), cancelRun(), createJob(), decryptVidRockCiphertext(), fetchSubtitlesForTitle(), finishJob(), getImdbId(), getTmdbId() (+3 more)

### Community 29 - "killSwitch.ts"
Cohesion: 0.31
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
Cohesion: 0.22
Nodes (8): version, apiRequest(), crypto, fs, https, main(), path, PORTABLE_PATH

### Community 35 - "HistoryPage.tsx"
Cohesion: 0.33
Nodes (8): formatTime(), HistoryPage(), timeAgo(), ensureListener(), Layer, onKeyDown(), stack, useEscapeClose()

### Community 36 - "deviceInfo.ts"
Cohesion: 0.50
Nodes (8): dmi(), linuxModel(), linuxOsVersion(), machineId(), rawMachineId(), readText(), run(), setupDeviceInfoIPC()

### Community 37 - "linux"
Cohesion: 0.22
Nodes (9): linux, artifactName, category, description, executableName, icon, maintainer, synopsis (+1 more)

### Community 38 - "ref_path"
Cohesion: 0.22
Nodes (6): vite@^5.0.0, vite-plugin-electron-renderer@^0.14.5, @vitejs/plugin-react@^4.2.0, vite, vite-plugin-electron-renderer, @vitejs/plugin-react

### Community 39 - "ErrorBoundary"
Cohesion: 0.22
Nodes (3): ErrorBoundary, Props, State

### Community 40 - "WatchPartyModal.tsx"
Cohesion: 0.31
Nodes (5): DeviceIcon(), ActiveModal, ModalState, IS_WINDOWS, modalBackdrop

### Community 41 - "compilerOptions"
Cohesion: 0.22
Nodes (8): compilerOptions, allowSyntheticDefaultImports, composite, module, moduleResolution, skipLibCheck, strict, include

### Community 42 - "vaplayerExtractor.ts"
Cohesion: 0.32
Nodes (6): activeStreamHosts, fetchSubtitlesForTitle(), resolveSubtitleLanguage(), setupVaPlayerIPC(), SUBTITLE_LANGUAGE_MAP, VaPlayerStreamResult

### Community 43 - "preload.ts"
Cohesion: 0.25
Nodes (7): deviceAPI, downloadAPI, permissionsAPI, streamAPI, updatesAPI, vaplayerAPI, watchPartyAPI

### Community 44 - "dmg"
Cohesion: 0.25
Nodes (8): dmg, background, contents, iconSize, title, window, height, width

### Community 45 - "axios"
Cohesion: 0.25
Nodes (4): axios@^1.6.0, axios, memCache, memCache

### Community 46 - "ScrubPreview.tsx"
Cohesion: 0.36
Nodes (7): hls.js@^1.7.3, hls.js, isHlsStreamUrl(), fmt(), pad(), Props, ScrubPreview()

### Community 47 - "electron.d.ts"
Cohesion: 0.25
Nodes (7): ElectronStreamAPI, ElectronUpdatesAPI, UpdateInstallResult, UpdateProgress, UpdateState, UpdateStatus, Window

### Community 48 - "releaseGate.ts"
Cohesion: 0.57
Nodes (7): daysUntilRelease(), formatReleaseDate(), isUnreleased(), parseReleaseMs(), releaseCountdown(), releaseNotice(), todayUtcMs()

### Community 50 - "logger.ts"
Cohesion: 0.29
Nodes (5): extractFilmuStreamElectron(), FilmuExtractionResult, FilmuStreamLanguage, electron-log@^5.4.4, electron-log

### Community 51 - "segmentsApi.ts"
Cohesion: 0.29
Nodes (6): cache, Raw, Segment, SegmentKind, Segments, CustomVideoPlayerProps

### Community 52 - "ServerSearchScreen.tsx"
Cohesion: 0.33
Nodes (5): Mark(), ServerSearchRow, ServerSearchScreen(), ServerSearchScreenProps, ServerSearchStatus

### Community 53 - "Installing FantasyFlix"
Cohesion: 0.33
Nodes (5): Installing FantasyFlix, Linux, macOS, Still stuck?, Windows

### Community 55 - "debugLog.ts"
Cohesion: 0.33
Nodes (3): Listener, _listeners, _logs

### Community 56 - "probeOne"
Cohesion: 0.40
Nodes (5): looksLikeHtml(), measureStreamQuality(), probeOne(), probeStream(), readFirstBytes()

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
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 374 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **9 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `electron` connect `main.ts` to `hlsParallel.ts`, `deviceInfo.ts`, `updater.ts`, `streamExtractor.ts`, `vaplayerExtractor.ts`, `preload.ts`, `vidoraExtractor.ts`, `permissions.ts`, `package.json`, `logger.ts`, `vidukiExtractor.ts`, `killSwitch.ts`?**
  _High betweenness centrality (0.235) - this node is a cross-community bridge._
- **What connects `RFC-8216`, `Cocoa` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `MediaDetails.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.07088607594936709 - nodes in this community are weakly interconnected._
- **Why does `react` connect `react` to `MediaDetails.tsx`, `SettingsPage.tsx`, `CallManager`, `helpers.ts`, `CustomVideoPlayer.tsx`, `DeviceGuard.tsx`, `Player.tsx`, `package.json`, `DownloadModal.tsx`, `dependencies`, `App.tsx`, `watchPartyStore.ts`, `RegionControl.tsx`, `HistoryPage.tsx`, `ErrorBoundary`, `WatchPartyModal.tsx`, `ScrubPreview.tsx`, `ServerSearchScreen.tsx`, `ScrollContext.tsx`, `ThemeContext.tsx`?**
  _High betweenness centrality (0.152) - this node is a cross-community bridge._
- **Should `hlsParallel.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.073224043715847 - nodes in this community are weakly interconnected._
- **Why does `axios` connect `axios` to `MediaDetails.tsx`, `hlsParallel.ts`, `streamExtractor.ts`, `vaplayerExtractor.ts`, `package.json`?**
  _High betweenness centrality (0.145) - this node is a cross-community bridge._
- **Should `SettingsPage.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.06641604010025062 - nodes in this community are weakly interconnected._