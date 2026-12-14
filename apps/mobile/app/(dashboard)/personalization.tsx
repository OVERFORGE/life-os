import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, Check, Mic, Square, Volume2 } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { darkTheme, palette } from '@life-os/design-system';
import { fetchWithAuth } from '../../utils/api';
import { VoiceRecorder } from '../../utils/audioCapture';
import { speakAndListen } from '../../utils/ttsManager';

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
  sand: '#F5E6C8',
};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WIND_DOWN_PRESETS = ['21:30', '22:00', '22:30', '23:00', '23:30', '00:00', '01:00', '02:00'];
const DIET_MODES = [
  { key: 'cut', label: 'Cut', offset: -500 },
  { key: 'slight_cut', label: 'Lean Cut', offset: -250 },
  { key: 'recomp', label: 'Maintain', offset: 0 },
  { key: 'slight_bulk', label: 'Lean Bulk', offset: 250 },
  { key: 'bulk', label: 'Bulk', offset: 500 },
];

function formatHour(hour: number): string {
  const h = hour % 12 || 12;
  const ampm = hour < 12 ? 'AM' : 'PM';
  return `${h}:00 ${ampm}`;
}

function formatHHMM(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr || 0);
  if (Number.isNaN(h)) return hhmm;
  const hour12 = h % 12 || 12;
  const ampm = h < 12 ? 'AM' : 'PM';
  return `${hour12}:${String(m).padStart(2, '0')} ${ampm}`;
}

