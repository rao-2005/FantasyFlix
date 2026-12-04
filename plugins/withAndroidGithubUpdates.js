/**
 * Android-only: take the app off the Expo/EAS Update backend and let it update
 * itself from GitHub Releases instead.
 *
 * iOS is untouched — it keeps using expo-updates against u.expo.dev, so the
 * `updates` block in app.json stays exactly as it is.
 *
 * On Android this plugin:
 *   1. forces `expo.modules.updates.ENABLED` to false, and strips the update
 *      URL / channel / check-on-launch / wait / runtime-version meta-data, so
 *      the native expo-updates module never contacts a server and always
 *      launches the bundle embedded in the APK.
 *   2. adds REQUEST_INSTALL_PACKAGES, which the in-app updater needs to hand a
 *      downloaded APK to the system package installer.
 */
const {
  AndroidConfig,
  withAndroidManifest,
  createRunOncePlugin,
} = require('expo/config-plugins');

const { getMainApplicationOrThrow } = AndroidConfig.Manifest;

// Dropped from the manifest so no Expo update server is ever reachable.
const STRIPPED_META_DATA = [
  'expo.modules.updates.EXPO_UPDATE_URL',
  'expo.modules.updates.EXPO_CHANNEL_NAME',
  'expo.modules.updates.EXPO_UPDATES_CHECK_ON_LAUNCH',
  'expo.modules.updates.EXPO_UPDATES_LAUNCH_WAIT_MS',
  'expo.modules.updates.EXPO_RUNTIME_VERSION',
];

const INSTALL_PERMISSION = 'android.permission.REQUEST_INSTALL_PACKAGES';

function withDisabledExpoUpdates(config) {
  return withAndroidManifest(config, (cfg) => {
    const mainApplication = getMainApplicationOrThrow(cfg.modResults);
    const metaData = mainApplication['meta-data'] ?? [];

    const kept = metaData.filter(
      (item) => !STRIPPED_META_DATA.includes(item.$?.['android:name'])
    );

    const enabled = kept.find(
      (item) => item.$?.['android:name'] === 'expo.modules.updates.ENABLED'
    );
    if (enabled) {
      enabled.$['android:value'] = 'false';
    } else {
      kept.push({
        $: {
          'android:name': 'expo.modules.updates.ENABLED',
          'android:value': 'false',
        },
      });
    }

    mainApplication['meta-data'] = kept;
    return cfg;
  });
}

function withInstallPackagesPermission(config) {
  return AndroidConfig.Permissions.withPermissions(config, [INSTALL_PERMISSION]);
}

const withAndroidGithubUpdates = (config) =>
  withInstallPackagesPermission(withDisabledExpoUpdates(config));

module.exports = createRunOncePlugin(
  withAndroidGithubUpdates,
  'withAndroidGithubUpdates',
  '1.0.0'
);
