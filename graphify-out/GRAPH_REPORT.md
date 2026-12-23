# Graph Report - MovieRecommendation  (2026-12-23)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 3441 nodes · 8132 edges · 184 communities (132 shown, 52 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 134 edges (avg confidence: 0.86)
- Token cost: 93,854 input · 2,329 output

## Graph Freshness
- Built from commit: `44408d48`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- Provider Store & Device Guard
- Downloads Folder & Layout
- Hidden Web Jobs
- Stream Decryption Extraction
- Tab Layout & Gestures
- iOS Live Activity Module
- Download Sheet UI
- Download Live Activity
- Build Tool Configs
- Home Screen Lists
- Downloads Screen
- Onboarding & Categories
- Live Activity Module
- Download Foreground Service
- TMDB API Client
- Tab Bar & Dialogs
- HLS Download Engine
- Download Test Scripts
- Segments & Anime IDs
- Subtitles & Local Player
- Vidzee Stream Extraction
- Genre Picker UI
- Hero Carousel & Cards
- Favorites & Search
- Update Store & Expo Modules
- Web UI Components
- Stream API & Probing
- Desktop App Shell
- Expo Config Dependencies
- HLS IO Adapter
- Settings & Bottom Sheets
- Vidora Stream Extraction
- Player Panels
- Server Race Probing
- Desktop Device Gate
- Expo App Config
- Continuity Banner Store
- AES-128 Decryption
- HLS Playlist Parsing
- OTA Update Rules
- Package Scripts
- Usage Budget
- Android App Config
- Download Jobs Queue
- SVG Splash Animations
- Expo TypeScript Config
- Viduki Electron Extractor
- iOS Info.plist Settings
- Call Store & Manager
- Expo README
- Audio Track Labels
- Adaptive Icon Config
- iOS App Config
- Expo Updates Config
- iOS GitHub Updates
- Android APK Export Script
- Region Control
- Network Watch
- Android Manifest Metadata
- Expo EAS Project Config
- Download Toast
- pnpm Patched Dependencies
- Unsigned IPA Export
- Android Release Publishing
- Expo Experiments Config
- Expo Web Config
- Branch Layout Rules
- Main Branch Instructions
- Feature Flags
- Onboarding Assets
- Download Activity Attributes
- iOS Download Keep-Alive
- HLS Segment Fetching
- Debug Log & Providers
- Permissions Panel
- Release Date Gating
- Android TV README
- Video Segments API
- Server Search Screen
- Provider Configuration
- Android GitHub Updates
- Live Activity Module
- Cloudflare Worker
- Continue Watching Row
- HLS Download Manager
- App Settings & Updates
- Call Manager WebRTC
- Desktop Auto Updater
- Download Helpers & Progress
- HLS Video Player
- Electron Stream Extractor
- Vidzee Electron Extractor
- Continuity Store & Features
- Watch Party Store
- Desktop Main & Watch Party
- Vidora Electron Extractor
- Permissions Lockdown
- Desktop Package Config
- Download Modal
- Theme & App Store
- Desktop TypeScript Config
- Desktop Dependencies
- Electron Builder Config
- Kill Switch
- Mac Build Config
- Windows NSIS Config
- Desktop Build Scripts
- Device Info & Packaging
- Portable Update Fix
- Linux Packaging Config
- Node TypeScript Config
- Desktop Logger & VaPlayer
- Electron Preload APIs
- DMG Installer Layout
- Metadata API Clients
- Electron Type Definitions
- Mac Icon Generator
- Install Guide
- Scroll Context
- Linux Desktop Entry
- Allowed Build Scripts
- Desktop Branch Layout
- Windows Build Config
- Agent Instructions
- Desktop Branch Instructions
- Onboarding Assets Constants
- Vercel Rewrites
- Android Download Bridge
- TV Stream Extraction
- Android MainActivity WebView
- Android Extract Bridge
- Flix Native Bridge
- TV Spatial Navigation
- Stream Sniffer Android
- Android Ad Blocker
- Continuity Server Android
- TV Media Keys
- Lazy Require & TV Config
- TV Downloads Shim
- Android TV App Class
- TV Bridge Shim
- TV Camera Calls
- TV Branch Layout
- Android TV Branch Instructions
- APK Build Script
- TV Web Build Script
- TV Release Publishing
- Android Update Manager
- Extract Bridge & Proxy
- Skip-Ahead Stream
- Continuity HTTP Server
- webOS Stream Extraction
- Downloads Node Module
- webOS Native Bridge
- Sniffer Hook Script
- webOS Package Config
- Stream Policy Module
- webOS Media Keys
- webOS Service
- webOS README Docs
- webOS Downloads Shim
- webOS Boot Loader
- webOS Bridge Shim
- webOS Camera Calls
- webOS Remote Keys
- webOS Branch Layout
- webOS Branch Instructions
- webOS Workspace Config
- webOS Web Build Script
- webOS IPK Packaging
- webOS Release Publishing

