import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  PermissionsAndroid,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useRouter } from 'expo-router';
import {
  AlarmClock,
  ArrowLeft,
  Bell,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Moon,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  Vibrate,
  Volume2,
} from 'lucide-react-native';
import { darkTheme } from '@life-os/design-system';
import { ScreenContainer } from '../../components/ui/ScreenContainer';
import { ClockDialTimePicker } from '../../components/alarms/ClockDialTimePicker';
import { apiClient } from '../../utils/apiClient';
import {
  canScheduleExactAlarms,
  cancelLocalAlarm,
  enablePassiveSleepDetection,
  getAlarmPermissionStatus,
  listSystemAlarmTones,
  openBatteryOptimizationSettings,
  openExactAlarmSettings,
  openFullScreenIntentSettings,
  previewAlarmTone,
  stopPreviewTone,
  syncAlarmsFromServer,
  type AlarmPermissionStatus,
  type MobileAlarmItem,
  type SystemAlarmTone,
} from '../../services/AlarmSyncService';

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const WEEKDAYS = [
  { day: 0, short: 'S', label: 'Sun' },
  { day: 1, short: 'M', label: 'Mon' },
  { day: 2, short: 'T', label: 'Tue' },
  { day: 3, short: 'W', label: 'Wed' },
  { day: 4, short: 'T', label: 'Thu' },
  { day: 5, short: 'F', label: 'Fri' },
  { day: 6, short: 'S', label: 'Sat' },
];

function format12Hour(hhmm: string): { time: string; period: string } {
  const parts = (hhmm || '07:30').split(':');
  const h24 = Math.min(23, Math.max(0, Number(parts[0]) || 0));
  const m = Math.min(59, Math.max(0, Number(parts[1]) || 0));
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return {
    time: `${h12}:${String(m).padStart(2, '0')}`,
    period,
  };
}

function formatCountdown(triggerAtUtc: number): string {
  const diffMs = triggerAtUtc - Date.now();
  if (diffMs <= 0) return 'Due now';
  const totalMins = Math.round(diffMs / 60_000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remH = hours % 24;
    return remH > 0 ? `In ${days}d ${remH}h` : `In ${days}d`;
  }
  if (hours > 0) return `In ${hours}h ${mins}m`;
  return `In ${mins}m`;
}

