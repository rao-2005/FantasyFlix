import React from 'react';
import { Modal, View, Text, StyleSheet, TouchableOpacity, Animated, Dimensions } from 'react-native';
import { BlurView } from 'expo-blur';
import { Feather } from '@expo/vector-icons';
import { useAppStore } from '../../store/appStore';
import { useUpdateStore } from '../../store/updateStore';
import * as Updates from 'expo-updates';

export default function UpdateModal() {
  const isDarkMode = useAppStore(state => state.isDarkMode);
  const { 
    showUpdatePrompt, 
    setShowUpdatePrompt, 
    updateType,
    promptInstall
  } = useUpdateStore();

  if (!showUpdatePrompt) return null;

  const handleRestart = async () => {
    if (updateType === 'ota') {
      await Updates.reloadAsync();
    } else {
      promptInstall();
    }
  };

  const theme = {
    bg: isDarkMode ? 'rgba(0,0,0,0.8)' : 'rgba(255,255,255,0.8)',
    card: isDarkMode ? '#1C1C1E' : '#FFFFFF',
    text: isDarkMode ? '#FFFFFF' : '#000000',
    subtext: isDarkMode ? '#8E8E93' : '#8E8E93',
    primary: '#8B5CF6',
    secondary: isDarkMode ? '#2C2C2E' : '#E5E5EA',
  };

  return (
    <Modal
      transparent
      animationType="fade"
      visible={showUpdatePrompt}
      onRequestClose={() => setShowUpdatePrompt(false)}
    >
      <View style={styles.overlay}>
        <BlurView intensity={20} style={StyleSheet.absoluteFill} />
        
        <View style={[styles.card, { backgroundColor: theme.card }]}>
          <View style={[styles.iconContainer, { backgroundColor: theme.primary + '20' }]}>
            <Feather name="zap" size={28} color={theme.primary} />
          </View>

          <Text style={[styles.title, { color: theme.text }]}>
            {updateType === 'ota' ? 'System Patch Ready' : 'New Version Available'}
          </Text>
          
          <Text style={[styles.description, { color: theme.subtext }]}>
            {updateType === 'ota' 
              ? 'A fresh UI update is ready to be applied. It only takes a second to restart.'
              : 'A major new version of FantasyFlix has been downloaded. Would you like to install it now?'}
          </Text>

          <View style={styles.footer}>
            <TouchableOpacity 
              style={[styles.button, styles.secondaryButton, { backgroundColor: theme.secondary }]}
              onPress={() => setShowUpdatePrompt(false)}
            >
              <Text style={[styles.buttonText, { color: theme.text }]}>Later</Text>
            </TouchableOpacity>

            <TouchableOpacity 
              style={[styles.button, { backgroundColor: theme.primary }]}
              onPress={handleRestart}
            >
              <Text style={[styles.buttonText, { color: '#FFF' }]}>
                {updateType === 'ota' ? 'Restart Now' : 'Install Now'}
              </Text>
            </TouchableOpacity>
          </View>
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
  secondaryButton: {
    // Styles handled by theme
  },
  buttonText: {
    fontSize: 15,
    fontFamily: 'Inter-Bold',
  },
});