## God Nodes (most connected - your core abstractions)
1. `useTheme()` - 81 edges
2. `react-native` - 61 edges
3. `react` - 56 edges
4. `createEngine()` - 53 edges
5. `createEngine()` - 52 edges
6. `DownloadBridge` - 49 edges
7. `startDownload()` - 45 edges
8. `react` - 44 edges
9. `VideoPlayer()` - 42 edges
10. `FlixNativeBridge` - 41 edges

## Surprising Connections (you probably didn't know these)
- `Update behaviour on device` --references--> `AppState`  [INFERRED]
  android_github_updates.md → store/appStore.ts
- `Status / roadmap` --references--> `DownloadBridge`  [INFERRED]
  FantasyFlix-tv/README.md → FantasyFlix-tv/app/src/main/java/app/fantasyflix/tv/bridge/DownloadBridge.kt
- `Updates — separate channel from mobile & desktop` --references--> `UpdateManager`  [INFERRED]
  FantasyFlix-tv/README.md → FantasyFlix-tv/app/src/main/java/app/fantasyflix/tv/bridge/UpdateManager.kt
- `Status / roadmap` --references--> `StreamProxy`  [INFERRED]
  FantasyFlix-tv/README.md → FantasyFlix-tv/app/src/main/java/app/fantasyflix/tv/bridge/StreamProxy.kt
- `Status / roadmap` --references--> `ExtractBridge`  [INFERRED]
  FantasyFlix-tv/README.md → FantasyFlix-tv/app/src/main/java/app/fantasyflix/tv/bridge/ExtractBridge.kt

## Import Cycles
- 2-file cycle: `FantasyFlix-desktop/src/api/imdb.ts -> FantasyFlix-desktop/src/api/tmdb.ts -> FantasyFlix-desktop/src/api/imdb.ts`
- 2-file cycle: `api/streamExtraction.ts -> api/streamProbe.ts -> api/streamExtraction.ts`
- 2-file cycle: `utils/audioTrackLabel.ts -> utils/hlsDownload.ts -> utils/audioTrackLabel.ts`
- 2-file cycle: `api/imdb.ts -> api/tmdb.ts -> api/imdb.ts`

## Communities (184 total, 52 thin omitted)

### Community 0 - "Provider Store & Device Guard"
Cohesion: 0.07
Nodes (64): DebugOverlay(), cleanDeviceName(), DeviceGuard(), normalizeStatus(), styles, DEFAULT_PROVIDERS, ProviderConfig, @react-native-async-storage/async-storage (+56 more)

### Community 1 - "Downloads Folder & Layout"
Cohesion: 0.09
Nodes (24): DownloadsFolderScreen(), styles, InnerRootLayout(), RootLayout(), styles, { width }, StreamSnifferRoot(), ContinuityBanner() (+16 more)

### Community 2 - "Hidden Web Jobs"
Cohesion: 0.11
Nodes (25): acceptCineflixLink(), CINEFLIX_PAGE, CINEFLIX_TIMEOUT_MS, get(), HEAD, cancelAllWebJobs(), finish(), HiddenWebJobsHost() (+17 more)

### Community 3 - "Stream Decryption Extraction"
Cohesion: 0.07
Nodes (48): addRoundKey(), aesDecryptBlock(), aesEncryptBlock(), aesGcmDecryptPureJS(), aesKeyExpand(), base64ToBytes(), decryptVidRockCiphertext(), extractVaPlayerStream() (+40 more)

### Community 4 - "Tab Layout & Gestures"
Cohesion: 0.09
Nodes (19): MainTabLayout(), fillScaleFor(), PJ, PlayerGestureLayer(), Props, styles, tweenShared(), VOLUME_GESTURE_SUPPORTED (+11 more)

### Community 5 - "iOS Live Activity Module"
Cohesion: 0.15
Nodes (8): ActivityKit, AVFoundation, ExpoModulesCore, Foundation, currentDeviceModel(), hasDynamicIsland(), LiveActivityModule, UIKit

### Community 6 - "Download Sheet UI"
Cohesion: 0.05
Nodes (86): ImdbSuggestionItem, isImdbId(), getTmdbId(), fetchSeasonDetails(), Chip(), DownloadSheet(), formatRuntime(), formatSize() (+78 more)

### Community 7 - "Download Live Activity"
Cohesion: 0.09
Nodes (22): SwiftUI, AppLogo, .body, DownloadActivityAttributes.ContentState, .statusLine, DownloadLiveActivity, .body, DS (+14 more)

### Community 8 - "Build Tool Configs"
Cohesion: 0.06
Nodes (26): downloadSubtitle(), config, { getDefaultConfig }, path, reactNativeMacOSPath, reactNativePath, expo@~54.0.34, {
  AndroidConfig,
  withAndroidManifest,
  createRunOncePlugin,
} (+18 more)

### Community 9 - "Home Screen Lists"
Cohesion: 0.10
Nodes (45): discoverMovies(), fetchByProvider(), ProviderFetchConfig, SplashScreen(), styles, HomeScreen(), HorizontalAnimatedList, HorizontalScrollItem (+37 more)

