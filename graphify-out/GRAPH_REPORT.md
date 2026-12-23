# Graph Report - FantasyFlix-tv  (2026-12-23)

## Corpus Check
- 29 files · ~44,872 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 17 file(s) not represented in the graph (top: .xml 10, (none) 2, .properties 2)

## Summary
- 567 nodes · 1230 edges · 34 communities (10 shown, 24 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 33 edges (avg confidence: 0.87)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `23813858`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- DownloadBridge
- createEngine
- MainActivity.kt
- ExtractBridge
- FlixNativeBridge
- spatial-nav.js
- StreamSniffer.kt
- KillSwitch.kt
- UpdateManager
- ContinuityServer
- tv-media-keys.js
- vite.tv.config.mjs
- tv-downloads.js
- FlixApp.kt
- tv-bridge.js
- tv-calls.js
- Branch layout — FantasyFlix
- CLAUDE.md
- build-apk.sh
- build-web.sh
- publish-release.sh
- UpdateManager
- StreamProxy
- SkipAheadStream

## God Nodes (most connected - your core abstractions)
1. `createEngine()` - 53 edges
2. `DownloadBridge` - 49 edges
3. `FlixNativeBridge` - 41 edges
4. `ExtractBridge` - 37 edges
5. `MainActivity` - 26 edges
6. `StreamSniffer` - 18 edges
7. `UpdateManager` - 18 edges
8. `ContinuityServer` - 17 edges
9. `nativeFetch()` - 16 edges
10. `StreamProxy` - 15 edges

## Surprising Connections (you probably didn't know these)
- `Status / roadmap` --references--> `ContinuityServer`  [INFERRED]
  README.md → app/src/main/java/app/fantasyflix/tv/bridge/ContinuityServer.kt
- `Status / roadmap` --references--> `ExtractBridge`  [INFERRED]
  README.md → app/src/main/java/app/fantasyflix/tv/bridge/ExtractBridge.kt
- `Status / roadmap` --references--> `StreamProxy`  [INFERRED]
  README.md → app/src/main/java/app/fantasyflix/tv/bridge/StreamProxy.kt
- `Status / roadmap` --references--> `StreamSniffer`  [INFERRED]
  README.md → app/src/main/java/app/fantasyflix/tv/bridge/StreamSniffer.kt
- `Status / roadmap` --references--> `DownloadBridge`  [INFERRED]
  README.md → app/src/main/java/app/fantasyflix/tv/bridge/DownloadBridge.kt

## Import Cycles
- None detected.

## Communities (34 total, 24 thin omitted)

### Community 0 - "DownloadBridge"
Cohesion: 0.08
Nodes (8): DownloadBridge, CancelledException, Fetch, Job, Params, RangeInputStream, Rewritten, SpeedSmoother

### Community 1 - "createEngine"
Cohesion: 0.07
Nodes (65): b64ToBuf(), createEngine(), bytesToHex(), clearVidukiSession(), decryptVidRock(), extractVidora(), extractVidrock(), probe() (+57 more)

### Community 2 - "MainActivity.kt"
Cohesion: 0.06
Nodes (5): MainActivity, WebChromeClient, WebViewClient, OnBackPressedCallback, TvUi

### Community 3 - "ExtractBridge"
Cohesion: 0.14
Nodes (4): ExtractBridge, Fetched, ProbeResult, QueuedSniff

### Community 5 - "spatial-nav.js"
Cohesion: 0.08
Nodes (65): activate(), candidates(), add(), center(), cheapVisible(), checkRoute(), clearFocus(), clippedForGood() (+57 more)

### Community 6 - "StreamSniffer.kt"
Cohesion: 0.10
Nodes (3): StreamSniffer, Runnable, WebViewClient

### Community 10 - "tv-media-keys.js"
Cohesion: 0.29
Nodes (11): enterNav(), exitNav(), getVideo(), inPlayer(), mediaAction(), menuOpen(), playbackActive(), releaseOk() (+3 more)

### Community 11 - "vite.tv.config.mjs"
Cohesion: 0.22
Nodes (3): OVERRIDES, req, TV_BASE_VERSION

### Community 12 - "tv-downloads.js"
Cohesion: 0.38
Nodes (3): mapAny(), relInsideDir(), toServedUrl()

### Community 25 - "UpdateManager"
Cohesion: 0.10
Nodes (8): UpdateManager, Build, FantasyFlix — Android TV / Google TV, How it works (architecture), Publishing an update, Remote control, Status / roadmap, Updates — separate channel from mobile & desktop

## Knowledge Gaps
- **24 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `DownloadBridge` connect `DownloadBridge` to `UpdateManager`, `DownloadBridge.kt`, `FlixNativeBridge`?**
  _High betweenness centrality (0.107) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `createEngine()` (e.g. with `fetchSubtitlesForTitle()` and `getTmdbId()`) actually correct?**
  _`createEngine()` has 6 INFERRED edges - model-reasoned connections that need verification._
- **Should `DownloadBridge` be split into smaller, more focused modules?**
  _Cohesion score 0.08408953418027829 - nodes in this community are weakly interconnected._
- **Why does `FlixNativeBridge` connect `FlixNativeBridge` to `DownloadBridge`, `UpdateManager`, `MainActivity.kt`, `StreamSniffer.kt`?**
  _High betweenness centrality (0.101) - this node is a cross-community bridge._
- **Are the 2 inferred relationships involving `DownloadBridge` (e.g. with `FlixNativeBridge` and `Status / roadmap`) actually correct?**
  _`DownloadBridge` has 2 INFERRED edges - model-reasoned connections that need verification._
- **Should `createEngine` be split into smaller, more focused modules?**
  _Cohesion score 0.07404664938911515 - nodes in this community are weakly interconnected._
- **Why does `ExtractBridge` connect `ExtractBridge` to `UpdateManager`, `ExtractBridge.kt`, `MainActivity.kt`?**
  _High betweenness centrality (0.081) - this node is a cross-community bridge._