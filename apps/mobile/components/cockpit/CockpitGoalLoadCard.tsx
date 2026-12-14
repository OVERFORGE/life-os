import React from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { darkTheme } from '@life-os/design-system';

export interface CockpitGoalLoadCardProps {
  goalLoad: any;
  onPress: () => void;
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export function CockpitGoalLoadCard({ goalLoad, onPress }: CockpitGoalLoadCardProps) {
  const perGoal = Array.isArray(goalLoad?.perGoal) ? goalLoad.perGoal : [];

  if (perGoal.length === 0) {
    return (
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel="Goal Load"
        style={styles.card}
      >
        <View style={styles.headerRow}>
          <Text style={styles.headerLabel}>GOAL LOAD</Text>
          <Text style={styles.emptyLink}>Set a goal →</Text>
        </View>
        <Text style={styles.emptyText}>No active goals yet</Text>
      </TouchableOpacity>
    );
  }

  const avgPerGoalScore =
    perGoal.reduce((sum: number, g: any) => sum + (Number(g?.pressureScore) || 0), 0) /
    perGoal.length;
  const rawGlobalScore =
    typeof goalLoad?.global?.score === 'number' && goalLoad.global.score > 0
      ? goalLoad.global.score
      : avgPerGoalScore;
  const pct = Math.max(0, Math.min(100, Math.round(rawGlobalScore * 100)));

  let modeLabel = 'Balanced';
  let modeColor: string = darkTheme.colors.status.success;
  if (rawGlobalScore > 0.75) {
    modeLabel = 'Overloaded';
    modeColor = darkTheme.colors.status.error;
  } else if (rawGlobalScore > 0.5) {
    modeLabel = 'Heavy';
    modeColor = darkTheme.colors.brand.primary;
  } else if (rawGlobalScore < 0.35) {
    modeLabel = 'Light';
    modeColor = darkTheme.colors.brand.lighter;
  }

  const dist = goalLoad?.global?.distribution;
  const distSum =
    dist && typeof dist === 'object'
      ? (Number(dist.aligned) || 0) +
        (Number(dist.strained) || 0) +
        (Number(dist.conflicting) || 0) +
        (Number(dist.toxic) || 0)
      : 0;

  const counts =
    distSum > 0
      ? {
          aligned: Number(dist.aligned) || 0,
          strained: Number(dist.strained) || 0,
          conflicting: Number(dist.conflicting) || 0,
          overload: Number(dist.toxic) || 0,
        }
      : perGoal.reduce(
          (
            acc: { aligned: number; strained: number; conflicting: number; overload: number },
            g: any
          ) => {
            const score = Number(g?.pressureScore) || 0;
            const status = String(g?.pressureStatus || g?.status || '').toUpperCase();
            if (status === 'OVERLOADED' || status === 'TOXIC' || score >= 0.78) {
              acc.overload += 1;
            } else if (status === 'STRAINED' || status === 'CONFLICTING' || score >= 0.55) {
              acc.conflicting += 1;
            } else if (status === 'STRESSED' || score >= 0.35) {
              acc.strained += 1;
            } else {
              acc.aligned += 1;
            }
            return acc;
          },
          { aligned: 0, strained: 0, conflicting: 0, overload: 0 }
        );

  const buckets = [
    { label: 'Aligned', count: counts.aligned, color: darkTheme.colors.status.success },
    { label: 'Strained', count: counts.strained, color: darkTheme.colors.brand.lighter },
    { label: 'Conflict', count: counts.conflicting, color: darkTheme.colors.brand.primary },
    { label: 'Overload', count: counts.overload, color: darkTheme.colors.status.error },
  ];

  const activeSegments = buckets.filter((b) => b.count > 0);

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Goal Load"
      style={styles.card}
    >
      <View style={styles.headerRow}>
        <Text style={styles.headerLabel}>GOAL LOAD</Text>
        <View style={styles.statusRight}>
          <View style={[styles.statusDot, { backgroundColor: modeColor }]} />
          <Text style={[styles.statusText, { color: modeColor }]}>
            {pct}% · {modeLabel}
          </Text>
        </View>
      </View>

      {/* Proportional Capacity Spectrum Bar */}
      <View style={styles.spectrumTrack}>
        {activeSegments.length > 0 ? (
          activeSegments.map((seg) => (
            <View
              key={seg.label}
              style={[
                styles.spectrumSegment,
                { flex: seg.count, backgroundColor: seg.color },
              ]}
            />
          ))
        ) : (
          <View
            style={[
              styles.spectrumSegment,
              { flex: 1, backgroundColor: modeColor, opacity: 0.5 },
            ]}
          />
        )}
      </View>

      {/* Borderless Inline Dot Ledger */}
      <View style={styles.ledgerRow}>
        {buckets.map((bucket) => {
          const isZero = bucket.count === 0;
          return (
            <View
              key={bucket.label}
              style={[styles.ledgerItem, isZero && styles.ledgerItemMuted]}
            >
              <View style={styles.ledgerTop}>
                <View style={[styles.ledgerDot, { backgroundColor: bucket.color }]} />
                <Text
                  style={[
                    styles.ledgerCount,
                    { color: isZero ? darkTheme.colors.text.muted : darkTheme.colors.text.primary },
                  ]}
                >
                  {bucket.count}
                </Text>
              </View>
              <Text style={styles.ledgerLabel} numberOfLines={1}>
                {bucket.label}
              </Text>
            </View>
          );
        })}
      </View>

      <View style={styles.footerRow}>
        <Text style={styles.footerText}>
          {perGoal.length} active {perGoal.length === 1 ? 'goal' : 'goals'}
        </Text>
        <Text style={styles.footerLink}>Inspect →</Text>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 16,
    padding: 15,
    marginBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  headerLabel: {
    color: darkTheme.colors.text.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.3,
  },
  statusRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 12,
    fontFamily: MONO_FONT,
    fontWeight: '700',
  },
  spectrumTrack: {
    flexDirection: 'row',
    height: 7,
    backgroundColor: '#111113',
    borderRadius: 99,
    overflow: 'hidden',
    gap: 2,
    marginBottom: 14,
  },
  spectrumSegment: {
    height: '100%',
    borderRadius: 99,
  },
  ledgerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  ledgerItem: {
    alignItems: 'flex-start',
  },
  ledgerItemMuted: {
    opacity: 0.42,
  },
  ledgerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ledgerDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  ledgerCount: {
    fontSize: 15,
    fontFamily: MONO_FONT,
    fontWeight: '700',
  },
  ledgerLabel: {
    color: darkTheme.colors.text.muted,
    fontSize: 10.5,
    marginTop: 2,
    paddingLeft: 12,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(35, 36, 42, 0.75)',
  },
  footerText: {
    color: '#85827A',
    fontSize: 11.5,
  },
  footerLink: {
    color: darkTheme.colors.brand.primary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  emptyText: {
    color: darkTheme.colors.text.muted,
    fontSize: 13,
  },
  emptyLink: {
    color: darkTheme.colors.brand.primary,
    fontSize: 12,
    fontWeight: '600',
  },
});
