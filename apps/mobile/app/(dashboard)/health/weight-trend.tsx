import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  SafeAreaView,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { darkTheme, palette } from '@life-os/design-system';
import { ArrowLeft, Flame, Scale } from 'lucide-react-native';
import { apiClient } from '../../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../../utils/queryClient';
import { useFocusQuery } from '../../../utils/useFocusQuery';

const { width: SCREEN_W } = Dimensions.get('window');

const C = {
  bg: darkTheme.colors.background.base,
  card: darkTheme.colors.background.card,
  border: palette.neutral[700],
  text: darkTheme.colors.text.primary,
  subtext: darkTheme.colors.text.secondary,
  muted: darkTheme.colors.text.muted,
  primary: darkTheme.colors.brand.primary,
};

function LineChart({
  data,
  color = C.primary,
  unit = 'kg',
}: {
  data: { label: string; value: number | null }[];
  color?: string;
  unit?: string;
}) {
  const values = data.map((d) => d.value).filter((v): v is number => v !== null && Number.isFinite(v));
  if (values.length === 0) {
    return (
      <View style={{ height: 160, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: C.muted, fontSize: 13 }}>No data available</Text>
      </View>
    );
  }

  const min = Math.min(...values) - 0.5;
  const max = Math.max(...values) + 0.5;
  const range = max - min || 1;
  const H = 140;
  const W = Math.max(180, SCREEN_W - 148);
  const step = W / Math.max(data.length - 1, 1);

  const toY = (v: number) => H - ((v - min) / range) * H;

  const points = data.map((d, i) => ({
    x: i * step,
    y: d.value !== null ? toY(d.value) : null,
    label: d.label,
    value: d.value,
  }));

  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
      <View style={{ position: 'absolute', left: 0, top: 8, bottom: 8, justifyContent: 'space-between' }}>
        <Text style={{ color: C.muted, fontSize: 9 }}>{max.toFixed(1)}</Text>
        <Text style={{ color: C.muted, fontSize: 9 }}>{((max + min) / 2).toFixed(1)}</Text>
        <Text style={{ color: C.muted, fontSize: 9 }}>{min.toFixed(1)}</Text>
      </View>
      <View style={{ marginLeft: 28, height: H + 24 }}>
        {[0, 0.5, 1].map((p) => (
          <View
            key={p}
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: p * H,
              height: 1,
              backgroundColor: C.border,
              opacity: 0.5,
            }}
          />
        ))}
        {points.map((pt, i) => {
          if (i === 0 || pt.y === null) return null;
          const prev = points[i - 1];
          if (prev.y === null) return null;
          const dx = pt.x - prev.x;
          const dy = pt.y - prev.y;
          const len = Math.sqrt(dx * dx + dy * dy);
          const angle = Math.atan2(dy, dx) * (180 / Math.PI);
          const cx = (prev.x + pt.x) / 2;
          const cy = (prev.y + pt.y) / 2;
          return (
            <View
              key={i}
              style={{
                position: 'absolute',
                left: cx - len / 2,
                top: cy - 1,
                width: len,
                height: 2,
                backgroundColor: color,
                opacity: 0.85,
                transform: [{ rotate: `${angle}deg` }],
              }}
            />
          );
        })}
        {points.map(
          (pt, i) =>
            pt.y !== null && (
              <View key={i} style={{ position: 'absolute', left: pt.x - 4, top: pt.y - 4 }}>
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: color,
                    borderWidth: 2,
                    borderColor: C.bg,
                  }}
                />
                {pt.value !== null && i % Math.max(1, Math.floor(points.length / 5)) === 0 && (
                  <Text
                    style={{
                      position: 'absolute',
                      top: -18,
                      left: -12,
                      color: C.text,
                      fontSize: 9,
                      fontWeight: '700',
                      width: 34,
                      textAlign: 'center',
                    }}
                  >
                    {pt.value.toFixed(1)}
                    {unit}
                  </Text>
                )}
              </View>
            )
        )}
        <View
          style={{
            position: 'absolute',
            top: H + 6,
            left: 0,
            right: 0,
            flexDirection: 'row',
            justifyContent: 'space-between',
          }}
        >
          {points
            .filter((_, i) => i % Math.max(1, Math.floor(points.length / 5)) === 0 || i === points.length - 1)
            .map((pt, i) => (
              <Text key={i} style={{ color: C.muted, fontSize: 8 }}>
                {pt.label}
              </Text>
            ))}
        </View>
      </View>
    </View>
  );
}

export function computeBarHeight(value: number | null, maxVal: number, maxHeight: number): number {
  if (value === null || !Number.isFinite(value) || value <= 0) return 0;
  const safeMax = maxVal <= 0 || !Number.isFinite(maxVal) ? 1 : maxVal;
  return Math.max(2, (value / safeMax) * maxHeight);
}

