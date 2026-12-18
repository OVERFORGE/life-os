import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { darkTheme, palette } from '@life-os/design-system';
import {
  ArrowLeft,
  Calendar,
  ChevronRight,
  Clock,
  Dumbbell,
  Flame,
  Play,
  Plus,
  Trash2,
} from 'lucide-react-native';
import { fetchWithAuth } from '../../../utils/api';
import { useFocusCallback } from '../../../utils/useFocusQuery';
import {
  flushOfflineWorkoutQueue,
  getOfflineWorkoutQueue,
  loadCachedGymRoutines,
  saveCachedGymRoutines,
} from '../../../services/offlineWorkoutQueue';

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
  error: '#E05A5A',
};

function getWeekRange(date: Date) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(d.setDate(diff));
  monday.setHours(0, 0, 0, 0);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  sunday.setHours(23, 59, 59, 999);
  return { monday, sunday };
}

function formatDuration(sec: number) {
  const m = Math.floor((sec || 0) / 60);
  return `${m}m`;
}

function groupSessionsByWeek(sessions: any[]) {
  const weeks: Record<string, { monday: Date; sessions: any[] }> = {};
  sessions.forEach((s) => {
    const date = new Date(s.date || s.createdAt);
    const { monday } = getWeekRange(date);
    const key = monday.toISOString();
    if (!weeks[key]) weeks[key] = { monday, sessions: [] };
    weeks[key].sessions.push(s);
  });
  return Object.values(weeks).sort((a, b) => b.monday.getTime() - a.monday.getTime());
}

function isCurrentWeek(monday: Date) {
  const { monday: curMon } = getWeekRange(new Date());
  return monday.toDateString() === curMon.toDateString();
}

