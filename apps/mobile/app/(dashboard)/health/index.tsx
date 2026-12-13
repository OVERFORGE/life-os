import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { darkTheme, palette } from '@life-os/design-system';
import {
  ArrowLeft,
  ChevronRight,
  Dumbbell,
  Flame,
  Heart,
  MessageCircle,
  Minus,
  Moon,
  Pencil,
  TrendingDown,
  TrendingUp,
  Utensils,
  X,
  Zap,
} from 'lucide-react-native';
import { apiClient } from '../../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../../utils/queryClient';
import { useFocusQuery } from '../../../utils/useFocusQuery';
import { sortWeightLogsDesc } from './weight-trend';

type HealthData = {
  biometrics: {
    height: number | null;
    heightUnit: string;
    weight: number | null;
    targetCalories: number;
    maintenanceCalories: number;
    dietMode: string;
    dietModeCalorieOffset: number;
  };
  calories: { today: number; status: string; variance: number };
  gym: { last7Days: number; last30Days: number; consistencyScore: number; latestWorkout: any };
  weight: { currentWeight: number | null; last7Avg: number | null; trend: string };
  recentMeals: any[];
};

const C = {
  bg: darkTheme.colors.background.base,
  card: darkTheme.colors.background.card,
  elevated: palette.neutral[800],
  border: palette.neutral[700],
  text: darkTheme.colors.text.primary,
  subtext: darkTheme.colors.text.secondary,
  muted: darkTheme.colors.text.muted,
  primary: darkTheme.colors.brand.primary,
  sage: darkTheme.colors.status.success,
  cream: darkTheme.colors.brand.lighter,
};

function TrendIcon({ trend }: { trend: string }) {
  if (trend === 'up') return <TrendingUp color={C.primary} size={14} />;
  if (trend === 'down') return <TrendingDown color={C.sage} size={14} />;
  return <Minus color={C.muted} size={14} />;
}

