import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  LayoutAnimation,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  UIManager,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import Svg, { Circle, Path } from 'react-native-svg';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  Droplets,
  Dumbbell,
  Footprints,
  Moon,
  X,
  Zap,
} from 'lucide-react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { apiClient } from '../../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../../utils/queryClient';
import { useFocusQuery } from '../../../utils/useFocusQuery';
import { formatLocalDateOnly, getDeviceTimezone } from '../../../utils/timezone';
import GymHub from '../gym/index';
import NutritionDashboard from '../nutrition/index';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

type VitalsTab = 'overview' | 'gym' | 'nutrition';
type VitalsRange = 'today' | '7d' | '30d';

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const C = {
  bg: darkTheme.colors.background.base, // #111113
  card: darkTheme.colors.background.card, // #17171A
  elevated: '#1E1F24',
  border: '#23242A',
  text: '#F7F5F0',
  subtext: '#B5B1A8',
  muted: '#85827A',
  amber: darkTheme.colors.brand.primary, // #D98B2B
  sand: '#F5E6C8',
  sage: '#6B8E7B',
  error: darkTheme.colors.status.error,
};

function formatSleepHours(hours?: number | null): string {
  if (typeof hours !== 'number' || Number.isNaN(hours) || hours <= 0) return '—';
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  if (m === 60) return `${h + 1}h 00m`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function getSleepStatus(hours?: number | null): { label: string; color: string } {
  if (typeof hours !== 'number' || Number.isNaN(hours) || hours <= 0) {
    return { label: 'No sleep logged', color: C.muted };
  }
  if (hours >= 7) return { label: 'Restorative', color: C.sage };
  if (hours >= 5.5) return { label: 'Steady', color: C.sand };
  return { label: 'Short rest', color: C.amber };
}

function getEnergyLabel(energyScore?: number | null, energyPct?: number | null): string {
  const pct =
    typeof energyPct === 'number'
      ? energyPct
      : typeof energyScore === 'number'
        ? Math.round((energyScore / 10) * 100)
        : null;
  if (pct === null) return '—';
  const outOf5 = Math.max(1, Math.min(5, Math.round(pct / 20)));
  const word =
    pct >= 75 ? 'Strong' : pct >= 55 ? 'Steady' : pct >= 35 ? 'Moderate' : 'Low';
  return `${word} · ${outOf5}/5`;
}

function buildMiniCurve(values: number[]): { path: string; lastX: number; lastY: number } {
  const clean = values.filter((v) => typeof v === 'number' && !Number.isNaN(v));
  const pts = clean.length >= 2 ? clean : [50, 50];
  const w = 132;
  const h = 34;
  const padX = 6;
  const padY = 6;
  const minV = Math.min(...pts, 20);
  const maxV = Math.max(...pts, 90);
  const span = Math.max(15, maxV - minV);

  const coords = pts.map((v, idx) => {
    const x = padX + (idx / (pts.length - 1)) * (w - padX * 2);
    const norm = (v - minV) / span;
    const y = h - padY - norm * (h - padY * 2);
    return { x, y };
  });

  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }

  const last = coords[coords.length - 1];
  return { path: d, lastX: last.x, lastY: last.y };
}

