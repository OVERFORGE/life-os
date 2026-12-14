import React, { useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import { TrendingUp } from 'lucide-react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { apiClient } from '../../utils/apiClient';
import { QUERY_KEYS, STALE_TIMES } from '../../utils/queryClient';
import { getDeviceTimezone } from '../../utils/timezone';
import { useFocusQuery } from '../../utils/useFocusQuery';

type EnergyRange = '1d' | '2d' | '7d' | '14d';

interface EnergyPoint {
  label: string;
  minuteOfDay: number;
  energyPct: number;
  strainPct?: number | null;
  sampleCount?: number;
  xRatio?: number;
}

interface EnergyHistoryResponse {
  range?: EnergyRange;
  points?: EnergyPoint[];
  peakPoint?: EnergyPoint | null;
  window?: {
    startMinuteOfDay?: number;
    endMinuteOfDay?: number;
    startLabel?: string;
    midLabel?: string;
    endLabel?: string;
  } | null;
  summary?: {
    currentEnergyPct?: number | null;
    clarityPct?: number | null;
  };
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const RANGES: Array<{ id: EnergyRange; label: string }> = [
  { id: '1d', label: '1D' },
  { id: '2d', label: '2D' },
  { id: '7d', label: '7D' },
  { id: '14d', label: '14D' },
];

function buildSmoothPath(coords: Array<{ x: number; y: number }>): string {
  if (coords.length === 0) return '';
  if (coords.length === 1) return `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
  let d = `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = Math.max(6, Math.min(92, p1.y + (p2.y - p0.y) / 6));
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = Math.max(6, Math.min(92, p2.y - (p3.y - p1.y) / 6));
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

export function CockpitEnergyCard() {
  const [range, setRange] = useState<EnergyRange>('1d');
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const query = useFocusQuery<EnergyHistoryResponse>({
    queryKey: QUERY_KEYS.health(`energy-history:${range}`),
    queryFn: () => {
      const tz = getDeviceTimezone();
      return apiClient.get<EnergyHistoryResponse>(
        `/telemetry/energy-history?range=${range}&timezone=${encodeURIComponent(tz)}`
      );
    },
    staleTime: STALE_TIMES.health,
  });

  const points = useMemo(
    () => (Array.isArray(query.data?.points) ? query.data!.points! : []),
    [query.data]
  );

  const windowMeta = query.data?.window ?? null;
  const hasWindowSpan = Boolean(
    windowMeta &&
      typeof windowMeta.endMinuteOfDay === 'number' &&
      typeof windowMeta.startMinuteOfDay === 'number' &&
      windowMeta.endMinuteOfDay > windowMeta.startMinuteOfDay + 5
  );

  const coords = useMemo(() => {
    if (points.length === 0) return [];
    if (points.length === 1) {
      const y = 90 - (Math.max(0, Math.min(100, points[0].energyPct)) / 100) * 76;
      const x =
        hasWindowSpan && typeof points[0].xRatio === 'number'
          ? 12 + Math.max(0, Math.min(1, points[0].xRatio)) * 296
          : 160;
      return [{ x, y, point: points[0] }];
    }
    return points.map((pt, idx) => {
      const ratio =
        typeof pt.xRatio === 'number'
          ? Math.max(0, Math.min(1, pt.xRatio))
          : idx / (points.length - 1);
      const x = 12 + ratio * 296;
      const y = 90 - (Math.max(0, Math.min(100, pt.energyPct)) / 100) * 76;
      return { x, y, point: pt };
    });
  }, [points, hasWindowSpan]);

  const linePath = useMemo(() => buildSmoothPath(coords), [coords]);
  const areaPath = useMemo(() => {
    if (coords.length < 2) return '';
    const first = coords[0];
    const last = coords[coords.length - 1];
    return `${linePath} L ${last.x.toFixed(2)} 98 L ${first.x.toFixed(2)} 98 Z`;
  }, [coords, linePath]);

  const peakIdx = useMemo(() => {
    if (coords.length === 0) return -1;
    let best = 0;
    for (let i = 1; i < coords.length; i++) {
      if (coords[i].point.energyPct > coords[best].point.energyPct) best = i;
    }
    return best;
  }, [coords]);

  const activeIdx =
    selectedIdx !== null && coords[selectedIdx] ? selectedIdx : peakIdx;
  const activeCoord = activeIdx >= 0 && coords[activeIdx] ? coords[activeIdx] : null;

  const currentEnergyPct = query.data?.summary?.currentEnergyPct ?? null;
  const clarityPct = query.data?.summary?.clarityPct ?? null;
  const readoutText =
    currentEnergyPct !== null
      ? `${currentEnergyPct}% Energy`
      : clarityPct !== null
        ? `${clarityPct}% Clarity`
        : '—';

  const isMultiDay = range !== '1d';
  const peakPoint = query.data?.peakPoint ?? null;

  let footerText = 'Log a check-in to build your curve';
  if (activeCoord && selectedIdx !== null) {
    const pt = activeCoord.point;
    const parts = [`${pt.energyPct}%${isMultiDay ? ' avg' : ''}`, pt.label];
    if (typeof pt.strainPct === 'number') parts.push(`Stress ${pt.strainPct}%`);
    if (isMultiDay && (pt.sampleCount ?? 0) > 1) parts.push(`${pt.sampleCount} logs`);
    footerText = parts.join(' · ');
  } else if (peakPoint && windowMeta?.startLabel && windowMeta?.endLabel) {
    footerText = `Peak ${peakPoint.energyPct}% around ${peakPoint.label} · ${windowMeta.startLabel}–${windowMeta.endLabel}`;
  } else if (peakPoint) {
    footerText = `Peak ${peakPoint.energyPct}% around ${peakPoint.label}`;
  } else if (points.length > 0) {
    const latest = points[points.length - 1];
    footerText = `Latest reading at ${latest.label} (${latest.energyPct}%)`;
  }

  return (
    <View style={styles.card}>
      {/* Header: Title + 1D/2D/7D/14D Segmented Toggle + Readout */}
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <TrendingUp size={13} color={darkTheme.colors.brand.primary} />
          <Text style={styles.headerLabel}>ENERGY & DAILY RHYTHM</Text>
        </View>

        <Text style={styles.readoutText}>{readoutText}</Text>
      </View>

      <View style={styles.controlsRow}>
        <View style={styles.rangeTrack}>
          {RANGES.map((r) => {
            const active = range === r.id;
            return (
              <TouchableOpacity
                key={r.id}
                onPress={() => {
                  setSelectedIdx(null);
                  setRange(r.id);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Show ${r.label} energy rhythm`}
                accessibilityState={{ selected: active }}
                style={[styles.rangeBtn, active && styles.rangeBtnActive]}
              >
                <Text style={[styles.rangeBtnText, active && styles.rangeBtnTextActive]}>
                  {r.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {activeCoord ? (
          <View style={styles.peakPill}>
            <Text style={styles.peakPillText} numberOfLines={1}>
              {selectedIdx !== null ? 'Point' : 'Peak'} {activeCoord.point.energyPct}% ·{' '}
              {activeCoord.point.label}
            </Text>
          </View>
        ) : null}
      </View>

      {coords.length === 0 ? (
        <View style={styles.emptyChart}>
          <View style={styles.emptyBaseline} />
          <Text style={styles.emptyHint}>
            {query.isLoading ? 'Loading energy rhythm...' : 'No energy readings in this window yet'}
          </Text>
        </View>
      ) : (
        <View style={styles.chartArea}>
          <View style={styles.chartRow}>
            <View style={styles.yAxis}>
              <Text style={styles.yTick}>100%</Text>
              <Text style={styles.yTick}>50%</Text>
              <Text style={styles.yTick}>0%</Text>
            </View>

            <View style={styles.svgWrap}>
              <Svg width="100%" height={102} viewBox="0 0 320 102" preserveAspectRatio="none">
                <Defs>
                  <LinearGradient id="cockpitEnergyFill" x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0%" stopColor={darkTheme.colors.brand.primary} stopOpacity={0.28} />
                    <Stop offset="100%" stopColor={darkTheme.colors.brand.primary} stopOpacity={0} />
                  </LinearGradient>
                </Defs>

                {/* Horizontal guide lines */}
                <Line x1="8" y1="14" x2="312" y2="14" stroke="#23242A" strokeDasharray="3 3" strokeWidth="0.9" />
                <Line x1="8" y1="52" x2="312" y2="52" stroke="#23242A" strokeDasharray="3 3" strokeWidth="0.9" />
                <Line x1="8" y1="90" x2="312" y2="90" stroke="#23242A" strokeWidth="0.9" />

                {areaPath ? <Path d={areaPath} fill="url(#cockpitEnergyFill)" /> : null}
                {coords.length >= 2 ? (
                  <Path
                    d={linePath}
                    fill="none"
                    stroke={darkTheme.colors.brand.primary}
                    strokeWidth={2.2}
                    strokeLinecap="round"
                  />
                ) : null}

                {activeCoord ? (
                  <Line
                    x1={activeCoord.x}
                    y1="10"
                    x2={activeCoord.x}
                    y2="92"
                    stroke="#32343D"
                    strokeDasharray="2 2"
                    strokeWidth="1"
                  />
                ) : null}

                {coords.map((c, idx) => {
                  const isPeak = idx === peakIdx;
                  const isSelected = idx === selectedIdx;
                  const emphasized = isSelected || isPeak;
                  return (
                    <Circle
                      key={`${c.point.minuteOfDay}_${idx}`}
                      cx={c.x}
                      cy={c.y}
                      r={isSelected ? 4.8 : isPeak ? 4.2 : 2.9}
                      fill={emphasized ? darkTheme.colors.brand.lighter : darkTheme.colors.brand.primary}
                      stroke={emphasized ? darkTheme.colors.brand.primary : darkTheme.colors.background.card}
                      strokeWidth={emphasized ? 1.8 : 1}
                      onPress={() => setSelectedIdx(idx === selectedIdx ? null : idx)}
                    />
                  );
                })}
              </Svg>
            </View>
          </View>

          {/* Time-of-Day X-Axis Labels */}
          <View style={[styles.xAxis, !hasWindowSpan && styles.xAxisCentered]}>
            {hasWindowSpan && windowMeta ? (
              <>
                <Text style={styles.xTick}>{windowMeta.startLabel}</Text>
                {windowMeta.midLabel ? <Text style={styles.xTick}>{windowMeta.midLabel}</Text> : null}
                <Text style={styles.xTick}>{windowMeta.endLabel}</Text>
              </>
            ) : (
              <Text style={styles.xTick}>{points[0]?.label || 'Now'}</Text>
            )}
          </View>
        </View>
      )}

      <Text style={styles.footerText} numberOfLines={1}>
        {footerText}
      </Text>
    </View>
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
    gap: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerLabel: {
    color: darkTheme.colors.text.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.3,
  },
  readoutText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 12,
    fontFamily: MONO_FONT,
    fontWeight: '700',
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 10,
    marginBottom: 8,
  },
  rangeTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 9,
    padding: 2,
    gap: 2,
  },
  rangeBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
  },
  rangeBtnActive: {
    backgroundColor: '#1E1F24',
  },
  rangeBtnText: {
    color: '#85827A',
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    fontWeight: '600',
  },
  rangeBtnTextActive: {
    color: '#ffb86c',
    fontWeight: '700',
  },
  peakPill: {
    backgroundColor: '#1E1F24',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 4,
    maxWidth: '52%',
  },
  peakPillText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 10,
    fontFamily: MONO_FONT,
  },
  chartArea: {
    marginTop: 2,
  },
  chartRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    height: 102,
  },
  yAxis: {
    width: 30,
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  yTick: {
    color: 'rgba(133, 130, 122, 0.72)',
    fontSize: 8.5,
    fontFamily: MONO_FONT,
  },
  svgWrap: {
    flex: 1,
    height: 102,
  },
  xAxis: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingLeft: 34,
    paddingRight: 4,
    marginTop: 2,
  },
  xAxisCentered: {
    justifyContent: 'center',
  },
  xTick: {
    color: 'rgba(133, 130, 122, 0.8)',
    fontSize: 9.5,
    fontFamily: MONO_FONT,
  },
  emptyChart: {
    height: 82,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyBaseline: {
    position: 'absolute',
    left: 6,
    right: 6,
    height: 1,
    borderBottomWidth: 1,
    borderStyle: 'dashed',
    borderColor: palette.neutral[600],
  },
  emptyHint: {
    backgroundColor: darkTheme.colors.background.card,
    paddingHorizontal: 10,
    color: darkTheme.colors.text.muted,
    fontSize: 12,
  },
  footerText: {
    color: darkTheme.colors.text.secondary,
    fontSize: 12.5,
    marginTop: 8,
  },
});
