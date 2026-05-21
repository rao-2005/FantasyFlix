const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

// Add support for macOS and web platforms
config.resolver.platforms = ['macos', 'ios', 'android', 'web'];

const reactNativeMacOSPath = path.resolve(__dirname, 'node_modules/react-native-macos');
const reactNativePath = path.resolve(__dirname, 'node_modules/react-native');

// Use resolveRequest to systematically redirect react-native to react-native-macos
// but only if we are targeting the macos platform.
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'macos') {
    if (moduleName === 'react-native') {
      return context.resolveRequest(context, 'react-native-macos', platform);
    }
    if (moduleName.startsWith('react-native/')) {
      return context.resolveRequest(
        context,
        moduleName.replace('react-native/', 'react-native-macos/'),
        platform
      );
    }
  }
  
  // Important: Use the default resolver for everything else to avoid Metro graph corruption
  return context.resolveRequest(context, moduleName, platform);
};

// Also use a Proxy for extraNodeModules as a fallback for some library-internal resolutions
config.resolver.extraNodeModules = new Proxy({}, {
  get: (target, name) => {
    // We only want to alias for macos, but the Proxy doesn't know the platform.
    // However, resolveRequest is already handling the redirect for macos platform.
    // For web/ios/android, we want standard react-native.
    return path.resolve(__dirname, 'node_modules', name);
  }
});

module.exports = config;
