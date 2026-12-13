import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { darkTheme, palette } from '@life-os/design-system';
import { ArrowRight, Activity } from 'lucide-react-native';
import { apiClient } from '../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../utils/queryClient';
import { useFocusQuery } from '../../utils/useFocusQuery';

export function TrajectoryCard({ data }: { data: any }) {
  const router = useRouter();
  if (!data) return null;

  const phaseLabel =
    ({
      FocusedExecution: 'Focused Execution',
      HighMomentum: 'High Momentum',
      Stable: 'Balanced',
      Recovery: 'Recovery',
      Stagnant: 'Low Momentum',
      Burnout: 'Overloaded',
      InsufficientData: 'Insufficient Data',
    } as Record<string, string>)[data.phase] ||
    data.phase?.replace(/_/g, ' ') ||
    'Unknown';
  const confidencePct = Math.round((data.confidence || 0) * 100);

  const phaseTheme: Record<string, { color: string; bg: string; border: string }> = {
    FocusedExecution: {
      color: darkTheme.colors.brand.primary,
      bg: 'rgba(217,139,43,0.12)',
      border: 'rgba(217,139,43,0.35)',
    },
    HighMomentum: {
      color: darkTheme.colors.status.success,
      bg: 'rgba(107,142,123,0.14)',
      border: 'rgba(107,142,123,0.35)',
    },
    Burnout: {
      color: darkTheme.colors.status.error,
      bg: 'rgba(214,69,69,0.12)',
      border: 'rgba(214,69,69,0.35)',
    },
    Recovery: {
      color: darkTheme.colors.status.success,
      bg: 'rgba(107,142,123,0.12)',
      border: 'rgba(107,142,123,0.3)',
    },
    Stagnant: {
      color: darkTheme.colors.brand.lighter,
      bg: 'rgba(245,230,200,0.08)',
      border: 'rgba(245,230,200,0.25)',
    },
    Stable: {
      color: darkTheme.colors.text.primary,
      bg: 'rgba(245,230,200,0.06)',
      border: palette.neutral[600],
    },
    InsufficientData: {
      color: darkTheme.colors.text.muted,
      bg: palette.neutral[800],
      border: palette.neutral[700],
    },
  };
  const theme = phaseTheme[data.phase] || phaseTheme.Stable;
  const insightCount = data.insights?.length || 0;

  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={() => router.push('/(dashboard)/trajectory' as any)}
      style={{
        backgroundColor: darkTheme.colors.background.card,
        borderWidth: 1,
        borderColor: palette.neutral[700],
        borderRadius: 16,
        padding: 18,
        marginBottom: 16,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <Text style={{ fontSize: 10, color: darkTheme.colors.text.muted, fontWeight: '700', letterSpacing: 1.5, textTransform: 'uppercase' }}>
          Trajectory
        </Text>
        <View style={{ backgroundColor: theme.bg, borderWidth: 1, borderColor: theme.border, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3 }}>
          <Text style={{ color: theme.color, fontSize: 10, fontWeight: '700' }}>{phaseLabel}</Text>
        </View>
      </View>

      <Text style={{ fontSize: 19, fontWeight: '800', color: darkTheme.colors.text.primary, marginBottom: 6 }}>
        {phaseLabel}
      </Text>

      <Text style={{ fontSize: 13, color: darkTheme.colors.text.secondary, lineHeight: 18, marginBottom: 14 }} numberOfLines={2}>
        {data.reason || 'Analyzing momentum and execution trajectory...'}
      </Text>

      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }}>
        <View style={{ flex: 1, backgroundColor: palette.neutral[800], borderRadius: 10, padding: 12 }}>
          <Text style={{ fontSize: 16, fontWeight: '800', color: theme.color }}>{confidencePct}%</Text>
          <Text style={{ fontSize: 10, color: darkTheme.colors.text.muted, marginTop: 2, textTransform: 'uppercase', letterSpacing: 0.5 }}>Confidence</Text>
        </View>
        <View style={{ flex: 1, backgroundColor: palette.neutral[800], borderRadius: 10, padding: 12 }}>
          <Text style={{ fontSize: 16, fontWeight: '800', color: darkTheme.colors.text.primary }}>{insightCount}</Text>
          <Text style={{ fontSize: 10, color: darkTheme.colors.text.muted, marginTop: 2, textTransform: 'uppercase', letterSpacing: 0.5 }}>Signals</Text>
        </View>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 12, borderTopWidth: 1, borderTopColor: palette.neutral[800] }}>
        <Text style={{ fontSize: 10, color: darkTheme.colors.text.muted, fontWeight: '700', letterSpacing: 1.4 }}>OPEN TRAJECTORY</Text>
        <ArrowRight size={14} color={darkTheme.colors.text.muted} />
      </View>
    </TouchableOpacity>
  );
}

