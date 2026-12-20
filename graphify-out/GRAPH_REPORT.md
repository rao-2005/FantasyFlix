# Graph Report - FantasyFlix-tv  (2026-12-20)

## Corpus Check
- 29 files · ~36,455 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 17 file(s) not represented in the graph (top: .xml 10, (none) 2, .properties 2)

## Summary
- 503 nodes · 1052 edges · 25 communities (10 shown, 15 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 26 edges (avg confidence: 0.88)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `6bb76f4d`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- DownloadBridge
- createEngine
- MainActivity.kt
- ExtractBridge
- FlixNativeBridge
- spatial-nav.js
- StreamSniffer
- StreamProxy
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

## God Nodes (most connected - your core abstractions)
1. `createEngine()` - 52 edges
2. `DownloadBridge` - 50 edges
3. `FlixNativeBridge` - 40 edges
4. `ExtractBridge` - 34 edges
5. `MainActivity` - 25 edges
6. `UpdateManager` - 18 edges
7. `ContinuityServer` - 17 edges
8. `Job` - 14 edges
9. `StreamProxy` - 14 edges
10. `StreamSniffer` - 14 edges

## Surprising Connections (you probably didn't know these)
- `Status / roadmap` --references--> `ContinuityServer`  [INFERRED]
  FantasyFlix-tv/README.md → FantasyFlix-tv/app/src/main/java/app/fantasyflix/tv/bridge/ContinuityServer.kt
- `Status / roadmap` --references--> `DownloadBridge`  [INFERRED]
  FantasyFlix-tv/README.md → FantasyFlix-tv/app/src/main/java/app/fantasyflix/tv/bridge/DownloadBridge.kt
- `Status / roadmap` --references--> `ExtractBridge`  [INFERRED]
  FantasyFlix-tv/README.md → FantasyFlix-tv/app/src/main/java/app/fantasyflix/tv/bridge/ExtractBridge.kt
- `Status / roadmap` --references--> `StreamProxy`  [INFERRED]
  FantasyFlix-tv/README.md → FantasyFlix-tv/app/src/main/java/app/fantasyflix/tv/bridge/StreamProxy.kt
- `Status / roadmap` --references--> `StreamSniffer`  [INFERRED]
  FantasyFlix-tv/README.md → FantasyFlix-tv/app/src/main/java/app/fantasyflix/tv/bridge/StreamSniffer.kt

## Import Cycles
- None detected.

## Communities (25 total, 15 thin omitted)

### Community 0 - "DownloadBridge"
Cohesion: 0.06
Nodes (8): CancelledException, DownloadBridge, Fetch, Job, Params, RangeInputStream, Rewritten, SpeedSmoother

### Community 1 - "createEngine"
Cohesion: 0.08
Nodes (61): b64ToBuf(), createEngine(), bytesToHex(), decryptVidRock(), extractFilmu(), extractVidora(), extractVidrock(), probe() (+53 more)

### Community 2 - "MainActivity.kt"
Cohesion: 0.06
Nodes (6): MainActivity, WebChromeClient, WebViewClient, OnBackPressedCallback, TvUi, Remote control

### Community 3 - "ExtractBridge"
Cohesion: 0.10
Nodes (4): ExtractBridge, Fetched, ProbeResult, QueuedSniff

### Community 5 - "spatial-nav.js"
Cohesion: 0.13
Nodes (35): activate(), candidates(), add(), center(), checkRoute(), clearFocus(), closeIme(), dismissOverlay() (+27 more)

### Community 6 - "StreamSniffer"
Cohesion: 0.10
Nodes (4): AdBlocker, StreamSniffer, Runnable, WebViewClient

### Community 7 - "StreamProxy"
Cohesion: 0.10
Nodes (3): Policy, StreamProxy, KillSwitch

### Community 8 - "UpdateManager"
Cohesion: 0.11
Nodes (7): UpdateManager, Build, FantasyFlix — Android TV / Google TV, How it works (architecture), Publishing an update, Status / roadmap, Updates — separate channel from mobile & desktop

### Community 10 - "tv-media-keys.js"
Cohesion: 0.31
Nodes (10): enterNav(), exitNav(), getVideo(), inPlayer(), mediaAction(), menuOpen(), releaseOk(), reveal() (+2 more)

### Community 12 - "tv-downloads.js"
Cohesion: 0.38
Nodes (3): mapAny(), relInsideDir(), toServedUrl()

## Knowledge Gaps
- **15 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `DownloadBridge` connect `DownloadBridge` to `UpdateManager`, `MainActivity.kt`, `FlixNativeBridge`?**
  _High betweenness centrality (0.150) - this node is a cross-community bridge._
- **Are the 5 inferred relationships involving `createEngine()` (e.g. with `fetchSubtitlesForTitle()` and `handleFetchSubtitle()`) actually correct?**
  _`createEngine()` has 5 INFERRED edges - model-reasoned connections that need verification._
- **Should `DownloadBridge` be split into smaller, more focused modules?**
  _Cohesion score 0.06416275430359937 - nodes in this community are weakly interconnected._
- **Why does `FlixNativeBridge` connect `FlixNativeBridge` to `DownloadBridge`, `UpdateManager`, `MainActivity.kt`?**
  _High betweenness centrality (0.107) - this node is a cross-community bridge._
- **Are the 2 inferred relationships involving `DownloadBridge` (e.g. with `FlixNativeBridge` and `Status / roadmap`) actually correct?**
  _`DownloadBridge` has 2 INFERRED edges - model-reasoned connections that need verification._
- **Should `createEngine` be split into smaller, more focused modules?**
  _Cohesion score 0.07800511508951406 - nodes in this community are weakly interconnected._
- **Why does `ExtractBridge` connect `ExtractBridge` to `UpdateManager`, `MainActivity.kt`?**
  _High betweenness centrality (0.090) - this node is a cross-community bridge._