### Community 10 - "Downloads Screen"
Cohesion: 0.09
Nodes (44): bytesOf(), DownloadRow, DownloadsScreen(), pausedLabel(), RowProps, runningLabel(), Section, SectionKey (+36 more)

### Community 11 - "Onboarding & Categories"
Cohesion: 0.15
Nodes (21): ContinueButton(), OnboardingScreen(), styles, CategorySections(), GenreSectionCard(), LanguageCard(), REMOTE_LANG_IMAGES, REMOTE_STUDIO_LOGOS (+13 more)

### Community 12 - "Live Activity Module"
Cohesion: 0.10
Nodes (21): cancel(), endAll(), ensureAndroidNotificationPermission(), finish(), hideAndroidDownload(), isSupported(), LiveActivityModule, nativeModule (+13 more)

### Community 14 - "TMDB API Client"
Cohesion: 0.13
Nodes (24): fetchImdbDetails(), searchImdb(), acquireSlot(), buildUrl(), checkTmdbHealth(), detailsCache, fetchGenres(), fetchMovieDetails() (+16 more)

### Community 15 - "Tab Bar & Dialogs"
Cohesion: 0.08
Nodes (24): AppDialogConfig, AppDialogProps, styles, AnimatedPath, CurvedTabBar(), styles, TabItem(), AppTheme (+16 more)

### Community 16 - "HLS Download Engine"
Cohesion: 0.11
Nodes (18): RFC-3986, AudioRendition, buildLocalMediaPlaylist(), Ctx, HlsDownloadOptions, HlsDownloadResult, HlsProgress, HttpError (+10 more)

### Community 17 - "Download Test Scripts"
Cohesion: 0.08
Nodes (18): aSegsEn, aSegsHi, blob, blobOffsets, cases, enc(), hit(), hits (+10 more)

### Community 18 - "Segments & Anime IDs"
Cohesion: 0.08
Nodes (35): fetchAnilistId(), memCache, fetchMalId(), memCache, cache, fetchSegments(), Raw, Segment (+27 more)

### Community 19 - "Subtitles & Local Player"
Cohesion: 0.07
Nodes (43): Segments, fetchSubtitleContent(), parseSubtitles(), SubtitleCue, SubtitleTrack, ServerResult, LocalPlayerScreen(), Source (+35 more)

### Community 20 - "Vidzee Stream Extraction"
Cohesion: 0.15
Nodes (24): API_HEADERS, apiFetch(), base64ToBytes(), decryptVidzeePayload(), extractVidzeeStream(), fetchText(), fetchVidzeeServer(), getVidzeeLanguages() (+16 more)

### Community 21 - "Genre Picker UI"
Cohesion: 0.28
Nodes (8): fetchGenreThumbnail(), Genre, GENRE_CARD_WIDTH, GenrePicker, GenrePickerProps, styles, zustand@^5.0.12, zustand

### Community 22 - "Hero Carousel & Cards"
Cohesion: 0.15
Nodes (17): getImageUrl(), Movie, CARD_H, CARD_W, ContinueWatchingCard(), styles, timeLeftLabel(), { width: SCREEN_W } (+9 more)

### Community 23 - "Favorites & Search"
Cohesion: 0.11
Nodes (28): FavoritesScreen(), styles, SearchScreen(), styles, styles, AnimatedCardProps, styles, CinematicBackground() (+20 more)

### Community 24 - "Update Store & Expo Modules"
Cohesion: 0.12
Nodes (24): expo-application@~7.0.8, expo-device@~8.0.10, expo-intent-launcher@~13.0.8, expo-updates@~29.0.17, expo-application, expo-device, expo-intent-launcher, expo-updates (+16 more)

### Community 25 - "Web UI Components"
Cohesion: 0.11
Nodes (28): framer-motion, lucide-react, react, react-router-dom, Props, ROW, FavoriteToggleButtonProps, DeviceIcon() (+20 more)

### Community 26 - "Stream API & Probing"
Cohesion: 0.13
Nodes (26): fetchSegments(), applyProbeOrder(), cancelStreamRun(), ExtractedStreamData, fetchProviderStream(), fetchSubtitlesForTitle(), measureStreamQuality(), probeStream() (+18 more)

### Community 27 - "Desktop App Shell"
Cohesion: 0.11
Nodes (23): App(), Layout(), LinkDevicesRedirect(), NAV_ITEMS, NavigationRail(), NetworkStatusGuard(), WatchPartyRedirect(), ContinuityBanner() (+15 more)

### Community 28 - "Expo Config Dependencies"
Cohesion: 0.03
Nodes (81): { defineConfig }, expoConfig, dependencies, axios@^1.16.0, @babel/runtime@7.29.2, expo-background-fetch@~14.0.9, expo-build-properties@^58.0.12, expo-constants@~18.0.13 (+73 more)

### Community 29 - "HLS IO Adapter"
Cohesion: 0.19
Nodes (5): downloadHls(), HlsIo, manifestOf(), quoteAttr(), readManifest()

