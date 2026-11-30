import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  Alert
} from 'react-native';
import { useRouter } from 'expo-router';
import { Theme } from '../constants/theme';
import { useWatchPartyStore } from '../store/watchPartyStore';
import { useTheme } from '../constants/ThemeContext';

interface WatchPartyModalProps {
  visible: boolean;
  onClose: () => void;
}

export function WatchPartyModal({ visible, onClose }: WatchPartyModalProps) {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const joinRoom = useWatchPartyStore(s => s.joinRoom);
  const router = useRouter();
  const theme = useTheme();

  const handleJoin = async () => {
    if (!code || code.length < 6) return;
    setLoading(true);
    const success = await joinRoom(code);
    setLoading(false);
    if (success) {
      const state = useWatchPartyStore.getState();
      onClose();
      
      // Add a small delay to allow Firebase's underlying WebChannel/WebSocket 
      // to establish its connection before we navigate and fire heavy Axios requests.
      // This prevents the cellular connection pool from being starved immediately.
      setTimeout(() => {
        if (state.tmdbId && state.mediaType) {
          router.push({
            pathname: '/media/[id]',
            params: { id: state.tmdbId, type: state.mediaType, initialSeason: state.season, initialEpisode: state.episode, autoPlay: 'true' },
          });
        }
      }, 500);
    } else {
      // A join can also be refused because the day's shared database budget has run out, which is
      // nothing to do with the code being wrong. The store leaves a notice explaining which it
      // was, so use that when there is one rather than always blaming the code.
      const notice = useWatchPartyStore.getState().notification;
      if (notice) {
        useWatchPartyStore.getState().clearNotification();
        Alert.alert(notice.title, notice.message);
      } else {
        Alert.alert('Error', 'Invalid or expired room code');
      }
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <BlurView intensity={90} tint={theme.id !== 'light' ? "dark" : "light"} style={StyleSheet.absoluteFill}>
        <View style={styles.overlay}>
          <View style={[styles.content, { backgroundColor: theme.id !== 'light' ? 'rgba(20,21,32,0.95)' : '#FFF' }]}>
            <View style={styles.header}>
              <Text style={[styles.title, { color: theme.colors.text }]}>Join Watch Party</Text>
              <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
                <Ionicons name="close" size={24} color={theme.colors.textMuted} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.subtitle, { color: theme.colors.textSecondary }]}>
              Enter the 6-digit code shared by the host to sync playback.
            </Text>

            <TextInput
              style={[styles.input, { color: theme.colors.text, borderColor: theme.colors.border }]}
              placeholder="e.g. 123456"
              placeholderTextColor={theme.colors.textMuted}
              keyboardType="number-pad"
              maxLength={6}
              value={code}
              onChangeText={setCode}
            />

            <TouchableOpacity 
              style={[styles.joinBtn, { backgroundColor: theme.colors.primary, opacity: code.length === 6 ? 1 : 0.5 }]} 
              onPress={handleJoin}
              disabled={code.length !== 6 || loading}
            >
              {loading ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.joinText}>Join Room</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </BlurView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  content: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 24,
    padding: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 10,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  title: {
    fontSize: 20,
    fontFamily: Theme.typography.fontFamily.bold,
  },
  closeBtn: {
    padding: 4,
  },
  subtitle: {
    fontSize: 14,
    fontFamily: Theme.typography.fontFamily.regular,
    marginBottom: 24,
    lineHeight: 20,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    fontSize: 18,
    fontFamily: Theme.typography.fontFamily.medium,
    textAlign: 'center',
    letterSpacing: 2,
    marginBottom: 24,
  },
  joinBtn: {
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  joinText: {
    color: '#FFF',
    fontSize: 16,
    fontFamily: Theme.typography.fontFamily.bold,
  }
});
