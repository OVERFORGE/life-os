import React, { useEffect, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ArrowLeft, Bell, Grid, Mic, Volume2 } from 'lucide-react-native';
import { darkTheme } from '@life-os/design-system';
import { ActiveExecutionNotificationManager } from '../../services/ActiveExecutionNotificationManager';
import { MobileWakeWordService } from '../../services/MobileWakeWordService';
import { apiClient } from '../../utils/apiClient';

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const C = {
  bg: darkTheme.colors.background.base,
  card: darkTheme.colors.background.card,
  border: '#23242A',
  text: '#F7F5F0',
  subtext: '#B5B1A8',
  muted: '#85827A',
  amber: darkTheme.colors.brand.primary,
  amberBg: 'rgba(217,139,43,0.12)',
  amberBorder: 'rgba(217,139,43,0.34)',
  sage: '#6B8E7B',
  error: '#E05A5A',
};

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

      const granted = await ActiveExecutionNotificationManager.getInstance().requestPermissions();
      setPermStatus(granted ? 'Granted' : 'Permission Required');
    } catch {
      // ignore
    }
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
    <SafeAreaView style={styles.root} edges={['top']}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(stack)/settings' as any)
          }
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={styles.backBtn}
        >
          <ArrowLeft size={20} color={C.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Notifications &amp; Ambient</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <Text style={styles.subtitle}>
          Keep LifeOS accessible through notifications, widgets, and optional wake-word triggers.
        </Text>

        {/* Notifications */}
        <Text style={styles.sectionEyebrow}>NOTIFICATIONS</Text>
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <View style={styles.rowLeft}>
              <View style={styles.iconBox}>
                <Bell size={16} color={C.amber} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>Execution Timer</Text>
                <Text style={styles.rowSub}>Show active block chronometer in notification shade</Text>
              </View>
            </View>
            <Switch
              value={notificationsEnabled}
              onValueChange={(v) => void toggleNotifications(v)}
              trackColor={{ false: '#25262E', true: C.amber }}
              thumbColor="#F7F5F0"
            />
          </View>

          <View style={styles.hairline} />

          <View style={styles.rowBetween}>
            <View style={styles.rowLeft}>
              <View style={styles.iconBox}>
                <Volume2 size={16} color={C.amber} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>Spontaneous Voice</Text>
                <Text style={styles.rowSub}>Allow brief spoken reminders without tapping first</Text>
              </View>
            </View>
            <Switch
              value={spontaneousVoiceEnabled}
              onValueChange={async (val) => {
                setSpontaneousVoiceEnabled(val);
                await MobileWakeWordService.getInstance().setSpontaneousVoiceEnabled(val);
                apiClient.patch('/user', { preferences: { ambientSpontaneousVoice: val } }).catch(() => {});
              }}
              trackColor={{ false: '#25262E', true: C.amber }}
              thumbColor="#F7F5F0"
            />
          </View>

          <View style={styles.hairline} />

          <View style={styles.statusRow}>
            <Text style={styles.statusLabel}>Notification Permission</Text>
            <Text style={[styles.statusVal, { color: permStatus === 'Granted' ? C.sage : C.error }]}>
              {permStatus}
            </Text>
          </View>
        </View>

        {/* Wake Word */}
        <Text style={styles.sectionEyebrow}>WAKE WORD</Text>
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <View style={styles.rowLeft}>
              <View style={styles.iconBox}>
                <Mic size={16} color={C.amber} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>On-Device Wake Word</Text>
                <Text style={styles.rowSub}>Audio stays in local memory until triggered</Text>
              </View>
            </View>
            <Switch
              value={wakeWordEnabled}
              onValueChange={async (val) => {
                if (val && Platform.OS === 'android') {
                  try {
                    const { PermissionsAndroid } = require('react-native');
                    const granted = await PermissionsAndroid.request(
                      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO
                    );
                    if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
                      setWakeWordEnabled(false);
                      return;
                    }
                  } catch {
                    // Continue cleanly if PermissionsAndroid unavailable
                  }
                }
                setWakeWordEnabled(val);
                await AsyncStorage.setItem('@ambient_wake_enabled', String(val));
                const service = MobileWakeWordService.getInstance();
                if (val) await service.startListening();
                else await service.stopListening();
              }}
              trackColor={{ false: '#25262E', true: C.amber }}
              thumbColor="#F7F5F0"
            />
          </View>

          {wakeWordEnabled ? (
            <View style={styles.phraseRow}>
              <TouchableOpacity
                onPress={() => void toggleWakePhrase('hey_aven')}
                style={[styles.phrasePill, heyAvenEnabled && styles.phrasePillActive]}
              >
                <Text style={[styles.phraseText, heyAvenEnabled && styles.phraseTextActive]}>
                  &quot;Hey Aven&quot;
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => void toggleWakePhrase('aven')}
                style={[styles.phrasePill, avenEnabled && styles.phrasePillActive]}
              >
                <Text style={[styles.phraseText, avenEnabled && styles.phraseTextActive]}>
                  &quot;Aven&quot;
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>

        {/* Widgets & Quick Tile */}
        <Text style={styles.sectionEyebrow}>WIDGETS &amp; QUICK ACCESS</Text>
        <View style={styles.card}>
          <View style={styles.guideRow}>
            <Grid size={16} color={C.amber} />
            <Text style={styles.guideText}>
              <Text style={styles.guideBold}>Home Widget: </Text>
              Long-press your home screen, open Widgets, and drag LifeOS onto a page.
            </Text>
          </View>
          <View style={styles.hairline} />
          <View style={styles.guideRow}>
            <Mic size={16} color={C.amber} />
            <Text style={styles.guideText}>
              <Text style={styles.guideBold}>Quick Tile: </Text>
              Pull down Quick Settings, tap Edit, and add the Aven tile for 1-tap voice.
            </Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  headerTitle: { color: C.text, fontSize: 18, fontWeight: '700', letterSpacing: -0.3 },
  scrollContent: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 110 },
  subtitle: { color: C.muted, fontSize: 13, lineHeight: 18, marginBottom: 18 },
  sectionEyebrow: {
    color: C.muted,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    letterSpacing: 1.4,
    marginBottom: 8,
    marginLeft: 4,
  },
  card: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 15,
    marginBottom: 20,
  },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 12 },
  iconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: C.amberBg,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  rowTitle: { color: C.text, fontSize: 14, fontWeight: '600' },
  rowSub: { color: C.muted, fontSize: 12, marginTop: 2, lineHeight: 16 },
  hairline: { height: 1, backgroundColor: C.border, marginVertical: 13 },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statusLabel: { color: C.subtext, fontSize: 12.5 },
  statusVal: { fontSize: 12.5, fontFamily: MONO_FONT, fontWeight: '700' },
  phraseRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  phrasePill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
  },
  phrasePillActive: { backgroundColor: C.amberBg, borderColor: C.amberBorder },
  phraseText: { color: C.muted, fontSize: 12.5, fontWeight: '600' },
  phraseTextActive: { color: C.amber, fontWeight: '700' },
  guideRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  guideText: { flex: 1, color: C.subtext, fontSize: 12.5, lineHeight: 18 },
  guideBold: { color: C.text, fontWeight: '700' },
});
