# Anime merge (FantasyRealm → FantasyFlix desktop): handoff

Branch: **`desktop-dev`** (push here only; never `desktop`, never force-push, never merge platform branches: see `BRANCHES.md`).
Source app: <https://github.com/rao-2005/FantasyRealm> (branch `desktop`, folder `desktop/`, commit `5dbdb6f` when this was written).
Package manager: **pnpm only**. Run: `pnpm dev`.

## The goal (from the owner)
Merge the anime app (Realm) into Flix. Flix's UI, movie/series backend and streaming/download logic **must stay intact**.
1. **MAL id**: search checks MAL as well as IMDb/TMDB; anime opens via MAL and gets its own details layout (no season/episode pickers), in Flix's design.
2. **Streaming**: movie/series keep Flix servers. Anime uses **Realm's server list** and a **Sub/Dub** toggle. Do **not** port Realm's player UI (owner dislikes it); port its *backend/handling* into Flix's player UI.
3. **Downloads**: the parallel server check must also apply to anime server lists (anime titles only). Flix has newer streaming/download fixes than Realm: port intelligently, never override wholesale.
Scope beyond core screens: History, Continue Watching, Favourites (not Home rows). Downloads: **both** direct-from-stream and AnimeTosho.

## Status

### Done and pushed
| Area | Where |
|---|---|
| MAL identity layer, three-way kind `'movie'｜'tv'｜'anime'` | `src/types/media.ts`, `src/api/malApi.ts`, `idMapping.ts`, `aniskip.ts`, `anilist.ts` |
| Search: parallel MAL+TMDB, render once (2.5 s deadline), ranking, year-aware dedupe, anime detection | `src/pages/SearchPage.tsx`, `src/api/animeDetect.ts`, `searchRank.ts`, `tmdb.ts` |
| Anime details page (`/media/anime/:id`) | `src/pages/AnimeDetails.tsx` |
| Stores widened to 3 kinds; anime ids namespaced `mal:<id>` (avoids TMDB id collisions) | `favoritesStore`, `historyStore`, `helpers.ts`, `FavoritesPage`, `HistoryPage`, `ContinueWatchingRow` |
| Isolated anime electron backend, `anime:*` IPC, `electronAPI.anime` | `electron/ipc/anime/*`, `electron/main.ts`, `electron/preload.ts`, `src/types/electron.d.ts` |
| Anime player page (`/play/anime/:id?ep=N`), Sub/Dub, episode picker, server menu, aniskip, resume, history | `src/pages/AnimePlayer.tsx` |
| Server race engine (+ React hook) | `src/utils/animeServerRace.ts`, `useAnimeStreamRace.ts` |
| Anime server list (read-only Realm Firestore, built-in floor) | `src/constants/animeProviders.ts`, `src/store/animeProviderStore.ts` |
| Anime hosts → Flix session handler integration | `electron/ipc/anime/animeHosts.ts`, `electron/ipc/streamExtractor.ts` |

### Verified working (real Electron, live servers)
- Capture of 4 of 9 servers for Frieren ep 1 (MegaPlay, GogoAnime, Vidnest, Vidnest-pahe): 3.3–5.4 s, probe-verified HLS. Others fail from the dev machine (supaplay.fun unreachable; others time out). Cancel-on-win aborts in <1 s.
- Referer rules: 13/13 checks (anime hosts + subdomains + `/pl/` path trap; movie hosts `obj1.top`, `goldenkite.top`, `videasy.to`, `vidlink.pro` unchanged).
- Race engine: 9/9 timing scenarios.
- **Renderer**: `#/play/anime/52991?ep=1` plays 1920×1080, 25:59, playhead advancing, Skip intro + Next Ep shown, ~7–10 s to first frame, history written (`mal:52991`, key `s1e1`, provider, mode).

### NOT yet verified (was mid-test when stopped)
- **Dub toggle** and **episode switch in the UI**. A first attempt gave false passes: the header controls hide when idle, so the harness's clicks found nothing. A fixed harness (wake controls with a mouse move, require the `<video>` source to change) was running when stopped. Redo it. Also the *"url follows episode"* check had genuinely failed because the click never happened, so it is unproven, not known-broken.
- **Movie regression**: play a movie/series through the normal `/play/movie|tv/...` route and confirm it still plays after the shared Referer changes.
- **Failover** (playing server dies mid-episode → `reportPlaybackFailure`), **Manual server pick**, **retry**.