function shiftHHMM(hhmm: string, deltaMinutes: number): string {
  const [hStr, mStr] = hhmm.split(':');
  const total = ((Number(hStr || 23) * 60 + Number(mStr || 0) + deltaMinutes) % 1440 + 1440) % 1440;
  const hh = Math.floor(total / 60);
  const mm = total % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export default function PersonalizationScreen() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const [userName, setUserName] = useState('');
  const [phoneticName, setPhoneticName] = useState('');
  const [pronunciationPreference, setPronunciationPreference] = useState<
    'auto' | 'custom' | 'voice_sample'
  >('auto');
  const [isRecordingSample, setIsRecordingSample] = useState(false);
  const [isProcessingSample, setIsProcessingSample] = useState(false);
  const [isTestingVoice, setIsTestingVoice] = useState(false);
  const sampleRecorderRef = useRef<VoiceRecorder | null>(null);

  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [reminderDay, setReminderDay] = useState(0);
  const [reminderHour, setReminderHour] = useState(9);
  const [rolloverHour, setRolloverHour] = useState(4);
  const [windingDownTime, setWindingDownTime] = useState('23:00');
  const [checkinCadenceHours, setCheckinCadenceHours] = useState<1 | 2 | 3 | 4>(3);
  const [allowCloudStt, setAllowCloudStt] = useState(true);
  const [persistentNotifEnabled, setPersistentNotifEnabled] = useState(false);

  const [dietMode, setDietMode] = useState('recomp');
  const [maintenanceCals, setMaintenanceCals] = useState(2200);
  const [dietSaving, setDietSaving] = useState(false);

  const loadPrefs = async () => {
    setLoading(true);
    try {
      const [userRes, weightRes] = await Promise.all([
        fetchWithAuth('/user'),
        fetchWithAuth('/health/weight-trend'),
      ]);

      let dynamicMaintenance: number | null = null;
      if (weightRes.ok) {
        const d = await weightRes.json();
        const weeks = d.weeklyData || [];
        const latestWithEstimate = [...weeks]
          .reverse()
          .find((w: any) => w.maintenanceEstimate !== null);
        if (latestWithEstimate) dynamicMaintenance = latestWithEstimate.maintenanceEstimate;
      }

      if (userRes.ok) {
        const d = await userRes.json();
        setUserName(d.name || '');
        const prefs = d.preferences || {};
        const rawPron = prefs.pronunciationPreference;
        const candidateMode = typeof rawPron === 'string' ? rawPron : rawPron?.mode;
        const resolvedMode: 'auto' | 'custom' | 'voice_sample' =
          candidateMode === 'custom' || candidateMode === 'voice_sample'
            ? candidateMode
            : 'auto';
        setPhoneticName(prefs.phoneticName || rawPron?.phoneticSpelling || '');
        setPronunciationPreference(resolvedMode);
        setReminderEnabled(prefs.weightReminderEnabled !== false);
        setReminderDay(prefs.weightReminderDay ?? 0);
        setReminderHour(prefs.weightReminderHour ?? 9);
        setRolloverHour(prefs.dayRolloverHour ?? 4);
        setWindingDownTime(prefs.windingDownTime || prefs.windDownTime || '23:00');
        const cadence = Number(prefs.checkinCadenceHours ?? prefs.checkinIntervalHours ?? 3);
        setCheckinCadenceHours(cadence >= 1 && cadence <= 4 ? (cadence as 1 | 2 | 3 | 4) : 3);

        if (d.dietMode) setDietMode(d.dietMode);
        const baseMaintenance = dynamicMaintenance || d.maintenanceCalories || 2200;
        setMaintenanceCals(Math.round(baseMaintenance / 50) * 50);
      }

      const notifSetting = await AsyncStorage.getItem('@persistent_notif_enabled');
      setPersistentNotifEnabled(notifSetting === 'true');
      const cloudSttSetting = await AsyncStorage.getItem('@lifeos_allow_cloud_stt');
      setAllowCloudStt(cloudSttSetting !== 'false');
    } catch (e) {
      console.error('Load prefs error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    queueMicrotask(() => {
      void loadPrefs();
    });
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetchWithAuth('/user', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preferences: {
            phoneticName: phoneticName.trim(),
            pronunciationPreference,
            weightReminderEnabled: reminderEnabled,
            weightReminderDay: reminderDay,
            weightReminderHour: reminderHour,
            dayRolloverHour: rolloverHour,
            windingDownTime,
            windDownTime: windingDownTime,
            checkinCadenceHours,
            checkinIntervalHours: checkinCadenceHours,
          },
        }),
      });

      await AsyncStorage.setItem('@ambient_notifs_enabled', persistentNotifEnabled ? 'true' : 'false');
      await AsyncStorage.setItem('@persistent_notif_enabled', persistentNotifEnabled ? 'true' : 'false');
      await AsyncStorage.setItem('@lifeos_allow_cloud_stt', allowCloudStt ? 'true' : 'false');

      if (persistentNotifEnabled) {
        import('../../services/ActiveExecutionNotificationManager').then(
          ({ ActiveExecutionNotificationManager }) => {
            void ActiveExecutionNotificationManager.getInstance().start();
          }
        );
      } else {
        import('../../services/ActiveExecutionNotificationManager').then(
          ({ ActiveExecutionNotificationManager }) => {
            void ActiveExecutionNotificationManager.getInstance().cancelNotification();
          }
        );
      }

      if (res.ok) {
        await AsyncStorage.setItem('user_phonetic_name', phoneticName.trim());
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
        import('../../utils/notifications').then(({ scheduleDailyReminder }) => {
          scheduleDailyReminder();
        });
      }
    } catch {
      Alert.alert('Save failed', 'Could not save preferences.');
    } finally {
      setSaving(false);
    }
  };

  const saveDietMode = async (newMode: string) => {
    const modeObj = DIET_MODES.find((m) => m.key === newMode) || DIET_MODES[2];
    setDietMode(newMode);
    setDietSaving(true);
    try {
      await fetchWithAuth('/user', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dietMode: newMode,
          dietModeCalorieOffset: modeObj.offset,
          targetCalories: Math.max(1200, maintenanceCals + modeObj.offset),
        }),
      });
    } catch {
      Alert.alert('Error', 'Failed to update diet mode');
    } finally {
      setDietSaving(false);
    }
  };

  const startRecordingSample = async () => {
    try {
      setIsRecordingSample(true);
      const recorder = new VoiceRecorder();
      sampleRecorderRef.current = recorder;
      const started = await recorder.startRecording(async (uri) => {
        setIsRecordingSample(false);
        if (!uri) return;
        setIsProcessingSample(true);
        try {
          const formData = new FormData();
          const filename = uri.split('/').pop() || 'sample.m4a';
          const ext = filename.split('.').pop()?.toLowerCase();
          const mimeType = ext === 'wav' ? 'audio/wav' : ext === 'mp3' ? 'audio/mpeg' : 'audio/m4a';
          formData.append('audio', { uri, name: filename, type: mimeType } as any);
          if (userName.trim()) formData.append('name', userName.trim());

          const sampleRes = await fetchWithAuth('/user/pronunciation-sample', {
            method: 'POST',
            body: formData,
            headers: { Accept: 'application/json', 'Content-Type': 'multipart/form-data' },
          });

          if (sampleRes.ok) {
            const result = await sampleRes.json();
            const learned = result.phoneticSpelling || result.phoneticName;
            if (learned) {
              setPhoneticName(learned);
              setPronunciationPreference('voice_sample');
              await AsyncStorage.setItem('user_phonetic_name', learned);
              Alert.alert('Learned', `Aven will pronounce your name as "${learned}".`);
            }
          } else {
            Alert.alert('Error', 'Could not extract pronunciation from sample.');
          }
        } catch {
          Alert.alert('Upload Error', 'Failed to upload voice sample.');
        } finally {
          setIsProcessingSample(false);
        }
      });

      if (!started) {
        setIsRecordingSample(false);
        Alert.alert('Microphone Error', 'Could not access microphone.');
      }
    } catch {
      setIsRecordingSample(false);
    }
  };

  const stopRecordingSample = async () => {
    if (sampleRecorderRef.current) {
      await sampleRecorderRef.current.stopRecording();
    }
  };

  const testVoicePronunciation = () => {
    if (isTestingVoice) return;
    setIsTestingVoice(true);
    const targetName = phoneticName.trim() || userName || 'Friend';
    speakAndListen(`Hello ${targetName}. I am Aven.`, () => setIsTestingVoice(false));
  };

  const activeDiet = DIET_MODES.find((m) => m.key === dietMode) || DIET_MODES[2];
  const targetCals = Math.max(1200, maintenanceCals + activeDiet.offset);

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      {/* Header */}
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
        <Text style={styles.headerTitle}>Personalization &amp; Rhythm</Text>
        <TouchableOpacity
          onPress={() => void save()}
          disabled={saving || loading}
          style={[styles.saveHeaderBtn, saved && styles.saveHeaderBtnSaved]}
        >
          {saving ? (
            <ActivityIndicator size="small" color={palette.neutral[950]} />
          ) : saved ? (
            <>
              <Check size={14} color={C.sage} />
              <Text style={[styles.saveHeaderText, { color: C.sage }]}>Saved</Text>
            </>
          ) : (
            <Text style={styles.saveHeaderText}>Save</Text>
          )}
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={C.amber} size="large" />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {/* Daily Rhythm */}
          <Text style={styles.sectionEyebrow}>DAILY RHYTHM</Text>
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <View>
                <Text style={styles.cardTitle}>Wind-Down Time</Text>
                <Text style={styles.cardSub}>Evening wrap-up prompt triggers at this time</Text>
              </View>
              <Text style={styles.monoAmber}>{formatHHMM(windingDownTime)}</Text>
            </View>

            <View style={styles.stepperRow}>
              <TouchableOpacity
                onPress={() => setWindingDownTime(shiftHHMM(windingDownTime, -30))}
                style={styles.stepBtn}
              >
                <Text style={styles.stepBtnText}>-30m</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setWindingDownTime(shiftHHMM(windingDownTime, 30))}
                style={styles.stepBtn}
              >
                <Text style={styles.stepBtnText}>+30m</Text>
              </TouchableOpacity>
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10 }}>
              <View style={styles.presetRow}>
                {WIND_DOWN_PRESETS.map((preset) => {
                  const active = windingDownTime === preset;
                  return (
                    <TouchableOpacity
                      key={preset}
                      onPress={() => setWindingDownTime(preset)}
                      style={[styles.presetPill, active && styles.presetPillActive]}
                    >
                      <Text style={[styles.presetText, active && styles.presetTextActive]}>
                        {preset}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>

            <View style={styles.hairline} />

            {/* Check-in Cadence */}
            <View style={styles.rowBetween}>
              <View>
                <Text style={styles.cardTitle}>Energy Check-in Cadence</Text>
                <Text style={styles.cardSub}>How often Aven checks in during the day</Text>
              </View>
              <Text style={styles.monoAmber}>Every {checkinCadenceHours}h</Text>
            </View>

            <View style={styles.cadenceRow}>
              {([1, 2, 3, 4] as const).map((h) => {
                const active = checkinCadenceHours === h;
                return (
                  <TouchableOpacity
                    key={h}
                    onPress={() => setCheckinCadenceHours(h)}
                    style={[styles.cadencePill, active && styles.cadencePillActive]}
                  >
                    <Text style={[styles.cadenceText, active && styles.cadenceTextActive]}>
                      {h}h
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={styles.hairline} />

            {/* Day Rollover */}
            <View style={styles.rowBetween}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>Day Rollover</Text>
                <Text style={styles.cardSub}>When a new day begins in your timeline</Text>
              </View>
              <View style={styles.inlineStepper}>
                <TouchableOpacity
                  onPress={() => setRolloverHour((h) => Math.max(0, h - 1))}
                  style={styles.miniStepBtn}
                >
                  <Text style={styles.miniStepText}>-</Text>
                </TouchableOpacity>
                <Text style={styles.inlineStepperVal}>{formatHour(rolloverHour)}</Text>
                <TouchableOpacity
                  onPress={() => setRolloverHour((h) => Math.min(6, h + 1))}
                  style={styles.miniStepBtn}
                >
                  <Text style={styles.miniStepText}>+</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {/* Aven Name & Voice */}
          <Text style={styles.sectionEyebrow}>AVEN VOICE &amp; NAME</Text>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Phonetic Spelling</Text>
            <Text style={styles.cardSub}>Help Aven pronounce your name naturally</Text>
            <TextInput
              value={phoneticName}
              onChangeText={(val) => {
                setPhoneticName(val);
                setPronunciationPreference('custom');
              }}
              placeholder={userName ? `e.g. Duksh for ${userName}` : 'Phonetic spelling'}
              placeholderTextColor={C.muted}
              style={[styles.input, { marginTop: 10 }]}
            />

            <View style={styles.voiceBtnRow}>
              <TouchableOpacity
                onPress={isRecordingSample ? () => void stopRecordingSample() : () => void startRecordingSample()}
                disabled={isProcessingSample}
                style={[styles.voiceBtn, isRecordingSample && styles.voiceBtnRecording]}
              >
                {isRecordingSample ? <Square size={14} color="#fff" /> : <Mic size={14} color={C.amber} />}
                <Text style={styles.voiceBtnText}>
                  {isProcessingSample ? 'Processing...' : isRecordingSample ? 'Stop' : 'Record Sample'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={testVoicePronunciation}
                disabled={isTestingVoice}
                style={styles.voiceBtn}
              >
                <Volume2 size={14} color={C.sand} />
                <Text style={styles.voiceBtnText}>
                  {isTestingVoice ? 'Speaking...' : 'Test Voice'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Nutrition & Targets */}
          <Text style={styles.sectionEyebrow}>NUTRITION GOAL</Text>
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>Calorie Target</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {dietSaving ? <ActivityIndicator size="small" color={C.amber} /> : null}
                <Text style={styles.monoAmber}>{targetCals} kcal</Text>
              </View>
            </View>
            <Text style={styles.cardSub}>
              Maintenance {maintenanceCals} kcal ({activeDiet.offset >= 0 ? `+${activeDiet.offset}` : activeDiet.offset})
            </Text>

            <View style={styles.dietPillsRow}>
              {DIET_MODES.map((m) => {
                const active = dietMode === m.key;
                return (
                  <TouchableOpacity
                    key={m.key}
                    onPress={() => void saveDietMode(m.key)}
                    style={[styles.dietPill, active && styles.dietPillActive]}
                  >
                    <Text style={[styles.dietPillText, active && styles.dietPillTextActive]}>
                      {m.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Reminders & Privacy */}
          <Text style={styles.sectionEyebrow}>REMINDERS &amp; PRIVACY</Text>
          <View style={styles.card}>
            <View style={styles.switchRow}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <Text style={styles.cardTitle}>Weekly Weight Reminder</Text>
                <Text style={styles.cardSub}>Gentle check-in for weekly weigh-ins</Text>
              </View>
              <Switch
                value={reminderEnabled}
                onValueChange={setReminderEnabled}
                trackColor={{ false: '#25262E', true: C.amber }}
                thumbColor="#F7F5F0"
              />
            </View>

            {reminderEnabled ? (
              <View style={styles.reminderSub}>
                <View style={styles.daysRow}>
                  {DAYS.map((d, idx) => {
                    const active = reminderDay === idx;
                    return (
                      <TouchableOpacity
                        key={d}
                        onPress={() => setReminderDay(idx)}
                        style={[styles.dayPill, active && styles.dayPillActive]}
                      >
                        <Text style={[styles.dayText, active && styles.dayTextActive]}>{d}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <View style={[styles.rowBetween, { marginTop: 10 }]}>
                  <Text style={styles.cardSub}>Reminder time</Text>
                  <View style={styles.inlineStepper}>
                    <TouchableOpacity
                      onPress={() => setReminderHour((h) => Math.max(5, h - 1))}
                      style={styles.miniStepBtn}
                    >
                      <Text style={styles.miniStepText}>-</Text>
                    </TouchableOpacity>
                    <Text style={styles.inlineStepperVal}>{formatHour(reminderHour)}</Text>
                    <TouchableOpacity
                      onPress={() => setReminderHour((h) => Math.min(22, h + 1))}
                      style={styles.miniStepBtn}
                    >
                      <Text style={styles.miniStepText}>+</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            ) : null}

            <View style={styles.hairline} />

            <View style={styles.switchRow}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <Text style={styles.cardTitle}>Cloud Voice Processing</Text>
                <Text style={styles.cardSub}>Send voice recordings for fast transcription</Text>
              </View>
              <Switch
                value={allowCloudStt}
                onValueChange={setAllowCloudStt}
                trackColor={{ false: '#25262E', true: C.amber }}
                thumbColor="#F7F5F0"
              />
            </View>

            <View style={styles.hairline} />

            <View style={styles.switchRow}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <Text style={styles.cardTitle}>Execution Notification</Text>
                <Text style={styles.cardSub}>Show active timer in notification shade</Text>
              </View>
              <Switch
                value={persistentNotifEnabled}
                onValueChange={setPersistentNotifEnabled}
                trackColor={{ false: '#25262E', true: C.amber }}
                thumbColor="#F7F5F0"
              />
            </View>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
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
  headerTitle: { flex: 1, color: C.text, fontSize: 18, fontWeight: '700', letterSpacing: -0.3 },
  saveHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: C.amber,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
  },
  saveHeaderBtnSaved: {
    backgroundColor: 'rgba(107,142,123,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(107,142,123,0.4)',
  },
  saveHeaderText: { color: palette.neutral[950], fontSize: 12.5, fontWeight: '700' },
  scrollContent: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 110 },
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
    padding: 16,
    marginBottom: 20,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardTitle: { color: C.text, fontSize: 14.5, fontWeight: '600' },
  cardSub: { color: C.muted, fontSize: 12, marginTop: 2 },
  monoAmber: { color: C.amber, fontSize: 13.5, fontFamily: MONO_FONT, fontWeight: '700' },
  stepperRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  stepBtn: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  stepBtnText: { color: C.subtext, fontSize: 12, fontFamily: MONO_FONT, fontWeight: '600' },
  presetRow: { flexDirection: 'row', gap: 6 },
  presetPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
  },
  presetPillActive: {
    backgroundColor: C.amberBg,
    borderColor: C.amberBorder,
  },
  presetText: { color: C.muted, fontSize: 12, fontFamily: MONO_FONT },
  presetTextActive: { color: C.amber, fontWeight: '700' },
  hairline: { height: 1, backgroundColor: C.border, marginVertical: 14 },
  cadenceRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  cadencePill: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cadencePillActive: {
    backgroundColor: C.amberBg,
    borderColor: C.amberBorder,
  },
  cadenceText: { color: C.muted, fontSize: 13, fontFamily: MONO_FONT, fontWeight: '600' },
  cadenceTextActive: { color: C.amber, fontWeight: '700' },
  inlineStepper: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  miniStepBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniStepText: { color: C.text, fontSize: 15, fontWeight: '700' },
  inlineStepperVal: {
    color: C.text,
    fontSize: 13,
    fontFamily: MONO_FONT,
    fontWeight: '600',
    minWidth: 66,
    textAlign: 'center',
  },
  input: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 44,
    color: C.text,
    fontSize: 14.5,
    fontWeight: '600',
  },
  voiceBtnRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  voiceBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    height: 40,
    borderRadius: 10,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
  },
  voiceBtnRecording: {
    backgroundColor: '#C94A4A',
    borderColor: '#C94A4A',
  },
  voiceBtnText: { color: C.text, fontSize: 12.5, fontWeight: '600' },
  dietPillsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  dietPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
  },
  dietPillActive: {
    backgroundColor: C.amberBg,
    borderColor: C.amberBorder,
  },
  dietPillText: { color: C.muted, fontSize: 12.5, fontWeight: '600' },
  dietPillTextActive: { color: C.amber, fontWeight: '700' },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  reminderSub: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: C.border },
  daysRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  dayPill: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
  },
  dayPillActive: { backgroundColor: C.amberBg, borderColor: C.amberBorder },
  dayText: { color: C.muted, fontSize: 11, fontFamily: MONO_FONT },
  dayTextActive: { color: C.amber, fontWeight: '700' },
});
