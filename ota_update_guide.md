> **Superseded.** Neither platform uses Expo OTA any more. Android updates from GitHub
> Releases (`android_github_updates.md`); iOS updates by uploading the unsigned IPA to the
> same GitHub release (`ios_updates.md`). This file is kept for history only.
# FantasyFlix — OTA Update Rules

## Copy-Paste Prompt for AI

> Push an OTA update to the **preview** branch for **both iOS and Android**.
>
> **Critical rules — DO NOT break these:**
> 1. In `app.json`, set `runtimeVersion` to **`"1.1.0"`** (hardcoded string) for BOTH `ios` and `android`. Do NOT use `{ "policy": "appVersion" }`. The runtime version must match the native builds installed on devices.
> 2. Push to **branch `preview`** — this is where both platforms pull updates from.
> 3. Do NOT touch `ios/FantasyFlix/Supporting/Expo.plist` — it is already correctly configured.
> 4. Command: `eas update --branch preview --message "YOUR MESSAGE" --non-interactive`
> 5. After pushing, verify the output shows: `Runtime version: 1.1.0` and `Platform: android, ios`.

---

## Why These Rules Exist

### Runtime Version Must Be `1.1.0`
- The Android APK was built with runtime `1.1.0`
- The iOS IPA was built with runtime `1.1.0`
- Devices **only** download updates that match their baked-in runtime version
- If you change it to `1.2.3`, `1.2.4`, or use `"policy": "appVersion"`, the update will target a runtime that no device has installed → **no device receives the update**

### Branch Must Be `preview`
- The iOS IPA sends `expo-channel-name: preview` header → EAS routes to `preview` branch
- The Android APK is also configured for the `preview` channel
- If you push to `default` or `main` branch, devices won't see it

### Never Touch Expo.plist
The file at `ios/FantasyFlix/Supporting/Expo.plist` is baked into the IPA at build time. Changing it in source only affects **future** IPA builds, not already-installed devices. The current correct values are:

```xml
EXUpdatesCheckOnLaunch = ALWAYS
EXUpdatesEnabled = true
EXUpdatesLaunchWaitMs = 5000
EXUpdatesRuntimeVersion = 1.1.0
EXUpdatesURL = https://u.expo.dev/5b372474-4740-45be-98d7-37647bb03bf3
EXUpdatesRequestHeaders → expo-channel-name = preview
```

## Quick Reference

| Setting | Value | Why |
|---------|-------|-----|
| `app.json` → `ios.runtimeVersion` | `"1.1.0"` | Match installed IPA |
| `app.json` → `android.runtimeVersion` | `"1.1.0"` | Match installed APK |
| EAS branch | `preview` | Channel→branch mapping |
| EAS command | `eas update --branch preview --non-interactive` | Standard push |

## If You Need to Build a New IPA
If you ever rebuild the IPA, ensure `Expo.plist` has:
- `EXUpdatesRequestHeaders` with `expo-channel-name: preview` (this was missing in the first IPA and caused iOS to not receive updates)
- `EXUpdatesLaunchWaitMs` set to `5000` (the old IPA had `0`, meaning it never waited for updates)
- `EXUpdatesRuntimeVersion` matching whatever runtime you publish updates against