### Remaining work
1. Anime **downloads** (backend files already copied, renderer not wired): `fetchStreamOptions` with the parallel server check (Flix-style worker pool + probe + abort, Realm's scan-scoped AbortController), dual-audio packaging, subtitles, manifest + local playback via file server, `userData/AnimeDownloads`, download keys `anime_${malId}_ep${n}_${mode}`, Downloads page 'anime' tab/grouping, AnimeTosho path as secondary. Enable the disabled Download button in `AnimeDetails.tsx`.
2. Remaining `=== 'tv'` sites to widen as anime reaches them: WatchPartyModal, ContinuityBanner, DownloadToast, DownloadModal, `downloadStore.buildDownloadKey`, DownloadsPage grouping, DownloadedSeriesPage, WatchPartyPage, HistoryPage badge/filter. History labels show `S1:E5` for anime; use `episodeLabelFor` from `media.ts`.
3. "More like this" rail via `getAnimeRecommendationIds`; watch party for anime (not built).
4. Parallelise Realm's serial spots while porting downloads: `resolveEmbed` candidates (`episodeSources.ts`~310), master-variant inspection (~216), sub/dub embed resolution, download parts (`streamDownloadService.ts` ~198–211), subtitle saving, ffmpeg verify/mux, AnimeTosho searches.
5. `Player.tsx` still has an "Anime playback is not ready yet" early return; now unreachable (route goes to `AnimePlayer`). Remove when convenient.
6. Ghostery adblocker init fails in dev (`registerPreloadScript is not a function`, pre-existing); Realm's `setSnifferAdBlocker` was intentionally not ported.

## Hard-won rules (do not undo)
- **Electron allows ONE `onBeforeSendHeaders`/`onHeadersReceived` listener per session; a second REPLACES the first.** Never port Realm's `applySessionNetworkHandlers` onto `session.defaultSession`. Anime hosts are registered into Flix's own `activeStreamHosts`/`hostReferers` tables instead (`seedAnimeHosts()` in `streamExtractor.ts`, called from `setupStreamExtractorIPC`).
- **Realm's `.top/.site/.space → MegaPlay` Referer heuristic and its global "last sniffed embed origin" fallback must stay in anime-only code** (`animeHosts.animeRefererFor`, anime downloader). Flix movie CDNs (`obj1.top`, `obj3.top`, `goldenkite.top`) share those suffixes. The anime extractor uses the *capture's own* embed origin as fallback (concurrent captures overwrite a global).
- `headersForUrl` **rule 0** claims only hosts (and subdomains) that the movie rules did *not* already know. Registration asks the movie chain itself (`movieRulesClaimHost`) and refuses claimed hosts, including learned ones. Hosts that answer a verified playlist chain are learned (segment CDNs such as `nekotube.cc` serve `.txt` and cannot be pre-listed).
- Flix's `providerStore` **writes a seed doc** to Firestore (`audio-midas`) if missing. Anime store is read-only against Realm's project (`fantasyrealm-c5248`, `config/providers`).
- TMDB resolves a MAL id to an unrelated title instead of failing: every TMDB call must be guarded by `usesTmdb(kind)`.
- `historyMatches` compares ids before kinds, hence `mal:<id>` store ids; routes use the bare MAL id (`detailRoute`/`playRoute` in `media.ts`).
- MAL v2 API rejects queries under 3 chars with 400 (guarded). Jikan times out from the dev machine; `fetchMalId` uses the official MAL API first.
- `tsconfig.node.json` target is now ES2022 (ported code iterates Maps/Sets).
- Electron 27.3.11 / Node 18.17: `AbortSignal.any` and `URL.canParse` exist.

## FantasyRealm codebase map (what to read when porting)
Repo layout: `desktop/` (Electron + Vite + React), also phone/other branches. Desktop paths below are under `desktop/`.

**Electron (`electron/ipc/`)**
- `streamExtractor.ts` (1457 lines): host tables (~36–212), `getRefererForHost` (119), `sniffStreamCapture` (~790), `captureProviderStream` (~886–1057, private sniffer BrowserView, random partition), `applySessionNetworkHandlers` (**do not port**), `headersForUrl` (~1348), `setupStreamExtractorIPC` (~1372, `stream:get`, `stream:fetch-subtitle`). Ported → `electron/ipc/anime/animeExtractor.ts` + `animeHosts.ts` (channels renamed `anime:*`, run-scoped cancel, priority queue).
- `stream/` (`types, http, m3u8, mp4Probe, playbackProbe, providerSniffer, episodeSources, episodeMedia, episodeCaptions, episodeLibrary, subtitleCues, remuxMpegTs, streamDownloadService`): ported verbatim-ish into `electron/ipc/anime/` (imports fixed, logger → `trace.ts`).
- `hlsParallel.ts` (anime version: staged segments, 12 workers, drops to 2 on 429) → `animeHls.ts`. Flix has its own newer `electron/ipc/hlsParallel.ts` (12 workers, 5 attempts, backoff, Retry-After, `ridingOutNetworkLoss`): **port its improvements into `animeHls.ts` when wiring downloads**, do not replace either.
- `downloads.ts` (anime channels) → `animeDownloads.ts`; `downloadRegistry.ts` (root `userData/AnimeDownloads`); `localFileServer.ts` (manga removed; 127.0.0.1 random port, serves HLS/ranges, refuses paths outside root); `AnimeToshoProvider.ts` (scrapes animetosho.xyz → **GoFile direct links via hidden BrowserWindows; not torrents**; output is a bare .mkv without manifest/subs/sub-dub).
- Not ported (manga/updater/device): `manga*.ts`, `mangaReaderFiles.ts`, `updater*.ts`, `deviceId.ts`.

**Renderer (`src/`)**
- `api/firestoreRest.ts`: provider list from Firestore project `fantasyrealm-c5248` `config/providers` (3.5 s timeout) and the fallback list (lines ~29–61): megaplay, gogoanime, vidnest, vidnest-pahe, vidplays, supaplay, nontongo, videasy, vidlink → now in `src/constants/animeProviders.ts`. Templates: `{malId}`, `{id}` (AniList id for vidnest|vidnest-pahe|vidplays|videasy), `{episode}`, `{subDubText}` (`sub|dub`).
- `api/streamApi.ts`: `providerEmbedUrl`, `providerUsesAnilistId`. Sub/Dub support per provider = whether embed URL differs between modes (ported as `animeProviderHonoursAudioMode`).
- `api/malApi.ts`, `anilist.ts`, `idMapping.ts`, `aniskip.ts`: ported into Flix `src/api/`.
- `pages/Player.tsx` (1328 lines): Realm's player logic (**UI not wanted**): provider availability races (all providers, no cancel), `requestStream` 5-minute cache, opposite-mode pre-warm, history by `animeId`.
- `pages/AnimeDetail.tsx`, `Search.tsx`, `Downloads.tsx`, `History.tsx`, `Favorites.tsx`, `LocalPlayer.tsx` (offline playback via local file server), `components/anime`, `components/player`.
- Stores: `watchHistoryStore` (keyed by `animeId`, `lastWatchedEpisode`, `videoProvider`), `downloadStore`, `providerStore`, `playerPreferencesStore`.
- IPC surface Realm's preload exposes: `stream.get/fetch-subtitle`, `downloads.*` (fetchOptions, start, cancel, list, delete, openFile, getMeta, saveMeta, getEpisodePlayback, listSubtitles, fetchStreamOptions, cancelStreamOptions, startStreamDownload, findExisting, onProgress), `localFileServer.getPort/getDownloadRoot`. Flix equivalent: `electronAPI.anime.*` (see `electron/preload.ts`).

**Flix pieces the anime code plugs into**
- `src/components/player/CustomVideoPlayer.tsx` (props: `streamUrls, subtitles, segments, headerRight, initialTime, hasNextEpisode, onNextEpisode, onAllMirrorsFailed, onTimeUpdate…`), `ServerSearchScreen.tsx`.
- Movie race lives in `src/pages/Player.tsx` (`startServerRace` ~732–960, `PARALLEL_SERVER_LIMIT=12`, grace 3500/1200 ms, 12 s cap, 45 s deadline, `probeStream`, runId cancel). The anime race (`animeServerRace.ts`) mirrors these rules.
- Flix `DownloadModal` provider check is weaker (no runId/priority/cancel/probe, 45 s blanket wait, silent VidFast fallback). Improve **only** for the anime check; do not alter movie behaviour.
- Flix downloads: key `${tmdbId}_movie` / `${tmdbId}_tv_sXeY`, flat `userData/Downloads`, renderer-side sequencing, no resume.

## How to verify (no UI clicking needed)
Typecheck against baselines (35 renderer / 16 electron pre-existing errors; save a baseline before you start):
```
npx tsc -p tsconfig.json --noEmit 2>&1 | grep "error TS" | sort > now.txt; comm -13 base.txt now.txt
npx tsc -p tsconfig.node.json --noEmit   # 16 pre-existing, all in streamExtractor.ts
```
Known false positive: `SearchPage buttonPressProps unused` (line shift of a pre-existing error).

Live checks used last session (throwaway Electron harnesses, bundled with the pnpm-hoisted esbuild at `node_modules/.pnpm/node_modules/.bin/esbuild`, `--platform=node --external:electron`; run with `node_modules/.bin/electron x.cjs`):
- Backend capture: register `setupStreamExtractorIPC()` + `setupAnimeExtractorIPC()`, then `ipcRenderer.invoke('anime:get-stream', {embedUrl, providerId, runId})` from a hidden window. Example embed: `https://megaplay.buzz/stream/mal/52991/1/sub` (Frieren ep 1).
- Real renderer: load `http://localhost:5173/#/play/anime/52991?ep=1` in a window with `dist-electron/preload.js`, `nodeIntegration:true, contextIsolation:false, webSecurity:false`, **and a copy of the dev profile** (`~/Library/Application Support/flix-win-dev`: `Local Storage`, `Preferences`, `Cookies`…) via `app.setPath('userData', copy)`, otherwise the app stops at onboarding/device check. Poll `document.querySelector('video')`. Controls hide when idle: send a `mouseMove` before clicking.

## Workflow rules
- Commit in logical commits; end messages with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Before every push: `git branch --show-current` is `desktop-dev`, and `git fetch origin desktop-dev` shows `origin/desktop-dev == HEAD~1` (fast-forward only). Then `git push origin desktop-dev`.
- This repo was a single-branch clone; if `desktop-dev` is missing locally: `git config --add remote.origin.fetch '+refs/heads/desktop-dev:refs/remotes/origin/desktop-dev' && git fetch origin desktop-dev && git checkout -b desktop-dev origin/desktop-dev`.
- Never commit secrets; MAL client id in `malApi.ts` is a public client id already in the code.