export function CurrentEraCard() {
  const router = useRouter();
  const erasQuery = useFocusQuery<{ eras?: any[] }>({
    queryKey: QUERY_KEYS.insights('eras'),
    queryFn: () => apiClient.get<{ eras?: any[] }>('/insights/eras'),
    staleTime: STALE_TIMES.insights,
  });

  const eras = erasQuery.data?.eras || [];
  const sorted = [...eras].reverse();
  const era = sorted.find((e: any) => !(e.to ?? e.toDate)) || sorted[0] || null;

  const themeColors: Record<string, string> = {
    Growth: darkTheme.colors.brand.primary,
    Overextension: darkTheme.colors.status.error,
    Contraction: darkTheme.colors.brand.lighter,
    Entropy: darkTheme.colors.text.muted,
    Restoration: darkTheme.colors.status.success,
  };
  const themeColor = era ? themeColors[era.narrative?.theme] || darkTheme.colors.text.primary : darkTheme.colors.text.primary;

  const activePhases = era?.phases?.filter((p: any) => !p.endDate).length || 0;
  const totalPhases = era?.phases?.length || 0;

  function formatMonth(dateStr: string | undefined) {
    if (!dateStr) return '—';
    try {
      return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    } catch {
      return dateStr;
    }
  }

  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={() => router.push('/(dashboard)/era/' as any)}
      style={{
        backgroundColor: darkTheme.colors.background.card,
        borderWidth: 1,
        borderColor: palette.neutral[700],
        borderRadius: 16,
        padding: 18,
        marginBottom: 16,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <Text style={{ fontSize: 10, color: darkTheme.colors.text.muted, fontWeight: '700', letterSpacing: 1.5, textTransform: 'uppercase' }}>Current Era</Text>
        {era?.narrative?.theme && (
          <View style={{ backgroundColor: palette.neutral[800], borderWidth: 1, borderColor: palette.neutral[600], borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3 }}>
            <Text style={{ color: themeColor, fontSize: 10, fontWeight: '700' }}>{era.narrative.theme}</Text>
          </View>
        )}
      </View>

      <Text style={{ fontSize: 19, fontWeight: '800', color: darkTheme.colors.text.primary, marginBottom: 6 }}>
        {era?.narrative?.title || 'Your Life Eras'}
      </Text>

      {era?.narrative?.subtitle && (
        <Text style={{ fontSize: 13, color: darkTheme.colors.text.secondary, lineHeight: 18, marginBottom: 14 }} numberOfLines={2}>
          {era.narrative.subtitle}
        </Text>
      )}

      {era && (
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
          <View style={{ flex: 1, backgroundColor: palette.neutral[800], borderRadius: 10, padding: 12 }}>
            <Text style={{ fontSize: 16, fontWeight: '800', color: darkTheme.colors.text.primary }}>{totalPhases}</Text>
            <Text style={{ fontSize: 10, color: darkTheme.colors.text.muted, marginTop: 2, textTransform: 'uppercase', letterSpacing: 0.5 }}>Phases</Text>
          </View>
          <View style={{ flex: 1, backgroundColor: palette.neutral[800], borderRadius: 10, padding: 12 }}>
            <Text style={{ fontSize: 16, fontWeight: '800', color: activePhases > 0 ? darkTheme.colors.brand.primary : darkTheme.colors.text.primary }}>{activePhases}</Text>
            <Text style={{ fontSize: 10, color: darkTheme.colors.text.muted, marginTop: 2, textTransform: 'uppercase', letterSpacing: 0.5 }}>Active</Text>
          </View>
          <View style={{ flex: 1.5, backgroundColor: palette.neutral[800], borderRadius: 10, padding: 12 }}>
            <Text style={{ fontSize: 12, fontWeight: '700', color: darkTheme.colors.text.primary }} numberOfLines={1}>{formatMonth(era.from || era.fromDate)}</Text>
            <Text style={{ fontSize: 10, color: darkTheme.colors.text.muted, marginTop: 2, textTransform: 'uppercase', letterSpacing: 0.5 }}>Started</Text>
          </View>
        </View>
      )}

      <View style={{ paddingTop: 12, borderTopWidth: 1, borderTopColor: palette.neutral[800], flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 10, color: darkTheme.colors.text.muted, fontWeight: '700', letterSpacing: 1.4 }}>VIEW ALL ERAS</Text>
        <ArrowRight size={14} color={darkTheme.colors.text.muted} />
      </View>
    </TouchableOpacity>
  );
}

export function GoalLoadCard({ goalLoad }: { goalLoad: any }) {
  if (!goalLoad) return null;

  const perGoal = goalLoad.perGoal ?? [];
  if (perGoal.length === 0) {
    return (
      <View style={{ backgroundColor: darkTheme.colors.background.card, borderWidth: 1, borderColor: palette.neutral[700], borderRadius: 16, padding: 18, marginBottom: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <Text style={{ fontSize: 10, color: darkTheme.colors.text.muted, fontWeight: '700', letterSpacing: 1.5, textTransform: 'uppercase' }}>Goal Load</Text>
          <Activity size={18} color={darkTheme.colors.brand.primary} />
        </View>
        <Text style={{ color: darkTheme.colors.text.muted, fontSize: 13 }}>No active goals yet. Add goals to track pressure against capacity.</Text>
      </View>
    );
  }

  const avgScore = perGoal.reduce((s: number, g: any) => s + (g.pressureScore || 0), 0) / perGoal.length;
  const pct = Math.min(100, Math.round(avgScore * 100));
  const distribution = {
    aligned: perGoal.filter((g: any) => g.status === 'aligned').length,
    strained: perGoal.filter((g: any) => g.status === 'strained').length,
    conflicting: perGoal.filter((g: any) => g.status === 'conflicting').length,
    toxic: perGoal.filter((g: any) => g.status === 'toxic').length,
  };

  let modeLabel = 'Balanced Load';
  let modeColor: string = darkTheme.colors.status.success;
  if (avgScore > 0.75) {
    modeLabel = 'Overloaded';
    modeColor = darkTheme.colors.status.error;
  } else if (avgScore < 0.35) {
    modeLabel = 'Room for Focus';
    modeColor = darkTheme.colors.brand.lighter;
  }

  const barColor =
    avgScore > 0.75
      ? darkTheme.colors.status.error
      : avgScore > 0.5
        ? darkTheme.colors.brand.primary
        : darkTheme.colors.status.success;

  return (
    <View style={{ backgroundColor: darkTheme.colors.background.card, borderWidth: 1, borderColor: palette.neutral[700], borderRadius: 16, padding: 18, marginBottom: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <View>
          <Text style={{ fontSize: 10, color: darkTheme.colors.text.muted, fontWeight: '700', letterSpacing: 1.5, textTransform: 'uppercase' }}>Goal Load</Text>
          <Text style={{ fontSize: 11, color: darkTheme.colors.text.muted, marginTop: 2 }}>Goal pressure vs capacity</Text>
        </View>
        <Activity size={18} color={darkTheme.colors.brand.primary} />
      </View>

      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
        <Text style={{ fontSize: 13, color: darkTheme.colors.text.secondary }}>Load Index</Text>
        <Text style={{ fontSize: 13, fontWeight: '700', color: darkTheme.colors.text.primary }}>{pct}%</Text>
      </View>
      <View style={{ height: 6, backgroundColor: palette.neutral[800], borderRadius: 4, overflow: 'hidden', marginBottom: 12 }}>
        <View style={{ height: '100%', width: `${pct}%`, backgroundColor: barColor, borderRadius: 4 }} />
      </View>

      <Text style={{ fontSize: 14, fontWeight: '700', color: modeColor, marginBottom: 4 }}>{modeLabel}</Text>
      <Text style={{ fontSize: 12, color: darkTheme.colors.text.muted, marginBottom: 14 }}>
        {avgScore > 0.75
          ? 'Commitments are stretching current capacity. Protect recovery.'
          : avgScore < 0.35
            ? 'You have spare bandwidth to advance a priority goal.'
            : 'Your active commitments match your available capacity.'}
      </Text>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {[
          { label: 'Aligned', count: distribution.aligned, color: darkTheme.colors.status.success },
          { label: 'Strained', count: distribution.strained, color: darkTheme.colors.brand.lighter },
          { label: 'Conflicting', count: distribution.conflicting, color: darkTheme.colors.brand.primary },
          { label: 'Toxic', count: distribution.toxic, color: darkTheme.colors.status.error },
        ].map((item) => (
          <View key={item.label} style={{ flex: 1, minWidth: '45%', flexDirection: 'row', justifyContent: 'space-between', backgroundColor: palette.neutral[800], borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 }}>
            <Text style={{ fontSize: 12, color: darkTheme.colors.text.secondary }}>{item.label}</Text>
            <Text style={{ fontSize: 13, fontWeight: '700', color: item.count > 0 ? item.color : darkTheme.colors.text.muted }}>{item.count}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
