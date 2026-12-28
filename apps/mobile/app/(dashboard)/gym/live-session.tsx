import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { darkTheme, palette } from '@life-os/design-system';
import {
  AlertCircle,
  ArrowLeft,
  Camera,
  ChevronLeft,
  ChevronRight,
  Play,
  Save,
  Timer,
  TrendingUp,
  X,
} from 'lucide-react-native';
import Animated, { FadeIn, SlideInRight, SlideOutLeft } from 'react-native-reanimated';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useConfirm } from '../../../components/ui/ConfirmSheet';
import { fetchWithAuth } from '../../../utils/api';
import { uploadImageUri } from '../../../utils/mediaUpload';
import { apiClient } from '../../../utils/apiClient';
import { QUERY_KEYS } from '../../../utils/queryClient';
import {
  enqueueOfflineWorkout,
  loadCachedGymRoutines,
  saveCachedGymRoutines,
} from '../../../services/offlineWorkoutQueue';
import { useToast } from '../../../components/ui/Toast';

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const C = {
  bg: darkTheme.colors.background.base,
  card: darkTheme.colors.background.card,
  elevated: '#1E1F24',
  border: '#23242A',
  text: '#F7F5F0',
  subtext: '#B5B1A8',
  muted: '#85827A',
  amber: darkTheme.colors.brand.primary,
  amberBg: 'rgba(217,139,43,0.12)',
  amberBorder: 'rgba(217,139,43,0.34)',
  sage: '#6B8E7B',
  sageBg: 'rgba(107,142,123,0.14)',
  error: '#E05A5A',
};

const MUSCLE_IMAGES_MALE: Record<string, any> = {
  chest: require('../../../assets/images/muscles/chest.png'),
  back: require('../../../assets/images/muscles/back.png'),
  legs: require('../../../assets/images/muscles/legs.png'),
  arms: require('../../../assets/images/muscles/arms.png'),
  core: require('../../../assets/images/muscles/core.png'),
  shoulders: require('../../../assets/images/muscles/shoulders.png'),
};

const MUSCLE_IMAGES_FEMALE: Record<string, any> = {
  chest: require('../../../assets/images/muscles/chest_female.jpg'),
  back: require('../../../assets/images/muscles/back_female.jpg'),
  legs: require('../../../assets/images/muscles/legs_female.jpg'),
  arms: require('../../../assets/images/muscles/arms_female.jpg'),
  core: require('../../../assets/images/muscles/core_female.jpg'),
  shoulders: require('../../../assets/images/muscles/shoulders_female.jpg'),
};

function getMuscleKey(equipmentName: string): keyof typeof MUSCLE_IMAGES_MALE {
  const name = equipmentName.toLowerCase();
  if (name.includes('chest') || name.includes('bench') || name.includes('pec') || name.includes('push-up')) return 'chest';
  if (name.includes('back') || name.includes('row') || name.includes('lat') || name.includes('pull-up') || name.includes('deadlift')) return 'back';
  if (name.includes('leg') || name.includes('squat') || name.includes('calf') || name.includes('lunge') || name.includes('thrust')) return 'legs';
  if (name.includes('curl') || name.includes('tricep') || name.includes('dip') || name.includes('skull')) return 'arms';
  if (name.includes('abs') || name.includes('core') || name.includes('plank') || name.includes('twist') || name.includes('crunch')) return 'core';
  if (name.includes('shoulder') || name.includes('press') || name.includes('lateral') || name.includes('front') || name.includes('face pull')) return 'shoulders';
  return 'core';
}

function getMuscleImage(equipmentName: string, isFemale: boolean) {
  const key = getMuscleKey(equipmentName);
  return isFemale ? MUSCLE_IMAGES_FEMALE[key] : MUSCLE_IMAGES_MALE[key];
}