export default function AlarmsScreen() {
  const router = useRouter();
  const [alarms, setAlarms] = useState<MobileAlarmItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exactAllowed, setExactAllowed] = useState(true);
  const [permStatus, setPermStatus] = useState<AlarmPermissionStatus>({
    exactAlarm: true,
    fullScreenIntent: true,
    batteryUnrestricted: true,
    activityRecognition: true,
    passiveSleepActive: false,
  });

  // Editor state
  const [editorVisible, setEditorVisible] = useState(false);
  const [setupSheetVisible, setSetupSheetVisible] = useState(false);
  const [sleepToggling, setSleepToggling] = useState(false);
  const [editingAlarmId, setEditingAlarmId] = useState<string | null>(null);
  const [showClockDial, setShowClockDial] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTonePicker, setShowTonePicker] = useState(false);
  const [routinesExpanded, setRoutinesExpanded] = useState(false);

  const [timeText, setTimeText] = useState('07:30');
  const [scheduledDate, setScheduledDate] = useState<string | null>(null);
  const [recurrenceDays, setRecurrenceDays] = useState<number[]>([]);
  const [labelText, setLabelText] = useState('Wake up');
  const [purpose, setPurpose] = useState<'WAKE_UP' | 'NAP_WAKE' | 'REMINDER'>('WAKE_UP');
  const [soundUri, setSoundUri] = useState<string | null>(null);
  const [soundTitle, setSoundTitle] = useState<string>('Default');
  const [vibrate, setVibrate] = useState(true);
  const [gradualVolume, setGradualVolume] = useState(false);
  const [morningBrief, setMorningBrief] = useState(false);
  const [spotifyAutoPlay, setSpotifyAutoPlay] = useState(false);
  const [linkedEventTitle, setLinkedEventTitle] = useState('');
  const [systemTones, setSystemTones] = useState<SystemAlarmTone[]>([{ title: 'Default', uri: '' }]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const [list, exact, perms] = await Promise.all([
        syncAlarmsFromServer(),
        canScheduleExactAlarms(),
        getAlarmPermissionStatus(),
      ]);
      setAlarms(list);
      setExactAllowed(exact);
      setPermStatus(perms);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  const missingAlarmPermissions = useMemo(() => {
    if (Platform.OS !== 'android') return [];
    const items: Array<{ key: string; title: string; subtitle: string; onAllow: () => void }> = [];
    if (!exactAllowed) {
      items.push({
        key: 'exact',
        title: 'Background alarms',
        subtitle: 'Ring on time while your phone is locked',
        onAllow: () => void openExactAlarmSettings(),
      });
    }
    if (!permStatus.fullScreenIntent) {
      items.push({
        key: 'fullscreen',
        title: 'Full-screen wake screen',
        subtitle: 'Show dismiss controls over your lock screen',
        onAllow: () => void openFullScreenIntentSettings(),
      });
    }
    if (!permStatus.batteryUnrestricted) {
      items.push({
        key: 'battery',
        title: 'Keep active overnight',
        subtitle: 'Prevent battery saver from delaying alarms',
        onAllow: () => void openBatteryOptimizationSettings(),
      });
    }
    return items;
  }, [exactAllowed, permStatus.batteryUnrestricted, permStatus.fullScreenIntent]);

  const handleToggleSleepTracking = async (nextVal: boolean) => {
    if (Platform.OS !== 'android' || !nextVal || sleepToggling) {
      if (!nextVal) {
        setPermStatus((p) => ({ ...p, passiveSleepActive: false }));
      }
      return;
    }
    setSleepToggling(true);
    try {
      let granted = true;
      if (Number(Platform.Version) >= 29) {
        const already = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.ACTIVITY_RECOGNITION
        );
        if (!already) {
          const result = await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.ACTIVITY_RECOGNITION,
            {
              title: 'Automatic sleep tracking',
              message: 'Allow activity access so LifeOS can notice when you sleep and wake up.',
              buttonPositive: 'Allow',
              buttonNegative: 'Not now',
            }
          );
          if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
            await Linking.openSettings().catch(() => {});
            granted = false;
          } else {
            granted = result === PermissionsAndroid.RESULTS.GRANTED;
          }
        }
      }
      if (!granted) {
        setPermStatus((p) => ({ ...p, activityRecognition: false, passiveSleepActive: false }));
        return;
      }
      const ok = await enablePassiveSleepDetection();
      setPermStatus((p) => ({
        ...p,
        activityRecognition: true,
        passiveSleepActive: ok,
      }));
    } finally {
      setSleepToggling(false);
    }
  };

  const openNewEditor = () => {
    if (Platform.OS === 'android' && alarms.length === 0 && missingAlarmPermissions.length > 0) {
      setSetupSheetVisible(true);
    }
    setEditingAlarmId(null);
    setTimeText('07:30');
    setScheduledDate(null);
    setRecurrenceDays([]);
    setLabelText('Wake up');
    setPurpose('WAKE_UP');
    setSoundUri(null);
    setSoundTitle('Default');
    setVibrate(true);
    setGradualVolume(false);
    setMorningBrief(false);
    setSpotifyAutoPlay(false);
    setLinkedEventTitle('');
    setRoutinesExpanded(false);
    setEditorVisible(true);
    setShowClockDial(true);
  };

  const openEditEditor = (alarm: MobileAlarmItem) => {
    setEditingAlarmId(alarm.alarmId);
    setTimeText(alarm.localTime || '07:30');
    setRecurrenceDays(Array.isArray(alarm.recurrenceDays) ? alarm.recurrenceDays : []);
    setScheduledDate(alarm.recurrenceDays?.length ? null : alarm.localDate || null);
    setLabelText(alarm.label || 'Wake up');
    setPurpose(alarm.purpose || 'WAKE_UP');
    setSoundUri(alarm.soundUri || null);
    setSoundTitle(alarm.soundTitle || 'Default');
    setVibrate(alarm.vibrate !== false);
    setGradualVolume(Boolean(alarm.gradualVolume));
    setMorningBrief(Boolean(alarm.routines?.morningBrief));
    setSpotifyAutoPlay(Boolean(alarm.routines?.spotifyAutoPlay));
    setLinkedEventTitle(alarm.linkedEventTitle || '');
    setRoutinesExpanded(
      Boolean(
        alarm.gradualVolume ||
          alarm.routines?.morningBrief ||
          alarm.routines?.spotifyAutoPlay ||
          alarm.linkedEventTitle
      )
    );
    setEditorVisible(true);
  };

  const handleToggleEnabled = async (alarm: MobileAlarmItem, nextEnabled: boolean) => {
    setAlarms((prev) =>
      prev.map((a) => (a.alarmId === alarm.alarmId ? { ...a, enabled: nextEnabled } : a))
    );
    await apiClient
      .patch(`/alarms/${alarm.alarmId}`, { enabled: nextEnabled })
      .catch(() => {});
    void syncAlarmsFromServer().then((fresh) => {
      if (fresh.length > 0) setAlarms(fresh);
    });
  };

  const handleDelete = async (alarmId: string) => {
    setAlarms((prev) => prev.filter((a) => a.alarmId !== alarmId));
    setEditorVisible(false);
    await cancelLocalAlarm(alarmId);
    await apiClient.delete(`/alarms/${alarmId}`).catch(() => {});
    void syncAlarmsFromServer();
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = {
        times: [timeText],
        localTime: timeText,
        ...(scheduledDate && recurrenceDays.length === 0
          ? { date: scheduledDate, localDate: scheduledDate }
          : {}),
        recurrenceDays,
        label: labelText.trim() || 'Wake up',
        purpose,
        enabled: true,
        soundUri,
        soundTitle,
        vibrate,
        gradualVolume,
        routines: {
          morningBrief,
          spotifyAutoPlay,
        },
        ...(linkedEventTitle.trim() ? { relativeToEventTitle: linkedEventTitle.trim(), offsetMinutes: -60 } : {}),
        source: 'mobile_ui',
      };

      if (editingAlarmId) {
        await apiClient.patch(`/alarms/${editingAlarmId}`, payload);
      } else {
        await apiClient.post('/alarms', payload);
      }
      setEditorVisible(false);
      await load(true);
    } finally {
      setSaving(false);
    }
  };

  const toggleWeekday = (day: number) => {
    setRecurrenceDays((prev) => {
      const next = prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b);
      if (next.length > 0) setScheduledDate(null);
      return next;
    });
  };

  const openSoundModal = async () => {
    const tones = await listSystemAlarmTones();
    setSystemTones(tones);
    setShowTonePicker(true);
  };

  const formattedEditorTime = useMemo(() => format12Hour(timeText), [timeText]);

  const formatRepeatSummary = (alarm: MobileAlarmItem): string => {
    const days = Array.isArray(alarm.recurrenceDays) ? alarm.recurrenceDays : [];
    if (days.length === 7) return 'Every day';
    if (days.length === 5 && [1, 2, 3, 4, 5].every((d) => days.includes(d))) return 'Weekdays';
    if (days.length === 2 && days.includes(0) && days.includes(6)) return 'Weekends';
    if (days.length > 0) {
      return days
        .map((d) => WEEKDAYS.find((w) => w.day === d)?.label || '')
        .filter(Boolean)
        .join(', ');
    }
    if (alarm.enabled === false) return 'Not scheduled';
    return formatCountdown(alarm.triggerAtUtc);
  };

  return (
    <ScreenContainer>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/explore' as any))}
          style={styles.iconBtn}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <ArrowLeft size={18} color={darkTheme.colors.text.primary} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Alarms & Wake</Text>
          <Text style={styles.subtitle}>Synced with Aven across devices</Text>
        </View>
        <TouchableOpacity
          onPress={openNewEditor}
          style={[styles.iconBtn, styles.addBtn]}
          accessibilityRole="button"
          accessibilityLabel="Add alarm"
        >
          <Plus size={18} color="#111113" />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load(true)}
            tintColor={darkTheme.colors.brand.primary}
          />
        }
      >
        {Platform.OS === 'android' && missingAlarmPermissions.length > 0 && (
          <TouchableOpacity
            style={styles.setupRow}
            onPress={() => setSetupSheetVisible(true)}
            activeOpacity={0.8}
          >
            <View style={styles.setupDot} />
            <Text style={styles.setupRowTitle}>Alarm setup</Text>
            <Text style={styles.setupRowMeta}>
              {missingAlarmPermissions.length} {missingAlarmPermissions.length === 1 ? 'item' : 'items'} left
            </Text>
            <ChevronRight size={15} color="#7A7A84" />
          </TouchableOpacity>
        )}

        {Platform.OS === 'android' && (
          <View style={styles.sleepRowCard}>
            <View style={styles.sleepIconWrap}>
              <Moon size={16} color={permStatus.passiveSleepActive ? '#6B8E7B' : '#9A9AA4'} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sleepRowTitle}>Automatic sleep tracking</Text>
              <Text style={styles.sleepRowSub}>Detects when you fall asleep and wake up</Text>
            </View>
            <Switch
              value={permStatus.passiveSleepActive}
              disabled={sleepToggling}
              onValueChange={(val) => void handleToggleSleepTracking(val)}
              trackColor={{ false: '#27272E', true: 'rgba(217,139,43,0.45)' }}
              thumbColor={permStatus.passiveSleepActive ? darkTheme.colors.brand.primary : '#7B7B84'}
            />
          </View>
        )}

        {loading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator color={darkTheme.colors.brand.primary} />
          </View>
        ) : alarms.length === 0 ? (
          <View style={styles.emptyCard}>
            <AlarmClock size={28} color="#6E6E76" />
            <Text style={styles.emptyTitle}>No active alarms</Text>
            <Text style={styles.emptyBody}>
              Tap + to set one with the clock dial, or tell Aven when you are heading to sleep.
            </Text>
          </View>
        ) : (
          alarms.map((alarm) => {
            const isEnabled = alarm.enabled !== false;
            const { time, period } = format12Hour(alarm.localTime);
            const hasRoutines = Boolean(
              alarm.gradualVolume || alarm.routines?.morningBrief || alarm.routines?.spotifyAutoPlay
            );
            return (
              <TouchableOpacity
                key={alarm.alarmId}
                style={[styles.alarmCard, !isEnabled && styles.alarmCardDisabled]}
                onPress={() => openEditEditor(alarm)}
                activeOpacity={0.82}
              >
                <View style={{ flex: 1 }}>
                  <View style={styles.cardTopRow}>
                    <Text style={[styles.metaTop, !isEnabled && { color: '#64646C' }]}>
                      {formatRepeatSummary(alarm)}
                      {alarm.linkedEventTitle ? ` · Before ${alarm.linkedEventTitle}` : ''}
                    </Text>
                  </View>
                  <View style={styles.timeRow}>
                    <Text style={[styles.alarmTime, !isEnabled && { color: '#6E6E76' }]}>{time}</Text>
                    <Text style={[styles.alarmPeriod, !isEnabled && { color: '#6E6E76' }]}>{period}</Text>
                    {alarm.purpose !== 'WAKE_UP' && (
                      <View style={styles.purposePill}>
                        <Text style={styles.purposeText}>
                          {alarm.purpose === 'NAP_WAKE' ? 'Nap' : 'Reminder'}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.alarmLabel}>
                    {alarm.label}
                    {hasRoutines ? ' · Routine active' : ''}
                  </Text>
                </View>

                <Switch
                  value={isEnabled}
                  onValueChange={(val) => void handleToggleEnabled(alarm, val)}
                  trackColor={{ false: '#27272E', true: 'rgba(217,139,43,0.45)' }}
                  thumbColor={isEnabled ? darkTheme.colors.brand.primary : '#7B7B84'}
                />
              </TouchableOpacity>
            );
          })
        )}
      </ScrollView>

      {/* Alarm Setup Bottom Sheet */}
      <Modal
        visible={setupSheetVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setSetupSheetVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.sheetCard}>
            <View style={styles.sheetHandle} />
            <Text style={styles.setupSheetTitle}>Alarm setup</Text>
            <Text style={styles.setupSheetSubtitle}>
              Turn these on once so your alarms ring reliably.
            </Text>
            <View style={{ gap: 10, marginTop: 14, marginBottom: 18 }}>
              {[
                {
                  key: 'exact',
                  title: 'Background alarms',
                  subtitle: 'Ring on time while your phone is locked',
                  granted: exactAllowed,
                  onAllow: () => void openExactAlarmSettings(),
                },
                {
                  key: 'fullscreen',
                  title: 'Full-screen wake screen',
                  subtitle: 'Show dismiss controls over your lock screen',
                  granted: permStatus.fullScreenIntent,
                  onAllow: () => void openFullScreenIntentSettings(),
                },
                {
                  key: 'battery',
                  title: 'Keep active overnight',
                  subtitle: 'Prevent battery saver from delaying alarms',
                  granted: permStatus.batteryUnrestricted,
                  onAllow: () => void openBatteryOptimizationSettings(),
                },
              ].map((item) => (
                <TouchableOpacity
                  key={item.key}
                  style={styles.setupSheetRow}
                  disabled={item.granted}
                  onPress={item.onAllow}
                  activeOpacity={0.8}
                >
                  <View style={{ flex: 1, paddingRight: 12 }}>
                    <Text style={styles.setupSheetItemTitle}>{item.title}</Text>
                    <Text style={styles.setupSheetItemSub}>{item.subtitle}</Text>
                  </View>
                  {item.granted ? (
                    <View style={styles.setupDoneBadge}>
                      <Check size={14} color="#6B8E7B" />
                    </View>
                  ) : (
                    <Text style={styles.setupAllowText}>Turn on</Text>
                  )}
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity
              onPress={() => {
                setSetupSheetVisible(false);
                void load(true);
              }}
              style={[styles.saveSheetBtn, { alignSelf: 'stretch', alignItems: 'center' }]}
            >
              <Text style={styles.saveSheetText}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Google Clock-Inspired Alarm Editor Sheet */}
      <Modal
        visible={editorVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setEditorVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.sheetCard}>
            <View style={styles.sheetHandle} />
            <ScrollView showsVerticalScrollIndicator={false}>
              {/* Large Time Header */}
              <View style={styles.sheetTimeHeader}>
                <TouchableOpacity
                  onPress={() => setShowClockDial(true)}
                  style={styles.sheetTimeTap}
                >
                  <Text style={styles.sheetTimeBig}>{formattedEditorTime.time}</Text>
                  <Text style={styles.sheetTimePeriod}>{formattedEditorTime.period}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setShowClockDial(true)}
                  style={styles.editTimePill}
                >
                  <Text style={styles.editTimePillText}>Edit</Text>
                </TouchableOpacity>
              </View>

              {/* S M T W T F S Repeat Row */}
              <View style={styles.weekdayRow}>
                {WEEKDAYS.map((w) => {
                  const active = recurrenceDays.includes(w.day);
                  return (
                    <TouchableOpacity
                      key={w.day}
                      onPress={() => toggleWeekday(w.day)}
                      style={[styles.weekdayBtn, active && styles.weekdayBtnActive]}
                    >
                      <Text style={[styles.weekdayText, active && styles.weekdayTextActive]}>
                        {w.short}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Schedule Date Row */}
              <View style={styles.scheduleRow}>
                <Text style={styles.scheduleStatus}>
                  {recurrenceDays.length > 0
                    ? `Repeats ${recurrenceDays.length}d/wk`
                    : scheduledDate
                    ? `Scheduled · ${scheduledDate}`
                    : 'Next occurrence'}
                </Text>
                <TouchableOpacity
                  onPress={() => setShowDatePicker(true)}
                  style={styles.scheduleDateBtn}
                >
                  <Calendar size={14} color="#F5E6C8" />
                  <Text style={styles.scheduleDateText}>Schedule alarm</Text>
                </TouchableOpacity>
              </View>

              {/* Purpose Chips */}
              <View style={styles.purposeSelectRow}>
                {(['WAKE_UP', 'NAP_WAKE', 'REMINDER'] as const).map((p) => {
                  const active = purpose === p;
                  return (
                    <TouchableOpacity
                      key={p}
                      onPress={() => setPurpose(p)}
                      style={[styles.purposeChip, active && styles.purposeChipActive]}
                    >
                      <Text style={[styles.purposeChipText, active && styles.purposeChipTextActive]}>
                        {p === 'WAKE_UP' ? 'Wake Up' : p === 'NAP_WAKE' ? 'Nap' : 'Reminder'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Option Rows */}
              <View style={styles.optionGroup}>
                <View style={styles.optionRow}>
                  <Tag size={16} color="#9A9AA2" />
                  <Text style={styles.optionLabel}>Alarm name</Text>
                  <TextInput
                    value={labelText}
                    onChangeText={setLabelText}
                    placeholder="Wake up"
                    placeholderTextColor="#5C5C64"
                    style={styles.optionInput}
                  />
                </View>

                <TouchableOpacity onPress={() => void openSoundModal()} style={styles.optionRow}>
                  <Bell size={16} color="#9A9AA2" />
                  <Text style={styles.optionLabel}>Sound</Text>
                  <Text style={styles.optionValue} numberOfLines={1}>
                    {soundTitle}
                  </Text>
                </TouchableOpacity>

                <View style={styles.optionRow}>
                  <Vibrate size={16} color="#9A9AA2" />
                  <Text style={[styles.optionLabel, { flex: 1 }]}>Vibrate</Text>
                  <Switch
                    value={vibrate}
                    onValueChange={setVibrate}
                    trackColor={{ false: '#2A2A32', true: 'rgba(217,139,43,0.45)' }}
                    thumbColor={vibrate ? darkTheme.colors.brand.primary : '#7B7B84'}
                  />
                </View>
              </View>

              {/* Optional Routines Section */}
              <View style={styles.routineCard}>
                <TouchableOpacity
                  onPress={() => setRoutinesExpanded((r) => !r)}
                  style={styles.routineHeader}
                >
                  <Sparkles size={16} color={darkTheme.colors.brand.primary} />
                  <Text style={styles.routineTitle}>Routines (Optional)</Text>
                  {routinesExpanded ? (
                    <ChevronUp size={16} color="#9A9AA2" />
                  ) : (
                    <ChevronDown size={16} color="#9A9AA2" />
                  )}
                </TouchableOpacity>

                {routinesExpanded && (
                  <View style={styles.routineBody}>
                    <View style={styles.routineRow}>
                      <View style={styles.routineTextCol}>
                        <Volume2 size={14} color="#9A9AA2" />
                        <Text style={styles.routineRowLabel}>Gradual volume fade-in</Text>
                      </View>
                      <Switch
                        value={gradualVolume}
                        onValueChange={setGradualVolume}
                        trackColor={{ false: '#2A2A32', true: 'rgba(217,139,43,0.45)' }}
                        thumbColor={gradualVolume ? darkTheme.colors.brand.primary : '#7B7B84'}
                      />
                    </View>

                    <View style={styles.routineRow}>
                      <View style={styles.routineTextCol}>
                        <Sparkles size={14} color="#9A9AA2" />
                        <Text style={styles.routineRowLabel}>Aven Morning Brief on wake</Text>
                      </View>
                      <Switch
                        value={morningBrief}
                        onValueChange={setMorningBrief}
                        trackColor={{ false: '#2A2A32', true: 'rgba(217,139,43,0.45)' }}
                        thumbColor={morningBrief ? darkTheme.colors.brand.primary : '#7B7B84'}
                      />
                    </View>

                    <View style={styles.routineRow}>
                      <View style={styles.routineTextCol}>
                        <AlarmClock size={14} color="#9A9AA2" />
                        <Text style={styles.routineRowLabel}>Spotify playback on wake</Text>
                      </View>
                      <Switch
                        value={spotifyAutoPlay}
                        onValueChange={setSpotifyAutoPlay}
                        trackColor={{ false: '#2A2A32', true: 'rgba(217,139,43,0.45)' }}
                        thumbColor={spotifyAutoPlay ? darkTheme.colors.brand.primary : '#7B7B84'}
                      />
                    </View>

                    {!editingAlarmId && (
                      <View style={styles.routineInputWrap}>
                        <Text style={styles.routineInputLabel}>Link to timeline event (optional)</Text>
                        <TextInput
                          value={linkedEventTitle}
                          onChangeText={setLinkedEventTitle}
                          placeholder="e.g. University"
                          placeholderTextColor="#5C5C64"
                          style={styles.routineEventInput}
                        />
                      </View>
                    )}
                  </View>
                )}
              </View>
            </ScrollView>

            {/* Footer Actions */}
            <View style={styles.sheetFooter}>
              {editingAlarmId ? (
                <TouchableOpacity
                  onPress={() => void handleDelete(editingAlarmId)}
                  style={styles.deleteBtn}
                >
                  <Trash2 size={15} color="#E07A5F" />
                  <Text style={styles.deleteBtnText}>Delete</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  onPress={() => setEditorVisible(false)}
                  style={styles.cancelSheetBtn}
                >
                  <Text style={styles.cancelSheetText}>Cancel</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                onPress={() => void handleSave()}
                disabled={saving}
                style={styles.saveSheetBtn}
              >
                <Text style={styles.saveSheetText}>{saving ? 'Saving...' : 'Save'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Interactive Analog Clock Dial */}
      <ClockDialTimePicker
        visible={showClockDial}
        initialTime24={timeText}
        onConfirm={(next24) => {
          setTimeText(next24);
          setShowClockDial(false);
        }}
        onCancel={() => setShowClockDial(false)}
      />

      {/* Native Date Picker */}
      {showDatePicker && (
        <DateTimePicker
          value={scheduledDate ? new Date(`${scheduledDate}T12:00:00`) : new Date()}
          mode="date"
          minimumDate={new Date()}
          onChange={(_evt, date) => {
            setShowDatePicker(false);
            if (date) {
              const yyyy = date.getFullYear();
              const mm = String(date.getMonth() + 1).padStart(2, '0');
              const dd = String(date.getDate()).padStart(2, '0');
              setScheduledDate(`${yyyy}-${mm}-${dd}`);
              setRecurrenceDays([]);
            }
          }}
        />
      )}

      {/* System Alarm Tone Picker Modal */}
      <Modal
        visible={showTonePicker}
        transparent
        animationType="fade"
        onRequestClose={() => {
          void stopPreviewTone();
          setShowTonePicker(false);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.sheetCard, { maxHeight: '65%' }]}>
            <Text style={styles.toneHeader}>Select Alarm Sound</Text>
            <ScrollView>
              {systemTones.map((tone, idx) => {
                const selected = soundTitle === tone.title;
                return (
                  <TouchableOpacity
                    key={`${tone.title}_${idx}`}
                    onPress={() => {
                      setSoundTitle(tone.title);
                      setSoundUri(tone.uri || null);
                      void previewAlarmTone(tone.uri || null);
                    }}
                    style={[styles.toneRow, selected && styles.toneRowSelected]}
                  >
                    <Text style={[styles.toneText, selected && styles.toneTextSelected]}>
                      {tone.title}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity
              onPress={() => {
                void stopPreviewTone();
                setShowTonePicker(false);
              }}
              style={[styles.saveSheetBtn, { marginTop: 12, alignSelf: 'flex-end' }]}
            >
              <Text style={styles.saveSheetText}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 12,
    gap: 12,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#19191E',
    borderWidth: 1,
    borderColor: '#26262E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtn: {
    backgroundColor: darkTheme.colors.brand.primary,
    borderColor: darkTheme.colors.brand.primary,
  },
  title: {
    color: '#F5E6C8',
    fontSize: 19,
    fontWeight: '700',
  },
  subtitle: {
    color: '#888890',
    fontSize: 12,
    marginTop: 1,
  },
  scroll: {
    paddingHorizontal: 16,
    paddingBottom: 40,
    gap: 12,
  },
  setupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  setupDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: darkTheme.colors.brand.primary,
  },
  setupRowTitle: {
    flex: 1,
    color: '#F5E6C8',
    fontSize: 13,
    fontWeight: '600',
  },
  setupRowMeta: {
    color: '#8E8E98',
    fontSize: 12,
  },
  sleepRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 12,
  },
  sleepIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: '#1F1F25',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sleepRowTitle: {
    color: '#F5E6C8',
    fontSize: 14,
    fontWeight: '600',
  },
  sleepRowSub: {
    color: '#8A8A94',
    fontSize: 12,
    marginTop: 1,
  },
  setupSheetTitle: {
    color: '#F5E6C8',
    fontSize: 18,
    fontWeight: '700',
  },
  setupSheetSubtitle: {
    color: '#8E8E98',
    fontSize: 13,
    marginTop: 4,
  },
  setupSheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1E1E24',
    borderWidth: 1,
    borderColor: '#2A2B33',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  setupSheetItemTitle: {
    color: '#F5E6C8',
    fontSize: 14,
    fontWeight: '600',
  },
  setupSheetItemSub: {
    color: '#8C8C96',
    fontSize: 12,
    marginTop: 2,
  },
  setupDoneBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(107,142,123,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  setupAllowText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 13,
    fontWeight: '700',
  },
  loadingWrap: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  emptyCard: {
    backgroundColor: '#17171B',
    borderWidth: 1,
    borderColor: '#24242C',
    borderRadius: 20,
    padding: 28,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    color: '#F5E6C8',
    fontSize: 15,
    fontWeight: '600',
  },
  emptyBody: {
    color: '#888890',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  alarmCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#17171B',
    borderWidth: 1,
    borderColor: '#26262F',
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingVertical: 15,
    gap: 12,
  },
  alarmCardDisabled: {
    opacity: 0.72,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metaTop: {
    color: '#9A9AA4',
    fontSize: 11,
    fontWeight: '500',
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    marginTop: 4,
  },
  alarmTime: {
    color: '#F5E6C8',
    fontFamily: MONO_FONT,
    fontSize: 30,
    fontWeight: '700',
  },
  alarmPeriod: {
    color: '#C7C5BE',
    fontSize: 13,
    fontWeight: '600',
  },
  purposePill: {
    marginLeft: 6,
    backgroundColor: 'rgba(217,139,43,0.16)',
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  purposeText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 10,
    fontWeight: '700',
  },
  alarmLabel: {
    color: '#B5B4AE',
    fontSize: 13,
    marginTop: 2,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    backgroundColor: '#16161A',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderWidth: 1,
    borderColor: '#282832',
    padding: 20,
    maxHeight: '88%',
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#34343E',
    alignSelf: 'center',
    marginBottom: 14,
  },
  sheetTimeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  sheetTimeTap: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  sheetTimeBig: {
    color: '#F5E6C8',
    fontFamily: MONO_FONT,
    fontSize: 44,
    fontWeight: '700',
  },
  sheetTimePeriod: {
    color: '#C7C5BE',
    fontSize: 18,
    fontWeight: '600',
  },
  editTimePill: {
    backgroundColor: '#24242D',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  editTimePillText: {
    color: '#F5E6C8',
    fontSize: 13,
    fontWeight: '600',
  },
  weekdayRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  weekdayBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#202027',
    borderWidth: 1,
    borderColor: '#2B2B34',
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekdayBtnActive: {
    backgroundColor: darkTheme.colors.brand.primary,
    borderColor: darkTheme.colors.brand.primary,
  },
  weekdayText: {
    color: '#9A9AA4',
    fontSize: 13,
    fontWeight: '700',
  },
  weekdayTextActive: {
    color: '#111113',
  },
  scheduleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  scheduleStatus: {
    color: '#9A9AA4',
    fontSize: 12,
  },
  scheduleDateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#202027',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  scheduleDateText: {
    color: '#F5E6C8',
    fontSize: 12,
    fontWeight: '600',
  },
  purposeSelectRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  purposeChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#1E1E24',
    borderWidth: 1,
    borderColor: '#2B2B33',
    alignItems: 'center',
  },
  purposeChipActive: {
    backgroundColor: 'rgba(217,139,43,0.18)',
    borderColor: 'rgba(217,139,43,0.55)',
  },
  purposeChipText: {
    color: '#8E8E96',
    fontSize: 12,
    fontWeight: '600',
  },
  purposeChipTextActive: {
    color: '#F5E6C8',
  },
  optionGroup: {
    backgroundColor: '#1D1D23',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#292932',
    marginBottom: 12,
    overflow: 'hidden',
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#2A2A34',
  },
  optionLabel: {
    color: '#E5E4DE',
    fontSize: 14,
    fontWeight: '500',
  },
  optionValue: {
    flex: 1,
    color: '#9A9AA4',
    fontSize: 13,
    textAlign: 'right',
  },
  optionInput: {
    flex: 1,
    color: '#F5E6C8',
    fontSize: 14,
    textAlign: 'right',
    padding: 0,
  },
  routineCard: {
    backgroundColor: '#1D1D23',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#292932',
    marginBottom: 14,
  },
  routineHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 10,
  },
  routineTitle: {
    flex: 1,
    color: '#E5E4DE',
    fontSize: 14,
    fontWeight: '600',
  },
  routineBody: {
    paddingHorizontal: 14,
    paddingBottom: 14,
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#2A2A34',
    paddingTop: 10,
  },
  routineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  routineTextCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  routineRowLabel: {
    color: '#C7C5BE',
    fontSize: 13,
  },
  routineInputWrap: {
    marginTop: 4,
    gap: 6,
  },
  routineInputLabel: {
    color: '#888890',
    fontSize: 11,
  },
  routineEventInput: {
    backgroundColor: '#141418',
    borderWidth: 1,
    borderColor: '#2A2A34',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: '#F5E6C8',
    fontSize: 13,
  },
  sheetFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 12,
    gap: 12,
  },
  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(224,122,95,0.14)',
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  deleteBtnText: {
    color: '#E07A5F',
    fontSize: 14,
    fontWeight: '700',
  },
  cancelSheetBtn: {
    backgroundColor: '#222229',
    borderRadius: 14,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  cancelSheetText: {
    color: '#A2A2AA',
    fontSize: 14,
    fontWeight: '600',
  },
  saveSheetBtn: {
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 14,
    paddingHorizontal: 26,
    paddingVertical: 12,
  },
  saveSheetText: {
    color: '#111113',
    fontSize: 14,
    fontWeight: '700',
  },
  toneHeader: {
    color: '#F5E6C8',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 12,
  },
  toneRow: {
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  toneRowSelected: {
    backgroundColor: 'rgba(217,139,43,0.18)',
  },
  toneText: {
    color: '#C7C5BE',
    fontSize: 14,
  },
  toneTextSelected: {
    color: '#F5E6C8',
    fontWeight: '700',
  },
});
