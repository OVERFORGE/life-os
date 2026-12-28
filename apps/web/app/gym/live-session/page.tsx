"use client";

import { appConfirm, appNotify } from "@/components/ui/ConfirmDialog";

import { useState, useEffect, useLayoutEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Play,
  Timer,
  Save,
  ChevronRight,
  ChevronLeft,
  Zap,
  Camera,
  X,
  TrendingUp,
  AlertCircle,
} from "lucide-react";
import { CACHE_TTLS, getCacheEntry, setCacheEntry } from "@/lib/clientCache";
import { submitWithOfflineFallback } from "@/lib/offlineSyncQueue";

function LiveSessionInner() {
  const searchParams = useSearchParams();
  const routineId = searchParams.get("routineId");
  const dayName = searchParams.get("dayName");

  const router = useRouter();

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

  const [exerciseNotes, setExerciseNotes] = useState<
    Record<number, { note: string; imageUrl: string }>
  >({});
  const [setNotes, setSetNotes] = useState<Record<string, string>>({});
  const [expandedSetNote, setExpandedSetNote] = useState<string | null>(null);
  const [history, setHistory] = useState<Record<string, any>>({});
  const [weightTexts, setWeightTexts] = useState<Record<string, string>>({});

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [activeUploadExIdx, setActiveUploadExIdx] = useState<number | null>(null);

  const PERSIST_KEY = "@live_session_draft";
  const getNotesKey = (rId: string, dName: string) => `@set_notes_${rId}_${dName}`;

  const fetchHistoryForDay = async (day: any, rId?: string) => {
    if (!day || !day.exercises) return;
    const histKey = `gym:exercise-history:${rId || "default"}:${day.dayName || "day"}`;
    const cachedHist = getCacheEntry<Record<string, any>>(histKey);
    if (cachedHist?.data) {
      setHistory(cachedHist.data);
      if (cachedHist.isFresh) return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    const equipmentNames = day.exercises.map((e: any) => e.equipmentName);
    try {
      const res = await fetch("/api/gym/exercise-history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ equipmentNames }),
      });
      if (res.ok) {
        const data = await res.json();
        const h = data.history || {};
        setHistory(h);
        setCacheEntry(histKey, h, {
          ...CACHE_TTLS.gym,
          tags: ["gym"],
        });
      }
    } catch {}
  };

  const startWorkout = (day: any = selectedDay, rId?: string) => {
    if (!day) return;
    setStartTime(Date.now());
    setActive(true);
    void fetchHistoryForDay(day, rId || selectedRoutine?._id);
  };

  const handleInitialParams = (routinesData: any[]) => {
    if (routineId && dayName) {
      const r = routinesData.find((x: any) => x._id === routineId);
      if (r) {
        setSelectedRoutine(r);
        const d = r.splitDays?.find((x: any) => x.dayName === dayName);
        if (d) {
          setSelectedDay(d);
          startWorkout(d, r._id);
        }
      }
    }
  };

  const checkPersistedSession = async (routinesData: any[]) => {
    try {
      const draftStr = localStorage.getItem(PERSIST_KEY);
      if (draftStr) {
        const draft = JSON.parse(draftStr);
        const ok = await appConfirm({
          title: "Resume workout?",
          description: `Continue your session for ${draft.selectedDay?.dayName || "Workout"}?`,
          confirmLabel: "Resume",
          tone: "amber",
        });
        if (ok) {
          setSelectedRoutine(draft.selectedRoutine);
          setSelectedDay(draft.selectedDay);
          setLogs(draft.logs || {});
          setExerciseNotes(draft.exerciseNotes || {});
          setCurrentExIdx(draft.currentExIdx || 0);
          setSeconds(draft.seconds || 0);
          setStartTime(Date.now() - (draft.seconds || 0) * 1000);
          setActive(true);
          void fetchHistoryForDay(draft.selectedDay, draft.selectedRoutine?._id);

          if (draft.selectedRoutine?._id && draft.selectedDay?.dayName) {
            const savedNotes = localStorage.getItem(
              getNotesKey(draft.selectedRoutine._id, draft.selectedDay.dayName)
            );
            if (savedNotes) setSetNotes(JSON.parse(savedNotes));
          }
          return;
        }
        localStorage.removeItem(PERSIST_KEY);
      }
    } catch {}
    handleInitialParams(routinesData);
  };

  const useIsomorphicLayoutEffect =
    typeof window !== "undefined" ? useLayoutEffect : useEffect;

  const initializedRef = useRef(false);

  useIsomorphicLayoutEffect(() => {
    if (initializedRef.current) return;
    const cachedRoutines = getCacheEntry<any[]>("gym:routines");
    if (cachedRoutines?.data && Array.isArray(cachedRoutines.data)) {
      initializedRef.current = true;
      setRoutines(cachedRoutines.data);
      setLoading(false);
      checkPersistedSession(cachedRoutines.data);
      if (routineId && dayName) {
        try {
          const savedNotes = localStorage.getItem(getNotesKey(routineId, dayName));
          if (savedNotes) setSetNotes(JSON.parse(savedNotes));
        } catch {}
      }
    }
  }, []);

  useEffect(() => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setLoading(false);
      return;
    }
    const cached = getCacheEntry<any[]>("gym:routines");
    if (cached?.isFresh && initializedRef.current) return;

    fetch("/api/gym/routines")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!Array.isArray(data)) return;
        setRoutines(data);
        setCacheEntry("gym:routines", data, {
          ...CACHE_TTLS.gym,
          tags: ["gym", "vitals"],
        });
        if (!initializedRef.current) {
          initializedRef.current = true;
          checkPersistedSession(data);
          if (routineId && dayName) {
            try {
              const savedNotes = localStorage.getItem(getNotesKey(routineId, dayName));
              if (savedNotes) setSetNotes(JSON.parse(savedNotes));
            } catch {}
          }
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    let int: NodeJS.Timeout;
    if (active && startTime) {
      int = setInterval(() => {
        const s = Math.floor((Date.now() - startTime) / 1000);
        setSeconds(s);
        if (s % 10 === 0) {
          saveDraftLocally(s, logs, exerciseNotes, currentExIdx);
        }
      }, 1000);
    }
    return () => clearInterval(int);
  }, [active, startTime, logs, exerciseNotes, currentExIdx]);

  const saveDraftLocally = (
    s: number,
    currentLogs: any,
    currentNotes: any,
    exIdx: number
  ) => {
    if (!selectedRoutine || !selectedDay) return;
    try {
      localStorage.setItem(
        PERSIST_KEY,
        JSON.stringify({
          selectedRoutine,
          selectedDay,
          logs: currentLogs,
          exerciseNotes: currentNotes,
          seconds: s,
          currentExIdx: exIdx,
        })
      );
    } catch {}
  };

  const getWeightText = (exIdx: number, setIdx: number) => {
    const key = `${exIdx}-${setIdx}`;
    if (weightTexts[key] !== undefined) return weightTexts[key];
    const val = logs[exIdx]?.[setIdx]?.weightUsed;
    return val ? String(val) : "";
  };

  const handleWeightChange = (exIdx: number, setIdx: number, raw: string) => {
    const key = `${exIdx}-${setIdx}`;
    const cleaned = raw.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");
    setWeightTexts((prev) => ({ ...prev, [key]: cleaned }));
    const num = cleaned === "" || cleaned === "." ? 0 : parseFloat(cleaned) || 0;
    handleSaveSet(exIdx, setIdx, "weightUsed", num);
  };

  const toggleWorkout = () => {
    if (!active) startWorkout();
    else setActive(false);
  };

  const handleSaveSet = (exIdx: number, setIdx: number, field: string, value: any) => {
    const nextLogs = { ...logs };
    if (!nextLogs[exIdx]) nextLogs[exIdx] = [];
    if (!nextLogs[exIdx][setIdx]) {
      nextLogs[exIdx][setIdx] = {
        repsDone: 0,
        weightUsed: 0,
        restSecondsTaken: 0,
        assisted: false,
        assistedAtRep: 0,
      };
    }
    nextLogs[exIdx][setIdx][field] = value;
    setLogs(nextLogs);
    saveDraftLocally(seconds, nextLogs, exerciseNotes, currentExIdx);
  };

  const handleSaveExNote = (exIdx: number, field: "note" | "imageUrl", value: string) => {
    const nextNotes = { ...exerciseNotes };
    if (!nextNotes[exIdx]) nextNotes[exIdx] = { note: "", imageUrl: "" };
    nextNotes[exIdx][field] = value;
    setExerciseNotes(nextNotes);
    saveDraftLocally(seconds, logs, nextNotes, currentExIdx);
  };

  const handleSaveSetNote = (exIdx: number, setIdx: number, value: string) => {
    const key = `${exIdx}-${setIdx}`;
    const next = { ...setNotes, [key]: value };
    setSetNotes(next);
    if (selectedRoutine?._id && selectedDay?.dayName) {
      try {
        localStorage.setItem(
          getNotesKey(selectedRoutine._id, selectedDay.dayName),
          JSON.stringify(next)
        );
      } catch {}
    }
  };

  const getSetNote = (exIdx: number, setIdx: number) => setNotes[`${exIdx}-${setIdx}`] || "";

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (activeUploadExIdx === null || !e.target.files || e.target.files.length === 0) return;
    const file = e.target.files[0];

    const reader = new FileReader();
    reader.onloadend = async () => {
      const base64Img = reader.result as string;
      setLoading(true);
      try {
        const res = await fetch("/api/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ file: base64Img, folder: "gym-live-session" }),
        });
        if (res.ok) {
          const data = await res.json();
          handleSaveExNote(activeUploadExIdx, "imageUrl", data.url);
        } else {
          appNotify({ title: "Upload failed", message: "Could not upload image.", tone: "error" });
        }
      } catch {
        appNotify({ title: "Offline", message: "Image upload requires an internet connection.", tone: "error" });
      } finally {
        setLoading(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
        setActiveUploadExIdx(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const triggerImagePicker = (exIdx: number) => {
    setActiveUploadExIdx(exIdx);
    if (fileInputRef.current) fileInputRef.current.click();
  };

  const finishWorkout = async () => {
    if (!selectedRoutine || !selectedDay) return;
    setActive(false);
    setSaving(true);

    try {
      const exercises = selectedDay.exercises.map((ex: any, i: number) => {
        const eNote = exerciseNotes[i] || { note: "", imageUrl: "" };
        return {
          equipmentName: ex.equipmentName,
          sets: logs[i] ? logs[i].filter(Boolean) : [],
          exerciseNote: eNote.note,
          exerciseImageUrl: eNote.imageUrl,
        };
      });

      const payload = {
        routineId: selectedRoutine._id,
        splitDayName: selectedDay.dayName,
        durationSeconds: Math.max(60, seconds),
        exercises,
      };

      const res = await submitWithOfflineFallback({
        domain: "gym",
        endpoint: "/api/gym/session",
        method: "POST",
        body: payload,
        invalidateTags: ["gym", "vitals", "activity", "dashboard"],
      });

      if (res.ok) {
        const prevSessions = getCacheEntry<any[]>("gym:sessions")?.data || [];
        const newEntry = res.data?._id
          ? res.data
          : {
              _id: `offline_${Date.now()}`,
              ...payload,
              date: new Date().toISOString(),
              pendingSync: true,
            };
        setCacheEntry("gym:sessions", [newEntry, ...prevSessions], {
          ...CACHE_TTLS.gym,
          tags: ["gym", "vitals", "activity"],
        });
        localStorage.removeItem(PERSIST_KEY);
        router.push("/vitals?view=gym");
      } else {
        appNotify({ title: "Couldn't save workout", message: res.error || "Please try again.", tone: "error" });
        setActive(true);
      }
    } finally {
      setSaving(false);
    }
  };

  const formatTime = (s: number) => {
    const m = Math.floor(s / 60);
    const rs = s % 60;
    return `${m}:${rs < 10 ? "0" : ""}${rs}`;
  };

  return (
    <div className="h-full flex flex-col bg-[#111113] text-[#F7F5F0] animate-in fade-in duration-300 w-full relative font-sans">
      <input
        type="file"
        accept="image/*"
        ref={fileInputRef}
        onChange={handleFileChange}
        style={{ display: "none" }}
      />

      {/* Header */}
      <div className="flex items-center justify-between px-6 md:px-10 pt-6 pb-5 border-b border-[#23242A]">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={async () => {
              if (active) {
                const ok = await appConfirm({
                  title: "Pause workout?",
                  description: "Your progress is saved locally.",
                  confirmLabel: "Pause",
                  tone: "amber",
                });
                if (ok) {
                  router.push("/vitals?view=gym");
                }
              } else {
                router.push("/vitals?view=gym");
              }
            }}
            className="flex items-center justify-center w-9 h-9 rounded-full bg-[#17171A] border border-[#23242A] hover:bg-[#23242A] transition-colors cursor-pointer"
          >
            <ArrowLeft size={16} className="text-[#C5C2BA]" />
          </button>
          <div>
            <h1 className="text-base font-bold text-[#F7F5F0]">
              {selectedDay ? selectedDay.dayName : "Workout Session"}
            </h1>
            {selectedRoutine && (
              <p className="text-xs text-[#85827A]">{selectedRoutine.routineName}</p>
            )}
          </div>
        </div>

        {active && (
          <div className="flex items-center gap-2 px-3.5 py-1.5 bg-[#17171A] border border-[#23242A] rounded-full">
            <Timer size={14} className="text-[#D98B2B]" />
            <span className="font-mono font-bold text-[#D98B2B] text-sm">
              {formatTime(seconds)}
            </span>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-6 md:px-10 py-6 custom-h-scrollbar pb-28">
        <div className="max-w-4xl mx-auto">
          {!active && !selectedRoutine && (
            <div className="space-y-5">
              <h2 className="text-xl font-bold text-[#F7F5F0]">Select a Routine</h2>
              {loading ? (
                <div className="w-7 h-7 rounded-full border-2 border-[#D98B2B] border-t-transparent animate-spin my-4" />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {routines.map((r) => (
                    <button
                      key={r._id}
                      type="button"
                      onClick={() => setSelectedRoutine(r)}
                      className="w-full text-left bg-[#17171A] border border-[#23242A] hover:border-[#D98B2B]/40 rounded-2xl p-5 transition-colors cursor-pointer"
                    >
                      <h3 className="text-base font-bold text-[#F7F5F0] mb-1">
                        {r.routineName}
                      </h3>
                      <p className="text-xs text-[#85827A]">
                        {r.splitDays?.length || 0} split days
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {!active && selectedRoutine && !selectedDay && (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-bold text-[#F7F5F0]">
                  {selectedRoutine.routineName}
                </h2>
                <p className="text-xs text-[#85827A] mt-1">Select a split day</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {selectedRoutine.splitDays.map((d: any, idx: number) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSelectedDay(d)}
                    className="w-full text-left bg-[#17171A] border border-[#23242A] hover:border-[#D98B2B]/40 rounded-2xl p-5 transition-colors cursor-pointer group"
                  >
                    <h3 className="text-base font-bold text-[#D98B2B] mb-1">{d.dayName}</h3>
                    <p className="text-xs text-[#85827A] group-hover:text-[#C5C2BA]">
                      {d.exercises?.length || 0} exercises
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {selectedDay && (
            <div>
              {!active ? (
                <button
                  type="button"
                  onClick={toggleWorkout}
                  className="w-full bg-[#D98B2B] hover:bg-[#EAA13F] rounded-2xl p-5 flex justify-center items-center gap-3 transition-colors shadow-lg cursor-pointer"
                >
                  <Play size={20} className="text-[#111113] fill-[#111113]" />
                  <span className="text-base font-bold text-[#111113]">
                    Begin {selectedDay.dayName}
                  </span>
                </button>
              ) : (
                <div className="space-y-6 animate-in fade-in duration-300">
                  {/* Progress Bar */}
                  <div className="flex items-center gap-4">
                    <div className="flex-1 h-1.5 bg-[#23242A] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#D98B2B] transition-all duration-300"
                        style={{
                          width: `${((currentExIdx + 1) / selectedDay.exercises.length) * 100}%`,
                        }}
                      />
                    </div>
                    <span className="text-xs font-mono text-[#85827A]">
                      {currentExIdx + 1} / {selectedDay.exercises.length}
                    </span>
                  </div>

                  {selectedDay.exercises.map((ex: any, exIdx: number) => {
                    if (exIdx !== currentExIdx) return null;
                    const pastExRecord = history[ex.equipmentName];
                    const exNoteState = exerciseNotes[exIdx] || { note: "", imageUrl: "" };

                    return (
                      <div key={exIdx} className="space-y-6">
                        {/* Exercise Banner */}
                        <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div>
                            <div className="flex items-center gap-2 mb-1">
                              <Zap size={14} className="text-[#D98B2B] fill-[#D98B2B]" />
                              <span className="text-xs font-medium text-[#D98B2B]">
                                {selectedDay.dayName}
                              </span>
                            </div>
                            <h2 className="text-2xl md:text-3xl font-bold text-[#F7F5F0]">
                              {ex.equipmentName}
                            </h2>
                          </div>

                          <div className="flex items-center gap-4">
                            <div>
                              <div className="text-[11px] text-[#85827A]">Target</div>
                              <div className="text-sm font-semibold text-[#F7F5F0] font-mono">
                                {ex.targetSets} × {ex.targetReps}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-[#85827A]">Rest</div>
                              <div className="text-sm font-semibold text-[#D98B2B] font-mono">
                                {ex.restSeconds}s
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                router.push(
                                  `/gym/exercise/${encodeURIComponent(ex.equipmentName)}/progress`
                                )
                              }
                              className="px-3.5 py-2 rounded-xl bg-[#111113] border border-[#23242A] hover:border-[#D98B2B]/40 text-xs font-medium text-[#D98B2B] transition-colors cursor-pointer"
                            >
                              History
                            </button>
                          </div>
                        </div>

                        {/* Sets */}
                        <div className="space-y-4">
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
                            const isExpanded = expandedSetNote === noteKey;

                            return (
                              <div
                                key={setIdx}
                                className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-4"
                              >
                                <div className="flex items-center justify-between">
                                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#85827A] font-mono">
                                    Set {setIdx + 1}
                                  </h3>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSaveSet(exIdx, setIdx, "assisted", !setData.assisted)
                                    }
                                    className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                                      setData.assisted
                                        ? "bg-[#D98B2B]/15 border-[#D98B2B] text-[#ffb86c]"
                                        : "bg-[#111113] border-[#23242A] text-[#85827A] hover:text-[#F7F5F0]"
                                    }`}
                                  >
                                    Assisted
                                  </button>
                                </div>

                                {prevData && (
                                  <div className="bg-[#111113] border border-[#23242A] rounded-xl p-3.5 flex items-center justify-between">
                                    <div>
                                      <span className="text-[11px] text-[#85827A] block">
                                        Last session
                                      </span>
                                      <span className="text-sm font-semibold text-[#F7F5F0] font-mono">
                                        {prevData.weightUsed || 0} kg × {prevData.repsDone || 0} reps
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1.5 bg-[#D98B2B]/10 border border-[#D98B2B]/30 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-[#ffb86c]">
                                      <TrendingUp size={13} />
                                      <span>
                                        {(prevData.repsDone || 0) >= ex.targetReps
                                          ? "Increase weight"
                                          : `Target ${ex.targetReps} reps`}
                                      </span>
                                    </div>
                                  </div>
                                )}

                                <div className="grid grid-cols-2 gap-3">
                                  <div className="bg-[#111113] border border-[#23242A] rounded-xl p-3.5">
                                    <div className="text-[11px] text-[#85827A] mb-1">
                                      Weight (kg)
                                    </div>
                                    <input
                                      type="number"
                                      placeholder="0"
                                      value={getWeightText(exIdx, setIdx)}
                                      onChange={(e) =>
                                        handleWeightChange(exIdx, setIdx, e.target.value)
                                      }
                                      className="w-full bg-transparent border-none text-2xl font-bold text-[#F7F5F0] focus:outline-none placeholder:text-[#4A4B53] font-mono"
                                    />
                                  </div>
                                  <div className="bg-[#111113] border border-[#23242A] rounded-xl p-3.5">
                                    <div className="text-[11px] text-[#85827A] mb-1">Reps</div>
                                    <input
                                      type="number"
                                      placeholder="0"
                                      value={setData.repsDone ? String(setData.repsDone) : ""}
                                      onChange={(e) => {
                                        const cleaned = e.target.value.replace(/[^0-9.]/g, "");
                                        handleSaveSet(
                                          exIdx,
                                          setIdx,
                                          "repsDone",
                                          cleaned === "" ? 0 : parseFloat(cleaned) || 0
                                        );
                                      }}
                                      className="w-full bg-transparent border-none text-2xl font-bold text-[#F7F5F0] focus:outline-none placeholder:text-[#4A4B53] font-mono"
                                    />
                                  </div>
                                </div>

                                {setData.assisted && (
                                  <div className="bg-[#D98B2B]/10 border border-[#D98B2B]/30 rounded-xl p-3 flex items-center justify-between">
                                    <span className="text-xs font-medium text-[#ffb86c]">
                                      Assisted at rep #
                                    </span>
                                    <input
                                      type="number"
                                      placeholder="0"
                                      value={
                                        setData.assistedAtRep ? String(setData.assistedAtRep) : ""
                                      }
                                      onChange={(e) =>
                                        handleSaveSet(
                                          exIdx,
                                          setIdx,
                                          "assistedAtRep",
                                          Number(e.target.value)
                                        )
                                      }
                                      className="w-20 bg-[#111113] border border-[#23242A] rounded-lg py-1 px-2 text-center text-sm font-bold text-[#ffb86c] focus:outline-none"
                                    />
                                  </div>
                                )}

                                <div>
                                  <div className="text-[11px] text-[#85827A] mb-2">Rest taken</div>
                                  <div className="flex flex-wrap gap-2">
                                    {["45s", "1.5m", "2m", "3m", "3m+"].map((label) => {
                                      const valMap: any = {
                                        "45s": 45,
                                        "1.5m": 90,
                                        "2m": 120,
                                        "3m": 180,
                                        "3m+": 300,
                                      };
                                      const isSel = setData.restSecondsTaken === valMap[label];
                                      return (
                                        <button
                                          key={label}
                                          type="button"
                                          onClick={() =>
                                            handleSaveSet(
                                              exIdx,
                                              setIdx,
                                              "restSecondsTaken",
                                              valMap[label]
                                            )
                                          }
                                          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                                            isSel
                                              ? "bg-[#D98B2B] border-[#D98B2B] text-[#111113]"
                                              : "bg-[#111113] border-[#23242A] text-[#85827A] hover:text-[#F7F5F0]"
                                          }`}
                                        >
                                          {label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>

                                <div>
                                  {existingNote && !isExpanded && (
                                    <div className="bg-[#111113] border border-[#23242A] rounded-xl p-3 mb-2 text-xs text-[#C5C2BA]">
                                      {existingNote}
                                    </div>
                                  )}
                                  {isExpanded ? (
                                    <div className="bg-[#111113] border border-[#D98B2B]/40 rounded-xl p-3">
                                      <textarea
                                        autoFocus
                                        placeholder="Note for this set..."
                                        value={existingNote}
                                        onChange={(e) =>
                                          handleSaveSetNote(exIdx, setIdx, e.target.value)
                                        }
                                        className="w-full bg-transparent border-none text-xs text-[#F7F5F0] focus:outline-none placeholder:text-[#66635B] resize-none min-h-[54px]"
                                      />
                                      <div className="flex justify-end mt-1">
                                        <button
                                          type="button"
                                          onClick={() => setExpandedSetNote(null)}
                                          className="text-xs font-medium text-[#D98B2B] cursor-pointer"
                                        >
                                          Done
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setExpandedSetNote(noteKey)}
                                      className="text-xs font-medium text-[#D98B2B] hover:text-[#ffb86c] cursor-pointer"
                                    >
                                      {existingNote ? "Edit note" : "+ Add note"}
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Notes & Media */}
                        {(ex.exerciseNote || ex.exerciseImageUrl || pastExRecord?.exerciseNote) && (
                          <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-2">
                            <div className="flex items-center gap-2 text-xs text-[#85827A]">
                              <AlertCircle size={13} />
                              <span>Form Notes</span>
                            </div>
                            <p className="text-xs text-[#D8D5CD]">
                              {ex.exerciseNote || pastExRecord?.exerciseNote}
                            </p>
                            {(ex.exerciseImageUrl || pastExRecord?.exerciseImageUrl) && (
                              <img
                                src={ex.exerciseImageUrl || pastExRecord?.exerciseImageUrl}
                                alt="Exercise reference"
                                className="w-full h-40 object-cover rounded-xl border border-[#23242A]"
                              />
                            )}
                          </div>
                        )}

                        <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-[#85827A]">
                              Exercise Note
                            </span>
                            {!exNoteState.imageUrl && (
                              <button
                                type="button"
                                onClick={() => triggerImagePicker(exIdx)}
                                className="p-1.5 bg-[#111113] rounded-lg border border-[#23242A] hover:bg-[#23242A] cursor-pointer"
                              >
                                <Camera size={14} className="text-[#D98B2B]" />
                              </button>
                            )}
                          </div>
                          <textarea
                            placeholder="Add a note for this exercise..."
                            value={exNoteState.note}
                            onChange={(e) => handleSaveExNote(exIdx, "note", e.target.value)}
                            className="w-full bg-[#111113] border border-[#23242A] rounded-xl p-3 text-xs text-[#F7F5F0] focus:outline-none focus:border-[#D98B2B]/50 min-h-[60px] resize-y"
                          />
                          {exNoteState.imageUrl && (
                            <div className="relative w-full h-40 rounded-xl overflow-hidden border border-[#23242A]">
                              <img
                                src={exNoteState.imageUrl}
                                alt="Live visual"
                                className="w-full h-full object-cover"
                              />
                              <button
                                type="button"
                                onClick={() => handleSaveExNote(exIdx, "imageUrl", "")}
                                className="absolute top-2 right-2 bg-black/60 hover:bg-black/80 p-1.5 rounded-lg"
                              >
                                <X size={14} className="text-white" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Bar */}
      {!loading && active && selectedDay && selectedDay.exercises && (
        <div className="absolute bottom-0 left-0 right-0 p-4 md:p-5 bg-[#111113]/95 backdrop-blur-md border-t border-[#23242A] flex gap-3">
          <button
            type="button"
            onClick={() => setCurrentExIdx((prev) => Math.max(0, prev - 1))}
            disabled={currentExIdx === 0}
            className="flex-1 h-12 bg-[#17171A] border border-[#23242A] hover:bg-[#23242A] rounded-xl flex items-center justify-center disabled:opacity-40 transition-colors cursor-pointer"
          >
            <ChevronLeft size={20} className="text-[#C5C2BA]" />
          </button>

          {currentExIdx < selectedDay.exercises.length - 1 ? (
            <button
              type="button"
              onClick={() => setCurrentExIdx((prev) => prev + 1)}
              className="flex-[3] h-12 bg-[#D98B2B] hover:bg-[#EAA13F] rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <span className="text-[#111113] font-bold text-sm">Next Exercise</span>
              <ChevronRight size={18} className="text-[#111113]" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void finishWorkout()}
              disabled={saving}
              className="flex-[3] h-12 bg-[#D98B2B] hover:bg-[#EAA13F] rounded-xl flex items-center justify-center gap-2 transition-all disabled:opacity-70 cursor-pointer"
            >
              {saving ? (
                <div className="w-5 h-5 rounded-full border-2 border-[#111113] border-t-transparent animate-spin" />
              ) : (
                <>
                  <Save size={16} className="text-[#111113]" />
                  <span className="text-[#111113] font-bold text-sm">Finish Session</span>
                </>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function LiveSessionPage() {
  return (
    <Suspense fallback={<div className="p-8 text-[#85827A]">Loading...</div>}>
      <LiveSessionInner />
    </Suspense>
  );
}
