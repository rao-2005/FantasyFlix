import React from 'react';
import { Modal, View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { BlurView } from 'expo-blur';
import { Feather } from '@expo/vector-icons';
import { useAppStore } from '../../store/appStore';
import { useUpdateStore } from '../../store/updateStore';

const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export default function UpdateModal() {
  const isDarkMode = useAppStore(state => state.isDarkMode);
  const {
    showUpdatePrompt,
    updateType,
    isDownloading,
    downloadProgress,
    downloadedBytes,
    totalBytes,
    availableVersion,
    promptInstall,
    deferInstall,
  } = useUpdateStore();

  if (!showUpdatePrompt) return null;

  const theme = {
    card: isDarkMode ? '#1C1C1E' : '#FFFFFF',
    text: isDarkMode ? '#FFFFFF' : '#000000',
    subtext: '#8E8E93',
    primary: '#8B5CF6',
    secondary: isDarkMode ? '#2C2C2E' : '#E5E5EA',
    track: isDarkMode ? '#2C2C2E' : '#E5E5EA',
  };

  const isApk = updateType === 'apk';
  const percent = Math.round(Math.min(Math.max(downloadProgress, 0), 1) * 100);

  const title = isDownloading
    ? 'Downloading Update'
    : isApk
      ? 'Update Ready'
      : updateType === 'ota'
        ? 'System Patch Ready'
        : 'New Version Available';

  const description = isDownloading
    ? `FantasyFlix${availableVersion ? ` v${availableVersion}` : ''} is downloading. You can keep using the app — we'll ask to install when it's done.`
    : isApk
      ? `FantasyFlix${availableVersion ? ` v${availableVersion}` : ''} has been downloaded. Install now, or choose Later and it will install the next time you open the app.`
      : updateType === 'ota'
        ? 'A fresh UI update is ready to be applied. It only takes a second to restart.'
        : `Version ${availableVersion ?? ''} is available in TestFlight/the App Store.`;

  const confirmLabel = isApk ? 'Install Now' : updateType === 'ota' ? 'Restart Now' : 'Open Store';

  return (
    <Modal
      transparent
      animationType="fade"
      visible={showUpdatePrompt}
      // While downloading there is nothing to decide yet, so a back press just
      // hides the sheet; the download keeps running in the store.
      onRequestClose={deferInstall}
    >
      <View style={styles.overlay}>
        <BlurView intensity={20} style={StyleSheet.absoluteFill} />

        <View style={[styles.card, { backgroundColor: theme.card }]}>
          <View style={[styles.iconContainer, { backgroundColor: theme.primary + '20' }]}>
            <Feather
              name={isDownloading ? 'download' : isApk ? 'package' : 'zap'}
              size={28}
              color={theme.primary}
            />
          </View>

          <Text style={[styles.title, { color: theme.text }]}>{title}</Text>
          <Text style={[styles.description, { color: theme.subtext }]}>{description}</Text>

          {isDownloading ? (
            <View style={styles.progressBlock} accessibilityRole="progressbar">
              <View style={[styles.track, { backgroundColor: theme.track }]}>
                <View
                  style={[
                    styles.fill,
                    {
                      backgroundColor: theme.primary,
                      // Indeterminate downloads (no content-length) show a
                      // minimum sliver so the bar never looks frozen at zero.
                      width: `${totalBytes > 0 ? percent : 8}%`,
                    },
                  ]}
                />
              </View>
              <View style={styles.progressMeta}>
                <Text style={[styles.progressText, { color: theme.subtext }]}>
                  {totalBytes > 0 ? `${percent}%` : 'Starting...'}
                </Text>
                {totalBytes > 0 ? (
                  <Text style={[styles.progressText, { color: theme.subtext }]}>
                    {formatMb(downloadedBytes)} / {formatMb(totalBytes)}
                  </Text>
                ) : null}
              </View>
            </View>
          ) : (
            <View style={styles.footer}>
              <TouchableOpacity
                style={[styles.button, { backgroundColor: theme.secondary }]}
                onPress={deferInstall}
                accessibilityLabel="Install later"
              >
                <Text style={[styles.buttonText, { color: theme.text }]}>Later</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.button, { backgroundColor: theme.primary }]}
                onPress={promptInstall}
                accessibilityLabel={confirmLabel}
              >
                <Text style={[styles.buttonText, { color: '#FFF' }]}>{confirmLabel}</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 20,
    elevation: 10,
  },
  iconContainer: {
    width: 64,
    height: 64,
    borderRadius: 32,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  title: {
    fontSize: 20,
    fontFamily: 'Inter-Bold',
    marginBottom: 12,
    textAlign: 'center',
  },
  description: {
    fontSize: 15,
    fontFamily: 'Inter-Regular',
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 28,
  },
  progressBlock: {
    width: '100%',
  },
  track: {
    width: '100%',
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 4,
  },
  progressMeta: {
    marginTop: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  progressText: {
    fontSize: 13,
    fontFamily: 'Inter-Regular',
  },
  footer: {
    flexDirection: 'row',
    width: '100%',
    gap: 12,
  },
  button: {
    flex: 1,
    height: 50,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  buttonText: {
    fontSize: 15,
    fontFamily: 'Inter-Bold',
  },
});
