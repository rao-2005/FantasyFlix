import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as FileSystem from 'expo-file-system/legacy';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../constants/ThemeContext';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function DownloadsFolderScreen() {
  const { folderTitle } = useLocalSearchParams();
  const router = useRouter();
  const theme = useTheme();
  const [downloads, setDownloads] = useState<any[]>([]);

  const refreshLibrary = useCallback(async () => {
    try {
      const folderName = folderTitle || 'Movies';
      const folderPath = `${FileSystem.documentDirectory}Downloads/${folderName}/`;
      
      const dirInfo = await FileSystem.getInfoAsync(folderPath);
      if (!dirInfo.exists) {
        return;
      }

      const files = await FileSystem.readDirectoryAsync(folderPath);
      
      const videoFiles = files
        .filter(name => /\.(mp4|mkv|ts|m3u8)$/i.test(name))
        .map(name => ({
          name,
          path: `${folderPath}${name}`
        }));
      
      setDownloads(videoFiles);
    } catch (e) {
      console.log('Error reading directory:', e);
    }
  }, [folderTitle]);

  useEffect(() => { refreshLibrary(); }, [refreshLibrary]);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.colors.bg }]} edges={['top']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} hitSlop={{top:10,bottom:10,left:10,right:10}}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.textPrimary} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.hero }]}>
          {folderTitle || 'Downloads'}
        </Text>
        <View style={{ width: 24 }} />
      </View>
      
      {downloads.length === 0 ? (
        <View style={styles.emptyState}>
          <Ionicons name="folder-open-outline" size={64} color={theme.colors.textMuted} />
          <Text style={[styles.emptyText, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
            No downloaded files found in this folder.
          </Text>
        </View>
      ) : (
        <FlatList
          data={downloads}
          keyExtractor={(item) => item.path}
          contentContainerStyle={{ padding: 16 }}
          renderItem={({ item }) => (
            <View style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
              <TouchableOpacity 
                style={[styles.playBtn, { backgroundColor: theme.colors.accent }]}
                onPress={() => router.push({ 
                  pathname: '/local-player', 
                  params: { filePath: item.path, title: item.name } 
                } as any)}
              >
                <Ionicons name="play" color="#FFF" size={20} />
              </TouchableOpacity>
              <Text style={[styles.cardTitle, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium }]} numberOfLines={2}>
                {item.name}
              </Text>
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  backBtn: {
    marginRight: 16,
  },
  title: {
    fontSize: 22,
    flex: 1,
    textAlign: 'center',
  },
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  emptyText: {
    marginTop: 16,
    fontSize: 16,
    textAlign: 'center',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    marginBottom: 12,
    borderRadius: 16,
    borderWidth: 1,
  },
  playBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
  },
  cardTitle: {
    fontSize: 15,
    flex: 1,
  }
});
