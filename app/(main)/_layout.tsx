import { Tabs } from 'expo-router';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { Platform } from 'react-native';
import LiquidGlassTabBar from '../../components/ui/LiquidGlassTabBar';
import { useTheme } from '../../constants/ThemeContext';

export default function MainTabLayout() {
  const theme = useTheme();

  if (Platform.OS === 'ios') {
    const isDark = theme.id !== 'light';
    // iOS 26 and up draw the tab bar as Liquid Glass. Forcing a translucent fill and a blur
    // effect on top of that fought the system material and left the bar looking like the wrong
    // mode; there the bar is left alone and only its tints are ours. Older iOS has no glass, so
    // it still gets an explicit material.
    const liquidGlass = parseInt(String(Platform.Version), 10) >= 26;
    return (
      <NativeTabs
        // No key per mode: remounting rebuilt every tab, so Home reloaded with new rows on each
        // toggle. The bar follows the window's trait (see ThemeProvider) and the props below.
        // Top-level props for the bar itself (stable across navigation)
        backgroundColor={liquidGlass ? undefined : (isDark ? 'rgba(15, 15, 15, 0.4)' : 'rgba(255, 255, 255, 0.4)')}
        blurEffect={liquidGlass ? undefined : (isDark ? 'systemMaterialDark' : 'systemMaterialLight')}
        minimizeBehavior="onScrollDown"
        tintColor={theme.colors.primary}
        iconColor={{ default: theme.colors.textMuted, selected: theme.colors.primary }}
        labelStyle={{
          default: { color: theme.colors.textMuted },
          selected: { color: theme.colors.primary },
        }}
      >
        <NativeTabs.Trigger
          name="index"
          options={{
            title: 'Discover',
            icon: { sf: 'house.fill' },
          }}
        />
        <NativeTabs.Trigger
          name="search"
          options={{
            title: 'Search',
            icon: { sf: 'magnifyingglass' },
          }}
        />
        <NativeTabs.Trigger
          name="favorites"
          options={{
            title: 'Favorites',
            icon: { sf: 'heart.fill' },
          }}
        />
        <NativeTabs.Trigger
          name="settings"
          options={{
            title: 'My Space',
            icon: { sf: 'person.crop.circle.fill' },
          }}
        />
      </NativeTabs>
    );
  }

  // Android & Web: Use Custom LiquidGlassTabBar
  return (
    <Tabs
      tabBar={(props) => <LiquidGlassTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.colors.primary,
        tabBarInactiveTintColor: theme.colors.textMuted,
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Discover' }} />
      <Tabs.Screen name="search" options={{ title: 'Search' }} />
      <Tabs.Screen name="favorites" options={{ title: 'Favorites' }} />
      <Tabs.Screen name="settings" options={{ title: 'My Space' }} />
    </Tabs>
  );
}