export default function HealthDashboardScreen() {
  const router = useRouter();
  const qc = useQueryClient();

  const [activeTab, setActiveTab] = useState<VitalsTab>('overview');
  const [mountedTabs, setMountedTabs] = useState<Record<VitalsTab, boolean>>({
    overview: true,
    gym: false,
    nutrition: false,
  });
  const [range, setRange] = useState<VitalsRange>('today');
  const [refreshing, setRefreshing] = useState(false);

  const todayStr = formatLocalDateOnly();
  const waterStorageKey = `@lifeos_water_${todayStr}`;
  const [waterCount, setWaterCount] = useState<number>(0);

  useEffect(() => {
    void AsyncStorage.getItem(waterStorageKey)
      .then((raw) => {
        const parsed = Number(raw);
        if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 8) {
          setWaterCount(parsed);
        }
      })
      .catch(() => {});
  }, [waterStorageKey]);

  const updateWater = async (index: number) => {
    const next = index + 1 === waterCount ? index : index + 1;
    setWaterCount(next);
    await AsyncStorage.setItem(waterStorageKey, String(next)).catch(() => {});
  };

  const switchTab = (next: VitalsTab) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setMountedTabs((prev) => (prev[next] ? prev : { ...prev, [next]: true }));
    setActiveTab(next);
  };

  const healthQuery = useFocusQuery<any>({
    queryKey: QUERY_KEYS.health('context'),
    queryFn: () => apiClient.get<any>('/health/context'),
    staleTime: STALE_TIMES.health,
  });

  const logsQuery = useFocusQuery<any[]>({
    queryKey: QUERY_KEYS.health('daily-logs'),
    queryFn: () => apiClient.get<any[]>('/daily-log/dashboard').catch(() => []),
    staleTime: STALE_TIMES.health,
  });

  const energyRangeParam = range === 'today' ? '1d' : range === '7d' ? '7d' : '14d';
  const energyQuery = useFocusQuery<any>({
    queryKey: QUERY_KEYS.health(`energy-history:${energyRangeParam}`),
    queryFn: () =>
      apiClient
        .get<any>(
          `/telemetry/energy-history?range=${energyRangeParam}&timezone=${encodeURIComponent(getDeviceTimezone())}`
        )
        .catch(() => ({ points: [] })),
    staleTime: STALE_TIMES.health,
  });

  const activityDays = range === 'today' ? 1 : range === '7d' ? 7 : 30;
  const activityQuery = useFocusQuery<any>({
    queryKey: QUERY_KEYS.health(`vitals-activity:${activityDays}`),
    queryFn: () =>
      apiClient.get<any>(`/vitals/activity?days=${activityDays}`).catch(() => ({
        activities: [],
        googleFitConnected: false,
        summary: { totalMinutes: 0 },
      })),
    staleTime: STALE_TIMES.health,
  });

  const nutritionLogQuery = useFocusQuery<any>({
    queryKey: QUERY_KEYS.health(`nutrition-log:${todayStr}`),
    queryFn: () =>
      apiClient.get<any>(`/nutrition/log?date=${todayStr}`).catch(() => ({ log: null })),
    staleTime: STALE_TIMES.health,
  });

  const routinesQuery = useFocusQuery<any[]>({
    queryKey: QUERY_KEYS.health('gym-routines'),
    queryFn: () => apiClient.get<any[]>('/gym/routines').catch(() => []),
    staleTime: STALE_TIMES.health,
  });

  const weightQuery = useFocusQuery<{ history?: Array<{ date: string; weight: number }> }>({
    queryKey: QUERY_KEYS.health('weight'),
    queryFn: () => apiClient.get<{ history?: Array<{ date: string; weight: number }> }>('/health/weight').catch(() => ({ history: [] })),
    staleTime: STALE_TIMES.health,
  });

  const invalidateAllHealth = useCallback(async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['health'] }),
      qc.invalidateQueries({ queryKey: QUERY_KEYS.userProfile() }),
    ]);
  }, [qc]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await invalidateAllHealth();
    setRefreshing(false);
  }, [invalidateAllHealth]);

  // Edit Biometrics Modal
  const [editModal, setEditModal] = useState<{
    visible: boolean;
    field: string;
    label: string;
    value: string;
  }>({ visible: false, field: '', label: '', value: '' });
  const [editSaving, setEditSaving] = useState(false);

  const openEdit = (field: string, label: string, current: number | null) => {
    setEditModal({
      visible: true,
      field,
      label,
      value: current ? String(current) : '',
    });
  };

  const saveEdit = async () => {
    const numVal = parseFloat(editModal.value);
    if (Number.isNaN(numVal) || numVal <= 0) {
      Alert.alert('Invalid value', 'Enter a valid positive number.');
      return;
    }
    setEditSaving(true);
    try {
      if (editModal.field === 'weight') {
        await apiClient.post('/health/weight', { date: todayStr, weight: numVal });
      } else {
        await apiClient.patch('/user', { [editModal.field]: numVal });
      }
      setEditModal((p) => ({ ...p, visible: false }));
      await invalidateAllHealth();
    } catch {
      Alert.alert('Save failed', 'Could not update your target right now.');
    } finally {
      setEditSaving(false);
    }
  };

  // Derived Overview Metrics
  const healthData = healthQuery.data?.data ?? healthQuery.data ?? null;
  const biometrics = healthData?.biometrics ?? {};
  const dietPlan = healthData?.dietPlan ?? {};
  const weightHistory = weightQuery.data?.history ?? [];
  const currentWeight =
    weightHistory[0]?.weight ?? healthData?.weight?.currentWeight ?? biometrics?.weight ?? null;

  const logs = useMemo(
    () => (Array.isArray(logsQuery.data) ? logsQuery.data : []),
    [logsQuery.data]
  );

  const sleepMetrics = useMemo(() => {
    const sleepLogs = logs.filter((l) => typeof l?.sleepHours === 'number' && l.sleepHours > 0);
    const windowSize = range === 'today' ? 1 : range === '7d' ? 7 : 30;
    const slice = sleepLogs.slice(-windowSize);
    const avgSleep =
      slice.length > 0
        ? slice.reduce((acc, l) => acc + Number(l.sleepHours || 0), 0) / slice.length
        : sleepLogs[sleepLogs.length - 1]?.sleepHours ?? null;

    const last7 = sleepLogs.slice(-7).map((l) => Number(l.sleepHours || 0));
    const bars = Array.from({ length: 7 }, (_, i) => {
      const offset = 7 - last7.length;
      return i >= offset ? last7[i - offset] : 0;
    });
    const maxBar = Math.max(9, ...bars);
    const latestLog = logs[logs.length - 1] as any;
    const rawNaps = Array.isArray(latestLog?.sleep?.naps)
      ? latestLog.sleep.naps
      : Array.isArray(latestLog?.naps)
        ? latestLog.naps
        : [];
    const napMinutes = rawNaps
      .filter((n: any) => n && !n.promotedToMainSleep)
      .reduce((acc: number, n: any) => {
        if (typeof n.durationMinutes === 'number' && n.durationMinutes > 0) return acc + n.durationMinutes;
        if (typeof n.startUtc === 'number' && typeof n.endUtc === 'number' && n.endUtc > n.startUtc) {
          return acc + Math.round((n.endUtc - n.startUtc) / 60_000);
        }
        return acc;
      }, 0);
    return { hours: avgSleep, bars, maxBar, napMinutes };
  }, [logs, range]);

  const energyMetrics = useMemo(() => {
    const pts: Array<{ energyPct?: number }> = Array.isArray(energyQuery.data?.points)
      ? energyQuery.data.points
      : [];
    const values =
      pts.length > 0
        ? pts.map((p) => Number(p.energyPct ?? 60))
        : logs.slice(-7).map((l) => Math.round(((Number(l?.energy) || 5) / 10) * 100));

    const latestEnergyPct =
      energyQuery.data?.summary?.currentEnergyPct ??
      (values.length > 0 ? values[values.length - 1] : null);
    const latestLog = logs[logs.length - 1];
    const hasRealPoints = pts.length >= 2 || logs.some((l) => typeof l?.energy === 'number');
    return {
      label: getEnergyLabel(latestLog?.energy, latestEnergyPct),
      subtitle: hasRealPoints ? 'Balanced curve' : 'Log a pulse to track',
      curve: buildMiniCurve(values),
      hasRealPoints,
    };
  }, [energyQuery.data, logs]);

  const activityMetrics = useMemo(() => {
    const list: any[] = Array.isArray(activityQuery.data?.activities)
      ? activityQuery.data.activities
      : [];
    const latestGym = list.find((a) => a.kind === 'gym') ?? null;
    const latestWalk = list.find((a) => a.kind === 'walk') ?? null;
    const totalMinutes =
      typeof activityQuery.data?.summary?.totalMinutes === 'number'
        ? activityQuery.data.summary.totalMinutes
        : list.reduce((sum, a) => sum + (Number(a.durationMinutes) || 0), 0);

    const routines = Array.isArray(routinesQuery.data) ? routinesQuery.data : [];
    const firstRoutine = routines[0] ?? null;

    return {
      totalMinutes,
      latestGym,
      latestWalk,
      firstRoutine,
      googleFitConnected: Boolean(activityQuery.data?.googleFitConnected),
    };
  }, [activityQuery.data, routinesQuery.data]);

  const nutritionMetrics = useMemo(() => {
    const totals = nutritionLogQuery.data?.log?.dailyTotals ?? {};
    const calories = Math.round(totals.calories ?? healthData?.calories?.today ?? 0);
    const targetCalories = Math.round(biometrics?.targetCalories ?? dietPlan?.targetCalories ?? 2200);
    const protein = Math.round(totals.protein ?? 0);
    const carbs = Math.round(totals.carbs ?? 0);
    const fats = Math.round(totals.fats ?? 0);

    const proteinTarget = Math.max(80, Math.round((targetCalories * 0.3) / 4));
    const carbsTarget = Math.max(100, Math.round((targetCalories * 0.45) / 4));
    const fatsTarget = Math.max(40, Math.round((targetCalories * 0.25) / 9));

    return {
      calories,
      targetCalories,
      protein,
      carbs,
      fats,
      proteinPct: Math.min(100, Math.round((protein / proteinTarget) * 100)),
      carbsPct: Math.min(100, Math.round((carbs / carbsTarget) * 100)),
      fatsPct: Math.min(100, Math.round((fats / fatsTarget) * 100)),
    };
  }, [nutritionLogQuery.data, healthData, biometrics, dietPlan]);

  const sleepStatus = getSleepStatus(sleepMetrics.hours);
  const dietModeLabel = String(biometrics?.dietMode || 'recomp').replace('_', ' ');

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      {/* Clean Top Navigation Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/explore' as any))}
          accessibilityRole="button"
          accessibilityLabel="Back to Explore"
          style={styles.backRow}
        >
          <ArrowLeft size={18} color={C.subtext} />
          <Text style={styles.breadcrumb}>Explore</Text>
          <Text style={styles.slash}>/</Text>
          <Text style={styles.pageTitle}>Vitals</Text>
        </TouchableOpacity>

        {activeTab === 'overview' && (
          <View style={styles.rangeTrack}>
            {(
              [
                { id: 'today', label: 'Today' },
                { id: '7d', label: '7D' },
                { id: '30d', label: '30D' },
              ] as Array<{ id: VitalsRange; label: string }>
            ).map((opt) => {
              const active = range === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id}
                  onPress={() => setRange(opt.id)}
                  style={[styles.rangePill, active && styles.rangePillActive]}
                >
                  <Text style={[styles.rangeText, active && styles.rangeTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </View>

      {/* Segmented In-Place Tab Switcher */}
      <View style={styles.tabTrack}>
        {(
          [
            { id: 'overview', label: 'Overview' },
            { id: 'gym', label: 'Gym' },
            { id: 'nutrition', label: 'Nutrition' },
          ] as Array<{ id: VitalsTab; label: string }>
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <TouchableOpacity
              key={tab.id}
              onPress={() => switchTab(tab.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[styles.tabPill, active && styles.tabPillActive]}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{tab.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Overview Tab */}
      <View style={{ flex: 1, display: activeTab === 'overview' ? 'flex' : 'none' }}>
        {healthQuery.isLoading && !healthData ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator color={C.amber} size="large" />
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                tintColor={C.amber}
                colors={[C.amber]}
              />
            }
          >
            {/* Row 1: Sleep & Rest + Energy & Mood */}
            <View style={styles.twoUpRow}>
              {/* Sleep & Rest */}
              <View style={styles.halfCard}>
                <View style={styles.cardTopRow}>
                  <Text style={styles.cardTitleSmall}>Sleep &amp; Rest</Text>
                  <Moon size={15} color={C.subtext} />
                </View>

                <Text style={styles.bigMetricMono}>
                  {formatSleepHours(sleepMetrics.hours)}
                </Text>
                <Text style={[styles.statusSub, { color: sleepStatus.color }]}>
                  {sleepStatus.label}
                  {sleepMetrics.napMinutes > 0
                    ? ` · +${sleepMetrics.napMinutes >= 60 ? `${Math.floor(sleepMetrics.napMinutes / 60)}h ${sleepMetrics.napMinutes % 60}m` : `${sleepMetrics.napMinutes}m`} nap`
                    : ''}
                </Text>

                {/* 7-Bar Sleep Mini Graph */}
                <View style={styles.sleepBarsRow}>
                  {sleepMetrics.bars.map((val, idx) => {
                    const isLatest = idx === sleepMetrics.bars.length - 1;
                    const barHeight =
                      val > 0 ? Math.max(8, Math.round((val / sleepMetrics.maxBar) * 26)) : 7;
                    return (
                      <View
                        key={idx}
                        style={[
                          styles.sleepBar,
                          {
                            height: barHeight,
                            backgroundColor:
                              isLatest && val > 0 ? C.sage : '#24252C',
                          },
                        ]}
                      />
                    );
                  })}
                </View>
              </View>

              {/* Energy & Mood */}
              <View style={styles.halfCard}>
                <View style={styles.cardTopRow}>
                  <Text style={styles.cardTitleSmall}>Energy &amp; Mood</Text>
                  <Zap size={15} color={C.amber} />
                </View>

                <Text style={styles.energyHeadline} numberOfLines={1}>
                  {energyMetrics.label}
                </Text>
                <Text style={styles.mutedSub} numberOfLines={1}>
                  {energyMetrics.subtitle}
                </Text>

                {/* Smooth Amber SVG Mini Curve */}
                <View style={styles.miniCurveWrap}>
                  <Svg width="100%" height={34} viewBox="0 0 132 34">
                    <Path
                      d={energyMetrics.curve.path}
                      fill="none"
                      stroke={energyMetrics.hasRealPoints ? C.amber : 'rgba(217,139,43,0.45)'}
                      strokeWidth={2}
                      strokeLinecap="round"
                    />
                    <Circle
                      cx={energyMetrics.curve.lastX}
                      cy={energyMetrics.curve.lastY}
                      r={3.2}
                      fill={C.amber}
                    />
                  </Svg>
                </View>
              </View>
            </View>

            {/* Card 2: Physical Activity */}
            <View style={styles.card}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardTitle}>Physical Activity</Text>
                <Text style={styles.monoRight}>{activityMetrics.totalMinutes}m total</Text>
              </View>

              {/* Gym Row */}
              <View style={styles.activityRow}>
                <View style={[styles.activityIconBox, { backgroundColor: 'rgba(217,139,43,0.12)' }]}>
                  <Dumbbell size={17} color={C.amber} />
                </View>
                <View style={styles.activityTextCol}>
                  <Text style={styles.activityTitle} numberOfLines={1}>
                    {activityMetrics.latestGym?.title ||
                      activityMetrics.firstRoutine?.routineName ||
                      'Gym Session'}
                  </Text>
                  <Text style={styles.activitySub} numberOfLines={1}>
                    {activityMetrics.latestGym
                      ? `Completed · ${activityMetrics.latestGym.durationMinutes}m`
                      : activityMetrics.firstRoutine
                        ? `${activityMetrics.firstRoutine.splitDays?.length || 0} split days ready`
                        : 'Open Gym tab to start'}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => switchTab('gym')}
                  style={styles.startPill}
                >
                  <Text style={styles.startPillText}>Start</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.hairline} />

              {/* Walk / Google Fit Row */}
              <View style={styles.activityRow}>
                <View style={[styles.activityIconBox, { backgroundColor: 'rgba(107,142,123,0.14)' }]}>
                  <Footprints size={17} color={C.sage} />
                </View>
                <View style={styles.activityTextCol}>
                  <Text style={styles.activityTitle} numberOfLines={1}>
                    {activityMetrics.latestWalk?.title || 'Daily Walks'}
                  </Text>
                  <Text style={styles.activitySub} numberOfLines={1}>
                    {activityMetrics.latestWalk
                      ? `Google Fit · ${activityMetrics.latestWalk.durationMinutes}m${
                          activityMetrics.latestWalk.steps
                            ? ` · ${Number(activityMetrics.latestWalk.steps).toLocaleString()} steps`
                            : ''
                        }`
                      : activityMetrics.googleFitConnected
                        ? 'Google Fit connected · no 10m+ walks yet'
                        : 'Connect Google Fit in Settings to sync walks'}
                  </Text>
                </View>
                {activityMetrics.latestWalk ? (
                  <CheckCircle2 size={18} color={C.sage} />
                ) : null}
              </View>
            </View>

            {/* Card 3: Nutrition & Hydration */}
            <View style={styles.card}>
              <View style={styles.nutritionTopRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitleSmall}>Nutrition &amp; Hydration</Text>
                  <View style={styles.kcalRow}>
                    <Text style={styles.kcalBig}>
                      {nutritionMetrics.calories.toLocaleString()}
                    </Text>
                    <Text style={styles.kcalTarget}>
                      / {nutritionMetrics.targetCalories.toLocaleString()} kcal
                    </Text>
                  </View>
                </View>

                <TouchableOpacity
                  onPress={() => router.push('/(dashboard)/nutrition/scan')}
                  style={styles.scanBtn}
                >
                  <Camera size={14} color={C.text} />
                  <Text style={styles.scanBtnText}>Scan Meal</Text>
                </TouchableOpacity>
              </View>

              {/* Macro Bars */}
              <View style={styles.macrosRow}>
                <View style={styles.macroCol}>
                  <Text style={styles.macroLabel}>
                    P <Text style={styles.macroVal}>{nutritionMetrics.protein}g</Text>
                  </Text>
                  <View style={styles.macroTrack}>
                    <View
                      style={[
                        styles.macroFill,
                        { width: `${nutritionMetrics.proteinPct}%`, backgroundColor: C.amber },
                      ]}
                    />
                  </View>
                </View>

                <View style={styles.macroCol}>
                  <Text style={styles.macroLabel}>
                    C <Text style={styles.macroVal}>{nutritionMetrics.carbs}g</Text>
                  </Text>
                  <View style={styles.macroTrack}>
                    <View
                      style={[
                        styles.macroFill,
                        { width: `${nutritionMetrics.carbsPct}%`, backgroundColor: C.sand },
                      ]}
                    />
                  </View>
                </View>

                <View style={styles.macroCol}>
                  <Text style={styles.macroLabel}>
                    F <Text style={styles.macroVal}>{nutritionMetrics.fats}g</Text>
                  </Text>
                  <View style={styles.macroTrack}>
                    <View
                      style={[
                        styles.macroFill,
                        { width: `${nutritionMetrics.fatsPct}%`, backgroundColor: C.sage },
                      ]}
                    />
                  </View>
                </View>
              </View>

              <View style={styles.hairline} />

              {/* Water Capsules */}
              <View style={styles.waterRow}>
                <View style={styles.waterLabelRow}>
                  <Droplets size={15} color={C.sage} />
                  <Text style={styles.waterText}>Water · {waterCount}/8</Text>
                </View>

                <View style={styles.waterCapsules}>
                  {Array.from({ length: 8 }).map((_, idx) => {
                    const filled = idx < waterCount;
                    return (
                      <TouchableOpacity
                        key={idx}
                        onPress={() => void updateWater(idx)}
                        accessibilityRole="button"
                        accessibilityLabel={`Water glass ${idx + 1}`}
                        style={[
                          styles.waterCapsule,
                          filled ? styles.waterCapsuleFilled : styles.waterCapsuleEmpty,
                        ]}
                      />
                    );
                  })}
                </View>
              </View>
            </View>

            {/* Card 4: Sleek Biometrics & Targets (non-boxy hairline layout) */}
            <View style={styles.card}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardTitle}>Biometrics &amp; Targets</Text>
                <TouchableOpacity
                  onPress={() => openEdit('targetCalories', 'Daily Calorie Target', biometrics?.targetCalories ?? null)}
                >
                  <Text style={styles.editLink}>Edit</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.bioStrip}>
                <TouchableOpacity
                  style={styles.bioCell}
                  onPress={() => openEdit('weight', 'Current Weight (kg)', currentWeight)}
                >
                  <Text style={styles.bioLabel}>WEIGHT</Text>
                  <Text style={styles.bioValue}>
                    {currentWeight ?? '—'} <Text style={styles.bioUnit}>kg</Text>
                  </Text>
                </TouchableOpacity>

                <View style={styles.bioVertDivider} />

                <TouchableOpacity
                  style={styles.bioCell}
                  onPress={() => openEdit('targetCalories', 'Target Calories (kcal)', biometrics?.targetCalories ?? null)}
                >
                  <Text style={styles.bioLabel}>TARGET</Text>
                  <Text style={styles.bioValue}>
                    {biometrics?.targetCalories ?? '—'} <Text style={styles.bioUnit}>kcal</Text>
                  </Text>
                </TouchableOpacity>

                <View style={styles.bioVertDivider} />

                <TouchableOpacity
                  style={styles.bioCell}
                  onPress={() => openEdit('height', `Height (${biometrics?.heightUnit || 'cm'})`, biometrics?.height ?? null)}
                >
                  <Text style={styles.bioLabel}>HEIGHT</Text>
                  <Text style={styles.bioValue}>
                    {biometrics?.height ?? '—'}{' '}
                    <Text style={styles.bioUnit}>{biometrics?.heightUnit || 'cm'}</Text>
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.hairline} />

              <View style={styles.bioFooter}>
                <Text style={styles.bioFooterText}>
                  Maintenance {biometrics?.maintenanceCalories ?? 2200} kcal · {dietModeLabel}
                </Text>
                {healthData?.weight?.recentChange &&
                healthData.weight.recentChange !== 'Insufficient data' ? (
                  <TouchableOpacity onPress={() => router.push('/(dashboard)/health/weight-trend' as any)}>
                    <Text style={styles.bioDelta}>{healthData.weight.recentChange} →</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity onPress={() => router.push('/(dashboard)/health/weight-trend' as any)}>
                    <Text style={styles.bioDelta}>Trend →</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          </ScrollView>
        )}
      </View>

      {/* Embedded Gym Tab */}
      {mountedTabs.gym && (
        <View style={{ flex: 1, display: activeTab === 'gym' ? 'flex' : 'none' }}>
          <GymHub embedded />
        </View>
      )}

      {/* Embedded Nutrition Tab */}
      {mountedTabs.nutrition && (
        <View style={{ flex: 1, display: activeTab === 'nutrition' ? 'flex' : 'none' }}>
          <NutritionDashboard embedded />
        </View>
      )}

      {/* Biometric Edit Modal */}
      <Modal visible={editModal.visible} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{editModal.label}</Text>
              <TouchableOpacity onPress={() => setEditModal((p) => ({ ...p, visible: false }))}>
                <X color={C.muted} size={20} />
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.modalInput}
              value={editModal.value}
              onChangeText={(v) => setEditModal((p) => ({ ...p, value: v }))}
              keyboardType="decimal-pad"
              autoFocus
              placeholderTextColor={C.muted}
            />
            <TouchableOpacity
              onPress={() => void saveEdit()}
              disabled={editSaving}
              style={styles.modalSaveBtn}
            >
              {editSaving ? (
                <ActivityIndicator color={palette.neutral[950]} size="small" />
              ) : (
                <Text style={styles.modalSaveText}>Save</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: C.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
  },
  backRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  breadcrumb: {
    color: C.subtext,
    fontSize: 15,
    fontWeight: '500',
  },
  slash: {
    color: C.muted,
    fontSize: 14,
  },
  pageTitle: {
    color: C.text,
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  rangeTrack: {
    flexDirection: 'row',
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 999,
    padding: 3,
    gap: 2,
  },
  rangePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  rangePillActive: {
    backgroundColor: '#262730',
  },
  rangeText: {
    color: C.muted,
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    fontWeight: '600',
  },
  rangeTextActive: {
    color: C.sand,
    fontWeight: '700',
  },
  tabTrack: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 14,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 999,
    padding: 4,
  },
  tabPill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 999,
  },
  tabPillActive: {
    backgroundColor: '#24252D',
  },
  tabText: {
    color: C.muted,
    fontSize: 13,
    fontWeight: '600',
  },
  tabTextActive: {
    color: C.text,
    fontWeight: '700',
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 110,
    gap: 12,
  },
  twoUpRow: {
    flexDirection: 'row',
    gap: 12,
  },
  halfCard: {
    flex: 1,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 14,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  cardTitleSmall: {
    color: C.subtext,
    fontSize: 12.5,
    fontWeight: '600',
  },
  bigMetricMono: {
    color: C.text,
    fontSize: 23,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    letterSpacing: -0.6,
  },
  statusSub: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  sleepBarsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 30,
    marginTop: 12,
    gap: 4,
  },
  sleepBar: {
    flex: 1,
    borderRadius: 3,
  },
  energyHeadline: {
    color: C.text,
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  mutedSub: {
    color: C.muted,
    fontSize: 12,
    marginTop: 3,
  },
  miniCurveWrap: {
    marginTop: 10,
    height: 34,
    justifyContent: 'center',
  },
  card: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 16,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  cardTitle: {
    color: C.text,
    fontSize: 15,
    fontWeight: '700',
  },
  monoRight: {
    color: C.muted,
    fontSize: 12,
    fontFamily: MONO_FONT,
  },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  activityIconBox: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activityTextCol: {
    flex: 1,
  },
  activityTitle: {
    color: C.text,
    fontSize: 14.5,
    fontWeight: '600',
  },
  activitySub: {
    color: C.muted,
    fontSize: 12,
    fontFamily: MONO_FONT,
    marginTop: 2,
  },
  startPill: {
    backgroundColor: C.amber,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
  },
  startPillText: {
    color: '#111113',
    fontSize: 12.5,
    fontWeight: '700',
  },
  hairline: {
    height: 1,
    backgroundColor: C.border,
    marginVertical: 14,
  },
  nutritionTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  kcalRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    marginTop: 4,
  },
  kcalBig: {
    color: C.text,
    fontSize: 22,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  kcalTarget: {
    color: C.muted,
    fontSize: 12.5,
    fontFamily: MONO_FONT,
  },
  scanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#22232A',
    borderWidth: 1,
    borderColor: '#2E3039',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  scanBtnText: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  macrosRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 16,
  },
  macroCol: {
    flex: 1,
  },
  macroLabel: {
    color: C.muted,
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    marginBottom: 6,
  },
  macroVal: {
    color: C.text,
    fontWeight: '700',
  },
  macroTrack: {
    height: 5,
    borderRadius: 99,
    backgroundColor: '#25262E',
    overflow: 'hidden',
  },
  macroFill: {
    height: '100%',
    borderRadius: 99,
  },
  waterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  waterLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  waterText: {
    color: C.subtext,
    fontSize: 13,
    fontFamily: MONO_FONT,
    fontWeight: '600',
  },
  waterCapsules: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  waterCapsule: {
    width: 14,
    height: 20,
    borderRadius: 5,
  },
  waterCapsuleFilled: {
    backgroundColor: '#98B8A7',
  },
  waterCapsuleEmpty: {
    backgroundColor: '#26272F',
  },
  editLink: {
    color: C.amber,
    fontSize: 13,
    fontWeight: '600',
  },
  bioStrip: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  bioCell: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 4,
  },
  bioVertDivider: {
    width: 1,
    height: 30,
    backgroundColor: C.border,
  },
  bioLabel: {
    color: C.muted,
    fontSize: 10,
    fontFamily: MONO_FONT,
    letterSpacing: 1,
    marginBottom: 4,
  },
  bioValue: {
    color: C.text,
    fontSize: 16,
    fontFamily: MONO_FONT,
    fontWeight: '700',
  },
  bioUnit: {
    color: C.muted,
    fontSize: 11,
    fontWeight: '500',
  },
  bioFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bioFooterText: {
    color: C.muted,
    fontSize: 12,
    textTransform: 'capitalize',
  },
  bioDelta: {
    color: C.sage,
    fontSize: 11.5,
    fontFamily: MONO_FONT,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.8)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    backgroundColor: C.card,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: C.border,
    padding: 20,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  modalTitle: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
  },
  modalInput: {
    backgroundColor: C.bg,
    color: C.text,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    fontFamily: MONO_FONT,
    marginBottom: 16,
  },
  modalSaveBtn: {
    backgroundColor: C.amber,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  modalSaveText: {
    color: palette.neutral[950],
    fontWeight: '700',
    fontSize: 14.5,
  },
});
