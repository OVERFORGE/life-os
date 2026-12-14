import React, { useMemo } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { TrendingUp } from 'lucide-react-native';
import { darkTheme } from '@life-os/design-system';

export interface ContinuousStreamCardProps {
  blocks: any[];
  loading?: boolean;
  now: Date;
  onPress: () => void;
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

function formatStreamTime(totalMinutes: number): string {
  const norm = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

function formatHHMM(totalMinutes: number): string {
  const norm = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function ContinuousStreamCard({
  blocks,
  loading = false,
  now,
  onPress,
}: ContinuousStreamCardProps) {
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const liveClock = formatHHMM(nowMinutes);

  const streamData = useMemo(() => {
    const sorted = [...(blocks || [])]
      .filter((b) => b && b.status !== 'CANCELLED')
      .sort((a, b) => (a.planned?.startMinute ?? 0) - (b.planned?.startMinute ?? 0));

    if (sorted.length === 0) {
      return {
        items: [],
        needlePct: null as number | null,
        statusText: '',
        axisStart: '',
        axisMid: '',
        axisEnd: '',
      };
    }

    let anchorIdx = sorted.findIndex((b) => {
      const s = b.planned?.startMinute ?? 0;
      const e = b.planned?.endMinute ?? s + (b.planned?.durationMinutes ?? 60);
      return nowMinutes >= s && nowMinutes < e;
    });
    if (anchorIdx === -1) {
      anchorIdx = sorted.findIndex((b) => (b.planned?.startMinute ?? 0) > nowMinutes);
    }
    if (anchorIdx === -1) {
      anchorIdx = sorted.length - 1;
    }

    const windowSize = Math.min(3, sorted.length);
    const startIdx = Math.max(0, Math.min(anchorIdx - 1, sorted.length - windowSize));
    const visible = sorted.slice(startIdx, startIdx + windowSize).map((b, idx) => {
      const startMin = b.planned?.startMinute ?? 0;
      const endMin = b.planned?.endMinute ?? startMin + (b.planned?.durationMinutes ?? 60);
      const isActive = nowMinutes >= startMin && nowMinutes < endMin;
      const isPast = nowMinutes >= endMin;
      return {
        id: String(b.blockId || b.occurrenceId || b._id || `${startIdx + idx}_${startMin}`),
        title: String(b.title || 'Focus Block'),
        startMin,
        endMin,
        timeRange: `${formatHHMM(startMin)}–${formatHHMM(endMin)}`,
        active: isActive,
        past: isPast,
      };
    });

    const N = visible.length;
    const windowStartMin = visible[0].startMin;
    const windowEndMin = visible[N - 1].endMin;
    const activeVisibleIdx = visible.findIndex((it) => it.active);

    let needlePct: number | null = null;
    let statusText = '';

    if (nowMinutes < windowStartMin) {
      needlePct = null;
      statusText = `Starts ${formatStreamTime(windowStartMin)}`;
    } else if (nowMinutes > windowEndMin) {
      needlePct = null;
      statusText = 'Done for today';
    } else if (activeVisibleIdx !== -1) {
      const act = visible[activeVisibleIdx];
      const span = Math.max(1, act.endMin - act.startMin);
      const progress = Math.max(0, Math.min(1, (nowMinutes - act.startMin) / span));
      needlePct = (activeVisibleIdx / N) * 100 + progress * (100 / N);
      statusText = `${startIdx + activeVisibleIdx + 1} of ${sorted.length}`;
    } else {
      const nextVisibleIdx = visible.findIndex((it) => it.startMin > nowMinutes);
      if (nextVisibleIdx !== -1) {
        const prevEnd = nextVisibleIdx > 0 ? visible[nextVisibleIdx - 1].endMin : windowStartMin;
        const nextStart = visible[nextVisibleIdx].startMin;
        const gapSpan = Math.max(1, nextStart - prevEnd);
        const gapFrac = Math.max(0, Math.min(1, (nowMinutes - prevEnd) / gapSpan));
        // Place needle cleanly at boundary approaching the next block
        needlePct = Math.max(
          2,
          Math.min(98, (nextVisibleIdx / N) * 100 - (1 - gapFrac) * 4)
        );
        statusText = `Next ${formatStreamTime(nextStart)}`;
      } else {
        needlePct = 98;
      }
    }

    const axisStart = formatStreamTime(windowStartMin);
    const axisEnd = formatStreamTime(windowEndMin);
    const axisMid = N === 3 ? formatStreamTime(visible[1].startMin) : '';

    return {
      items: visible,
      needlePct,
      statusText,
      axisStart,
      axisMid,
      axisEnd,
    };
  }, [blocks, nowMinutes]);

  return (
    <TouchableOpacity
      activeOpacity={0.88}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Continuous Stream"
      style={styles.card}
    >
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <TrendingUp size={13} color={darkTheme.colors.brand.primary} />
          <Text style={styles.headerLabel}>CONTINUOUS STREAM</Text>
        </View>
        <View style={styles.headerRight}>
          <View style={styles.liveDot} />
          <Text style={styles.clockText}>{liveClock}</Text>
          {streamData.statusText ? (
            <Text style={styles.statusSubText} numberOfLines={1}>
              · {streamData.statusText}
            </Text>
          ) : null}
        </View>
      </View>

      {streamData.items.length > 0 && (
        <View style={styles.axisRow}>
          <Text style={styles.axisLabel}>{streamData.axisStart}</Text>
          {streamData.axisMid ? (
            <Text style={styles.axisLabel}>{streamData.axisMid}</Text>
          ) : null}
          <Text style={styles.axisLabel}>{streamData.axisEnd}</Text>
        </View>
      )}

      <View style={styles.trackContainer}>
        {streamData.needlePct !== null && (
          <View
            pointerEvents="none"
            style={[
              styles.needleLineWrap,
              { left: `${Math.max(2, Math.min(98, streamData.needlePct))}%` },
            ]}
          >
            <View style={styles.needleBeacon} />
            <View style={styles.needleBeam} />
          </View>
        )}

        {loading && streamData.items.length === 0 ? (
          <View style={styles.row}>
            <View style={[styles.tile, styles.skeletonTile]} />
            <View style={[styles.tile, styles.skeletonTile]} />
            <View style={[styles.tile, styles.skeletonTile]} />
          </View>
        ) : streamData.items.length === 0 ? (
          <View style={styles.emptyTile}>
            <Text style={styles.emptyText}>No blocks scheduled today</Text>
            <Text style={styles.emptyLink}>Open Day →</Text>
          </View>
        ) : (
          <View style={styles.row}>
            {streamData.items.map((item) => (
              <View
                key={item.id}
                style={[
                  styles.tile,
                  item.active
                    ? styles.tileActive
                    : item.past
                      ? styles.tilePast
                      : styles.tileUpcoming,
                ]}
              >
                <View style={styles.tileTopRow}>
                  <Text
                    style={[
                      styles.tileTitle,
                      item.past && styles.tileTitlePast,
                    ]}
                    numberOfLines={1}
                  >
                    {item.title}
                  </Text>
                  {item.active ? (
                    <View style={styles.activeBadge}>
                      <Text style={styles.activeBadgeText}>NOW</Text>
                    </View>
                  ) : null}
                </View>
                <View style={styles.tileBottomRow}>
                  <Text
                    style={[
                      styles.timeText,
                      item.active && styles.timeTextActive,
                      item.past && styles.timeTextPast,
                    ]}
                    numberOfLines={1}
                  >
                    {item.timeRange}
                  </Text>
                  {item.past ? <Text style={styles.doneLabel}>DONE</Text> : null}
                </View>
              </View>
            ))}
          </View>
        )}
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
    padding: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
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
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: darkTheme.colors.brand.primary,
  },
  clockText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    fontWeight: '700',
  },
  statusSubText: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
  },
  axisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
    marginBottom: 5,
  },
  axisLabel: {
    color: '#85827A',
    fontSize: 9.5,
    fontFamily: MONO_FONT,
  },
  trackContainer: {
    position: 'relative',
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 12,
    padding: 6,
    overflow: 'hidden',
  },
  needleLineWrap: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    marginLeft: -4,
    alignItems: 'center',
    zIndex: 10,
  },
  needleBeacon: {
    width: 8,
    height: 5,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 4,
    backgroundColor: darkTheme.colors.brand.lighter,
  },
  needleBeam: {
    flex: 1,
    width: 2,
    backgroundColor: darkTheme.colors.brand.primary,
    shadowColor: darkTheme.colors.brand.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 5,
  },
  row: {
    flexDirection: 'row',
    gap: 6,
  },
  tile: {
    flex: 1,
    minHeight: 56,
    borderRadius: 9,
    paddingHorizontal: 9,
    paddingVertical: 8,
    justifyContent: 'space-between',
    borderWidth: 1,
  },
  tileActive: {
    backgroundColor: '#241A10',
    borderColor: 'rgba(217, 139, 43, 0.55)',
  },
  tilePast: {
    backgroundColor: '#18181B',
    borderColor: 'rgba(35, 36, 42, 0.65)',
    opacity: 0.62,
  },
  tileUpcoming: {
    backgroundColor: '#1E1F24',
    borderColor: '#23242A',
  },
  skeletonTile: {
    backgroundColor: '#18181B',
    borderColor: '#23242A',
  },
  tileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  tileTitle: {
    flex: 1,
    color: '#F7F5F0',
    fontSize: 11.5,
    fontWeight: '600',
  },
  tileTitlePast: {
    color: '#A09D95',
  },
  activeBadge: {
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  activeBadgeText: {
    color: '#111113',
    fontSize: 8.5,
    fontFamily: MONO_FONT,
    fontWeight: '800',
  },
  tileBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    marginTop: 4,
  },
  timeText: {
    color: '#85827A',
    fontSize: 9.5,
    fontFamily: MONO_FONT,
  },
  timeTextActive: {
    color: darkTheme.colors.brand.primary,
    fontWeight: '600',
  },
  timeTextPast: {
    color: '#6B6860',
  },
  doneLabel: {
    color: '#6B6860',
    fontSize: 8.5,
    fontFamily: MONO_FONT,
    letterSpacing: 0.5,
  },
  emptyTile: {
    backgroundColor: '#18181B',
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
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
