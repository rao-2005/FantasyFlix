import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, Platform, TouchableOpacity } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getDebugLogs, subscribeDebugLogs } from '../utils/debugLog';

export function DebugOverlay() {
  const insets = useSafeAreaInsets();
  const [logs, setLogs] = useState<string[]>(getDebugLogs);
  const [expanded, setExpanded] = useState(true);

  useEffect(() => {
    return subscribeDebugLogs(setLogs);
  }, []);

  if (logs.length === 0) return null;

  // Collapsed: just a small red dot/button to expand
  if (!expanded) {
    return (
      <TouchableOpacity
        onPress={() => setExpanded(true)}
        activeOpacity={0.7}
        style={{
          position: 'absolute',
          top: insets.top + 10,
          right: 8,
          backgroundColor: '#FF3B30',
          width: 28,
          height: 28,
          borderRadius: 14,
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 99999,
          elevation: 99999,
        }}
      >
        <Text style={{ color: '#FFF', fontSize: 10, fontWeight: 'bold' }}>
          {logs.length}
        </Text>
      </TouchableOpacity>
    );
  }

  return (
    <View style={{
      position: 'absolute',
      top: insets.top + 10,
      right: 0,
      backgroundColor: 'rgba(0,0,0,0.9)',
      padding: 8,
      width: 260,
      maxHeight: 320,
      zIndex: 99999,
      elevation: 99999,
      borderTopLeftRadius: 8,
      borderBottomLeftRadius: 8,
    }}>
      <TouchableOpacity onPress={() => setExpanded(false)} activeOpacity={0.7}>
        <Text style={{ color: '#FF3B30', fontSize: 10, fontWeight: 'bold', marginBottom: 4 }}>
          Debug [{logs.length}] — tap to collapse
        </Text>
      </TouchableOpacity>
      <ScrollView
        style={{ maxHeight: 280 }}
        showsVerticalScrollIndicator={true}
        nestedScrollEnabled={true}
      >
        {logs.map((l, i) => (
          <Text key={i} style={{
            color: l.includes('ERR') || l.includes('FAIL') ? '#FF4444' :
                   l.includes('OK') || l.includes('✔') ? '#00FF00' :
                   l.includes('NET:') ? '#00BFFF' : '#00FF00',
            fontSize: 9,
            fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
            lineHeight: 12,
          }}>
            {l}
          </Text>
        ))}
      </ScrollView>
    </View>
  );
}
