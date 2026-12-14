import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { darkTheme } from '@life-os/design-system';
import { ArrowLeft, ChevronRight, Flame, Target } from 'lucide-react-native';
import { fetchWithAuth } from '../../../utils/api';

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
  sageBg: 'rgba(107,142,123,0.14)',
  sand: '#F5E6C8',
};

function getScoreTone(score: number): string {
  if (score >= 70) return C.sage;
  if (score >= 40) return C.amber;
  return C.subtext;
}

function getAssessmentCopy(status: string): string {
  if (status === 'Elite' || status === 'Progressing') {
    return 'Consistent attendance and steady progressive overload across your lifts.';
  }
  if (status === 'Stable') {
    return 'Sessions are steady. Consider nudging load or reps slightly next week.';
  }
  return 'Session frequency or lift output dipped recently — prioritize recovery and nutrition.';
}

export default function GymProgressDashboard() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [selectedDayIdx, setSelectedDayIdx] = useState(0);

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await fetchWithAuth('/gym/progress');
      if (res.ok) {
        const json = await res.json();
        setData(json);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    queueMicrotask(() => {
      void loadData();
    });
  }, []);

  const splitDays: any[] = data?.activeRoutine?.splitDays || [];
  const activeDay = splitDays[selectedDayIdx] || splitDays[0] || null;

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(dashboard)/gym' as any))}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={styles.backBtn}
        >
          <ArrowLeft size={20} color={C.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Progression</Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={() => void loadData()} tintColor={C.amber} />
        }
      >
        {loading && !data ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={C.amber} />
          </View>
        ) : !data ? (
          <View style={styles.centerBox}>
            <Text style={styles.mutedText}>Could not load progression data.</Text>
          </View>
        ) : (
          <>
            {/* Calm Overview Card */}
            <View style={styles.card}>
              <View style={styles.summaryTop}>
                <View>
                  <Text style={styles.eyebrow}>CURRENT PHASE</Text>
                  <View style={styles.statusRow}>
                    <View
                      style={[
                        styles.statusDot,
                        {
                          backgroundColor:
                            data.status === 'Progressing' || data.status === 'Elite'
                              ? C.sage
                              : C.amber,
                        },
                      ]}
                    />
                    <Text style={styles.statusTitle}>{data.status || 'Steady'}</Text>
                  </View>
                </View>

                <View style={styles.scoreBadge}>
                  <Text style={styles.scoreNum}>{data.score ?? 0}</Text>
                </View>
              </View>

              <Text style={styles.assessmentText}>{getAssessmentCopy(data.status)}</Text>

              <View style={styles.hairline} />

              <View style={styles.statsStrip}>
                <View style={styles.statCell}>
                  <View style={styles.statLabelRow}>
                    <Flame size={13} color={C.amber} />
                    <Text style={styles.statLabel}>CONSISTENCY</Text>
                  </View>
                  <Text style={styles.statValue}>{data.consistencyScore ?? 0}%</Text>
                </View>

                <View style={styles.vertDivider} />

                <View style={styles.statCell}>
                  <View style={styles.statLabelRow}>
                    <Target size={13} color={C.sage} />
                    <Text style={styles.statLabel}>WEEKLY SESSIONS</Text>
                  </View>
                  <Text style={styles.statValue}>
                    {data.actualWeeklySessions ?? 0}{' '}
                    <Text style={styles.statTarget}>/ {data.expectedWeeklySessions ?? 0}</Text>
                  </Text>
                </View>
              </View>
            </View>

            {/* Split Day Selector + Flat Exercise Breakdown */}
            {splitDays.length > 0 ? (
              <>
                <Text style={styles.sectionEyebrow}>SPLIT BREAKDOWN</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ marginBottom: 12 }}
                >
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {splitDays.map((day, idx) => {
                      const active = idx === selectedDayIdx;
                      return (
                        <TouchableOpacity
                          key={day.dayName || idx}
                          onPress={() => setSelectedDayIdx(idx)}
                          style={[styles.dayPill, active && styles.dayPillActive]}
                        >
                          <Text style={[styles.dayPillText, active && styles.dayPillTextActive]}>
                            {day.dayName}
                          </Text>
                          <Text style={[styles.dayPillScore, active && { color: C.amber }]}>
                            {day.score ?? 0}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </ScrollView>

                {activeDay ? (
                  <View style={styles.groupedCard}>
                    {(activeDay.exercises || []).map((ex: any, eIdx: number) => {
                      const tone = getScoreTone(Number(ex.score || 0));
                      return (
                        <View
                          key={`${ex.equipmentName}-${eIdx}`}
                          style={[
                            styles.exRow,
                            eIdx < (activeDay.exercises?.length || 0) - 1 && styles.exRowBorder,
                          ]}
                        >
                          <TouchableOpacity
                            onPress={() =>
                              router.push(
                                `/(dashboard)/gym/exercise/${encodeURIComponent(ex.equipmentName)}/progress`
                              )
                            }
                            style={styles.exTopRow}
                          >
                            <Text style={styles.exName} numberOfLines={1}>
                              {ex.equipmentName}
                            </Text>
                            <View style={styles.exRight}>
                              <Text style={[styles.exScore, { color: tone }]}>{ex.score ?? 0}</Text>
                              <ChevronRight size={15} color={C.muted} />
                            </View>
                          </TouchableOpacity>

                          <View style={styles.barTrack}>
                            <View
                              style={[
                                styles.barFill,
                                {
                                  width: `${Math.max(4, Math.min(100, Number(ex.score || 0)))}%`,
                                  backgroundColor: tone,
                                },
                              ]}
                            />
                          </View>

                          {Array.isArray(ex.setScores) && ex.setScores.length > 0 ? (
                            <View style={styles.setChipsRow}>
                              {ex.setScores.map((setObj: any, sIdx: number) => (
                                <TouchableOpacity
                                  key={sIdx}
                                  onPress={() =>
                                    router.push(
                                      `/(dashboard)/gym/exercise/${encodeURIComponent(ex.equipmentName)}/set/${setObj.setIndex}/progress`
                                    )
                                  }
                                  style={styles.setChip}
                                >
                                  <Text style={styles.setChipLabel}>S{setObj.setIndex}</Text>
                                  <Text
                                    style={[
                                      styles.setChipScore,
                                      { color: getScoreTone(Number(setObj.score || 0)) },
                                    ]}
                                  >
                                    {setObj.score}
                                  </Text>
                                </TouchableOpacity>
                              ))}
                            </View>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                ) : null}
              </>
            ) : null}
          </>
        )}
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
  headerTitle: { color: C.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  scrollContent: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 100 },
  centerBox: { paddingTop: 64, alignItems: 'center' },
  mutedText: { color: C.muted, fontSize: 13.5 },
  card: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 16,
    marginBottom: 22,
  },
  summaryTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  eyebrow: {
    color: C.muted,
    fontSize: 10,
    fontFamily: MONO_FONT,
    letterSpacing: 1.2,
    marginBottom: 4,
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusTitle: { color: C.text, fontSize: 22, fontWeight: '700', letterSpacing: -0.4 },
  scoreBadge: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: C.amberBg,
    borderWidth: 1,
    borderColor: C.amberBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scoreNum: { color: C.amber, fontSize: 20, fontFamily: MONO_FONT, fontWeight: '700' },
  assessmentText: { color: C.subtext, fontSize: 13, lineHeight: 19 },
  hairline: { height: 1, backgroundColor: C.border, marginVertical: 14 },
  statsStrip: { flexDirection: 'row', alignItems: 'center' },
  statCell: { flex: 1 },
  statLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  statLabel: { color: C.muted, fontSize: 10, fontFamily: MONO_FONT, letterSpacing: 1 },
  statValue: { color: C.text, fontSize: 19, fontFamily: MONO_FONT, fontWeight: '700' },
  statTarget: { color: C.muted, fontSize: 13.5, fontWeight: '500' },
  vertDivider: { width: 1, height: 32, backgroundColor: C.border, marginHorizontal: 14 },
  sectionEyebrow: {
    color: C.muted,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    letterSpacing: 1.3,
    marginBottom: 8,
    marginLeft: 2,
  },
  dayPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
  },
  dayPillActive: { backgroundColor: C.amberBg, borderColor: C.amberBorder },
  dayPillText: { color: C.subtext, fontSize: 13, fontWeight: '600' },
  dayPillTextActive: { color: C.text, fontWeight: '700' },
  dayPillScore: { color: C.muted, fontSize: 11.5, fontFamily: MONO_FONT, fontWeight: '700' },
  groupedCard: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    overflow: 'hidden',
  },
  exRow: { padding: 14 },
  exRowBorder: { borderBottomWidth: 1, borderBottomColor: C.border },
  exTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  exName: { color: C.text, fontSize: 14.5, fontWeight: '600', flex: 1, marginRight: 8 },
  exRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  exScore: { fontSize: 14, fontFamily: MONO_FONT, fontWeight: '700' },
  barTrack: {
    height: 4,
    borderRadius: 99,
    backgroundColor: '#23242A',
    overflow: 'hidden',
    marginBottom: 10,
  },
  barFill: { height: '100%', borderRadius: 99 },
  setChipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  setChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
  },
  setChipLabel: { color: C.muted, fontSize: 11, fontFamily: MONO_FONT },
  setChipScore: { fontSize: 11.5, fontFamily: MONO_FONT, fontWeight: '700' },
});
