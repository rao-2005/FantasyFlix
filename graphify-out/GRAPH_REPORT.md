# Graph Report - MovieRecommendation  (2026-12-20)

## Corpus Check
- 176 files · ~144,572 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 8 file(s) not represented in the graph (top: (none) 3, .xml 2, .podspec 1)

## Summary
- 1251 nodes · 3123 edges · 88 communities (56 shown, 32 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 17 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Community 0
- Community 1
- Community 2
- Community 3
- Community 4
- Community 5
- Community 6
- Community 7
- Community 8
- Community 9
- Community 10
- Community 11
- Community 12
- Community 13
- Community 14
- Community 15
- Community 16
- Community 17
- Community 18
- Community 19
- Community 20
- Community 21
- Community 22
- Community 23
- Community 24
- Community 25
- Community 26
- Community 27
- Community 28
- Community 29
- Community 30
- Community 31
- Community 32
- Community 33
- Community 34
- Community 35
- Community 36
- Community 37
- Community 38
- Community 40
- Community 41
- Community 42
- Community 43
- Community 44
- Community 45
- Community 46
- Community 47
- Community 48
- Community 49
- Community 50
- Community 51
- Community 52
- Community 53
- Community 54
- Community 55
- Community 56
- Community 57
- Community 58
- Community 59
- Community 60
- Community 61
- Community 63
- Community 64
- Community 65
- Community 66
- Community 67
- Community 68
- Community 69
- Community 70
- Community 71
- Community 72
- Community 73
- Community 74
- Community 75
- Community 76
- Community 77
- Community 78
- Community 79
- Community 80
- Community 81
- Community 82
- Community 83
- Community 84
- Community 85
- Community 86

## God Nodes (most connected - your core abstractions)
1. `useTheme()` - 81 edges
2. `react-native` - 61 edges
3. `react` - 56 edges
4. `VideoPlayer()` - 43 edges
5. `@expo/vector-icons` - 35 edges
6. `react-native-reanimated` - 35 edges
7. `useAppStore` - 33 edges
8. `startDownload()` - 33 edges
9. `DownloadSheet()` - 26 edges
10. `useContinuityStore` - 26 edges

## Surprising Connections (you probably didn't know these)
- `VideoPlayer()` --calls--> `isImdbId()`  [EXTRACTED]
  components/movies/VideoPlayer.tsx → api/imdb.ts
- `startDownload()` --calls--> `isImdbId()`  [EXTRACTED]
  store/downloadService.ts → api/imdb.ts
- `VideoPlayer()` --calls--> `fetchSegments()`  [EXTRACTED]
  components/movies/VideoPlayer.tsx → api/segmentsApi.ts
- `VideoPlayer()` --references--> `RACEABLE_SERVERS`  [EXTRACTED]
  components/movies/VideoPlayer.tsx → api/serverRace.ts
- `VideoPlayer()` --calls--> `runServerRace()`  [EXTRACTED]
  components/movies/VideoPlayer.tsx → api/serverRace.ts

## Import Cycles
- 2-file cycle: `api/imdb.ts -> api/tmdb.ts -> api/imdb.ts`

## Communities (88 total, 32 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.05
Nodes (51): RFC-3986, RFC-8216, aes128CbcDecrypt(), expandDecryptKey(), INV_SBOX, ivForSequence(), parseHexIv(), RCON (+43 more)

### Community 1 - "Community 1"
Cohesion: 0.05
Nodes (54): cache, fetchSegments(), Raw, Segment, SegmentKind, Segments, fetchSubtitleContent(), parseSubtitles() (+46 more)

### Community 2 - "Community 2"
Cohesion: 0.07
Nodes (42): checkTmdbHealth(), hasInternet(), InnerRootLayout(), RootLayout(), classifyUrl(), isDecoyUrl(), StreamSnifferRoot(), { width: SW, height: SH } (+34 more)

### Community 3 - "Community 3"
Cohesion: 0.06
Nodes (46): extractFilmuStreamDirect(), FilmuExtractionResult, FilmuStreamLanguage, addRoundKey(), aesDecryptBlock(), aesEncryptBlock(), aesGcmDecryptPureJS(), aesKeyExpand() (+38 more)

### Community 4 - "Community 4"
Cohesion: 0.08
Nodes (47): getTmdbId(), resolvePlayerBaseUrl(), buildEmbedUrl(), Candidate, checkDownloadSources(), createIo(), createSpeedSmoother(), DIRECT_EXTRACTORS (+39 more)

### Community 5 - "Community 5"
Cohesion: 0.08
Nodes (37): AnimatedCircle, MySpaceScreen(), SCREEN_DIAGONAL, styles, THEME_ICONS, THEME_NAMES, { width: SCREEN_WIDTH, height: SCREEN_HEIGHT }, ContinueButton() (+29 more)

### Community 6 - "Community 6"
Cohesion: 0.09
Nodes (22): SwiftUI, AppLogo, .body, DownloadActivityAttributes.ContentState, .statusLine, DownloadLiveActivity, .body, DS (+14 more)

### Community 7 - "Community 7"
Cohesion: 0.06
Nodes (25): config, { getDefaultConfig }, path, reactNativeMacOSPath, reactNativePath, expo@~54.0.34, {
  AndroidConfig,
  withAndroidManifest,
  createRunOncePlugin,
}, STRIPPED_META_DATA (+17 more)

### Community 8 - "Community 8"
Cohesion: 0.10
Nodes (21): DownloadsFolderScreen(), styles, styles, width, _win, styles, { width }, BetaTag() (+13 more)

### Community 9 - "Community 9"
Cohesion: 0.10
Nodes (21): cancel(), endAll(), ensureAndroidNotificationPermission(), finish(), hideAndroidDownload(), isSupported(), LiveActivityModule, nativeModule (+13 more)

### Community 10 - "Community 10"
Cohesion: 0.10
Nodes (25): fetchImdbDetails(), acquireSlot(), detailsCache, fetchMovieDetails(), fetchWithTimeout(), findTmdbByImdbId(), genreThumbnailCache, Movie (+17 more)

### Community 11 - "Community 11"
Cohesion: 0.11
Nodes (26): fetchAnilistId(), memCache, fetchMalId(), memCache, extractFilmuStream(), extractVaPlayerStream(), extractVidLinkStream(), extractVidRockStream() (+18 more)

### Community 12 - "Community 12"
Cohesion: 0.14
Nodes (25): RaceOptions, RaceOutcome, RaceServer, runServerRace(), ServerStatus, ExtractedStreamData, applyProbeOrder(), bytesReachable() (+17 more)

### Community 13 - "Community 13"
Cohesion: 0.08
Nodes (18): aSegsEn, aSegsHi, blob, blobOffsets, cases, enc(), hit(), hits (+10 more)

### Community 14 - "Community 14"
Cohesion: 0.12
Nodes (24): ImdbSuggestionItem, isImdbId(), RACEABLE_SERVERS, resolveSubtitleLanguage(), Chip(), DownloadSheet(), DownloadSheetTarget, formatRuntime() (+16 more)

### Community 15 - "Community 15"
Cohesion: 0.18
Nodes (25): buildUrl(), discoverMovies(), fetchGenres(), fetchTrendingMovies(), HomeScreen(), HorizontalAnimatedList, HorizontalScrollItem, LoadDataOptions (+17 more)

### Community 16 - "Community 16"
Cohesion: 0.11
Nodes (25): bytesOf(), DownloadRow, RowProps, runningLabel(), Section, SectionKey, styles, timeLeft() (+17 more)

### Community 17 - "Community 17"
Cohesion: 0.16
Nodes (24): BLOCK_NEW_AT, BudgetLevel, END_ALL_AT, hydrateUsageBudget(), levelFor(), raise(), RANK, reportUsage() (+16 more)

### Community 18 - "Community 18"
Cohesion: 0.08
Nodes (25): dependencies, expo-blur@~15.0.8, expo-file-system@~19.0.22, expo-haptics@~15.0.8, expo-image@~3.0.11, expo-linear-gradient@~15.0.8, expo-linking@~8.0.12, expo-notifications@~0.32.17 (+17 more)

### Community 19 - "Community 19"
Cohesion: 0.11
Nodes (19): AppDialogConfig, AppDialogProps, styles, AnimatedPath, CurvedTabBar(), styles, TabItem(), styles (+11 more)

### Community 20 - "Community 20"
Cohesion: 0.15
Nodes (20): SubtitleTrack, ServerResult, DownloadsScreen(), LocalPlayerScreen(), Source, styles, expo-file-system, cancelDownload() (+12 more)

### Community 21 - "Community 21"
Cohesion: 0.16
Nodes (16): searchImdb(), searchMovies(), FavoritesScreen(), styles, SearchScreen(), styles, CinematicBackground(), CinematicBackgroundProps (+8 more)

### Community 22 - "Community 22"
Cohesion: 0.10
Nodes (20): expo-av@~16.0.8, @expo-google-fonts/inter@^0.4.2, expo-intent-launcher@~13.0.8, expo-screen-orientation@~9.0.9, expo-splash-screen@~31.0.13, expo-video@~3.0.16, react-native-vlc-media-player@^1.0.98, react-native-webview@13.15.0 (+12 more)

### Community 23 - "Community 23"
Cohesion: 0.17
Nodes (19): checkLanServer(), ContinuityPersistedState, ContinuityState, fetchLanStatus(), firstOtherDeviceName(), generateDeviceId(), generateGroupId(), generatePairingCode() (+11 more)

### Community 24 - "Community 24"
Cohesion: 0.23
Nodes (16): cleanDeviceName(), DeviceGuard(), normalizeStatus(), styles, DEFAULT_PROVIDERS, PROVIDER_CONFIG_URL, ProviderConfig, ProviderRemoteConfig (+8 more)

### Community 26 - "Community 26"
Cohesion: 0.23
Nodes (16): fetchByProvider(), ProviderFetchConfig, getProvider(), GridSkeleton(), ProviderConfig, PROVIDERS, ProviderScreen(), styles (+8 more)

### Community 27 - "Community 27"
Cohesion: 0.14
Nodes (14): Genre, MainTabLayout(), GENRE_CARD_WIDTH, GenrePickerProps, styles, AnimatedBottomSheetProps, styles, LiquidGlassTabBar() (+6 more)

### Community 28 - "Community 28"
Cohesion: 0.18
Nodes (16): cancelAllWebJobs(), finish(), HiddenWebJobsHost(), Job, JobsState, runPageScript(), runWebJob(), Settle (+8 more)

### Community 29 - "Community 29"
Cohesion: 0.12
Nodes (17): { defineConfig }, expoConfig, devDependencies, @bacons/apple-targets@^5.0.0, eas-cli@^18.7.0, eslint@^9.25.0, eslint-config-expo@~10.0.0, @react-native-community/cli@^20.1.3 (+9 more)

### Community 30 - "Community 30"
Cohesion: 0.15
Nodes (8): ActivityKit, AVFoundation, ExpoModulesCore, Foundation, currentDeviceModel(), hasDynamicIsland(), LiveActivityModule, UIKit

### Community 31 - "Community 31"
Cohesion: 0.21
Nodes (14): fetchGenreThumbnail(), SplashScreen(), styles, GenrePicker, CategorySections(), GenreSectionCard(), LanguageCard(), REMOTE_LANG_IMAGES (+6 more)

### Community 32 - "Community 32"
Cohesion: 0.23
Nodes (6): ContentState, DownloadActivityAttributes, Phase, completed, downloading, failed

### Community 33 - "Community 33"
Cohesion: 0.22
Nodes (11): @react-native-async-storage/async-storage, zustand, dedupeHistory(), HistoryItem, historyMatches(), HistoryState, mergeEpisodes(), normTitle() (+3 more)

### Community 34 - "Community 34"
Cohesion: 0.31
Nodes (13): addToCounters(), commitDocuments(), deleteIdleDocuments(), DocResult, DocumentWrite, fromFirestoreFields(), fromFirestoreValue(), lastWriteError (+5 more)

### Community 35 - "Community 35"
Cohesion: 0.44
Nodes (12): extractVidoraStream(), fetchArtemis(), fetchHarmonia(), fetchSelene(), fetchSilvia(), fetchWithTimeout(), inspectManifest(), LANG_MAP (+4 more)

### Community 36 - "Community 36"
Cohesion: 0.33
Nodes (11): fetchSeasonDetails(), AnimatedExpoImage, MediaDetailsScreen(), ThemeTransitionOverlay(), daysUntilRelease(), formatReleaseDate(), isUnreleased(), parseReleaseMs() (+3 more)

### Community 37 - "Community 37"
Cohesion: 0.17
Nodes (11): expo, icon, name, newArchEnabled, orientation, owner, plugins, scheme (+3 more)

### Community 40 - "Community 40"
Cohesion: 0.28
Nodes (8): getImageUrl(), CARD_H, CARD_W, ContinueWatchingCard(), styles, timeLeftLabel(), { width: SCREEN_W }, CarouselItem

### Community 41 - "Community 41"
Cohesion: 0.22
Nodes (9): scripts, android, export:apk, export:ipa, ios, lint, reset-project, start (+1 more)

### Community 42 - "Community 42"
Cohesion: 0.25
Nodes (8): edgeToEdgeEnabled, hardwareAccelerated, icon, package, permissions, predictiveBackGestureEnabled, versionCode, android

### Community 43 - "Community 43"
Cohesion: 0.39
Nodes (6): DebugOverlay(), getDebugLogs(), Listener, _listeners, _logs, subscribeDebugLogs()

### Community 44 - "Community 44"
Cohesion: 0.36
Nodes (7): AnimatedCircle, AnimatedG, AnimatedPath, styles, SvgSplash(), SvgSplashProps, { width: SCREEN_WIDTH, height: SCREEN_HEIGHT }

### Community 45 - "Community 45"
Cohesion: 0.25
Nodes (7): expo/tsconfig.base, compilerOptions, paths, strict, exclude, extends, include

### Community 46 - "Community 46"
Cohesion: 0.43
Nodes (6): useWatchPartyStore, WatchPartyNotification, WatchPartyState, deleteDocument(), mergeDocument(), pausedMessage()

### Community 47 - "Community 47"
Cohesion: 0.33
Nodes (6): CADisableMinimumFrameDurationOnPhone, ITSAppUsesNonExemptEncryption, NSSupportsLiveActivities, NSSupportsLiveActivitiesFrequentUpdates, UIBackgroundModes, infoPlist

### Community 48 - "Community 48"
Cohesion: 0.33
Nodes (4): @react-navigation/bottom-tabs@^7.4.0, @react-navigation/elements@^2.6.3, @react-navigation/bottom-tabs, @react-navigation/elements

### Community 49 - "Community 49"
Cohesion: 0.40
Nodes (5): backgroundColor, backgroundImage, foregroundImage, monochromeImage, adaptiveIcon

### Community 50 - "Community 50"
Cohesion: 0.40
Nodes (5): ios, buildNumber, bundleIdentifier, runtimeVersion, supportsTablet

### Community 51 - "Community 51"
Cohesion: 0.40
Nodes (5): updates, channel, checkOnLaunch, fallbackToCacheTimeout, url

### Community 52 - "Community 52"
Cohesion: 0.40
Nodes (4): ANDROID_HOME, JAVA_HOME, PATH, export-android-apks.sh script

### Community 53 - "Community 53"
Cohesion: 0.50
Nodes (4): metaData, android.max_aspect, com.samsung.android.multistar.keep_process_alive, google_analytics_automatic_screen_reporting_enabled

### Community 54 - "Community 54"
Cohesion: 0.50
Nodes (4): projectId, extra, eas, router

### Community 56 - "Community 56"
Cohesion: 0.50
Nodes (3): NODE_BINARY, PATH, export-unsigned-ipa.sh script

### Community 57 - "Community 57"
Cohesion: 0.50
Nodes (3): PRESENT_ABIS, publish-android-release.sh script, UPLOADS

### Community 58 - "Community 58"
Cohesion: 0.67
Nodes (3): reactCompiler, typedRoutes, experiments

### Community 59 - "Community 59"
Cohesion: 0.67
Nodes (3): web, favicon, output

## Knowledge Gaps
- **21 isolated node(s):** `Foundation`, `downloading`, `completed`, `failed`, `ExpoModulesCore` (+16 more)
  These have ≤1 connection - possible missing edges. (Counts symbols only; 431 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **32 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `react-native` connect `Community 8` to `Community 1`, `Community 2`, `Community 5`, `Community 9`, `Community 10`, `Community 11`, `Community 14`, `Community 15`, `Community 16`, `Community 18`, `Community 19`, `Community 20`, `Community 21`, `Community 22`, `Community 23`, `Community 24`, `Community 26`, `Community 27`, `Community 28`, `Community 31`, `Community 40`, `Community 43`, `Community 44`, `Community 55`?**
  _High betweenness centrality (0.110) - this node is a cross-community bridge._
- **What connects `Foundation`, `downloading`, `completed` to the rest of the system?**
  _21 weakly-connected nodes found - possible missing edges._
- **Should `Community 0` be split into smaller, more focused modules?**
  _Cohesion score 0.05144230769230769 - nodes in this community are weakly interconnected._
- **Why does `useUpdateStore` connect `Community 2` to `Community 24`, `Community 51`, `Community 5`?**
  _High betweenness centrality (0.098) - this node is a cross-community bridge._
- **Should `Community 1` be split into smaller, more focused modules?**
  _Cohesion score 0.05182443151771549 - nodes in this community are weakly interconnected._
- **Why does `updates` connect `Community 51` to `Community 2`, `Community 37`?**
  _High betweenness centrality (0.096) - this node is a cross-community bridge._
- **Should `Community 2` be split into smaller, more focused modules?**
  _Cohesion score 0.06918238993710692 - nodes in this community are weakly interconnected._