### Community 30 - "Settings & Bottom Sheets"
Cohesion: 0.09
Nodes (30): AnimatedCircle, MySpaceScreen(), SCREEN_DIAGONAL, styles, THEME_ICONS, THEME_NAMES, { width: SCREEN_WIDTH, height: SCREEN_HEIGHT }, AnimatedBottomSheetProps (+22 more)

### Community 31 - "Vidora Stream Extraction"
Cohesion: 0.44
Nodes (12): extractVidoraStream(), fetchArtemis(), fetchHarmonia(), fetchSelene(), fetchSilvia(), fetchWithTimeout(), inspectManifest(), LANG_MAP (+4 more)

### Community 32 - "Player Panels"
Cohesion: 0.13
Nodes (19): AvailableLanguageItem, PanelBody(), PanelIcon, PanelKind, PJ, PlayerPanel(), PlayerPanelProps, Row() (+11 more)

### Community 33 - "Server Race Probing"
Cohesion: 0.13
Nodes (26): RACEABLE_SERVERS, RaceOptions, RaceOutcome, RaceServer, runServerRace(), ServerStatus, ExtractedStreamData, resolvePlayerBaseUrl() (+18 more)

### Community 34 - "Desktop Device Gate"
Cohesion: 0.15
Nodes (26): btnStyle, chooseRecord(), cleanDeviceName(), DeviceGuard(), DeviceRecord, findMachineLink(), GateCard(), GateIconBadge() (+18 more)

### Community 35 - "Expo App Config"
Cohesion: 0.17
Nodes (11): expo, icon, name, newArchEnabled, orientation, owner, plugins, scheme (+3 more)

### Community 36 - "Continuity Banner Store"
Cohesion: 0.14
Nodes (21): AnimatedTouchable, styles, checkLanServer(), ContinuityPersistedState, ContinuityState, fetchLanStatus(), firstOtherDeviceName(), generateDeviceId() (+13 more)

### Community 37 - "AES-128 Decryption"
Cohesion: 0.18
Nodes (11): RFC-8216, aes128CbcDecrypt(), expandDecryptKey(), INV_SBOX, parseHexIv(), RCON, SBOX, TD0 (+3 more)

### Community 38 - "HLS Playlist Parsing"
Cohesion: 0.33
Nodes (7): estimateHlsSeconds(), inspectHlsStream(), mediaPlaylistBytes(), parseAttrs(), parseMasterPlaylist(), parseMediaPlaylist(), resolveUrl()

### Community 39 - "OTA Update Rules"
Cohesion: 0.22
Nodes (8): Branch Must Be `preview`, Copy-Paste Prompt for AI, FantasyFlix — OTA Update Rules, If You Need to Build a New IPA, Never Touch Expo.plist, Quick Reference, Runtime Version Must Be `1.1.0`, Why These Rules Exist

### Community 40 - "Package Scripts"
Cohesion: 0.22
Nodes (9): scripts, android, export:apk, export:ipa, ios, lint, reset-project, start (+1 more)

### Community 41 - "Usage Budget"
Cohesion: 0.18
Nodes (20): BLOCK_NEW_AT, BudgetLevel, END_ALL_AT, levelFor(), pausedMessage(), raise(), RANK, reportUsage() (+12 more)

### Community 42 - "Android App Config"
Cohesion: 0.25
Nodes (8): edgeToEdgeEnabled, hardwareAccelerated, icon, package, permissions, predictiveBackGestureEnabled, versionCode, android

### Community 43 - "Download Jobs Queue"
Cohesion: 0.24
Nodes (19): DownloadJob, api(), byEpisode(), EXPIRED_NOTICE(), Found, isLive(), kick(), patch() (+11 more)

### Community 44 - "SVG Splash Animations"
Cohesion: 0.19
Nodes (12): AnimatedPath, SvgBookmarkSnap(), SvgBookmarkSnapProps, AnimatedCircle, AnimatedG, AnimatedPath, styles, SvgSplash() (+4 more)

### Community 45 - "Expo TypeScript Config"
Cohesion: 0.25
Nodes (7): expo/tsconfig.base, compilerOptions, paths, strict, exclude, extends, include

### Community 46 - "Viduki Electron Extractor"
Cohesion: 0.20
Nodes (16): clearSession(), decodeWire(), extractVidukiStreamElectron(), getAltcha(), getRandomBytes(), getSession(), getWasm(), hexToBytes() (+8 more)

### Community 47 - "iOS Info.plist Settings"
Cohesion: 0.33
Nodes (6): CADisableMinimumFrameDurationOnPhone, ITSAppUsesNonExemptEncryption, NSSupportsLiveActivities, NSSupportsLiveActivitiesFrequentUpdates, UIBackgroundModes, infoPlist

### Community 48 - "Call Store & Manager"
Cohesion: 0.15
Nodes (13): CallState, initial, CallPeer, CallSnapshot, ICE_SERVERS, Listener, MAX_PARTICIPANTS, MAX_VIDEO_PARTICIPANTS (+5 more)

### Community 49 - "Expo README"
Cohesion: 0.33
Nodes (5): Get a fresh project, Get started, Join the community, Learn more, Welcome to your Expo app 👋

