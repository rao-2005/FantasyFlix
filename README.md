# FantasyFlix — LG webOS TV

Desktop React renderer (from the `desktop` branch) packaged as a webOS web app, with a thin shim
(`web-shim/`) for remote-control keys and a stub `window.electronAPI`.

## Build / install
```bash
pnpm install
bash scripts/build-web.sh        # stages build/app (needs ../FantasyFlix-desktop with node_modules)
bash scripts/package-ipk.sh      # -> exports/webos/app.fantasyflix.webos_<ver>_all.ipk
# install on the TV (enable Developer Mode app on the TV first):
pnpm exec ares-setup-device --add tv --info "{'host':'<tv-ip>','port':'9922','username':'prisoner'}"
pnpm exec ares-novacom --device tv --getkey      # key passphrase is shown in the Dev Mode app
pnpm exec ares-install --device tv exports/webos/*.ipk
pnpm exec ares-launch --device tv app.fantasyflix.webos
pnpm exec ares-inspect --device tv app.fantasyflix.webos --open   # remote DevTools
```
`WEBOS_TARGET=chrome68 bash scripts/build-web.sh` for older TVs (webOS 5 = Chromium 68, webOS 4 = 53).

## Status (phase 1)
- Works: UI boots, D-pad spatial nav, Back (461), media keys, packaging.
- NOT yet: stream extraction beyond what in-page fetch can do (CORS / Referer / sniffing), downloads,
  updater, voice search, calls. Phase 2 = a webOS Node service replacing the Android `FlixExtract`
  bridge (httpFetch, altcha, local stream proxy). Embed sniffing has no webOS equivalent.
