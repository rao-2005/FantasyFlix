/**
 * LinkDevicesSheet — Device pairing bottom sheet
 *
 * Two modes:
 *   1. "Create Link" — generates a 6-digit code for the other device to enter
 *   2. "Join Link" — enter a code from another device to pair
 *
 * Uses the existing AnimatedBottomSheet for consistent UX.
 */

import React, { useState, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  ActivityIndicator,
  Alert,
  Share,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { AnimatedBottomSheet } from './AnimatedBottomSheet';
import { useTheme } from '../../constants/ThemeContext';
import { useContinuityStore } from '../../store/continuityStore';

interface LinkDevicesSheetProps {
  visible: boolean;
  onClose: () => void;
}

export function LinkDevicesSheet({ visible, onClose }: LinkDevicesSheetProps) {
  const theme = useTheme();
  const isDark = theme.id !== 'light';

  const isLinked = useContinuityStore(s => s.isLinked);
  const deviceGroupId = useContinuityStore(s => s.deviceGroupId);
  const deviceId = useContinuityStore(s => s.deviceId);
  const deviceName = useContinuityStore(s => s.deviceName);
  const linkedDevices = useContinuityStore(s => s.linkedDevices);
  const pendingCode = useContinuityStore(s => s.pendingCode);
  const isLanMode = useContinuityStore(s => s.isLanMode);
  const createGroup = useContinuityStore(s => s.createGroup);
  const inviteDevice = useContinuityStore(s => s.inviteDevice);
  const joinGroup = useContinuityStore(s => s.joinGroup);
  const cancelPairing = useContinuityStore(s => s.cancelPairing);
  const unlinkDevice = useContinuityStore(s => s.unlinkDevice);

  const [mode, setMode] = useState<'menu' | 'create' | 'join'>('menu');
  const [pairingCode, setPairingCode] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [loading, setLoading] = useState(false);
  /** Code issued to add a THIRD (or further) device to the existing group. */
  const [inviteCode, setInviteCode] = useState('');

  const handleCreate = useCallback(async () => {
    setLoading(true);
    try {
      const code = await createGroup();
      setPairingCode(code);
      setMode('create');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      Alert.alert('Error', 'Failed to create link. Check your internet connection.');
    } finally {
      setLoading(false);
    }
  }, [createGroup]);

  const handleInvite = useCallback(async () => {
    setLoading(true);
    try {
      setInviteCode(await inviteDevice());
    } catch {
      Alert.alert('Could not create an invite', 'Check your internet connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [inviteDevice]);

  const handleJoin = useCallback(async () => {
    if (joinCode.length !== 6) return;
    setLoading(true);
    try {
      const success = await joinGroup(joinCode);
      if (success) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onClose();
        setMode('menu');
        setJoinCode('');
      } else {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        Alert.alert('Invalid Code', 'The code is invalid or has expired. Ask the other device to generate a new one.');
      }
    } catch {
      Alert.alert('Error', 'Failed to join. Check your internet connection.');
    } finally {
      setLoading(false);
    }
  }, [joinCode, joinGroup, onClose]);

  const handleUnlink = useCallback(() => {
    Alert.alert(
      'Unlink Devices',
      'This will disconnect all linked devices. You can re-link anytime.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unlink',
          style: 'destructive',
          onPress: () => {
            unlinkDevice();
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            onClose();
          },
        },
      ]
    );
  }, [unlinkDevice, onClose]);

  const handleShare = useCallback(async () => {
    if (!pairingCode) return;
    await Share.share({
      message: `Link your FantasyFlix: ${pairingCode}`,
    });
  }, [pairingCode]);

  const handleClose = () => {
    onClose();
    // Abandon any pairing still waiting for a peer
    if (pendingCode && !isLinked) {
      cancelPairing();
    }
    // Reset state after animation
    setTimeout(() => {
      setMode('menu');
      setJoinCode('');
      setPairingCode('');
    }, 300);
  };

  // ── Already linked view ──
  if (isLinked) {
    const otherDevices = linkedDevices.filter(d => d.id !== deviceId);
    return (
      <AnimatedBottomSheet visible={visible} onClose={handleClose} title="Linked Devices">
        <View style={styles.sheetContent}>
          <View style={[styles.statusCard, { backgroundColor: isDark ? 'rgba(52,199,89,0.1)' : 'rgba(52,199,89,0.08)' }]}>
            <Ionicons name="checkmark-circle" size={28} color="#34C759" />
            <View style={{ flex: 1 }}>
              <Text style={[styles.statusTitle, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold }]}>
                Devices Linked
              </Text>
              {isLanMode && (
                <View style={styles.lanBadge}>
                  <Ionicons name="wifi" size={10} color="#34C759" />
                  <Text style={[styles.lanBadgeText, { color: '#34C759' }]}>LAN Connected</Text>
                </View>
              )}
            </View>
          </View>

          {/* All devices in the group */}
          <View style={[styles.deviceList, { borderColor: theme.colors.border }]}>
            <View style={styles.deviceRow}>
              <Ionicons name="phone-portrait-outline" size={18} color={theme.colors.primary} />
              <Text style={[styles.deviceRowName, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium }]} numberOfLines={1}>
                {deviceName}
              </Text>
              <Text style={[styles.deviceRowTag, { color: theme.colors.textMuted, fontFamily: theme.typography.fontFamily.body }]}>
                This device
              </Text>
            </View>
            {otherDevices.map(d => (
              <View key={d.id} style={[styles.deviceRow, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.border }]}>
                <Ionicons
                  name={deviceIconName(d.id, d.name)}
                  size={18}
                  color={theme.colors.textSecondary}
                />
                <Text style={[styles.deviceRowName, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium }]} numberOfLines={1}>
                  {d.name}
                </Text>
                <View style={styles.linkedDot} />
              </View>
            ))}
          </View>

          <Text style={[styles.hint, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
            When you watch something on another linked device, a "Continue watching here" banner will appear on this device.
          </Text>

          {/* Add a further device to THIS group — phone + desktop + TV share one group */}
          {inviteCode ? (
            <View style={[styles.inviteCard, { borderColor: theme.colors.border }]}>
              <Text style={[styles.hint, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body, marginBottom: 8 }]}>
                Enter this code on the device you want to add
              </Text>
              <Text style={[styles.inviteCode, { color: theme.colors.primary, fontFamily: theme.typography.fontFamily.bodyBold }]}>
                {inviteCode}
              </Text>
              <Text style={[styles.hint, { color: theme.colors.textMuted, fontFamily: theme.typography.fontFamily.body, marginTop: 8 }]}>
                Valid for 10 minutes. The devices already linked stay linked.
              </Text>
            </View>
          ) : null}

          <TouchableOpacity
            onPress={handleInvite}
            disabled={loading}
            style={[styles.inviteBtn, { borderColor: theme.colors.border }]}
          >
            {loading ? (
              <ActivityIndicator size="small" color={theme.colors.textPrimary} />
            ) : (
              <Ionicons name="add-circle-outline" size={18} color={theme.colors.textPrimary} />
            )}
            <Text style={[styles.inviteBtnText, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium }]}>
              {inviteCode ? 'New Code' : 'Add Another Device'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleUnlink}
            style={[styles.unlinkBtn, { borderColor: 'rgba(255,59,48,0.3)' }]}
          >
            <Ionicons name="unlink-outline" size={18} color="#FF3B30" />
            <Text style={[styles.unlinkText, { fontFamily: theme.typography.fontFamily.bodyMedium }]}>
              Unlink Devices
            </Text>
          </TouchableOpacity>
        </View>
      </AnimatedBottomSheet>
    );
  }

  // ── Join mode ──
  if (mode === 'join') {
    return (
      <AnimatedBottomSheet visible={visible} onClose={handleClose} title="Enter Code">
        <View style={styles.sheetContent}>
          <Text style={[styles.hint, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
            Enter the 6-digit code shown on your other device.
          </Text>
          <TextInput
            style={[styles.codeInput, {
              color: theme.colors.textPrimary,
              borderColor: theme.colors.border,
              backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
              fontFamily: theme.typography.fontFamily.bodyBold,
            }]}
            placeholder="000000"
            placeholderTextColor={theme.colors.textMuted}
            keyboardType="number-pad"
            maxLength={6}
            value={joinCode}
            onChangeText={setJoinCode}
            autoFocus
          />
          <TouchableOpacity
            onPress={handleJoin}
            disabled={joinCode.length !== 6 || loading}
            style={[styles.primaryBtn, {
              backgroundColor: theme.colors.primary,
              opacity: joinCode.length === 6 ? 1 : 0.4,
            }]}
          >
            {loading ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <>
                <Ionicons name="link" size={18} color="#FFF" />
                <Text style={styles.primaryBtnText}>Link Devices</Text>
              </>
            )}
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setMode('menu')} style={styles.backBtn}>
            <Text style={[styles.backBtnText, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.bodyMedium }]}>
              ← Back
            </Text>
          </TouchableOpacity>
        </View>
      </AnimatedBottomSheet>
    );
  }

  // ── Create mode (show code, wait for peer) ──
  if (mode === 'create') {
    return (
      <AnimatedBottomSheet visible={visible} onClose={handleClose} title="Your Pairing Code">
        <View style={styles.sheetContent}>
          <Text style={[styles.hint, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
            Enter this code on your other device to link them.
          </Text>
          <View style={[styles.codeDisplay, {
            backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)',
            borderColor: theme.colors.primary + '40',
          }]}>
            <Text style={[styles.codeText, { color: theme.colors.primary, fontFamily: theme.typography.fontFamily.hero }]}>
              {pairingCode.split('').join(' ')}
            </Text>
          </View>
          {/* Waiting for the other device to enter the code */}
          <View style={styles.waitingRow}>
            <ActivityIndicator size="small" color={theme.colors.textSecondary} />
            <Text style={[styles.waitingText, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
              Waiting for your other device…
            </Text>
          </View>
          <TouchableOpacity onPress={handleShare} style={[styles.shareBtn, { borderColor: theme.colors.border }]}>
            <Ionicons name="share-outline" size={18} color={theme.colors.textPrimary} />
            <Text style={[styles.shareBtnText, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyMedium }]}>
              Share Code
            </Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={handleClose} style={styles.backBtn}>
            <Text style={[styles.backBtnText, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.bodyMedium }]}>
              Cancel
            </Text>
          </TouchableOpacity>
        </View>
      </AnimatedBottomSheet>
    );
  }

  // ── Menu mode (default) ──
  return (
    <AnimatedBottomSheet visible={visible} onClose={handleClose} title="Link Devices">
      <View style={styles.sheetContent}>
        <Text style={[styles.hint, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
          Link your devices to seamlessly transfer what you're watching between them — like Spotify Connect, but for movies.
        </Text>

        <TouchableOpacity
          onPress={handleCreate}
          disabled={loading}
          style={[styles.optionCard, {
            backgroundColor: isDark ? 'rgba(139,92,246,0.08)' : 'rgba(139,92,246,0.06)',
            borderColor: isDark ? 'rgba(139,92,246,0.2)' : 'rgba(139,92,246,0.12)',
          }]}
        >
          {loading ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : (
            <View style={[styles.optionIcon, { backgroundColor: theme.colors.primary + '20' }]}>
              <Ionicons name="qr-code-outline" size={22} color={theme.colors.primary} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={[styles.optionTitle, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold }]}>
              Get a Pairing Code
            </Text>
            <Text style={[styles.optionSub, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
              Generate a code to enter on your other device
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.colors.textMuted} />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setMode('join')}
          style={[styles.optionCard, {
            backgroundColor: isDark ? 'rgba(0,168,225,0.08)' : 'rgba(0,168,225,0.06)',
            borderColor: isDark ? 'rgba(0,168,225,0.2)' : 'rgba(0,168,225,0.12)',
          }]}
        >
          <View style={[styles.optionIcon, { backgroundColor: 'rgba(0,168,225,0.2)' }]}>
            <Ionicons name="keypad-outline" size={22} color="#00A8E1" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.optionTitle, { color: theme.colors.textPrimary, fontFamily: theme.typography.fontFamily.bodyBold }]}>
              Enter a Code
            </Text>
            <Text style={[styles.optionSub, { color: theme.colors.textSecondary, fontFamily: theme.typography.fontFamily.body }]}>
              Have a code from your other device? Enter it here
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.colors.textMuted} />
        </TouchableOpacity>
      </View>
    </AnimatedBottomSheet>
  );
}