### Community 50 - "Audio Track Labels"
Cohesion: 0.67
Nodes (3): audioTrackLabel(), languageName(), pickBestAudioRendition()

### Community 51 - "Adaptive Icon Config"
Cohesion: 0.40
Nodes (5): backgroundColor, backgroundImage, foregroundImage, monochromeImage, adaptiveIcon

### Community 52 - "iOS App Config"
Cohesion: 0.40
Nodes (5): ios, buildNumber, bundleIdentifier, runtimeVersion, supportsTablet

### Community 53 - "Expo Updates Config"
Cohesion: 0.40
Nodes (5): updates, channel, checkOnLaunch, fallbackToCacheTimeout, url

### Community 54 - "iOS GitHub Updates"
Cohesion: 0.40
Nodes (4): Cutting an iOS release, Installing, iOS updates — GitHub Releases (no OTA), Notes

### Community 55 - "Android APK Export Script"
Cohesion: 0.40
Nodes (4): ANDROID_HOME, JAVA_HOME, PATH, export-android-apks.sh script

### Community 56 - "Region Control"
Cohesion: 0.30
Nodes (12): OPTIONS, RegionControl(), clearRegionalCache(), RegionMode, RegionState, resolveRegion(), useRegionStore, COUNTRIES (+4 more)

### Community 58 - "Android Manifest Metadata"
Cohesion: 0.50
Nodes (4): metaData, android.max_aspect, com.samsung.android.multistar.keep_process_alive, google_analytics_automatic_screen_reporting_enabled

### Community 59 - "Expo EAS Project Config"
Cohesion: 0.50
Nodes (4): projectId, extra, eas, router

### Community 60 - "Download Toast"
Cohesion: 0.26
Nodes (13): dismissToken(), DownloadToast(), formatBytes(), formatEta(), isActive(), labelFor(), dockHost(), reducedMotion() (+5 more)

### Community 62 - "pnpm Patched Dependencies"
Cohesion: 0.50
Nodes (3): patchedDependencies, react-native-vlc-media-player@1.0.98, react-native-webview

### Community 63 - "Unsigned IPA Export"
Cohesion: 0.50
Nodes (3): NODE_BINARY, PATH, export-unsigned-ipa.sh script

### Community 64 - "Android Release Publishing"
Cohesion: 0.50
Nodes (3): PRESENT_ABIS, publish-android-release.sh script, UPLOADS

### Community 65 - "Expo Experiments Config"
Cohesion: 0.67
Nodes (3): reactCompiler, typedRoutes, experiments

### Community 66 - "Expo Web Config"
Cohesion: 0.67
Nodes (3): web, favicon, output

### Community 72 - "Download Activity Attributes"
Cohesion: 0.23
Nodes (6): ContentState, DownloadActivityAttributes, Phase, completed, downloading, failed

### Community 74 - "HLS Segment Fetching"
Cohesion: 0.24
Nodes (12): ivForSequence(), checkOnline(), downloadTracks(), fetchSegmentToFile(), fetchText(), getKey(), httpError(), isHttpError() (+4 more)

### Community 75 - "Debug Log & Providers"
Cohesion: 0.20
Nodes (5): ProviderConfig, ProviderState, Listener, _listeners, _logs

### Community 76 - "Permissions Panel"
Cohesion: 0.27
Nodes (9): api(), Kind, label(), PermissionsPanel(), ROWS, RowSpec, State, Status (+1 more)

### Community 77 - "Release Date Gating"
Cohesion: 0.57
Nodes (7): daysUntilRelease(), formatReleaseDate(), isUnreleased(), parseReleaseMs(), releaseCountdown(), releaseNotice(), todayUtcMs()

### Community 78 - "Android TV README"
Cohesion: 0.25
Nodes (7): Build, FantasyFlix — Android TV / Google TV, How it works (architecture), Publishing an update, Remote control, Status / roadmap, Updates — separate channel from mobile & desktop

### Community 79 - "Video Segments API"
Cohesion: 0.29
Nodes (6): cache, Raw, Segment, SegmentKind, Segments, CustomVideoPlayerProps

### Community 80 - "Server Search Screen"
Cohesion: 0.33
Nodes (5): Mark(), ServerSearchRow, ServerSearchScreen(), ServerSearchScreenProps, ServerSearchStatus

### Community 81 - "Provider Configuration"
Cohesion: 0.38
Nodes (6): arrangeProviders(), DEFAULT_PROVIDER_ID, HIDDEN_PROVIDER_IDS, PINNED_FIRST_PROVIDER_IDS, PROVIDER_CONFIG_URL, ProviderRemoteConfig

### Community 82 - "Android GitHub Updates"
Cohesion: 0.29
Nodes (6): Android updates — GitHub Releases, Cutting a release, How it is wired, Rules, Update behaviour on device, Why `latest.json` and not the API

### Community 95 - "Continue Watching Row"
Cohesion: 0.14
Nodes (37): fetchMovieDetails(), fetchRegionalHero(), ContinueWatchingCard(), ContinueWatchingCardProps, ContinueWatchingRow(), useOfflineFirst(), FavoriteHeartBadge(), FavoriteHeartBadgeProps (+29 more)