export default function LiveSessionScreen() {
  const { confirm } = useConfirm();
  const params = useLocalSearchParams<{ routineId?: string; dayName?: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();

  const cachedUser = qc.getQueryData<{ gender?: string }>(QUERY_KEYS.userProfile());
  const [userGender, setUserGender] = useState<string>(cachedUser?.gender || '');

  const [routines, setRoutines] = useState<any[]>([]);
  const [selectedRoutine, setSelectedRoutine] = useState<any>(null);
  const [selectedDay, setSelectedDay] = useState<any>(null);

  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(false);
  const [startTime, setStartTime] = useState<number | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [currentExIdx, setCurrentExIdx] = useState(0);
  const [logs, setLogs] = useState<any>({});
  const [saving, setSaving] = useState(false);
  const [exerciseNotes, setExerciseNotes] = useState<Record<number, { note: string; imageUrl: string }>>({});
  const [setNotes, setSetNotes] = useState<Record<string, string>>({});
  const [expandedSetNote, setExpandedSetNote] = useState<string | null>(null);
  const [history, setHistory] = useState<Record<string, any>>({});
  const [weightTexts, setWeightTexts] = useState<Record<string, string>>({});

  const clientSessionIdRef = useRef(`gym_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const secondsRef = useRef(0);
  const logsRef = useRef<any>({});
  const exerciseNotesRef = useRef<Record<number, { note: string; imageUrl: string }>>({});
  const currentExIdxRef = useRef(0);
  const selectedRoutineRef = useRef<any>(null);
  const selectedDayRef = useRef<any>(null);

  logsRef.current = logs;
  exerciseNotesRef.current = exerciseNotes;
  currentExIdxRef.current = currentExIdx;
  selectedRoutineRef.current = selectedRoutine;
  selectedDayRef.current = selectedDay;

  const PERSIST_KEY = '@live_session_draft';
  const getNotesKey = (routineId: string, dayName: string) => `@set_notes_${routineId}_${dayName}`;

  const saveDraftLocally = async (
    s: number,
    currentLogs: any,
    currentNotes: any,
    exIdx: number,
    routineOverride?: any,
    dayOverride?: any
  ) => {
    const routine = routineOverride || selectedRoutineRef.current;
    const day = dayOverride || selectedDayRef.current;
    if (!routine || !day) return;
    try {
      await AsyncStorage.setItem(
        PERSIST_KEY,
        JSON.stringify({
          clientSessionId: clientSessionIdRef.current,
          selectedRoutine: routine,
          selectedDay: day,
          logs: currentLogs,
          exerciseNotes: currentNotes,
          seconds: s,
          currentExIdx: exIdx,
        })
      );
    } catch {
      // ignore local storage error
    }
  };

  const fetchHistoryForDay = async (day: any) => {
    if (!day || !day.exercises) return;
    const equipmentNames = day.exercises.map((e: any) => e.equipmentName);
    try {
      const res = await fetchWithAuth('/gym/exercise-history', {
        method: 'POST',
        body: JSON.stringify({ equipmentNames }),
      });
      if (res.ok) {
        const data = await res.json();
        setHistory(data.history || {});
      }
    } catch {
      // ignore offline history
    }
  };

  const startWorkout = (day: any = selectedDay) => {
    if (!day) return;
    setStartTime(Date.now());
    setActive(true);
    void fetchHistoryForDay(day);
  };

  const handleInitialParams = (routinesData: any[]) => {
    if (params.routineId && params.dayName) {
      const r = routinesData.find((x: any) => x._id === params.routineId);
      if (r) {
        setSelectedRoutine(r);
        const d = r.splitDays?.find((x: any) => x.dayName === params.dayName);
        if (d) {
          setSelectedDay(d);
          startWorkout(d);
        }
      }
    }
  };

  const checkPersistedSession = async (routinesData: any[]) => {
    try {
      const draftStr = await AsyncStorage.getItem(PERSIST_KEY);
      if (draftStr) {
        const draft = JSON.parse(draftStr);
        const resume = await confirm({
          title: 'Resume workout?',
          description: `Continue your session for ${draft.selectedDay?.dayName || 'Workout'}?`,
          confirmLabel: 'Resume',
          cancelLabel: 'Discard',
          tone: 'amber',
        });
        if (!resume) {
          void AsyncStorage.removeItem(PERSIST_KEY);
          handleInitialParams(routinesData);
        } else {
          setSelectedRoutine(draft.selectedRoutine);
                setSelectedDay(draft.selectedDay);
                if (draft.clientSessionId) clientSessionIdRef.current = draft.clientSessionId;
                setLogs(draft.logs || {});
                setExerciseNotes(draft.exerciseNotes || {});
                setCurrentExIdx(draft.currentExIdx || 0);
                const restoredSec = Number(draft.seconds) || 0;
                secondsRef.current = restoredSec;
                setSeconds(restoredSec);
                setStartTime(Date.now() - restoredSec * 1000);
                setActive(true);
                void fetchHistoryForDay(draft.selectedDay);
                if (draft.selectedRoutine?._id && draft.selectedDay?.dayName) {
                  const notesKey = getNotesKey(draft.selectedRoutine._id, draft.selectedDay.dayName);
                  try {
                    const savedNotes = await AsyncStorage.getItem(notesKey);
                    if (savedNotes) setSetNotes(JSON.parse(savedNotes));
                  } catch {}
                }
        }
      } else {
        handleInitialParams(routinesData);
      }
    } catch {
      handleInitialParams(routinesData);
    }
  };

  useEffect(() => {
    let mounted = true;
    (async () => {
      // Load user gender for figurine selection
      fetchWithAuth('/user')
        .then(async (res) => {
          if (res.ok && mounted) {
            const u = await res.json();
            if (u?.gender) setUserGender(u.gender);
          }
        })
        .catch(() => {});

      let routinesData: any[] = [];
      try {
        const res = await fetchWithAuth('/gym/routines');
        if (res.ok) {
          const parsed = await res.json();
          if (Array.isArray(parsed)) {
            routinesData = parsed;
            void saveCachedGymRoutines(parsed);
          }
        }
      } catch {
        // Offline fallback
      }

      if (routinesData.length === 0) {
        routinesData = await loadCachedGymRoutines();
      }

      if (!mounted) return;
      setRoutines(routinesData);
      await checkPersistedSession(routinesData);

      if (params.routineId && params.dayName) {
        try {
          const notesKey = getNotesKey(params.routineId, params.dayName as string);
          const savedNotes = await AsyncStorage.getItem(notesKey);
          if (savedNotes && mounted) setSetNotes(JSON.parse(savedNotes));
        } catch {}
      }
    })().finally(() => {
      if (mounted) setLoading(false);
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!active || !startTime) return undefined;
    const int = setInterval(() => {
      const s = Math.floor((Date.now() - startTime) / 1000);
      secondsRef.current = s;
      setSeconds(s);
      if (s % 10 === 0) {
        void saveDraftLocally(s, logsRef.current, exerciseNotesRef.current, currentExIdxRef.current);
      }
    }, 1000);
    return () => clearInterval(int);
  }, [active, startTime]);

  const getWeightText = (exIdx: number, setIdx: number) => {
    const key = `${exIdx}-${setIdx}`;
    if (weightTexts[key] !== undefined) return weightTexts[key];
    const val = logs[exIdx]?.[setIdx]?.weightUsed;
    return val ? String(val) : '';
  };

  const handleWeightChange = (exIdx: number, setIdx: number, raw: string) => {
    const key = `${exIdx}-${setIdx}`;
    const cleaned = raw.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');
    setWeightTexts((prev) => ({ ...prev, [key]: cleaned }));
    const num = cleaned === '' || cleaned === '.' ? 0 : parseFloat(cleaned) || 0;
    handleSaveSet(exIdx, setIdx, 'weightUsed', num);
  };

  const handleSaveSet = (exIdx: number, setIdx: number, field: string, value: any) => {
    setLogs((prev: any) => {
      const existingSets = Array.isArray(prev[exIdx]) ? prev[exIdx] : [];
      const nextSets = [...existingSets];
      const baseSet = nextSets[setIdx]
        ? { ...nextSets[setIdx] }
        : { repsDone: 0, weightUsed: 0, restSecondsTaken: 0, assisted: false, assistedAtRep: 0 };
      baseSet[field] = value;
      nextSets[setIdx] = baseSet;
      const nextLogs = { ...prev, [exIdx]: nextSets };
      void saveDraftLocally(secondsRef.current, nextLogs, exerciseNotesRef.current, currentExIdxRef.current);
      return nextLogs;
    });
  };

  const handleSaveExNote = (exIdx: number, field: 'note' | 'imageUrl', value: string) => {
    setExerciseNotes((prev) => {
      const prevEntry = prev[exIdx] || { note: '', imageUrl: '' };
      const nextNotes = { ...prev, [exIdx]: { ...prevEntry, [field]: value } };
      void saveDraftLocally(secondsRef.current, logsRef.current, nextNotes, currentExIdxRef.current);
      return nextNotes;
    });
  };

  const handleSaveSetNote = async (exIdx: number, setIdx: number, value: string) => {
    const key = `${exIdx}-${setIdx}`;
    const next = { ...setNotes, [key]: value };
    setSetNotes(next);
    if (selectedRoutine?._id && selectedDay?.dayName) {
      try {
        await AsyncStorage.setItem(
          getNotesKey(selectedRoutine._id, selectedDay.dayName),
          JSON.stringify(next)
        );
      } catch {}
    }
  };

  const getSetNote = (exIdx: number, setIdx: number) => setNotes[`${exIdx}-${setIdx}`] || '';

  const pickLiveImage = async (exIdx: number) => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      quality: 0.7,
      base64: false,
    });

    if (!result.canceled && result.assets[0]?.uri) {
      toast.info('Uploading image...');
      try {
        const asset = result.assets[0];
        const uploadedUrl = await uploadImageUri({
          uri: asset.uri,
          folder: 'gym-live-session',
          fileName: asset.fileName || 'session-note.jpg',
          mimeType: asset.mimeType || 'image/jpeg',
        });
        handleSaveExNote(exIdx, 'imageUrl', uploadedUrl);
        toast.success('Image attached');
      } catch (e: any) {
        toast.error(e?.message || 'Upload failed');
      }
    }
  };

  const finishWorkout = async () => {
    if (!selectedRoutine || !selectedDay) return;
    setActive(false);
    setSaving(true);
    const frozenDurationSeconds = Math.max(secondsRef.current, seconds);
    const clientSessionId = clientSessionIdRef.current;

    const exercises = selectedDay.exercises.map((ex: any, i: number) => {
      const eNote = exerciseNotes[i] || { note: '', imageUrl: '' };
      return {
        equipmentName: ex.equipmentName,
        sets: logs[i] ? logs[i].filter(Boolean) : [],
        exerciseNote: eNote.note,
        exerciseImageUrl: eNote.imageUrl,
      };
    });

    const payload = {
      clientSessionId,
      routineId: selectedRoutine._id,
      splitDayName: selectedDay.dayName,
      durationSeconds: frozenDurationSeconds,
      exercises,
    };

    try {
      await apiClient.post('/gym/session', payload);
      await AsyncStorage.removeItem(PERSIST_KEY);
      toast.success('Workout Saved', 'Session logged.');
      setTimeout(() => router.replace('/(dashboard)/gym'), 800);
    } catch {
      await enqueueOfflineWorkout({ ...payload, recordedAtIso: new Date().toISOString() });
      await AsyncStorage.removeItem(PERSIST_KEY);
      toast.info('Saved Offline', 'Workout queued and will sync automatically.');
      setTimeout(() => router.replace('/(dashboard)/gym'), 800);
    } finally {
      setSaving(false);
    }
  };

  const formatTime = (s: number) => {
    const m = Math.floor(s / 60);
    const rs = s % 60;
    return `${m}:${rs < 10 ? '0' : ''}${rs}`;
  };

  const isFemale = String(userGender || '').toLowerCase() === 'female';

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <TouchableOpacity
          onPress={async () => {
            if (active) {
              const ok = await confirm({
                title: 'Exit workout?',
                description: 'Your progress is saved locally.',
                confirmLabel: 'Exit',
                cancelLabel: 'Stay',
                tone: 'danger',
              });
              if (ok) router.back();
            } else {
              router.back();
            }
          }}
          style={styles.exitBtn}
        >
          <ArrowLeft size={16} color={C.subtext} />
          <Text style={styles.exitText}>{active ? 'Exit' : 'Back'}</Text>
        </TouchableOpacity>

        {active && selectedDay?.exercises?.length ? (
          <View style={styles.progressTrackWrap}>
            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  { width: `${((currentExIdx + 1) / selectedDay.exercises.length) * 100}%` },
                ]}
              />
            </View>
            <Text style={styles.progressCounter}>
              {currentExIdx + 1}/{selectedDay.exercises.length}
            </Text>
          </View>
        ) : (
          <View style={{ flex: 1 }} />
        )}

        {active ? (
          <View style={styles.timerPill}>
            <Timer size={13} color={C.amber} />
            <Text style={styles.timerText}>{formatTime(seconds)}</Text>
          </View>
        ) : null}
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {!active && !selectedRoutine ? (
          <View>
            <Text style={styles.pickerTitle}>Choose Routine</Text>
            {loading ? (
              <ActivityIndicator color={C.amber} style={{ marginTop: 24 }} />
            ) : (
              <View style={styles.groupedCard}>
                {routines.map((r, idx) => (
                  <TouchableOpacity
                    key={r._id}
                    onPress={() => setSelectedRoutine(r)}
                    style={[styles.selectRow, idx < routines.length - 1 && styles.rowBorder]}
                  >
                    <View>
                      <Text style={styles.selectTitle}>{r.routineName}</Text>
                      <Text style={styles.selectSub}>{r.splitDays?.length || 0} split days</Text>
                    </View>
                    <ChevronRight size={16} color={C.muted} />
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        ) : null}

        {!active && selectedRoutine && !selectedDay ? (
          <View>
            <Text style={styles.pickerTitle}>{selectedRoutine.routineName}</Text>
            <Text style={styles.pickerSub}>Select split day</Text>
            <View style={styles.groupedCard}>
              {selectedRoutine.splitDays.map((d: any, idx: number) => (
                <TouchableOpacity
                  key={idx}
                  onPress={() => setSelectedDay(d)}
                  style={[
                    styles.selectRow,
                    idx < selectedRoutine.splitDays.length - 1 && styles.rowBorder,
                  ]}
                >
                  <View>
                    <Text style={styles.selectTitle}>{d.dayName}</Text>
                    <Text style={styles.selectSub}>{d.exercises?.length || 0} exercises</Text>
                  </View>
                  <ChevronRight size={16} color={C.amber} />
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ) : null}

        {selectedDay && !active ? (
          <TouchableOpacity onPress={() => startWorkout()} style={styles.beginBtn}>
            <Play size={17} color={palette.neutral[950]} fill={palette.neutral[950]} />
            <Text style={styles.beginBtnText}>Begin {selectedDay.dayName}</Text>
          </TouchableOpacity>
        ) : null}

        {selectedDay && active ? (
          <View>
            {selectedDay.exercises.map((ex: any, exIdx: number) => {
              if (exIdx !== currentExIdx) return null;
              const pastExRecord = history[ex.equipmentName];
              const exNoteState = exerciseNotes[exIdx] || { note: '', imageUrl: '' };

              return (
                <Animated.View key={exIdx} entering={SlideInRight} exiting={SlideOutLeft}>
                  {/* Subtle Muscle Figurine Frame */}
                  <View style={styles.heroFrame}>
                    <Image
                      source={getMuscleImage(ex.equipmentName, isFemale)}
                      style={styles.muscleImg}
                      resizeMode="contain"
                    />
                    <View style={styles.heroOverlay}>
                      <Text style={styles.heroDay}>{selectedDay.dayName}</Text>
                      <Text style={styles.heroTitle} numberOfLines={2}>
                        {ex.equipmentName}
                      </Text>
                    </View>
                  </View>

                  {/* Target Strip */}
                  <View style={styles.targetStrip}>
                    <View>
                      <Text style={styles.targetLabel}>TARGET</Text>
                      <Text style={styles.targetVal}>
                        {ex.targetSets} × {ex.targetReps} · {ex.restSeconds}s rest
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() =>
                        router.push(
                          `/(dashboard)/gym/exercise/${encodeURIComponent(ex.equipmentName)}/progress`
                        )
                      }
                      style={styles.progressLinkPill}
                    >
                      <TrendingUp size={12} color={C.amber} />
                      <Text style={styles.progressLinkText}>History</Text>
                    </TouchableOpacity>
                  </View>

                  {/* Clean Grouped Sets Card */}
                  <View style={styles.setsCard}>
                    {Array.from({ length: ex.targetSets }).map((_, setIdx) => {
                      const setData = logs[exIdx]?.[setIdx] || {
                        repsDone: 0,
                        weightUsed: 0,
                        restSecondsTaken: 0,
                        assisted: false,
                        assistedAtRep: 0,
                      };
                      const prevData = pastExRecord?.sets?.[setIdx];
                      const noteKey = `${exIdx}-${setIdx}`;
                      const existingNote = getSetNote(exIdx, setIdx);
                      const isNoteOpen = expandedSetNote === noteKey;

                      return (
                        <View
                          key={setIdx}
                          style={[
                            styles.setBlock,
                            setIdx < ex.targetSets - 1 && styles.setBlockBorder,
                          ]}
                        >
                          <View style={styles.setHeaderRow}>
                            <View style={styles.setTitleRow}>
                              <Text style={styles.setTitle}>Set {setIdx + 1}</Text>
                              {prevData ? (
                                <Text style={styles.prevHint}>
                                  Last: {prevData.weightUsed || 0}kg × {prevData.repsDone || 0}
                                  {prevData.assisted ? ' (A)' : ''}
                                </Text>
                              ) : null}
                            </View>

                            <TouchableOpacity
                              onPress={() =>
                                handleSaveSet(exIdx, setIdx, 'assisted', !setData.assisted)
                              }
                              style={[styles.assistPill, setData.assisted && styles.assistPillActive]}
                            >
                              <Text
                                style={[
                                  styles.assistText,
                                  setData.assisted && styles.assistTextActive,
                                ]}
                              >
                                Assist
                              </Text>
                            </TouchableOpacity>
                          </View>

                          {/* Weight & Reps Inputs */}
                          <View style={styles.inputsRow}>
                            <View style={styles.inputBox}>
                              <Text style={styles.inputLabel}>WEIGHT (KG)</Text>
                              <TextInput
                                keyboardType="decimal-pad"
                                placeholder="0"
                                placeholderTextColor={C.muted}
                                value={getWeightText(exIdx, setIdx)}
                                onChangeText={(v) => handleWeightChange(exIdx, setIdx, v)}
                                style={styles.numInput}
                              />
                            </View>

                            <View style={styles.inputBox}>
                              <Text style={styles.inputLabel}>REPS</Text>
                              <TextInput
                                keyboardType="decimal-pad"
                                placeholder="0"
                                placeholderTextColor={C.muted}
                                value={setData.repsDone ? String(setData.repsDone) : ''}
                                onChangeText={(v) => {
                                  const cleaned = v.replace(/[^0-9.]/g, '');
                                  handleSaveSet(
                                    exIdx,
                                    setIdx,
                                    'repsDone',
                                    cleaned === '' ? 0 : parseFloat(cleaned) || 0
                                  );
                                }}
                                style={styles.numInput}
                              />
                            </View>
                          </View>

                          {setData.assisted ? (
                            <Animated.View entering={FadeIn} style={styles.assistRow}>
                              <Text style={styles.assistLabel}>Assisted at rep #</Text>
                              <TextInput
                                keyboardType="numeric"
                                placeholder="0"
                                placeholderTextColor={C.muted}
                                value={setData.assistedAtRep ? String(setData.assistedAtRep) : ''}
                                onChangeText={(v) =>
                                  handleSaveSet(exIdx, setIdx, 'assistedAtRep', Number(v))
                                }
                                style={styles.assistInput}
                              />
                            </Animated.View>
                          ) : null}

                          {/* Rest Chips */}
                          <View style={styles.restRow}>
                            {['45s', '1.5m', '2m', '3m', '3m+'].map((label) => {
                              const valMap: Record<string, number> = {
                                '45s': 45,
                                '1.5m': 90,
                                '2m': 120,
                                '3m': 180,
                                '3m+': 300,
                              };
                              const isSel = setData.restSecondsTaken === valMap[label];
                              return (
                                <TouchableOpacity
                                  key={label}
                                  onPress={() =>
                                    handleSaveSet(exIdx, setIdx, 'restSecondsTaken', valMap[label])
                                  }
                                  style={[styles.restChip, isSel && styles.restChipActive]}
                                >
                                  <Text
                                    style={[
                                      styles.restChipText,
                                      isSel && styles.restChipTextActive,
                                    ]}
                                  >
                                    {label}
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>

                          {/* Per-Set Note */}
                          {isNoteOpen ? (
                            <View style={styles.noteEditBox}>
                              <TextInput
                                autoFocus
                                placeholder="Note for this set..."
                                placeholderTextColor={C.muted}
                                value={existingNote}
                                onChangeText={(v) => void handleSaveSetNote(exIdx, setIdx, v)}
                                multiline
                                style={styles.noteInput}
                              />
                              <TouchableOpacity
                                onPress={() => setExpandedSetNote(null)}
                                style={{ alignSelf: 'flex-end', marginTop: 4 }}
                              >
                                <Text style={styles.noteDoneText}>Done</Text>
                              </TouchableOpacity>
                            </View>
                          ) : (
                            <TouchableOpacity
                              onPress={() => setExpandedSetNote(noteKey)}
                              style={{ marginTop: 6 }}
                            >
                              <Text style={styles.addNoteLink}>
                                {existingNote ? `Note: ${existingNote}` : '+ Add set note'}
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      );
                    })}
                  </View>

                  {/* Routine Tip */}
                  {ex.exerciseNote || ex.exerciseImageUrl ? (
                    <View style={styles.tipCard}>
                      <View style={styles.tipHeader}>
                        <AlertCircle size={13} color={C.muted} />
                        <Text style={styles.tipLabel}>ROUTINE TIP</Text>
                      </View>
                      {ex.exerciseNote ? (
                        <Text style={styles.tipText}>{ex.exerciseNote}</Text>
                      ) : null}
                      {ex.exerciseImageUrl ? (
                        <Image
                          source={{ uri: ex.exerciseImageUrl }}
                          style={styles.noteImg}
                          resizeMode="cover"
                        />
                      ) : null}
                    </View>
                  ) : null}

                  {/* Exercise Notes & Photo */}
                  <View style={styles.notesCard}>
                    <View style={styles.notesHeader}>
                      <Text style={styles.tipLabel}>SESSION NOTES</Text>
                      {!exNoteState.imageUrl ? (
                        <TouchableOpacity
                          onPress={() => void pickLiveImage(exIdx)}
                          style={styles.camBtn}
                        >
                          <Camera size={14} color={C.amber} />
                          <Text style={styles.camText}>Photo</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>

                    {pastExRecord?.exerciseNote ? (
                      <Text style={styles.pastExNote}>Prev: {pastExRecord.exerciseNote}</Text>
                    ) : null}

                    <TextInput
                      placeholder="Add exercise note..."
                      placeholderTextColor={C.muted}
                      value={exNoteState.note}
                      onChangeText={(val) => handleSaveExNote(exIdx, 'note', val)}
                      multiline
                      style={styles.exNoteInput}
                    />

                    {exNoteState.imageUrl ? (
                      <View style={styles.attachedImgWrap}>
                        <Image
                          source={{ uri: exNoteState.imageUrl }}
                          style={{ width: '100%', height: '100%' }}
                          resizeMode="cover"
                        />
                        <TouchableOpacity
                          onPress={() => handleSaveExNote(exIdx, 'imageUrl', '')}
                          style={styles.removeImgBtn}
                        >
                          <X size={14} color="#F7F5F0" />
                        </TouchableOpacity>
                      </View>
                    ) : null}
                  </View>
                </Animated.View>
              );
            })}
          </View>
        ) : null}
      </ScrollView>

      {/* Bottom Bar */}
      {!loading && active && selectedDay?.exercises ? (
        <View style={styles.bottomBar}>
          <TouchableOpacity
            onPress={() => setCurrentExIdx((prev) => Math.max(0, prev - 1))}
            disabled={currentExIdx === 0}
            style={[styles.prevExBtn, currentExIdx === 0 && { opacity: 0.35 }]}
          >
            <ChevronLeft size={20} color={C.subtext} />
          </TouchableOpacity>

          {currentExIdx < selectedDay.exercises.length - 1 ? (
            <TouchableOpacity
              onPress={() => setCurrentExIdx((prev) => prev + 1)}
              style={styles.nextExBtn}
            >
              <Text style={styles.nextExText}>Next Exercise</Text>
              <ChevronRight size={17} color={palette.neutral[950]} />
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={() => void finishWorkout()}
              disabled={saving}
              style={styles.finishBtn}
            >
              {saving ? (
                <ActivityIndicator color={palette.neutral[950]} />
              ) : (
                <>
                  <Save size={16} color={palette.neutral[950]} />
                  <Text style={styles.nextExText}>Finish Session</Text>
                </>
              )}
            </TouchableOpacity>
          )}
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
    gap: 10,
  },
  exitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
  },
  exitText: { color: C.subtext, fontSize: 12.5, fontWeight: '600' },
  progressTrackWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  progressTrack: {
    flex: 1,
    height: 4,
    borderRadius: 99,
    backgroundColor: C.border,
    overflow: 'hidden',
  },
  progressFill: { height: '100%', backgroundColor: C.amber, borderRadius: 99 },
  progressCounter: { color: C.muted, fontSize: 11, fontFamily: MONO_FONT },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
  },
  timerText: { color: C.amber, fontSize: 12.5, fontFamily: MONO_FONT, fontWeight: '700' },
  scrollContent: { paddingHorizontal: 16, paddingBottom: 120 },
  pickerTitle: { color: C.text, fontSize: 21, fontWeight: '700', marginBottom: 4 },
  pickerSub: { color: C.muted, fontSize: 13, marginBottom: 14 },
  groupedCard: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    overflow: 'hidden',
    marginTop: 10,
  },
  selectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 15,
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: C.border },
  selectTitle: { color: C.text, fontSize: 15.5, fontWeight: '600' },
  selectSub: { color: C.muted, fontSize: 12, fontFamily: MONO_FONT, marginTop: 2 },
  beginBtn: {
    backgroundColor: C.amber,
    borderRadius: 14,
    height: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 16,
  },
  beginBtnText: { color: palette.neutral[950], fontSize: 15, fontWeight: '700' },
  heroFrame: {
    height: 185,
    backgroundColor: '#131316',
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 18,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  muscleImg: { width: '100%', height: '100%', opacity: 0.72 },
  heroOverlay: {
    position: 'absolute',
    bottom: 12,
    left: 14,
    right: 14,
  },
  heroDay: {
    color: C.amber,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  heroTitle: {
    color: C.text,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.3,
    marginTop: 2,
    textShadowColor: 'rgba(0,0,0,0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  targetStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    marginBottom: 12,
  },
  targetLabel: { color: C.muted, fontSize: 9.5, fontFamily: MONO_FONT, letterSpacing: 1 },
  targetVal: { color: C.subtext, fontSize: 13.5, fontFamily: MONO_FONT, fontWeight: '600', marginTop: 2 },
  progressLinkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.amberBg,
    borderWidth: 1,
    borderColor: C.amberBorder,
  },
  progressLinkText: { color: C.amber, fontSize: 12, fontWeight: '600' },
  setsCard: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    overflow: 'hidden',
    marginBottom: 14,
  },
  setBlock: { padding: 14 },
  setBlockBorder: { borderBottomWidth: 1, borderBottomColor: C.border },
  setHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  setTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  setTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  prevHint: { color: C.muted, fontSize: 11.5, fontFamily: MONO_FONT },
  assistPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
  },
  assistPillActive: { backgroundColor: C.amberBg, borderColor: C.amberBorder },
  assistText: { color: C.muted, fontSize: 11, fontWeight: '600' },
  assistTextActive: { color: C.amber },
  inputsRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  inputBox: {
    flex: 1,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  inputLabel: { color: C.muted, fontSize: 9.5, fontFamily: MONO_FONT, letterSpacing: 1 },
  numInput: {
    color: C.text,
    fontSize: 22,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    marginTop: 2,
    paddingVertical: 2,
  },
  assistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.amberBg,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 10,
  },
  assistLabel: { color: C.amber, fontSize: 12, fontWeight: '600' },
  assistInput: {
    color: C.text,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    fontSize: 14,
    minWidth: 48,
    textAlign: 'center',
    backgroundColor: C.bg,
    borderRadius: 8,
    paddingVertical: 4,
  },
  restRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  restChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
  },
  restChipActive: { backgroundColor: '#25262E', borderColor: C.subtext },
  restChipText: { color: C.muted, fontSize: 11, fontFamily: MONO_FONT },
  restChipTextActive: { color: C.text, fontWeight: '700' },
  noteEditBox: {
    marginTop: 8,
    backgroundColor: C.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.amberBorder,
    padding: 10,
  },
  noteInput: { color: C.text, fontSize: 12.5, minHeight: 32 },
  noteDoneText: { color: C.amber, fontSize: 11.5, fontWeight: '700' },
  addNoteLink: { color: C.muted, fontSize: 11.5 },
  tipCard: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  tipHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  tipLabel: { color: C.muted, fontSize: 10, fontFamily: MONO_FONT, letterSpacing: 1.1 },
  tipText: { color: C.subtext, fontSize: 13, lineHeight: 19 },
  noteImg: { width: '100%', height: 130, borderRadius: 10, marginTop: 8 },
  notesCard: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 14,
    padding: 14,
  },
  notesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  camBtn: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  camText: { color: C.amber, fontSize: 12, fontWeight: '600' },
  pastExNote: { color: C.muted, fontSize: 12, marginBottom: 6, fontStyle: 'italic' },
  exNoteInput: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    padding: 10,
    color: C.text,
    fontSize: 13,
    minHeight: 42,
  },
  attachedImgWrap: {
    marginTop: 10,
    height: 150,
    borderRadius: 10,
    overflow: 'hidden',
    position: 'relative',
  },
  removeImgBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: 'rgba(0,0,0,0.75)',
    padding: 6,
    borderRadius: 14,
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 24,
    backgroundColor: C.bg,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  prevExBtn: {
    width: 52,
    height: 48,
    borderRadius: 12,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextExBtn: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    backgroundColor: C.amber,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  finishBtn: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    backgroundColor: C.sage,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  nextExText: { color: palette.neutral[950], fontSize: 14.5, fontWeight: '700' },
});