export function BarChart({
  data,
  color = C.primary,
}: {
  data: { label: string; value: number | null }[];
  color?: string;
}) {
  const values = data.map((d) => d.value).filter((v): v is number => v !== null && Number.isFinite(v));
  if (values.length === 0) {
    return (
      <View style={{ height: 120, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: C.muted, fontSize: 13 }}>Not enough data yet</Text>
      </View>
    );
  }

  const max = Math.max(...values, 0);
  const safeMax = max <= 0 ? 1 : max;
  const H = 100;

  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: H + 24, paddingHorizontal: 8, gap: 6 }}>
      {data.map((d, i) => {
        const barH = computeBarHeight(d.value, safeMax, H);
        return (
          <View key={i} style={{ flex: 1, alignItems: 'center' }}>
            {d.value !== null && Number.isFinite(d.value) && (
              <Text style={{ color: C.text, fontSize: 9, fontWeight: '700', marginBottom: 4 }}>
                {Math.round(d.value)}
              </Text>
            )}
            <View
              style={{
                width: '100%',
                height: barH || 4,
                backgroundColor: d.value !== null ? color : C.border,
                borderRadius: 4,
                opacity: d.value !== null ? 0.85 : 0.3,
              }}
            />
            <Text style={{ color: C.muted, fontSize: 8, marginTop: 4, textAlign: 'center' }}>
              {d.label.replace(/\s*\(.*?\)/, '')}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

export function sortWeightLogsDesc<T extends { date: string }>(logs: T[]): T[] {
  return [...logs].sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

export default function WeightTrendScreen() {
  const router = useRouter();
  const weightQuery = useFocusQuery<any>({
    queryKey: QUERY_KEYS.health('weight-trend'),
    queryFn: () => apiClient.get('/health/weight-trend'),
    staleTime: STALE_TIMES.health,
  });

  const data = weightQuery.data ?? null;
  const loading = weightQuery.isLoading && !data;

  const weightLogsChrono = useMemo(() => {
    const raw: { date: string; weight: number }[] = Array.isArray(data?.weightLogs)
      ? data.weightLogs
      : [];
    return [...raw].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }, [data]);

  const weeklyData: any[] = data?.weeklyData || [];
  const monthlyAvg: number | null = data?.monthlyAvg ?? null;
  const currentWeight =
    weightLogsChrono.length > 0 ? weightLogsChrono[weightLogsChrono.length - 1].weight : null;

  const weightChartData = weightLogsChrono.slice(-30).map((w) => ({
    label: w.date.slice(5),
    value: w.weight,
  }));

  const maintenanceChartData = weeklyData.map((w) => ({
    label: w.weekLabel,
    value: w.maintenanceEstimate,
  }));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 20,
          paddingTop: 16,
          paddingBottom: 16,
          borderBottomWidth: 1,
          borderBottomColor: C.border,
        }}
      >
        <TouchableOpacity
          onPress={() => router.back()}
          style={{
            padding: 10,
            borderRadius: 20,
            backgroundColor: C.card,
            borderWidth: 1,
            borderColor: C.border,
            marginRight: 16,
          }}
        >
          <ArrowLeft color={C.subtext} size={18} />
        </TouchableOpacity>
        <View>
          <Text style={{ color: C.text, fontSize: 20, fontWeight: '800' }}>Weight Trend</Text>
          <Text
            style={{
              color: C.muted,
              fontSize: 10,
              fontWeight: '700',
              textTransform: 'uppercase',
              letterSpacing: 1.5,
              marginTop: 2,
            }}
          >
            Monthly Overview
          </Text>
        </View>
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={C.primary} size="large" />
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60 }} showsVerticalScrollIndicator={false}>
          <View style={{ flexDirection: 'row', gap: 12, marginBottom: 20 }}>
            <View
              style={{
                flex: 1,
                backgroundColor: C.card,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: C.border,
                padding: 20,
                alignItems: 'center',
              }}
            >
              <Scale color={C.primary} size={18} style={{ marginBottom: 8 }} />
              <Text style={{ color: C.text, fontSize: 24, fontWeight: '900', letterSpacing: -1 }}>
                {currentWeight ?? '—'}
              </Text>
              <Text
                style={{
                  color: C.muted,
                  fontSize: 10,
                  fontWeight: '700',
                  textTransform: 'uppercase',
                  letterSpacing: 1,
                  marginTop: 2,
                }}
              >
                Current (kg)
              </Text>
            </View>
            <View
              style={{
                flex: 1,
                backgroundColor: C.card,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: C.border,
                padding: 20,
                alignItems: 'center',
              }}
            >
              <Text
                style={{
                  color: C.subtext,
                  fontSize: 10,
                  fontWeight: '700',
                  textTransform: 'uppercase',
                  letterSpacing: 1,
                  marginBottom: 8,
                }}
              >
                Monthly Avg
              </Text>
              <Text style={{ color: C.text, fontSize: 24, fontWeight: '900', letterSpacing: -1 }}>
                {monthlyAvg ?? '—'}
              </Text>
              <Text
                style={{
                  color: C.muted,
                  fontSize: 10,
                  fontWeight: '700',
                  textTransform: 'uppercase',
                  letterSpacing: 1,
                  marginTop: 2,
                }}
              >
                kg
              </Text>
            </View>
          </View>

          <View
            style={{
              backgroundColor: C.card,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: C.border,
              padding: 20,
              marginBottom: 20,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 20 }}>
              <Scale color={C.primary} size={14} />
              <Text
                style={{
                  color: C.muted,
                  fontSize: 10,
                  fontWeight: '800',
                  letterSpacing: 1.5,
                  textTransform: 'uppercase',
                  marginLeft: 8,
                }}
              >
                Weight History
              </Text>
            </View>
            {weightChartData.length === 0 ? (
              <View style={{ alignItems: 'center', padding: 32 }}>
                <Text style={{ color: C.muted, fontSize: 13, textAlign: 'center', lineHeight: 20 }}>
                  No weight entries yet. Tap Weight in Vitals Hub or ask Aven to log your weight.
                </Text>
              </View>
            ) : (
              <LineChart data={weightChartData} color={C.primary} unit="kg" />
            )}
          </View>

          <View
            style={{
              backgroundColor: C.card,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: C.border,
              padding: 20,
              marginBottom: 20,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
              <Flame color={C.primary} size={14} />
              <Text
                style={{
                  color: C.muted,
                  fontSize: 10,
                  fontWeight: '800',
                  letterSpacing: 1.5,
                  textTransform: 'uppercase',
                  marginLeft: 8,
                }}
              >
                Estimated Maintenance Calories
              </Text>
            </View>
            <Text style={{ color: C.muted, fontSize: 11, marginBottom: 20, lineHeight: 18 }}>
              Estimated from weekly weight drift vs logged intake.
            </Text>
            <BarChart data={maintenanceChartData} color={C.primary} />
          </View>

          <View
            style={{
              backgroundColor: C.card,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: C.border,
              padding: 20,
            }}
          >
            <Text
              style={{
                color: C.muted,
                fontSize: 10,
                fontWeight: '800',
                letterSpacing: 1.5,
                textTransform: 'uppercase',
                marginBottom: 16,
              }}
            >
              Weekly Breakdown
            </Text>
            {weeklyData.map((week, i) => (
              <View
                key={i}
                style={{
                  borderBottomWidth: i < weeklyData.length - 1 ? 1 : 0,
                  borderBottomColor: C.border,
                  paddingVertical: 14,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 8,
                  }}
                >
                  <Text style={{ color: C.text, fontSize: 14, fontWeight: '800' }}>{week.weekLabel}</Text>
                  {week.maintenanceEstimate ? (
                    <View
                      style={{
                        backgroundColor: 'rgba(217,139,43,0.12)',
                        paddingHorizontal: 12,
                        paddingVertical: 4,
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: 'rgba(217,139,43,0.3)',
                      }}
                    >
                      <Text style={{ color: C.primary, fontSize: 11, fontWeight: '800' }}>
                        {Math.round(week.maintenanceEstimate)} kcal maint.
                      </Text>
                    </View>
                  ) : (
                    <Text style={{ color: C.muted, fontSize: 11, fontWeight: '600' }}>
                      Insufficient data
                    </Text>
                  )}
                </View>
                <View style={{ flexDirection: 'row', gap: 16 }}>
                  {week.startWeight ? (
                    <Text style={{ color: C.muted, fontSize: 11, fontWeight: '600' }}>
                      Start: <Text style={{ color: C.subtext }}>{week.startWeight}kg</Text>
                    </Text>
                  ) : null}
                  {week.endWeight ? (
                    <Text style={{ color: C.muted, fontSize: 11, fontWeight: '600' }}>
                      End: <Text style={{ color: C.subtext }}>{week.endWeight}kg</Text>
                    </Text>
                  ) : null}
                  {week.avgCalories ? (
                    <Text style={{ color: C.muted, fontSize: 11, fontWeight: '600' }}>
                      Avg: <Text style={{ color: C.subtext }}>{week.avgCalories} kcal/day</Text>
                    </Text>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