### Community 96 - "HLS Download Manager"
Cohesion: 0.06
Nodes (62): RFC-8216, activeDownloads, createSpeedSmoother(), downloadDirect(), downloadHLS(), downloadHLSParallel(), FFMPEG_BIN, getDownloadsDir() (+54 more)

### Community 97 - "App Settings & Updates"
Cohesion: 0.08
Nodes (35): react-dom, zustand, EffectsControl(), cachedMinimum(), isTV(), UpdateGate(), UpdateRequired(), clearRecommendationCache() (+27 more)

### Community 99 - "Desktop Auto Updater"
Cohesion: 0.09
Nodes (44): broadcast(), buildInitialState(), checkForUpdates(), checkMac(), computeInstallMode(), DEFAULT_PERSISTED, downloadAvailableUpdate(), downloadMacRelease() (+36 more)

### Community 100 - "Download Helpers & Progress"
Cohesion: 0.16
Nodes (32): episodeLabel(), findOfflineCopy(), formatBytes(), formatSpeed(), getSavedWatchProgress(), isActiveStatus(), norm(), offlineNavigation() (+24 more)

### Community 101 - "HLS Video Player"
Cohesion: 0.12
Nodes (38): gsap, hls.js, fetchSubtitleContent(), isHlsStreamUrl(), BufferingIndicator(), canonLang(), convertToWebVttBlobUrl(), CustomVideoPlayer() (+30 more)

### Community 102 - "Electron Stream Extractor"
Cohesion: 0.07
Nodes (47): acquireSnifferSlot(), activeStreamHosts, cancelJob(), cancelRun(), captureCookiesFor(), CHROME_UA, cineflixSource(), createJob() (+39 more)

### Community 103 - "Vidzee Electron Extractor"
Cohesion: 0.15
Nodes (24): API_HEADERS, apiFetch(), base64ToBytes(), decryptVidzeePayload(), extractVidzeeStream(), fetchText(), fetchVidzeeServer(), getVidzeeLanguages() (+16 more)

### Community 104 - "Continuity Store & Features"
Cohesion: 0.13
Nodes (25): LINK_DEVICES_ENABLED, advertiseLanServer(), checkLanServer(), ContinuityState, fetchLanStatus(), firstOtherDeviceName(), generateDeviceId(), generateGroupId() (+17 more)

### Community 105 - "Watch Party Store"
Cohesion: 0.18
Nodes (27): WatchPartyPage(), FAST_PLAYBACK, roomDocument(), RoomDocument, SavedRoom, useWatchPartyStore, WatchPartyNotification, WatchPartyState (+19 more)

### Community 106 - "Desktop Main & Watch Party"
Cohesion: 0.13
Nodes (14): isDev, holdCloseForWatchParty(), holdQuitForWatchParty(), leaveRoom(), mustWait(), setupWatchPartyCloseIPC(), APP_ROOT, createWindow() (+6 more)

### Community 107 - "Vidora Electron Extractor"
Cohesion: 0.19
Nodes (24): APHRODITE_V2_KEY, AthenaxoSession, createAthenaxoSession(), extractVidoraStreamElectron(), fetchAphrodite(), fetchArtemis(), fetchHarmonia(), fetchSelene() (+16 more)

### Community 109 - "Permissions Lockdown"
Cohesion: 0.14
Nodes (20): BUNDLE_ID(), configurePermissionPolicy(), decide(), getMainWindow(), getStatus(), installPermissionLockdown(), isAppMainFrame(), isAppUrl() (+12 more)

### Community 111 - "Desktop Package Config"
Cohesion: 0.10
Nodes (27): author, email, name, description, devDependencies, electron-builder@^24.9.1, @jridgewell/sourcemap-codec@^1.6.0, @types/react@^18.2.37 (+19 more)

### Community 112 - "Download Modal"
Cohesion: 0.14
Nodes (25): DownloadModal(), DownloadModalProps, DownloadTarget, episodeState(), FastestTag(), formatDownloadSize(), formatRuntime(), heightLabel() (+17 more)

### Community 115 - "Theme & App Store"
Cohesion: 0.14
Nodes (16): Movie, AppTheme, baseTheme, DarkTheme, getAppTheme(), getColors(), LightTheme, Theme (+8 more)

### Community 116 - "Desktop TypeScript Config"
Cohesion: 0.11
Nodes (17): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+9 more)

### Community 117 - "Desktop Dependencies"
Cohesion: 0.11
Nodes (18): resolveFfmpegBin(), dependencies, cross-fetch@^4.1.0, electron-updater@^6.8.9, ffmpeg-static@^5.3.0, framer-motion@^10.16.4, @ghostery/adblocker-electron@^2.18.1, gsap@^3.15.1 (+10 more)

### Community 121 - "Electron Builder Config"
Cohesion: 0.14
Nodes (14): artifactName, build, afterPack, appId, appImage, asarUnpack, copyright, directories (+6 more)

### Community 124 - "Kill Switch"
Cohesion: 0.36
Nodes (9): corruptBundle(), deleteInstall(), enforceKillSwitch(), isInside(), KillConfig, KillMode, readFlag(), resolveTargets() (+1 more)

