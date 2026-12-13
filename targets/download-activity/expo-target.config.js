/** @type {import('@bacons/apple-targets/app.plugin').Config} */
module.exports = {
  type: 'widget',
  name: 'DownloadActivity',
  displayName: 'Downloads',
  // ActivityKit needs 16.2; the Dynamic Island layouts below need nothing newer.
  deploymentTarget: '16.2',
  colors: {
    $accent: '#8B5CF6',
    $widgetBackground: '#11101C',
    ringTrack: { light: '#00000022', dark: '#FFFFFF26' },
  },
  images: {
    // Shown in the Dynamic Island's leading slot and on the lock screen.
    AppLogo: '../../assets/images/icon.png',
  },
};
