# FantasyFlix — LG webOS TV

The desktop React renderer (`desktop` branch) packaged as a webOS web app, plus a Node **JS service**
that replaces what Android TV's Kotlin layer provides. The android-tv web shims are reused with small webOS changes
(`tv-bridge`, `tv-downloads`, `tv-extract`, `tv-calls`, `spatial-nav`, `tv-media-keys`, `tv-theme`), driven by
`webos-native.js`, which exposes the same `window.FlixNative` / `window.FlixExtract` objects over loopback HTTP.

```
webOS app (file://)                         app.fantasyflix.webos.service (Node)
 webos-boot.js ──Luna start(subscribe)────▶  service.js → lib/server.js  (127.0.0.1:38417, per-launch token)
 webos-native.js                              ├ /rpc/*        httpFetch, altcha, probeStream, downloads, updater, continuity…
   FlixNative (sync XHR) ─────────────────▶   ├ /px           stream proxy: Referer/Origin/UA per host policy, CORS open
   FlixExtract (fetch)  ──────────────────▶   ├ /sniffpage    embed sniffer pages (hook injected)
   fetch/XHR/<video> patch → /px              ├ /d/<token>/*  downloaded files, HTTP Range
   hidden-iframe sniffer                      ├ /events       SSE → window.__flixEmit
                                              └ :47847        LAN "continue watching here" server
```

## Build / install
```bash
pnpm install
bash scripts/build-web.sh        # stages build/app (needs ../FantasyFlix-desktop with node_modules)
bash scripts/package-ipk.sh      # app + service -> exports/webos/app.fantasyflix.webos_<ver>_all.ipk
# TV: install "Developer Mode" from the LG Content Store, turn Dev Mode + Key Server on, then:
pnpm exec ares-setup-device --add tv --info "{'host':'<tv-ip>','port':'9922','username':'prisoner'}"
pnpm exec ares-novacom --device tv --getkey      # passphrase is shown in the Dev Mode app
pnpm exec ares-install --device tv exports/webos/*.ipk
pnpm exec ares-launch --device tv app.fantasyflix.webos
pnpm exec ares-inspect --device tv app.fantasyflix.webos --open   # remote DevTools
pnpm exec ares-inspect --device tv --service app.fantasyflix.webos.service --open   # service logs
```
## Releasing
```bash
# bump "version" in app/appinfo.json, then:
bash scripts/build-web.sh && bash scripts/package-ipk.sh
bash scripts/publish-release.sh [--notes "text"] [--draft]
```
The in-app updater reads `releases/latest` of the releases repo: tag must be `v<version>` and the `.ipk` attached.

Developer Mode sessions expire (default 50 h) until extended in the Dev Mode app.

Local dev without a TV: `node service/lib/main.js` (prints a token), serve `build/app` over http, open
`index.html?svc=38417&tok=<token>`.

Service tests: `node --test service/test/`

## Features (all ported from the Android TV app)
- UI, D-pad spatial navigation, Magic Remote pointer, Back (461), media keys (play/pause/stop/rew/ff), TV theme.
- Stream extraction: `httpFetch` with forbidden headers / no CORS, Altcha proof-of-work, stream probe, run cancel.
- Playback proxy: Referer/Origin/UA policy for stream CDNs (shared `lib/policy.js`), disguised-segment MIME fix.
- Embed sniffer: hidden iframe loading the embed through the service (hook reports m3u8/mp4/vtt, auto-clicks play).
- Downloads: the service supports them, but the UI hides them, as on Android TV.
- Minimum version: `min-version.txt`, or `minWebosVersion` on Firestore `config/appConfig`; the larger wins.
- Updates: GitHub Releases check + .ipk download; install via the TV's Dev Mode installer service.
- Remote kill switch: same Firestore document as Android TV (`config/killSwitch`), fails open.
- Service recovery: if the service dies or its port is taken, the page restarts it and follows it to the new port.
  It also listens on 5 extra loopback ports, because the browser allows only 6 connections per port.
- LAN continuity server, device id, permissions panel (mic), watch-party leave-on-exit, voice-search launch params.

## Not verified on a real TV yet
Tested: service (Node, locally), page layer in desktop Chrome (RPC, extract round-trip, proxy rewrite, sniffer,
downloads + Range playback URL), `.ipk` builds. NOT tested on the TV itself:
- Luna `start` + keep-alive, the `/media/internal` downloads path, `getSystemInfo` model name.
- Voice search launch-param shape (`query`/`searchText`/`intent.value` are guesses), mic permission prompt.
- In-app update install (`com.webos.appInstallService/dev/install`). Update channel:
  `rao-2005/FantasyFlix-webOS-Releases` (public). Publish with `bash scripts/publish-release.sh`.

## Known limits
- Sniffer runs in an iframe, not a real browser: pages that need Cloudflare Turnstile, cookies, or a Referer the
  browser will not send may not yield streams. Direct extractors (VidRock, Viduki, Vidora, FilmU, VidLink…) do not use it.
- No camera calls (TV has none); mic calls depend on the TV's `getUserMedia`.
- `WEBOS_TARGET=chrome68 bash scripts/build-web.sh` for older webOS; default `chrome79`. This TV (webOS 26) is far above that.