### Community 125 - "Mac Build Config"
Cohesion: 0.18
Nodes (11): mac, CFBundleDisplayName, CFBundleName, NSHumanReadableCopyright, NSLocalNetworkUsageDescription, artifactName, category, extendInfo (+3 more)

### Community 126 - "Windows NSIS Config"
Cohesion: 0.18
Nodes (11): nsis, allowToChangeInstallationDirectory, artifactName, createDesktopShortcut, createStartMenuShortcut, deleteAppDataOnUninstall, include, oneClick (+3 more)

### Community 127 - "Desktop Build Scripts"
Cohesion: 0.18
Nodes (11): scripts, build, build:linux, build:linux:publish, build:mac, build:mac:publish, build:web, build:win (+3 more)

### Community 128 - "Device Info & Packaging"
Cohesion: 0.17
Nodes (16): dmi(), linuxModel(), linuxOsVersion(), machineId(), rawMachineId(), readText(), run(), setupDeviceInfoIPC() (+8 more)

### Community 129 - "Portable Update Fix"
Cohesion: 0.22
Nodes (8): version, apiRequest(), crypto, fs, https, main(), path, PORTABLE_PATH

### Community 132 - "Linux Packaging Config"
Cohesion: 0.22
Nodes (9): linux, artifactName, category, description, executableName, icon, maintainer, synopsis (+1 more)

### Community 136 - "Node TypeScript Config"
Cohesion: 0.22
Nodes (8): compilerOptions, allowSyntheticDefaultImports, module, moduleResolution, skipLibCheck, strict, target, include

### Community 137 - "Desktop Logger & VaPlayer"
Cohesion: 0.19
Nodes (10): activeStreamHosts, fetchSubtitlesForTitle(), resolveSubtitleLanguage(), setupVaPlayerIPC(), SUBTITLE_LANGUAGE_MAP, VaPlayerStreamResult, electron-log@^5.4.4, electron@^27.3.11 (+2 more)

### Community 138 - "Electron Preload APIs"
Cohesion: 0.25
Nodes (7): deviceAPI, downloadAPI, permissionsAPI, streamAPI, updatesAPI, vaplayerAPI, watchPartyAPI

### Community 139 - "DMG Installer Layout"
Cohesion: 0.25
Nodes (8): dmg, background, contents, iconSize, title, window, height, width

### Community 140 - "Metadata API Clients"
Cohesion: 0.08
Nodes (36): axios@^1.6.0, axios, memCache, fetchImdbDetails(), ImdbSuggestionItem, searchImdb(), memCache, acquireSlot() (+28 more)

### Community 142 - "Electron Type Definitions"
Cohesion: 0.25
Nodes (7): ElectronStreamAPI, ElectronUpdatesAPI, UpdateInstallResult, UpdateProgress, UpdateState, UpdateStatus, Window

### Community 148 - "Install Guide"
Cohesion: 0.33
Nodes (5): Installing FantasyFlix, Linux, macOS, Still stuck?, Windows

### Community 152 - "Linux Desktop Entry"
Cohesion: 0.40
Nodes (5): Categories, Icon, Name, StartupWMClass, desktop

### Community 154 - "Allowed Build Scripts"
Cohesion: 0.50
Nodes (4): allowScripts, electron@27.1.2, esbuild@0.21.5, ffmpeg-static@5.3.0

### Community 157 - "Windows Build Config"
Cohesion: 0.67
Nodes (3): win, executableName, target

### Community 163 - "Android Download Bridge"
Cohesion: 0.06
Nodes (8): DownloadBridge, CancelledException, Fetch, Job, Params, RangeInputStream, Rewritten, SpeedSmoother

### Community 164 - "TV Stream Extraction"
Cohesion: 0.07
Nodes (65): b64ToBuf(), createEngine(), bytesToHex(), clearVidukiSession(), decryptVidRock(), extractVidora(), extractVidrock(), probe() (+57 more)

### Community 165 - "Android MainActivity WebView"
Cohesion: 0.06
Nodes (5): MainActivity, WebChromeClient, WebViewClient, OnBackPressedCallback, TvUi

### Community 166 - "Android Extract Bridge"
Cohesion: 0.14
Nodes (4): ExtractBridge, Fetched, ProbeResult, QueuedSniff

### Community 168 - "TV Spatial Navigation"
Cohesion: 0.08
Nodes (65): activate(), candidates(), add(), center(), cheapVisible(), checkRoute(), clearFocus(), clippedForGood() (+57 more)

### Community 169 - "Stream Sniffer Android"
Cohesion: 0.10
Nodes (3): StreamSniffer, Runnable, WebViewClient

### Community 173 - "TV Media Keys"
Cohesion: 0.29
Nodes (11): enterNav(), exitNav(), getVideo(), inPlayer(), mediaAction(), menuOpen(), playbackActive(), releaseOk() (+3 more)

### Community 174 - "Lazy Require & TV Config"
Cohesion: 0.22
Nodes (5): __dirname, requireFromMain, OVERRIDES, req, TV_BASE_VERSION

