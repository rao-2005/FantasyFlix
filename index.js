console.log('JS execution started');

import { registerRootComponent } from 'expo';
import { ExpoRoot } from 'expo-router';
import { AppRegistry, Platform } from 'react-native';

// 1. Dual-registration safety for macOS Native
export function App() {
  console.log('App component rendering');
  const ctx = require.context('./app');
  return <ExpoRoot context={ctx} />;
}

// Register for standard 'main' (Expo) and specific module names
registerRootComponent(App);

if (Platform.OS === 'macos') {
  AppRegistry.registerComponent('main', () => App);
  AppRegistry.registerComponent('movierecommendation', () => App);
}