/**
 * Device ids carry their platform as a prefix (`tv_`, `desktop_`, `android_`,
 * `ios_`), so the roster can show what each peer actually is. Ids minted before
 * the TV prefix existed fall back to the device name.
 */
const deviceIconName = (id: string, name: string): any => {
  if (id.startsWith('tv_') || /\btv\b/i.test(name)) return 'tv-outline';
  if (id.startsWith('desktop')) return 'desktop-outline';
  return 'phone-portrait-outline';
};

const styles = StyleSheet.create({
  sheetContent: {
    paddingHorizontal: 24,
    paddingBottom: 24,
    gap: 16,
  },
  hint: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 4,
  },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
  },
  optionIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionTitle: {
    fontSize: 15,
    marginBottom: 2,
  },
  optionSub: {
    fontSize: 12,
    lineHeight: 16,
  },
  codeInput: {
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 18,
    fontSize: 28,
    textAlign: 'center',
    letterSpacing: 8,
  },
  codeDisplay: {
    padding: 24,
    borderRadius: 16,
    borderWidth: 1.5,
    alignItems: 'center',
  },
  codeText: {
    fontSize: 36,
    letterSpacing: 6,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 16,
    borderRadius: 14,
  },
  primaryBtnText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
  },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  shareBtnText: {
    fontSize: 15,
  },
  backBtn: {
    alignItems: 'center',
    padding: 8,
  },
  backBtnText: {
    fontSize: 14,
  },
  statusCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderRadius: 16,
  },
  statusTitle: {
    fontSize: 16,
    marginBottom: 2,
  },
  statusSub: {
    fontSize: 13,
  },
  deviceList: {
    borderWidth: 1,
    borderRadius: 14,
    overflow: 'hidden',
  },
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  deviceRowName: {
    flex: 1,
    fontSize: 14,
  },
  deviceRowTag: {
    fontSize: 11,
  },
  linkedDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#34C759',
  },
  waitingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  waitingText: {
    fontSize: 13,
  },
  lanBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  lanBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  inviteCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    alignItems: 'center',
    marginBottom: 12,
  },
  inviteCode: {
    fontSize: 28,
    letterSpacing: 8,
  },
  inviteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 12,
  },
  inviteBtnText: {
    fontSize: 15,
  },
  unlinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  unlinkText: {
    color: '#FF3B30',
    fontSize: 15,
  },
});