### Community 175 - "TV Downloads Shim"
Cohesion: 0.38
Nodes (3): mapAny(), relInsideDir(), toServedUrl()

### Community 190 - "Extract Bridge & Proxy"
Cohesion: 0.07
Nodes (3): Policy, StreamProxy, KillSwitch

### Community 197 - "Continuity HTTP Server"
Cohesion: 0.09
Nodes (28): localIpv4(), send(), setActive(), start(), stop(), updateState(), serve(), decode() (+20 more)

### Community 198 - "webOS Stream Extraction"
Cohesion: 0.08
Nodes (61): b64ToBuf(), createEngine(), bytesToHex(), decryptVidRock(), extractFilmu(), extractVidora(), extractVidrock(), probe() (+53 more)

### Community 199 - "Downloads Node Module"
Cohesion: 0.10
Nodes (39): cancel(), cancelJob(), Cancelled(), checkExists(), deleteFile(), download(), retry(), downloadDirect() (+31 more)

### Community 200 - "webOS Native Bridge"
Cohesion: 0.08
Nodes (22): done(), dropQueued(), embedParts(), emitX(), enqueue(), handleLaunch(), N, launchQuery() (+14 more)

### Community 201 - "Sniffer Hook Script"
Cohesion: 0.08
Nodes (45): classify(), frameRoute(), isLocal(), mediaRoute(), report(), routeUrl(), tick(), viaProxy() (+37 more)

### Community 202 - "webOS Package Config"
Cohesion: 0.12
Nodes (16): description, devDependencies, vite@^5.0.0, @vitejs/plugin-react@^4.2.0, @webos-tools/cli@^3.2.0, name, private, scripts (+8 more)

### Community 204 - "Stream Policy Module"
Cohesion: 0.31
Nodes (11): forceTsMime(), has(), isVidoraHost(), isVidoraSegmentHost(), originOf(), parseUrl(), policyFor(), probeHeaders() (+3 more)

### Community 205 - "webOS Media Keys"
Cohesion: 0.31
Nodes (10): enterNav(), exitNav(), getVideo(), inPlayer(), mediaAction(), menuOpen(), releaseOk(), reveal() (+2 more)

### Community 206 - "webOS Service"
Cohesion: 0.22
Nodes (7): description, main, name, private, version, ensure(), lunaCall()

### Community 208 - "webOS README Docs"
Cohesion: 0.13
Nodes (25): Build / install, FantasyFlix — LG webOS TV, Features (all ported from the Android TV app), Known limits, Not verified on a real TV yet, Releasing, cancelRun(), firstUriAfter() (+17 more)

### Community 209 - "webOS Downloads Shim"
Cohesion: 0.38
Nodes (3): mapAny(), relInsideDir(), toServedUrl()

### Community 210 - "webOS Boot Loader"
Cohesion: 0.52
Nodes (5): loadAll(), loadScript(), ping(), ready(), splash()

## Knowledge Gaps
- **23 isolated node(s):** `RFC-3986`, `RFC-8216`, `expo/tsconfig.base`, `AVFoundation`, `ExpoModulesCore` (+18 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 1023 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **52 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `expo` connect `Build Tool Configs` to `Expo Config Dependencies`, `Tab Layout & Gestures`, `Live Activity Module`?**
  _High betweenness centrality (0.234) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `createEngine()` (e.g. with `fetchSubtitlesForTitle()` and `getTmdbId()`) actually correct?**
  _`createEngine()` has 6 INFERRED edges - model-reasoned connections that need verification._
- **What connects `RFC-3986`, `RFC-8216`, `expo/tsconfig.base` to the rest of the system?**
  _23 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Provider Store & Device Guard` be split into smaller, more focused modules?**
  _Cohesion score 0.07420091324200913 - nodes in this community are weakly interconnected._
- **Why does `react-native` connect `Tab Layout & Gestures` to `Provider Store & Device Guard`, `Downloads Folder & Layout`, `Hidden Web Jobs`, `Download Sheet UI`, `Home Screen Lists`, `Downloads Screen`, `Onboarding & Categories`, `Live Activity Module`, `Tab Bar & Dialogs`, `Segments & Anime IDs`, `Subtitles & Local Player`, `Genre Picker UI`, `Hero Carousel & Cards`, `Favorites & Search`, `Update Store & Expo Modules`, `Expo Config Dependencies`, `Settings & Bottom Sheets`, `Player Panels`, `Continuity Banner Store`, `SVG Splash Animations`?**
  _High betweenness centrality (0.073) - this node is a cross-community bridge._
- **Should `Downloads Folder & Layout` be split into smaller, more focused modules?**
  _Cohesion score 0.09243697478991597 - nodes in this community are weakly interconnected._
- **Why does `build` connect `Electron Builder Config` to `Linux Packaging Config`, `DMG Installer Layout`, `Desktop Package Config`, `Windows Build Config`, `Mac Build Config`, `Windows NSIS Config`?**
  _High betweenness centrality (0.037) - this node is a cross-community bridge._