export default function HealthScreen() {
  const router = useRouter();
  const qc = useQueryClient();

  const [editModal, setEditModal] = useState<{
    visible: boolean;
    field: string;
    label: string;
    value: string;
    date?: string;
  }>({ visible: false, field: '', label: '', value: '' });
  const [editSaving, setEditSaving] = useState(false);

  const contextQuery = useFocusQuery<{ data?: HealthData }>({
    queryKey: QUERY_KEYS.health('context'),
    queryFn: () => apiClient.get<{ data?: HealthData }>('/health/context'),
    staleTime: STALE_TIMES.health,
  });

  const weightQuery = useFocusQuery<{ weightLogs?: any[]; weeklyData?: any[] }>({
    queryKey: QUERY_KEYS.health('weight-trend'),
    queryFn: () => apiClient.get<{ weightLogs?: any[]; weeklyData?: any[] }>('/health/weight-trend'),
    staleTime: STALE_TIMES.health,
  });

  const logsQuery = useFocusQuery<any[]>({
    queryKey: QUERY_KEYS.health('dashboard-logs'),
    queryFn: () => apiClient.get<any[]>('/daily-log/dashboard'),
    staleTime: STALE_TIMES.health,
  });

  const data = contextQuery.data?.data ?? null;
  const loading = contextQuery.isLoading && !data;
  const refreshing = contextQuery.isFetching || weightQuery.isFetching;

  const weightHistory = useMemo(
    () => sortWeightLogsDesc(weightQuery.data?.weightLogs || []),
    [weightQuery.data?.weightLogs]
  );

  const dynamicMaintenance = useMemo(() => {
    const weeks = weightQuery.data?.weeklyData || [];
    const latestWithEstimate = [...weeks].reverse().find((w: any) => w.maintenanceEstimate !== null);
    return latestWithEstimate?.maintenanceEstimate ?? null;
  }, [weightQuery.data?.weeklyData]);

  const latestSignalLog = useMemo(() => {
    const list = logsQuery.data || [];
    return list.length > 0 ? list[list.length - 1] : null;
  }, [logsQuery.data]);

  const onRefresh = () => {
    void Promise.all([contextQuery.refetch(), weightQuery.refetch(), logsQuery.refetch()]);
  };

  const openEdit = (field: string, label: string, current: any, date?: string) => {
    setEditModal({ visible: true, field, label, value: String(current ?? ''), date });
  };

  const invalidateAllHealth = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['health'] }),
      qc.invalidateQueries({ queryKey: QUERY_KEYS.userProfile() }),
    ]);
  };

  const saveEdit = async () => {
    const numVal = parseFloat(editModal.value);
    if (Number.isNaN(numVal)) {
      Alert.alert('Invalid value');
      return;
    }
    setEditSaving(true);
    try {
      if (editModal.date) {
        await apiClient.post('/health/weight', { date: editModal.date, weight: numVal });
      } else {
        await apiClient.patch('/user', { [editModal.field]: numVal });
      }
      setEditModal((p) => ({ ...p, visible: false }));
      await invalidateAllHealth();
    } catch {
      Alert.alert('Failed to save');
    } finally {
      setEditSaving(false);
    }
  };

  const deleteLog = async () => {
    if (!editModal.date) return;
    setEditSaving(true);
    try {
      await apiClient.delete(`/health/weight?date=${encodeURIComponent(editModal.date)}`);
      setEditModal((p) => ({ ...p, visible: false }));
      await invalidateAllHealth();
    } catch {
      Alert.alert('Failed to delete');
    } finally {
      setEditSaving(false);
    }
  };

  const calorieStatusColor = (s: string) => {
    if (s === 'deficit') return C.sage;
    if (s === 'surplus') return C.primary;
    return C.cream;
  };

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={C.primary} size="large" />
      </View>
    );
  }

  const currentWeight =
    weightHistory[0]?.weight ?? data?.weight.currentWeight ?? data?.biometrics.weight ?? null;

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <Modal visible={editModal.visible} transparent animationType="fade">
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.8)',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
          }}
        >
          <View
            style={{
              backgroundColor: C.card,
              borderRadius: 18,
              borderWidth: 1,
              borderColor: C.border,
              padding: 22,
              width: '100%',
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 18,
              }}
            >
              <Text style={{ color: C.text, fontWeight: '800', fontSize: 16 }}>
                {editModal.label}
              </Text>
              <TouchableOpacity onPress={() => setEditModal((p) => ({ ...p, visible: false }))}>
                <X color={C.muted} size={20} />
              </TouchableOpacity>
            </View>
            <TextInput
              style={{
                backgroundColor: C.elevated,
                color: C.text,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: C.border,
                paddingHorizontal: 16,
                paddingVertical: 14,
                fontSize: 16,
                marginBottom: 18,
              }}
              value={editModal.value}
              onChangeText={(v) => setEditModal((p) => ({ ...p, value: v }))}
              keyboardType="decimal-pad"
              autoFocus
              placeholderTextColor={C.muted}
            />
            <TouchableOpacity
              onPress={saveEdit}
              disabled={editSaving}
              style={{
                backgroundColor: C.primary,
                borderRadius: 12,
                paddingVertical: 14,
                alignItems: 'center',
              }}
            >
              {editSaving ? (
                <ActivityIndicator color={palette.neutral[950]} size="small" />
              ) : (
                <Text style={{ color: palette.neutral[950], fontWeight: '800', fontSize: 15 }}>
                  Save
                </Text>
              )}
            </TouchableOpacity>

            {editModal.date && (
              <TouchableOpacity
                onPress={deleteLog}
                disabled={editSaving}
                style={{ marginTop: 12, paddingVertical: 10, alignItems: 'center' }}
              >
                <Text style={{ color: darkTheme.colors.status.error, fontWeight: '700', fontSize: 13 }}>
                  Delete Entry
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>

      <View
        style={{
          paddingTop: 58,
          paddingBottom: 14,
          paddingHorizontal: 20,
          borderBottomWidth: 1,
          borderBottomColor: C.border,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={{
              width: 38,
              height: 38,
              borderRadius: 19,
              backgroundColor: C.card,
              borderWidth: 1,
              borderColor: C.border,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <ArrowLeft color={C.subtext} size={17} />
          </TouchableOpacity>
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Heart color={C.primary} size={16} />
              <Text style={{ color: C.text, fontWeight: '800', fontSize: 18 }}>Vitals Hub</Text>
            </View>
            <Text style={{ color: C.muted, fontSize: 11, marginTop: 2 }}>
              Wellbeing, Gym & Nutrition
            </Text>
          </View>
        </View>
      </View>

      {/* Quick Domain Switcher (Overview | Gym | Nutrition) */}
      <View style={{ flexDirection: 'row', paddingHorizontal: 16, paddingTop: 12, gap: 8 }}>
        <View
          style={{
            flex: 1,
            paddingVertical: 8,
            borderRadius: 12,
            backgroundColor: 'rgba(217,139,43,0.16)',
            borderWidth: 1,
            borderColor: C.primary,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: C.primary, fontSize: 12, fontWeight: '700' }}>Overview</Text>
        </View>
        <TouchableOpacity
          onPress={() => router.push('/(dashboard)/gym' as any)}
          style={{
            flex: 1,
            paddingVertical: 8,
            borderRadius: 12,
            backgroundColor: C.card,
            borderWidth: 1,
            borderColor: C.border,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: C.subtext, fontSize: 12, fontWeight: '700' }}>Gym</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => router.push('/(dashboard)/nutrition' as any)}
          style={{
            flex: 1,
            paddingVertical: 8,
            borderRadius: 12,
            backgroundColor: C.card,
            borderWidth: 1,
            borderColor: C.border,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: C.subtext, fontSize: 12, fontWeight: '700' }}>Nutrition</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, paddingBottom: 120 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} />
        }
        showsVerticalScrollIndicator={false}
      >
        {/* Sleep & Rest + Energy & Mood Row */}
        <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }}>
          <TouchableOpacity
            onPress={() => router.push('/(dashboard)/tools/daily-log' as any)}
            style={{
              flex: 1,
              backgroundColor: C.card,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: C.border,
              padding: 16,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
              <Moon size={14} color={C.cream} />
              <Text style={{ color: C.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1 }}>
                SLEEP & REST
              </Text>
            </View>
            <Text style={{ color: C.text, fontSize: 22, fontWeight: '800' }}>
              {latestSignalLog?.sleep?.hours != null ? `${latestSignalLog.sleep.hours}h` : '—'}
            </Text>
            <Text style={{ color: C.muted, fontSize: 11, marginTop: 4 }}>Tap to update check-in</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => router.push('/(dashboard)/tools/daily-log' as any)}
            style={{
              flex: 1,
              backgroundColor: C.card,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: C.border,
              padding: 16,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
              <Zap size={14} color={C.primary} />
              <Text style={{ color: C.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1 }}>
                ENERGY & MOOD
              </Text>
            </View>
            <Text style={{ color: C.text, fontSize: 22, fontWeight: '800' }}>
              {latestSignalLog?.mental?.energy ?? '—'}
              <Text style={{ color: C.muted, fontSize: 13 }}> / {latestSignalLog?.mental?.mood ?? '—'}</Text>
            </Text>
            <Text style={{ color: C.muted, fontSize: 11, marginTop: 4 }}>Energy / Mood signal</Text>
          </TouchableOpacity>
        </View>

        {/* Biometrics Card */}
        <View
          style={{
            backgroundColor: C.card,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: C.border,
            padding: 18,
            marginBottom: 14,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 14,
            }}
          >
            <Text style={{ color: C.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1.4 }}>
              BIOMETRICS & TARGETS
            </Text>
            <TouchableOpacity onPress={() => router.push('/(stack)/settings/personalization' as any)}>
              <Text style={{ color: C.primary, fontSize: 11, fontWeight: '700' }}>Configure</Text>
            </TouchableOpacity>
          </View>

          <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
            <TouchableOpacity
              onPress={() => openEdit('weight', 'Update Weight (kg)', currentWeight)}
              style={{
                flex: 1,
                backgroundColor: C.elevated,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: C.border,
                padding: 14,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ color: C.muted, fontSize: 10, fontWeight: '700' }}>WEIGHT</Text>
                <Pencil color={C.muted} size={12} />
              </View>
              <Text style={{ color: C.text, fontSize: 21, fontWeight: '800', marginTop: 4 }}>
                {currentWeight ?? '—'} <Text style={{ fontSize: 12, color: C.muted }}>kg</Text>
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() =>
                openEdit('targetCalories', 'Target Calories', data?.biometrics.targetCalories)
              }
              style={{
                flex: 1,
                backgroundColor: C.elevated,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: C.border,
                padding: 14,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ color: C.muted, fontSize: 10, fontWeight: '700' }}>TARGET</Text>
                <Pencil color={C.muted} size={12} />
              </View>
              <Text style={{ color: C.text, fontSize: 21, fontWeight: '800', marginTop: 4 }}>
                {data?.biometrics.targetCalories ?? 2000}{' '}
                <Text style={{ fontSize: 12, color: C.muted }}>kcal</Text>
              </Text>
            </TouchableOpacity>
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <StatPill
              label="Height"
              value={
                data?.biometrics.height
                  ? `${data.biometrics.height} ${data.biometrics.heightUnit}`
                  : '—'
              }
              onEdit={() => openEdit('height', 'Update Height (cm)', data?.biometrics.height)}
            />
            <StatPill
              label="Maintenance"
              value={`${Math.round(dynamicMaintenance ?? data?.biometrics.maintenanceCalories ?? 2200)} kcal`}
            />
            <StatPill
              label="Mode"
              value={data?.biometrics.dietMode ? data.biometrics.dietMode.replace('_', ' ') : 'Recomp'}
            />
          </View>
        </View>

        {/* Nutrition Intake Card */}
        <TouchableOpacity
          onPress={() => router.push('/(dashboard)/nutrition/calories-chart' as any)}
          activeOpacity={0.85}
          style={{
            backgroundColor: C.card,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: C.border,
            padding: 18,
            marginBottom: 14,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 10,
            }}
          >
            <Text style={{ color: C.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1.4 }}>
              NUTRITION & HYDRATION
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Flame color={C.primary} size={16} />
              <ChevronRight color={C.muted} size={14} />
            </View>
          </View>
          <Text style={{ color: C.text, fontSize: 30, fontWeight: '800', marginBottom: 4 }}>
            {Math.round(data?.calories.today ?? 0)} kcal
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text
              style={{
                color: calorieStatusColor(data?.calories.status || 'on_track'),
                fontSize: 11,
                fontWeight: '700',
                textTransform: 'uppercase',
              }}
            >
              {data?.calories.status?.replace('_', ' ') ?? 'on track'}
            </Text>
            <Text style={{ color: C.muted, fontSize: 12 }}>
              {(data?.calories.variance ?? 0) > 0 ? '+' : ''}
              {data?.calories.variance ?? 0} vs target
            </Text>
          </View>
        </TouchableOpacity>

        {/* Weight History Card */}
        <TouchableOpacity
          onPress={() => router.push('/(dashboard)/health/weight-trend' as any)}
          activeOpacity={0.85}
          style={{
            backgroundColor: C.card,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: C.border,
            padding: 18,
            marginBottom: 14,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 12,
            }}
          >
            <Text style={{ color: C.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1.4 }}>
              WEIGHT TREND
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TrendIcon trend={data?.weight.trend || 'stable'} />
              <ChevronRight color={C.muted} size={14} />
            </View>
          </View>
          {weightHistory.length > 0 ? (
            <View style={{ borderTopWidth: 1, borderTopColor: C.border, paddingTop: 10 }}>
              {weightHistory.slice(0, 3).map((log: any, i: number) => (
                <TouchableOpacity
                  key={`${log.date}-${i}`}
                  onPress={() => openEdit('weight', 'Edit Weight Entry', log.weight, log.date)}
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingVertical: 7,
                  }}
                >
                  <Text style={{ color: C.muted, fontSize: 13 }}>{log.date}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Text style={{ color: C.text, fontWeight: '700', fontSize: 14 }}>
                      {log.weight} kg
                    </Text>
                    <Pencil color={C.muted} size={12} />
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          ) : (
            <Text style={{ color: C.muted, fontSize: 12 }}>
              Tap Weight above to add your first measurement.
            </Text>
          )}
        </TouchableOpacity>

        {/* Gym Consistency Card */}
        <View
          style={{
            backgroundColor: C.card,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: C.border,
            padding: 18,
            marginBottom: 18,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 14,
            }}
          >
            <Text style={{ color: C.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1.4 }}>
              PHYSICAL ACTIVITY
            </Text>
            <Dumbbell color={C.primary} size={14} />
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
            <StatPill label="7 Days" value={`${data?.gym.last7Days ?? 0}x`} />
            <StatPill label="30 Days" value={`${data?.gym.last30Days ?? 0}x`} />
            <StatPill
              label="Consistency"
              value={`${data?.gym.consistencyScore ?? 0}%`}
              colorOverride={C.primary}
            />
          </View>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: C.elevated, overflow: 'hidden' }}>
            <View
              style={{
                height: '100%',
                width: `${Math.min(100, data?.gym.consistencyScore ?? 0)}%`,
                backgroundColor: C.primary,
                borderRadius: 3,
              }}
            />
          </View>
        </View>

        {/* Domain Module Shortcuts */}
        <View style={{ gap: 10, marginBottom: 16 }}>
          <ModuleCard
            icon={<Dumbbell color={C.primary} size={18} />}
            title="Gym Protocol"
            subtitle="Routines, equipment & live workout tracker"
            onPress={() => router.push('/(dashboard)/gym' as any)}
          />
          <ModuleCard
            icon={<Utensils color={C.primary} size={18} />}
            title="Nutrition Hub"
            subtitle="Meals, AI scanner, templates & intake charts"
            onPress={() => router.push('/(dashboard)/nutrition' as any)}
          />
          <ModuleCard
            icon={<MessageCircle color={C.primary} size={18} />}
            title="Ask Aven About Vitals"
            subtitle="Recovery, macro targets & training load analysis"
            onPress={() => router.push('/(modals)/aven' as any)}
          />
        </View>
      </ScrollView>
    </View>
  );
}

