# Graph Report - FantasyFlix-webos  (2026-12-20)

## Corpus Check
- 34 files · ~32,170 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 2 file(s) not represented in the graph (top: (none) 2)

## Summary
- 374 nodes · 740 edges · 24 communities (14 shown, 10 thin omitted)
- Extraction: 91% EXTRACTED · 9% INFERRED · 0% AMBIGUOUS · INFERRED: 65 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `f6e9b687`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- start
- createEngine
- downloads.js
- webos-native.js
- spatial-nav.js
- FantasyFlix-webos/package.json
- sniff-hook.js
- policy.js
- tv-media-keys.js
- service/package.json
- tv-extract.js
- FantasyFlix — LG webOS TV
- tv-downloads.js
- webos-boot.js
- tv-bridge.js
- tv-calls.js
- webos-keys.js
- Branch layout — FantasyFlix
- CLAUDE.md
- pnpm-workspace.yaml
- build-web.sh
- package-ipk.sh
- publish-release.sh

## God Nodes (most connected - your core abstractions)
1. `createEngine()` - 52 edges
2. `start()` - 26 edges
3. `nativeFetch()` - 13 edges
4. `run()` - 12 edges
5. `N` - 12 edges
6. `extractViduki()` - 11 edges
7. `handleStreamExtraction()` - 11 edges
8. `probeOne()` - 10 edges
9. `vfetch()` - 10 edges
10. `vidoraInspect()` - 10 edges

## Surprising Connections (you probably didn't know these)
- `Features (all ported from the Android TV app)` --references--> `httpFetch()`  [INFERRED]
  FantasyFlix-webos/README.md → FantasyFlix-webos/service/lib/extract.js
- `start()` --calls--> `updateState()`  [EXTRACTED]
  FantasyFlix-webos/service/lib/server.js → FantasyFlix-webos/service/lib/continuity.js
- `start()` --calls--> `localIpv4()`  [EXTRACTED]
  FantasyFlix-webos/service/lib/server.js → FantasyFlix-webos/service/lib/continuity.js
- `start()` --calls--> `init()`  [EXTRACTED]
  FantasyFlix-webos/service/lib/server.js → FantasyFlix-webos/service/lib/downloads.js
- `start()` --calls--> `checkExists()`  [EXTRACTED]
  FantasyFlix-webos/service/lib/server.js → FantasyFlix-webos/service/lib/downloads.js

## Import Cycles
- None detected.

## Communities (24 total, 10 thin omitted)

### Community 0 - "start"
Cohesion: 0.06
Nodes (48): localIpv4(), send(), setActive(), start(), stop(), updateState(), downloadSubtitle(), serve() (+40 more)

### Community 1 - "createEngine"
Cohesion: 0.10
Nodes (55): createEngine(), bytesToHex(), decryptVidRock(), extractFilmu(), extractVidora(), extractVidrock(), probe(), extractViduki() (+47 more)

### Community 2 - "downloads.js"
Cohesion: 0.10
Nodes (38): cancel(), cancelJob(), Cancelled(), checkExists(), deleteFile(), download(), retry(), downloadDirect() (+30 more)

### Community 3 - "webos-native.js"
Cohesion: 0.08
Nodes (22): done(), dropQueued(), embedParts(), emitX(), enqueue(), handleLaunch(), N, launchQuery() (+14 more)

### Community 4 - "spatial-nav.js"
Cohesion: 0.13
Nodes (35): activate(), candidates(), add(), center(), checkRoute(), clearFocus(), closeIme(), dismissOverlay() (+27 more)

### Community 5 - "FantasyFlix-webos/package.json"
Cohesion: 0.12
Nodes (16): description, devDependencies, vite@^5.0.0, @vitejs/plugin-react@^4.2.0, @webos-tools/cli@^3.2.0, name, private, scripts (+8 more)

### Community 6 - "sniff-hook.js"
Cohesion: 0.22
Nodes (10): classify(), frameRoute(), isLocal(), mediaRoute(), report(), routeUrl(), tick(), viaProxy() (+2 more)

### Community 7 - "policy.js"
Cohesion: 0.31
Nodes (11): forceTsMime(), has(), isVidoraHost(), isVidoraSegmentHost(), originOf(), parseUrl(), policyFor(), probeHeaders() (+3 more)

### Community 8 - "tv-media-keys.js"
Cohesion: 0.31
Nodes (10): enterNav(), exitNav(), getVideo(), inPlayer(), mediaAction(), menuOpen(), releaseOk(), reveal() (+2 more)

### Community 9 - "service/package.json"
Cohesion: 0.22
Nodes (7): description, main, name, private, version, ensure(), lunaCall()

### Community 10 - "tv-extract.js"
Cohesion: 0.27
Nodes (6): b64ToBuf(), extractStream(), makeCtx(), probe(), quality(), unregister()

### Community 11 - "FantasyFlix — LG webOS TV"
Cohesion: 0.29
Nodes (6): Build / install, FantasyFlix — LG webOS TV, Features (all ported from the Android TV app), Known limits, Not verified on a real TV yet, Releasing

### Community 12 - "tv-downloads.js"
Cohesion: 0.38
Nodes (3): mapAny(), relInsideDir(), toServedUrl()

### Community 13 - "webos-boot.js"
Cohesion: 0.52
Nodes (5): loadAll(), loadScript(), ping(), ready(), splash()

## Knowledge Gaps
- **10 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `start()` connect `start` to `service/package.json`, `downloads.js`?**
  _High betweenness centrality (0.028) - this node is a cross-community bridge._
- **Are the 5 inferred relationships involving `createEngine()` (e.g. with `fetchSubtitlesForTitle()` and `handleFetchSubtitle()`) actually correct?**
  _`createEngine()` has 5 INFERRED edges - model-reasoned connections that need verification._
- **Should `start` be split into smaller, more focused modules?**
  _Cohesion score 0.06189640035118525 - nodes in this community are weakly interconnected._
- **Why does `createEngine()` connect `createEngine` to `tv-extract.js`?**
  _High betweenness centrality (0.026) - this node is a cross-community bridge._
- **Are the 3 inferred relationships involving `start()` (e.g. with `server.js` and `emit()`) actually correct?**
  _`start()` has 3 INFERRED edges - model-reasoned connections that need verification._
- **Should `createEngine` be split into smaller, more focused modules?**
  _Cohesion score 0.09701928696668614 - nodes in this community are weakly interconnected._
- **Why does `httpFetch()` connect `start` to `FantasyFlix — LG webOS TV`?**
  _High betweenness centrality (0.015) - this node is a cross-community bridge._