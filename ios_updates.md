# iOS updates — GitHub Releases (no OTA)

**iOS does not use EAS / `expo-updates` OTA.** Do not run `eas update` for iOS.
An iOS release is a new **unsigned IPA uploaded to the GitHub release**, and that is all.
(An OTA pushed to the `preview` branch for runtime `1.1.0` on 2026-12-13 is a leftover;
nothing in the release process depends on it.)

Android works the same way, except the app installs its own update. See
`android_github_updates.md`. Both platforms share one release, on
<https://github.com/rao-2005/FantasyFlix-Android-Releases>, tag `v<version>`.

## Cutting an iOS release

```bash
# 1. bump the version (app.json -> expo.version and expo.ios.buildNumber; also
#    ios/FantasyFlix/Info.plist and MARKETING_VERSION / CURRENT_PROJECT_VERSION in
#    ios/FantasyFlix.xcodeproj/project.pbxproj if you are not re-running prebuild)

# 2. build the unsigned IPA (Release, generic iOS device, no signing)
scripts/export-unsigned-ipa.sh            # -> build/FantasyFlix-unsigned.ipa

# 3. file it per the export rules (deletes the previous iOS export)
/Users/rakshakrao/Documents/scripts/export-clean.sh . ios \
  build/FantasyFlix-unsigned.ipa            # rename to FantasyFlix-<version>-unsigned.ipa first

# 4. upload it to the same release as the Android APKs
gh release upload v<version> exports/ios/FantasyFlix-<version>-unsigned.ipa \
  --repo rao-2005/FantasyFlix-Android-Releases --clobber
```

Create the release first with `scripts/publish-android-release.sh` if it does not exist yet
(it creates the tag and the Android assets). `gh release upload` then adds the IPA to it.

## Installing

The IPA is **unsigned**: sign and install it yourself (Sideloadly, AltStore, `ldid` + a
developer profile, etc.). There is no in-app updater on iOS; install the new IPA over the old
one. Same bundle id (`com.rakshakrao.fantasyflix`) keeps app data.

## Notes

- iOS native changes (Dynamic Island layout, background modes, native modules) only arrive
  with a new IPA, which is why OTA was never enough for them.
- Background downloads rely on the `audio` background mode (silent audio session). Fine for
  sideloaded builds; App Store review may reject it.
