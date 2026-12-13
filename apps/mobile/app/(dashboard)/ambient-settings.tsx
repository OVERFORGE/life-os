import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Switch,
  TouchableOpacity,
  ScrollView,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { ActiveExecutionNotificationManager } from '../../services/ActiveExecutionNotificationManager';
import { MobileWakeWordService } from '../../services/MobileWakeWordService';
import { apiClient } from '../../utils/apiClient';

/**
 * LifeOS Mobile Ambient Settings Screen (Phase 7)
 * 
 * Provides clean, calm user configuration for:
 * - Active Execution Notifications
 * - Spontaneous Ambient Voice (strictly opt-in, default OFF)
 * - Android Home Screen Widget instructions
 * - Quick Settings Tile instructions
 * - Experimental Local Wake Word toggle and Privacy Notice
 */
export default function AmbientSettingsScreen() {
  const router = useRouter();
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [spontaneousVoiceEnabled, setSpontaneousVoiceEnabled] = useState(false);
  const [wakeWordEnabled, setWakeWordEnabled] = useState(false);
  const [heyAvenEnabled, setHeyAvenEnabled] = useState(true);
  const [avenEnabled, setAvenEnabled] = useState(false);
  const [permStatus, setPermStatus] = useState<string>('Checking…');

  const loadSettings = async () => {
    try {
      const notifs = await AsyncStorage.getItem('@ambient_notifs_enabled');
      if (notifs !== null) setNotificationsEnabled(notifs === 'true');

      const spontaneous = await AsyncStorage.getItem('@ambient_spontaneous_voice_enabled');
      if (spontaneous !== null) setSpontaneousVoiceEnabled(spontaneous === 'true');

      const wake = await AsyncStorage.getItem('@ambient_wake_enabled');
      if (wake !== null) setWakeWordEnabled(wake === 'true');

      const heyAven = await AsyncStorage.getItem('@ambient_wake_phrase_hey_aven');
      if (heyAven !== null) setHeyAvenEnabled(heyAven === 'true');

      const aven = await AsyncStorage.getItem('@ambient_wake_phrase_aven');
      if (aven !== null) setAvenEnabled(aven === 'true');

      // Check Notification Permission
      const manager = ActiveExecutionNotificationManager.getInstance();
      const granted = await manager.requestPermissions();
      setPermStatus(granted ? 'Granted' : 'Permission Required');
    } catch {}
  };

  useEffect(() => {
    queueMicrotask(() => {
      void loadSettings();
    });
  }, []);

  const toggleNotifications = async (val: boolean) => {
    setNotificationsEnabled(val);
    await AsyncStorage.setItem('@ambient_notifs_enabled', String(val));
    if (val) {
      await ActiveExecutionNotificationManager.getInstance().start();
    } else {
      await ActiveExecutionNotificationManager.getInstance().cancelNotification();
    }
  };

  const toggleWakePhrase = async (phrase: 'hey_aven' | 'aven') => {
    if (phrase === 'hey_aven') {
      const next = !heyAvenEnabled;
      setHeyAvenEnabled(next);
      await AsyncStorage.setItem('@ambient_wake_phrase_hey_aven', String(next));
    } else {
      const next = !avenEnabled;
      setAvenEnabled(next);
      await AsyncStorage.setItem('@ambient_wake_phrase_aven', String(next));
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Ionicons name="arrow-back" size={22} color="#F6F3F1" />
        </TouchableOpacity>
        <Text style={styles.title}>Aven & Ambient</Text>
      </View>
      <Text style={styles.subtitle}>
        LifeOS stays with you quietly without keeping the full app open.
      </Text>

      {/* Card 1: Notifications */}
      <View style={styles.card}>
        <View style={styles.cardRow}>
          <View style={styles.cardInfo}>
            <View style={styles.iconBadge}>
              <Ionicons name="notifications-outline" size={18} color="#D98B2B" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Execution Notifications</Text>
              <Text style={styles.cardDesc}>
                Active chronometer during work and auto-dismiss upon completion.
              </Text>
            </View>
          </View>
          <Switch
            value={notificationsEnabled}
            onValueChange={toggleNotifications}
            trackColor={{ false: '#2A2B2F', true: '#D98B2B' }}
            thumbColor="#FFFDFC"
          />
        </View>
        <View style={styles.divider} />
        <View style={styles.cardRow}>
          <View style={styles.cardInfo}>
            <View style={styles.iconBadge}>
              <Ionicons name="volume-high-outline" size={18} color="#D98B2B" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Spontaneous Voice</Text>
              <Text style={styles.cardDesc}>
                Allow Aven to speak brief reminders aloud without tapping first (off by default).
              </Text>
            </View>
          </View>
          <Switch
            value={spontaneousVoiceEnabled}
            onValueChange={async (val) => {
              setSpontaneousVoiceEnabled(val);
              await MobileWakeWordService.getInstance().setSpontaneousVoiceEnabled(val);
              apiClient.patch('/user', { preferences: { ambientSpontaneousVoice: val } }).catch(() => {});
            }}
            trackColor={{ false: '#2A2B2F', true: '#D98B2B' }}
            thumbColor="#FFFDFC"
          />
        </View>
        <View style={styles.divider} />
        <View style={styles.statusRow}>
          <Text style={styles.statusLabel}>System Permission</Text>
          <Text style={[styles.statusValue, permStatus === 'Granted' ? styles.statusOk : styles.statusWarn]}>
            {permStatus}
          </Text>
        </View>
      </View>

      {/* Card 2: Quick Settings & Widget Guidance */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Ionicons name="grid-outline" size={18} color="#D98B2B" />
          <Text style={styles.cardTitle}>Home Screen & Quick Access</Text>
        </View>

        <View style={styles.stepBox}>
          <Text style={styles.stepNum}>1</Text>
          <Text style={styles.stepText}>
            <Text style={{ fontWeight: 'bold', color: '#FFF' }}>Home Widget: </Text>
            Long press on your home screen, tap Widgets, find Life OS, and drag to place.
          </Text>
        </View>

        <View style={styles.stepBox}>
          <Text style={styles.stepNum}>2</Text>
          <Text style={styles.stepText}>
            <Text style={{ fontWeight: 'bold', color: '#FFF' }}>Quick Settings Tile: </Text>
            Pull down your notification shade twice, tap Edit, and add the &quot;Aven&quot; tile for 1-tap voice access.
          </Text>
        </View>
      </View>

      {/* Card 3: Experimental Local Wake Word */}
      <View style={styles.card}>
        <View style={styles.cardRow}>
          <View style={styles.cardInfo}>
            <View style={styles.iconBadge}>
              <Ionicons name="mic-outline" size={18} color="#D98B2B" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Wake Word (Experimental)</Text>
              <Text style={styles.cardDesc}>
                Experimental on-device acoustic listener for Android (disabled by default).
              </Text>
            </View>
          </View>
          <Switch
            value={wakeWordEnabled}
            onValueChange={async (val) => {
              setWakeWordEnabled(val);
              await AsyncStorage.setItem('@ambient_wake_enabled', String(val));
              const service = MobileWakeWordService.getInstance();
              if (val) {
                await service.startListening();
              } else {
                await service.stopListening();
              }
            }}
            trackColor={{ false: '#2A2B2F', true: '#D98B2B' }}
            thumbColor="#FFFDFC"
          />
        </View>

        {wakeWordEnabled && (
          <View style={styles.phraseContainer}>
            <TouchableOpacity
              onPress={() => void toggleWakePhrase('hey_aven')}
              style={[styles.phraseChip, heyAvenEnabled && styles.phraseChipActive]}
            >
              <Text style={[styles.phraseText, heyAvenEnabled && styles.phraseTextActive]}>
                &quot;Hey Aven&quot; (Recommended)
              </Text>
              {heyAvenEnabled && <Ionicons name="checkmark" size={16} color="#D98B2B" />}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => void toggleWakePhrase('aven')}
              style={[styles.phraseChip, avenEnabled && styles.phraseChipActive]}
            >
              <Text style={[styles.phraseText, avenEnabled && styles.phraseTextActive]}>
                &quot;Aven&quot;
              </Text>
              {avenEnabled && <Ionicons name="checkmark" size={16} color="#D98B2B" />}
            </TouchableOpacity>
          </View>
        )}

        {/* Privacy Note */}
        <View style={styles.privacyNote}>
          <Ionicons name="shield-checkmark-outline" size={16} color="#D98B2B" />
          <Text style={styles.privacyText}>
            Audio is processed in local transient RAM only. Zero speech is sent to any server until wake word is confirmed.
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#111113',
  },
  content: {
    padding: 20,
    paddingTop: 50,
    paddingBottom: 40,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  backButton: {
    padding: 8,
    marginRight: 8,
    marginLeft: -8,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: '#FFFDFC',
  },
  subtitle: {
    fontSize: 13,
    color: '#8A8B93',
    marginBottom: 20,
    lineHeight: 18,
  },
  card: {
    backgroundColor: '#161618',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#2A2B2F',
    padding: 16,
    marginBottom: 16,
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 12,
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#1F2023',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    borderWidth: 1,
    borderColor: '#2A2B2F',
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFDFC',
    marginBottom: 2,
  },
  cardDesc: {
    fontSize: 11,
    color: '#8A8B93',
    lineHeight: 15,
  },
  divider: {
    height: 1,
    backgroundColor: '#2A2B2F',
    marginVertical: 12,
  },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  statusLabel: {
    fontSize: 12,
    color: '#8A8B93',
  },
  statusValue: {
    fontSize: 12,
    fontWeight: '600',
  },
  statusOk: {
    color: '#34D399',
  },
  statusWarn: {
    color: '#F87171',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  stepBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#1F2023',
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#2A2B2F',
  },
  stepNum: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#D98B2B',
    color: '#111113',
    fontSize: 11,
    fontWeight: 'bold',
    textAlign: 'center',
    lineHeight: 20,
    marginRight: 10,
  },
  stepText: {
    flex: 1,
    fontSize: 12,
    color: '#D1D2D9',
    lineHeight: 16,
  },
  phraseContainer: {
    marginTop: 12,
    gap: 8,
  },
  phraseChip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    borderRadius: 10,
    backgroundColor: '#1F2023',
    borderWidth: 1,
    borderColor: '#2A2B2F',
  },
  phraseChipActive: {
    borderColor: 'rgba(217, 139, 43, 0.6)',
  },
  phraseText: {
    fontSize: 12,
    color: '#8A8B93',
  },
  phraseTextActive: {
    color: '#FFFDFC',
    fontWeight: '600',
  },
  privacyNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 14,
    padding: 10,
    backgroundColor: '#1A1A1D',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#2A2B2F',
  },
  privacyText: {
    flex: 1,
    fontSize: 10,
    color: '#8A8B93',
    lineHeight: 14,
  },
});