export default function GymHub({ embedded = false }: { embedded?: boolean } = {}) {
  const router = useRouter();
  const [gyms, setGyms] = useState<any[]>([]);
  const [routines, setRoutines] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRoutineId, setSelectedRoutineId] = useState<string | null>(null);
  const [pendingQueueCount, setPendingQueueCount] = useState(0);

  const loadGymData = useCallback(async () => {
    setLoading(true);
    try {
      await flushOfflineWorkoutQueue().catch(() => {});
      const q = await getOfflineWorkoutQueue();
      setPendingQueueCount(q.length);

      const [invRes, routRes, sessRes] = await Promise.all([
        fetchWithAuth('/gym/inventory'),
        fetchWithAuth('/gym/routines'),
        fetchWithAuth('/gym/session'),
      ]);
      if (invRes.ok) {
        const invData = await invRes.json();
        setGyms(invData.userGyms || []);
      }
      if (routRes.ok) {
        const routData = await routRes.json();
        setRoutines(Array.isArray(routData) ? routData : []);
        if (Array.isArray(routData)) void saveCachedGymRoutines(routData);
      }
      if (sessRes.ok) {
        const sessData = await sessRes.json();
        setSessions(Array.isArray(sessData) ? sessData : []);
      }
    } catch {
      const cachedRoutines = await loadCachedGymRoutines();
      if (cachedRoutines.length > 0) setRoutines(cachedRoutines);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusCallback(
    useCallback(() => {
      void loadGymData();
    }, [loadGymData])
  );

  useEffect(() => {
    if (routines.length > 0 && (!selectedRoutineId || !routines.some((r) => r._id === selectedRoutineId))) {
      const targetId = routines[0]._id;
      const id = setTimeout(() => setSelectedRoutineId(targetId), 0);
      return () => clearTimeout(id);
    }
  }, [routines, selectedRoutineId]);

  const deleteRoutine = (id: string) => {
    Alert.alert('Delete Routine', 'Remove this routine?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            const res = await fetchWithAuth(`/gym/routines/${id}`, { method: 'DELETE' });
            if (res.ok) void loadGymData();
            else Alert.alert('Error', 'Failed to delete routine.');
          } catch {
            Alert.alert('Error', 'Network failed.');
          }
        },
      },
    ]);
  };

  const deleteGym = (id: string) => {
    Alert.alert('Delete Gym', 'Remove this gym environment?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            const res = await fetchWithAuth(`/gym/inventory/${id}`, { method: 'DELETE' });
            if (res.ok) void loadGymData();
            else Alert.alert('Error', 'Failed to delete gym.');
          } catch {
            Alert.alert('Error', 'Network failed.');
          }
        },
      },
    ]);
  };

  const deleteSession = (id: string) => {
    Alert.alert('Delete Session', 'Remove this logged workout?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            const res = await fetchWithAuth(`/gym/session/${id}`, { method: 'DELETE' });
            if (res.ok) void loadGymData();
            else Alert.alert('Error', 'Failed to delete session.');
          } catch {
            Alert.alert('Error', 'Network failed.');
          }
        },
      },
    ]);
  };

  const weeklyGroups = groupSessionsByWeek(sessions);
  const currentWeekSessions = weeklyGroups.find((w) => isCurrentWeek(w.monday))?.sessions || [];
  const activeRoutine = routines.find((r) => r._id === selectedRoutineId) || routines[0] || null;

  const body = (
    <ScrollView
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: embedded ? 4 : 10, paddingBottom: 120 }}
      showsVerticalScrollIndicator={false}
    >
      {!embedded ? (
        <View style={styles.standaloneHeader}>
          <TouchableOpacity
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/explore' as any))}
            style={styles.backBtn}
          >
            <ArrowLeft color={C.text} size={20} />
          </TouchableOpacity>
          <Text style={styles.standaloneTitle}>Gym</Text>
        </View>
      ) : null}

      {/* Top Quick Utility Strip */}
      <View style={styles.utilityRow}>
        <Text style={styles.weekSummaryText}>
          {currentWeekSessions.length} {currentWeekSessions.length === 1 ? 'session' : 'sessions'} this week
        </Text>
        <View style={styles.utilityActions}>
          <TouchableOpacity
            onPress={() => router.push('/(dashboard)/gym/progress')}
            style={styles.utilityPillAmber}
          >
            <Flame size={12} color={C.amber} />
            <Text style={styles.utilityPillAmberText}>Progress</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => router.push('/(dashboard)/gym/log-past')}
            style={styles.utilityPill}
          >
            <Calendar size={12} color={C.subtext} />
            <Text style={styles.utilityPillText}>Log Past</Text>
          </TouchableOpacity>
        </View>
      </View>

      {pendingQueueCount > 0 ? (
        <TouchableOpacity onPress={() => void loadGymData()} style={styles.offlineBanner}>
          <Text style={styles.offlineBannerText}>
            {pendingQueueCount} workout(s) queued offline — tap to sync
          </Text>
        </TouchableOpacity>
      ) : null}

      {/* Start a Session */}
      <Text style={styles.sectionEyebrow}>START A SESSION</Text>
      {loading && routines.length === 0 ? (
        <View style={styles.loadingCard}>
          <ActivityIndicator color={C.amber} />
        </View>
      ) : routines.length === 0 ? (
        <View style={styles.emptyCard}>
          <Dumbbell size={22} color={C.muted} />
          <Text style={styles.emptyTitle}>No routines yet</Text>
          <Text style={styles.emptySub}>Create a routine below to start tracking workouts.</Text>
        </View>
      ) : (
        <View style={styles.card}>
          {routines.length > 1 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ marginBottom: 12 }}
            >
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {routines.map((r) => {
                  const active = activeRoutine?._id === r._id;
                  return (
                    <TouchableOpacity
                      key={r._id}
                      onPress={() => setSelectedRoutineId(r._id)}
                      style={[styles.routineChip, active && styles.routineChipActive]}
                    >
                      <Text style={[styles.routineChipText, active && styles.routineChipTextActive]}>
                        {r.routineName}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          ) : (
            <Text style={styles.singleRoutineName}>{activeRoutine?.routineName}</Text>
          )}

          {(activeRoutine?.splitDays || []).map((day: any, idx: number) => (
            <TouchableOpacity
              key={`${activeRoutine._id}-${idx}`}
              activeOpacity={0.8}
              onPress={() =>
                router.push({
                  pathname: '/(dashboard)/gym/live-session',
                  params: { routineId: activeRoutine._id, dayName: day.dayName },
                })
              }
              style={[
                styles.splitRow,
                idx < (activeRoutine?.splitDays?.length || 0) - 1 && styles.rowBorder,
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.splitTitle}>{day.dayName}</Text>
                <Text style={styles.splitMeta}>
                  {day.exercises?.length || 0} exercises
                </Text>
              </View>
              <View style={styles.startPill}>
                <Play size={11} color={palette.neutral[950]} fill={palette.neutral[950]} />
                <Text style={styles.startPillText}>Start</Text>
              </View>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* This Week */}
      <View style={styles.sectionHeaderRow}>
        <Text style={styles.sectionEyebrow}>THIS WEEK</Text>
        <TouchableOpacity onPress={() => router.push('/(dashboard)/gym/history')}>
          <Text style={styles.linkText}>Full history →</Text>
        </TouchableOpacity>
      </View>

      {currentWeekSessions.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.mutedRowText}>No sessions logged this week yet.</Text>
        </View>
      ) : (
        <View style={styles.groupedCard}>
          {currentWeekSessions.map((s, idx) => (
            <View
              key={s._id}
              style={[styles.listRow, idx < currentWeekSessions.length - 1 && styles.rowBorder]}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{s.splitDayName || 'Workout'}</Text>
                <View style={styles.sessionMetaRow}>
                  <Text style={styles.rowSub}>
                    {new Date(s.date || s.createdAt).toLocaleDateString('en-US', {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                    })}
                  </Text>
                  <Clock size={11} color={C.muted} />
                  <Text style={styles.rowSub}>{formatDuration(s.durationSeconds)}</Text>
                  <Text style={styles.rowSub}>· {s.exercises?.length || 0} ex</Text>
                </View>
              </View>
              <TouchableOpacity onPress={() => deleteSession(s._id)} style={styles.trashBtn}>
                <Trash2 size={14} color={C.error} />
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}

      {/* Routines */}
      <View style={[styles.sectionHeaderRow, { marginTop: 20 }]}>
        <Text style={styles.sectionEyebrow}>ROUTINES</Text>
        <TouchableOpacity
          onPress={() => router.push('/(dashboard)/gym/create-routine')}
          style={styles.inlineAdd}
        >
          <Plus size={13} color={C.amber} />
          <Text style={styles.linkTextAmber}>Add Routine</Text>
        </TouchableOpacity>
      </View>

      {routines.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.mutedRowText}>No custom routines created.</Text>
        </View>
      ) : (
        <View style={styles.groupedCard}>
          {routines.map((r, idx) => (
            <TouchableOpacity
              key={r._id}
              onPress={() =>
                router.push({ pathname: '/(dashboard)/gym/create-routine', params: { id: r._id } })
              }
              style={[styles.listRow, idx < routines.length - 1 && styles.rowBorder]}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{r.routineName}</Text>
                <Text style={styles.rowSub}>{r.splitDays?.length || 0} split days</Text>
              </View>
              <TouchableOpacity
                onPress={() => deleteRoutine(r._id)}
                style={[styles.trashBtn, { marginRight: 8 }]}
              >
                <Trash2 size={14} color={C.error} />
              </TouchableOpacity>
              <ChevronRight size={16} color={C.muted} />
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* Gym Environments */}
      <View style={[styles.sectionHeaderRow, { marginTop: 20 }]}>
        <Text style={styles.sectionEyebrow}>GYM ENVIRONMENTS</Text>
        <TouchableOpacity
          onPress={() => router.push('/(dashboard)/gym/create-gym')}
          style={styles.inlineAdd}
        >
          <Plus size={13} color={C.amber} />
          <Text style={styles.linkTextAmber}>Add Gym</Text>
        </TouchableOpacity>
      </View>

      {gyms.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.mutedRowText}>Add your gym equipment to customize routines.</Text>
        </View>
      ) : (
        <View style={styles.groupedCard}>
          {gyms.map((g, idx) => (
            <TouchableOpacity
              key={g._id}
              onPress={() =>
                router.push({ pathname: '/(dashboard)/gym/create-gym', params: { id: g._id } })
              }
              style={[styles.listRow, idx < gyms.length - 1 && styles.rowBorder]}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{g.name}</Text>
                <Text style={styles.rowSub}>
                  {g.selectedPreSeeded?.length || 0} equipments available
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => deleteGym(g._id)}
                style={[styles.trashBtn, { marginRight: 8 }]}
              >
                <Trash2 size={14} color={C.error} />
              </TouchableOpacity>
              <ChevronRight size={16} color={C.muted} />
            </TouchableOpacity>
          ))}
        </View>
      )}
    </ScrollView>
  );

  if (embedded) return body;
  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      {body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  standaloneHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  standaloneTitle: { color: C.text, fontSize: 20, fontWeight: '700', letterSpacing: -0.3 },
  utilityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  weekSummaryText: { color: C.subtext, fontSize: 12.5, fontFamily: MONO_FONT },
  utilityActions: { flexDirection: 'row', gap: 8 },
  utilityPillAmber: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: C.amberBg,
    borderWidth: 1,
    borderColor: C.amberBorder,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  utilityPillAmberText: { color: C.amber, fontSize: 11.5, fontWeight: '600' },
  utilityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  utilityPillText: { color: C.subtext, fontSize: 11.5, fontWeight: '600' },
  offlineBanner: {
    backgroundColor: C.amberBg,
    borderWidth: 1,
    borderColor: C.amberBorder,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  offlineBannerText: { color: C.amber, fontSize: 12.5, fontWeight: '600' },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sectionEyebrow: {
    color: C.muted,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    letterSpacing: 1.3,
    marginBottom: 8,
    marginLeft: 2,
  },
  inlineAdd: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 8 },
  linkText: { color: C.subtext, fontSize: 12, marginBottom: 8 },
  linkTextAmber: { color: C.amber, fontSize: 12.5, fontWeight: '600' },
  loadingCard: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 28,
    alignItems: 'center',
    marginBottom: 20,
  },
  emptyCard: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    marginBottom: 20,
  },
  emptyTitle: { color: C.text, fontSize: 15, fontWeight: '700', marginTop: 8 },
  emptySub: { color: C.muted, fontSize: 12.5, textAlign: 'center', marginTop: 4 },
  card: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 14,
    marginBottom: 20,
  },
  groupedCard: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    overflow: 'hidden',
  },
  routineChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
  },
  routineChipActive: { backgroundColor: C.amberBg, borderColor: C.amberBorder },
  routineChipText: { color: C.muted, fontSize: 12.5, fontWeight: '600' },
  routineChipTextActive: { color: C.amber, fontWeight: '700' },
  singleRoutineName: {
    color: C.subtext,
    fontSize: 12.5,
    fontWeight: '600',
    marginBottom: 6,
  },
  splitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
  },
  splitTitle: { color: C.text, fontSize: 15, fontWeight: '600' },
  splitMeta: { color: C.muted, fontSize: 12, fontFamily: MONO_FONT, marginTop: 2 },
  startPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: C.amber,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
  },
  startPillText: { color: palette.neutral[950], fontSize: 12.5, fontWeight: '700' },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: C.border },
  rowTitle: { color: C.text, fontSize: 14.5, fontWeight: '600' },
  rowSub: { color: C.muted, fontSize: 12, fontFamily: MONO_FONT },
  sessionMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 },
  mutedRowText: { color: C.muted, fontSize: 13, textAlign: 'center', paddingVertical: 6 },
  trashBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: 'rgba(224,90,90,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
