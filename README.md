# FantasyFlix — Android TV / Google TV

A Google TV / Android TV build of FantasyFlix that reuses the **exact desktop
UI** (`desktop` branch renderer) (same React web bundle) inside a native WebView shell, with the
native pieces (updater, extraction, downloads) re-implemented for Android and a
D-pad + voice remote layer on top.

## How it works (architecture)

```
┌─────────────────────────── Android TV APK (Kotlin) ───────────────────────────┐
│ MainActivity  ── WebView (served over https://appassets… = secure origin)      │
│    │                                                                           │
│    │ addJavascriptInterface("FlixNative")      shouldInterceptRequest:         │
│    │                                             • WebViewAssetLoader (www/)   │
│    ▼                                             • AdBlocker (host blocklist)  │
│  web-shim/tv-bridge.js  → builds window.electronAPI from FlixNative            │
│  web-shim/spatial-nav.js → D-pad focus, OK=click, Back, voice search           │
│    │                                                                           │
│    ▼                                                                           │
│  assets/www/  = desktop renderer `vite build` output (THE desktop UI)          │
└────────────────────────────────────────────────────────────────────────────────┘
```

- The web app is served from `https://appassets.androidplatform.net/...` (not
  `file://`) so `crypto.subtle`, `crypto.randomUUID`, and embedded players work
  (secure-context requirement).
- `window.electronAPI` is recreated by the shim, so **the renderer runs
  unchanged**. Stream extraction deliberately uses the renderer's built-in web
  fallback path (no `electronAPI.stream`), extended by native sniffing later.

## Build

Prerequisites: Android Studio (or Android SDK + JDK 17), Node + pnpm (for the web build),
and a checkout of the `desktop` branch with `pnpm install` done in it. The default location is
the sibling worktree `../FantasyFlix-desktop`; override with `FLIX_DESKTOP_DIR=/path`.

```bash
# one-time, from the main checkout: a desktop-branch worktree next to this one
git worktree add FantasyFlix-desktop desktop && (cd FantasyFlix-desktop && pnpm install)

# stage the web UI only (renderer-only vite build of the desktop sources into assets/www,
# TV overrides from scripts/vite.tv.config.mjs, shim injected). Writes nothing into the
# desktop checkout.
bash scripts/build-web.sh

# full release build → per-ABI + universal APKs in ./release/
bash scripts/build-apk.sh
```

Open in Android Studio and Run to deploy to a Google TV emulator or a real box
over `adb connect <tv-ip>`.

## Updates — separate channel from mobile & desktop

Updates ship as APKs via a **dedicated GitHub Releases repo**
(`rao-2005/FantasyFlix-TV-Releases`, set in `UpdateManager.kt`). This is fully
independent from the desktop channel (`FantasyFlix-Releases`) and the mobile
Expo channel.

In-app flow (native `UpdateManager`, wired to the existing Settings → update UI):
1. App queries the GitHub `releases/latest` API and compares versions.
2. If newer, downloads the APK matching the device ABI (streams progress).
3. Hands it to the Android package installer → **user presses OK once** → the
   old app is replaced in place and relaunched (app data kept).

First install only: the user must allow "install unknown apps" for FantasyFlix
once; the app opens that settings screen automatically when needed.

### Publishing an update

One-time setup:
1. Create the **public** repo `rao-2005/FantasyFlix-TV-Releases` (the app reads
   `releases/latest` without a login, so it must be public).
2. Create a release keystore and keep it safe. Every update must be signed with
   the **same key** as the installed app, or Android refuses the in-place update:
   ```bash
   keytool -genkeypair -v -keystore fantasyflix-tv.jks -alias fantasyflix \
     -keyalg RSA -keysize 2048 -validity 10000
   ```
   then create `keystore.properties` (git-ignored) next to `settings.gradle.kts`:
   ```
   storeFile=../fantasyflix-tv.jks
   storePassword=...
   keyAlias=fantasyflix
   keyPassword=...
   ```

Each release:
```bash
# bump the version in version.txt (APK versionName/versionCode and the web bundle follow; independent of the desktop version)
bash scripts/build-apk.sh          # per-ABI + universal APKs -> ./release/
bash scripts/publish-release.sh    # gh release create v<version> + upload APKs
```
Installed TVs pick it up from Settings → Check for updates (or automatically).

## Remote control

- **D-pad**: `web-shim/spatial-nav.js` makes clickable elements focusable and
  moves a focus ring with arrow keys; **OK/Enter** activates; **Back** uses
  WebView history (hash routes) then exits.
- **Player**: OK taps play/pause and *holding* OK plays at 2x until released (the desktop
  Space-hold); Left/Right seek, Up volume, Down enters controls mode (D-pad over the control bar,
  menus stay open until closed). OK presses Skip intro/credits while it is offered. Back closes a
  menu, then leaves controls mode, then leaves the player.
- **Route changes**: the app navigates with `history.pushState`, which fires no `hashchange`;
  `spatial-nav.js` wraps pushState/replaceState and emits `flix:route` so focus resets per page.
- **Debugging focus**: debug builds expose the WebView over `adb forward tcp:9333
  localabstract:webview_devtools_remote_<pid>`; `window.__flixTV.current()` / `.audit()` show the
  focused element and anything the D-pad cannot reach.
- **Voice** ("open FantasyFlix", "search X on FantasyFlix"): the launcher
  `SEARCH` / `MEDIA_PLAY_FROM_SEARCH` intents are routed into the app via
  `window.__flixVoiceSearch(query)`, which drives the search page.
- **Mic/camera** (watch-party WebRTC): granted to the web layer through
  `WebChromeClient.onPermissionRequest` after the OS runtime permission.

## Status / roadmap

- [x] **Stage 1:** WebView TV shell, secure-origin load, D-pad + voice,
      adblock, native GitHub-APK self-updater, build pipeline.
- [x] **Stage 2:** Stream extraction — the direct-API + AES-GCM providers run as
      in-WebView JS (`web-shim/tv-extract.js`, fetch + WebCrypto) on top of
      `ExtractBridge`, with `StreamSniffer` (hidden WebView, 2 at a time) for the
      network-sniffer providers and `StreamProxy` for the header rewrites. The
      parallel server race, the native stream probe and measured quality are in.
- [x] **Stage 3:** Downloads — `DownloadBridge` (Android storage + ffmpeg-kit,
      HLS→mp4) wired to `electronAPI.download`.
- [x] **Stage 4:** Continuity LAN server (`ContinuityServer`, port 47847) and
      watch-party calls (mic/camera through `onPermissionRequest`).
- [ ] **Stage 5:** TV polish — larger focus targets, top-shelf/recommendations
      channel, leanback banner art, on-screen keyboard ergonomics.

Not ported from desktop, on purpose: the auto-updater's differential downloads
(the TV ships whole APKs through its own GitHub Releases repo).
```