function StatPill({
  label,
  value,
  onEdit,
  colorOverride,
}: {
  label: string;
  value: string;
  onEdit?: () => void;
  colorOverride?: string;
}) {
  return (
    <TouchableOpacity
      onPress={onEdit}
      style={{
        backgroundColor: C.elevated,
        borderRadius: 12,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderWidth: 1,
        borderColor: C.border,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
      }}
      activeOpacity={onEdit ? 0.7 : 1}
    >
      <View>
        <Text
          style={{
            color: C.muted,
            fontSize: 9,
            fontWeight: '700',
            textTransform: 'uppercase',
            letterSpacing: 1,
            marginBottom: 4,
          }}
        >
          {label}
        </Text>
        <Text style={{ color: colorOverride || C.text, fontWeight: '800', fontSize: 14 }}>
          {value}
        </Text>
      </View>
      {onEdit && <Pencil color={C.muted} size={10} style={{ marginLeft: 4, marginTop: 12 }} />}
    </TouchableOpacity>
  );
}

function ModuleCard({ icon, title, subtitle, onPress }: any) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: C.card,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: C.border,
        padding: 16,
        gap: 14,
      }}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 12,
          backgroundColor: C.elevated,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 1,
          borderColor: C.border,
        }}
      >
        {icon}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: C.text, fontWeight: '700', fontSize: 15, marginBottom: 2 }}>
          {title}
        </Text>
        <Text style={{ color: C.muted, fontSize: 12 }}>{subtitle}</Text>
      </View>
      <ChevronRight color={C.muted} size={16} />
    </TouchableOpacity>
  );
}
