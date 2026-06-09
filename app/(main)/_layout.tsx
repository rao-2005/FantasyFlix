import { Tabs } from 'expo-router';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { Platform } from 'react-native';
import LiquidGlassTabBar from '../../components/ui/LiquidGlassTabBar';
import { useTheme } from '../../constants/ThemeContext';

export default function MainTabLayout() {
  const theme = useTheme();

  if (Platform.OS === 'ios') {
    const isDark = theme.id !== 'light';
    return (
      <NativeTabs
        // Top-level props for the bar itself (stable across navigation)
        backgroundColor={isDark ? 'rgba(15, 15, 15, 0.4)' : 'rgba(255, 255, 255, 0.4)'}
        blurEffect={isDark ? 'systemMaterialDark' : 'systemMaterialLight'}
        minimizeBehavior="onScrollDown"
        tintColor={theme.colors.primary}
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

