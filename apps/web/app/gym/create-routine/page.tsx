"use client";

import { appNotify } from "@/components/ui/ConfirmDialog";

import { useState, useEffect, useLayoutEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Trash2,
  Plus,
  X,
  Search,
  ArrowUp,
  ArrowDown,
  Image as ImageIcon,
} from "lucide-react";
import { CACHE_TTLS, getCacheEntry, setCacheEntry } from "@/lib/clientCache";
import { submitWithOfflineFallback } from "@/lib/offlineSyncQueue";

function CreateRoutineInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = searchParams.get("id");

  const [gyms, setGyms] = useState<any[]>([]);
  const [selectedGym, setSelectedGym] = useState<string | null>(null);
  const [routineName, setRoutineName] = useState("");
  const [splitDays, setSplitDays] = useState([{ dayName: "", exercises: [] as any[] }]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [modalVisible, setModalVisible] = useState(false);
  const [currentDayIdx, setCurrentDayIdx] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [activeUploadContext, setActiveUploadContext] = useState<{
    dayIdx: number;
    exIdx: number;
  } | null>(null);

  const applyInitial = (invData: any, routinesList: any[] | null) => {
    const userGyms = invData?.userGyms || [];
    setGyms(userGyms);
    if (id && Array.isArray(routinesList)) {
      const routine = routinesList.find((r: any) => r._id === id);
      if (routine) {
        setRoutineName(routine.routineName || "");
        setSelectedGym(routine.gymId);
        setSplitDays(routine.splitDays || [{ dayName: "", exercises: [] }]);
        return;
      }
    }
    if (!selectedGym && userGyms.length > 0) {
      setSelectedGym(userGyms[0]._id);
    }
  };

  const useIsomorphicLayoutEffect =
    typeof window !== "undefined" ? useLayoutEffect : useEffect;

  useIsomorphicLayoutEffect(() => {
    const cInv = getCacheEntry<any>("gym:inventory")?.data;
    const cRout = getCacheEntry<any[]>("gym:routines")?.data || null;
    if (cInv) {
      applyInitial(cInv, cRout);
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setLoading(false);
      return;
    }
    const cInvFresh = getCacheEntry("gym:inventory")?.isFresh;
    const cRoutFresh = !id || getCacheEntry("gym:routines")?.isFresh;
    if (cInvFresh && cRoutFresh) return;

    Promise.all([
      fetch("/api/gym/inventory").then((r) => (r.ok ? r.json() : null)),
      id ? fetch("/api/gym/routines").then((r) => (r.ok ? r.json() : null)) : Promise.resolve(null),
    ])
      .then(([invData, routinesData]) => {
        if (invData) {
          setCacheEntry("gym:inventory", invData, {
            ...CACHE_TTLS.gym,
            tags: ["gym", "vitals"],
          });
        }
        if (Array.isArray(routinesData)) {
          setCacheEntry("gym:routines", routinesData, {
            ...CACHE_TTLS.gym,
            tags: ["gym", "vitals"],
          });
        }
        applyInitial(invData, routinesData);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [id]);

  const handleSave = async () => {
    if (!routineName.trim() || !selectedGym) {
      return appNotify({ title: "Missing details", message: "Please select a gym and name your routine.", tone: "error" });
    }
    const validDays = splitDays.filter((d) => d.dayName.trim().length > 0);
    if (validDays.length === 0) return appNotify({ title: "Add a split day", message: "Add at least one split day.", tone: "error" });

    setSaving(true);
    try {
      const url = id ? `/api/gym/routines/${id}` : "/api/gym/routines";
      const method = id ? "PATCH" : "POST";
      const payload = {
        gymId: selectedGym,
        routineName: routineName.trim(),
        splitDays: validDays,
      };

      const res = await submitWithOfflineFallback({
        domain: "gym",
        endpoint: url,
        method,
        body: payload,
        invalidateTags: ["gym", "vitals"],
      });

      if (res.ok) {
        const prev = getCacheEntry<any[]>("gym:routines")?.data || [];
        const saved = res.data?._id
          ? res.data
          : { _id: id || `offline_routine_${Date.now()}`, ...payload };
        const next = id
          ? prev.map((r) => (r._id === id ? saved : r))
          : [saved, ...prev];
        setCacheEntry("gym:routines", next, {
          ...CACHE_TTLS.gym,
          tags: ["gym", "vitals"],
        });
        router.push("/vitals?view=gym");
      } else {
        appNotify({ title: "Couldn't save routine", message: res.error || "Please try again.", tone: "error" });
      }
    } finally {
      setSaving(false);
    }
  };

  const addDay = () => setSplitDays([...splitDays, { dayName: "", exercises: [] }]);

  const removeDay = (idx: number) => {
    const updated = [...splitDays];
    updated.splice(idx, 1);
    setSplitDays(updated);
  };

  const updateDayName = (idx: number, name: string) => {
    const updated = [...splitDays];
    updated[idx].dayName = name;
    setSplitDays(updated);
  };

  const openExerciseModal = (idx: number) => {
    setCurrentDayIdx(idx);
    setModalVisible(true);
  };

  const addExercise = (equipmentName: string) => {
    if (currentDayIdx === null) return;
    const updated = [...splitDays];
    updated[currentDayIdx].exercises.push({
      equipmentName,
      targetSets: 3,
      targetReps: 10,
      restSeconds: 90,
      exerciseNote: "",
      exerciseImageUrl: "",
    });
    setSplitDays(updated);
    setModalVisible(false);
    setSearchQuery("");
  };

  const removeExercise = (dayIdx: number, exIdx: number) => {
    const updated = [...splitDays];
    updated[dayIdx].exercises.splice(exIdx, 1);
    setSplitDays(updated);
  };

  const moveExercise = (dayIdx: number, exIdx: number, direction: "up" | "down") => {
    const updated = [...splitDays];
    const exercises = updated[dayIdx].exercises;
    if (direction === "up" && exIdx > 0) {
      [exercises[exIdx], exercises[exIdx - 1]] = [exercises[exIdx - 1], exercises[exIdx]];
    } else if (direction === "down" && exIdx < exercises.length - 1) {
      [exercises[exIdx], exercises[exIdx + 1]] = [exercises[exIdx + 1], exercises[exIdx]];
    }
    setSplitDays(updated);
  };

  const updateExercise = (dayIdx: number, exIdx: number, field: string, value: any) => {
    const updated = [...splitDays];
    updated[dayIdx].exercises[exIdx][field] = value;
    setSplitDays(updated);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!activeUploadContext || !e.target.files || e.target.files.length === 0) return;
    const file = e.target.files[0];

    const reader = new FileReader();
    reader.onloadend = async () => {
      const base64Img = reader.result as string;
      setLoading(true);
      try {
        const res = await fetch("/api/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ file: base64Img, folder: "gym-routine-notes" }),
        });
        if (res.ok) {
          const data = await res.json();
          updateExercise(
            activeUploadContext.dayIdx,
            activeUploadContext.exIdx,
            "exerciseImageUrl",
            data.url
          );
        } else {
          appNotify({ title: "Upload failed", message: "Could not upload image.", tone: "error" });
        }
      } catch {
        appNotify({ title: "Offline", message: "Image upload requires an internet connection.", tone: "error" });
      } finally {
        setLoading(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
        setActiveUploadContext(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const triggerImagePicker = (dayIdx: number, exIdx: number) => {
    setActiveUploadContext({ dayIdx, exIdx });
    if (fileInputRef.current) fileInputRef.current.click();
  };

  const currentGym = gyms.find((g) => g._id === selectedGym);
  const currentGymEquipment = [
    ...(currentGym?.selectedPreSeeded || []),
    ...(currentGym?.customEquipment?.map((c: any) => c.name) || []),
  ];

  const filteredEquipment = currentGymEquipment.filter((e: string) =>
    e.toLowerCase().includes(searchQuery.toLowerCase())
  );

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
            onClick={() => router.push("/vitals?view=gym")}
            className="flex items-center justify-center w-9 h-9 rounded-full bg-[#17171A] border border-[#23242A] hover:bg-[#23242A] transition-colors cursor-pointer"
          >
            <ArrowLeft size={16} className="text-[#C5C2BA]" />
          </button>
          <h1 className="text-xl font-bold tracking-tight text-[#F7F5F0]">
            {id ? "Edit Routine" : "Create Routine"}
          </h1>
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="px-5 py-2 bg-[#D98B2B] hover:bg-[#EAA13F] rounded-full text-xs font-semibold text-[#111113] transition-colors disabled:opacity-50 cursor-pointer"
        >
          {saving ? "Saving..." : "Save"}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-6 md:px-10 py-8 custom-h-scrollbar">
        <div className="max-w-4xl mx-auto space-y-8">
          {/* Routine Name */}
          <div>
            <div className="text-xs font-medium text-[#85827A] mb-2">Routine Name</div>
            <input
              placeholder="e.g. Push Pull Legs"
              value={routineName}
              onChange={(e) => setRoutineName(e.target.value)}
              className="w-full bg-[#17171A] border border-[#23242A] text-[#F7F5F0] px-4 py-3 rounded-xl text-sm font-medium focus:outline-none focus:border-[#D98B2B] placeholder:text-[#66635B]"
            />
          </div>

          {/* Select Gym */}
          <div>
            <div className="text-xs font-medium text-[#85827A] mb-2">Gym Environment</div>
            {loading ? (
              <div className="w-7 h-7 rounded-full border-2 border-[#D98B2B] border-t-transparent animate-spin my-4" />
            ) : gyms.length === 0 ? (
              <button
                type="button"
                onClick={() => router.push("/gym/create-gym")}
                className="px-4 py-2.5 rounded-xl bg-[#17171A] border border-[#23242A] hover:border-[#D98B2B]/40 text-xs font-medium text-[#D98B2B] cursor-pointer"
              >
                + Create a Gym first
              </button>
            ) : (
              <div className="flex flex-wrap gap-2.5">
                {gyms.map((g) => (
                  <button
                    key={g._id}
                    type="button"
                    onClick={() => setSelectedGym(g._id)}
                    className={`px-4 py-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                      selectedGym === g._id
                        ? "bg-[#D98B2B]/15 border-[#D98B2B] text-[#ffb86c]"
                        : "bg-[#17171A] border-[#23242A] text-[#85827A] hover:text-[#F7F5F0]"
                    }`}
                  >
                    {g.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="h-px bg-[#23242A] w-full" />

          {/* Split Days */}
          <div className="space-y-6">
            <div className="text-xs font-medium text-[#85827A]">Split Days</div>

            <div className="space-y-6">
              {splitDays.map((day, idx) => (
                <div
                  key={idx}
                  className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 md:p-6 space-y-5"
                >
                  <div className="flex justify-between items-center pb-4 border-b border-[#23242A]">
                    <input
                      placeholder="Day Name (e.g. Push, Pull, Legs)"
                      value={day.dayName}
                      onChange={(e) => updateDayName(idx, e.target.value)}
                      className="bg-transparent border-none text-[#F7F5F0] text-lg font-bold focus:outline-none placeholder:text-[#66635B] w-full max-w-sm"
                    />
                    <button
                      type="button"
                      onClick={() => removeDay(idx)}
                      className="w-8 h-8 rounded-lg bg-[#111113] border border-[#23242A] hover:text-rose-400 hover:border-rose-500/30 flex items-center justify-center transition-colors text-[#85827A] cursor-pointer"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>

                  <div className="space-y-4">
                    {day.exercises.map((ex, eIdx) => (
                      <div
                        key={eIdx}
                        className="bg-[#111113] border border-[#23242A] rounded-xl p-4 space-y-4"
                      >
                        <div className="flex justify-between items-center">
                          <div className="flex items-center gap-2.5">
                            <span className="text-[#D98B2B] font-bold text-sm font-mono">
                              {eIdx + 1}.
                            </span>
                            <h3 className="text-[#F7F5F0] font-semibold text-sm">
                              {ex.equipmentName}
                            </h3>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => moveExercise(idx, eIdx, "up")}
                              disabled={eIdx === 0}
                              className="w-7 h-7 rounded-lg bg-[#17171A] flex items-center justify-center text-[#85827A] hover:text-[#F7F5F0] disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveExercise(idx, eIdx, "down")}
                              disabled={eIdx === day.exercises.length - 1}
                              className="w-7 h-7 rounded-lg bg-[#17171A] flex items-center justify-center text-[#85827A] hover:text-[#F7F5F0] disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeExercise(idx, eIdx)}
                              className="w-7 h-7 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 flex items-center justify-center ml-1 cursor-pointer"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-3">
                          <div>
                            <div className="text-[11px] text-[#85827A] mb-1">Sets</div>
                            <input
                              type="number"
                              value={ex.targetSets}
                              onChange={(e) =>
                                updateExercise(idx, eIdx, "targetSets", Number(e.target.value))
                              }
                              className="w-full bg-[#17171A] border border-[#23242A] rounded-lg py-2 text-center text-[#F7F5F0] font-semibold text-sm focus:outline-none focus:border-[#D98B2B] font-mono"
                            />
                          </div>
                          <div>
                            <div className="text-[11px] text-[#85827A] mb-1">Reps</div>
                            <input
                              type="number"
                              value={ex.targetReps}
                              onChange={(e) =>
                                updateExercise(idx, eIdx, "targetReps", Number(e.target.value))
                              }
                              className="w-full bg-[#17171A] border border-[#23242A] rounded-lg py-2 text-center text-[#F7F5F0] font-semibold text-sm focus:outline-none focus:border-[#D98B2B] font-mono"
                            />
                          </div>
                          <div>
                            <div className="text-[11px] text-[#85827A] mb-1">Rest (s)</div>
                            <input
                              type="number"
                              value={ex.restSeconds}
                              onChange={(e) =>
                                updateExercise(idx, eIdx, "restSeconds", Number(e.target.value))
                              }
                              className="w-full bg-[#17171A] border border-[#23242A] rounded-lg py-2 text-center text-[#F7F5F0] font-semibold text-sm focus:outline-none focus:border-[#D98B2B] font-mono"
                            />
                          </div>
                        </div>

                        <div className="space-y-2">
                          <textarea
                            placeholder="Optional form cues..."
                            value={ex.exerciseNote || ""}
                            onChange={(e) =>
                              updateExercise(idx, eIdx, "exerciseNote", e.target.value)
                            }
                            className="w-full bg-[#17171A] border border-[#23242A] rounded-lg p-3 text-xs text-[#D8D5CD] min-h-[60px] focus:outline-none focus:border-[#D98B2B] resize-y"
                          />
                          {ex.exerciseImageUrl ? (
                            <div className="relative w-full h-36 rounded-lg overflow-hidden border border-[#23242A]">
                              <img
                                src={ex.exerciseImageUrl}
                                alt="Form visual"
                                className="w-full h-full object-cover"
                              />
                              <button
                                type="button"
                                onClick={() => updateExercise(idx, eIdx, "exerciseImageUrl", "")}
                                className="absolute top-2 right-2 bg-black/60 p-1.5 rounded-lg"
                              >
                                <X size={13} className="text-white" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => triggerImagePicker(idx, eIdx)}
                              className="inline-flex items-center gap-1.5 bg-[#17171A] border border-[#23242A] hover:border-[#D98B2B]/40 px-3 py-1.5 rounded-lg text-xs text-[#D98B2B] cursor-pointer"
                            >
                              <ImageIcon size={14} />
                              <span>Attach Photo</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}

                    <button
                      type="button"
                      onClick={() => openExerciseModal(idx)}
                      className="w-full py-3.5 rounded-xl border border-dashed border-[#2A2B33] hover:border-[#D98B2B]/50 hover:bg-[#D98B2B]/5 flex items-center justify-center gap-2 transition-colors text-xs font-medium text-[#85827A] hover:text-[#ffb86c] cursor-pointer"
                    >
                      <Plus size={15} />
                      <span>Add Exercise</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={addDay}
              className="w-full bg-[#17171A] border border-[#23242A] hover:border-[#D98B2B]/40 p-4 rounded-2xl flex items-center justify-center gap-2 transition-colors text-xs font-semibold text-[#D98B2B] cursor-pointer"
            >
              <Plus size={16} />
              <span>Add Split Day</span>
            </button>
          </div>
        </div>
      </div>

      {/* Equipment Selector Modal */}
      {modalVisible && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-xl bg-[#17171A] max-h-[80vh] rounded-2xl border border-[#23242A] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-[#23242A] flex justify-between items-center">
              <h2 className="text-base font-bold text-[#F7F5F0]">Select Exercise</h2>
              <button
                type="button"
                onClick={() => setModalVisible(false)}
                className="p-1.5 bg-[#111113] rounded-lg border border-[#23242A] text-[#85827A] hover:text-[#F7F5F0] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-4 border-b border-[#23242A]">
              <div className="bg-[#111113] border border-[#23242A] rounded-xl px-3.5 flex items-center h-10">
                <Search size={16} className="text-[#85827A] shrink-0" />
                <input
                  placeholder="Search equipment..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="bg-transparent border-none text-[#F7F5F0] text-xs focus:outline-none w-full h-full ml-2.5 placeholder:text-[#66635B]"
                  autoFocus
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 custom-h-scrollbar">
              {filteredEquipment.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#85827A]">
                  No matching equipment in this gym.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {filteredEquipment.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => addExercise(item)}
                      className="w-full flex items-center justify-between p-3.5 rounded-xl hover:bg-[#23242A] transition-colors text-left cursor-pointer"
                    >
                      <span className="text-sm font-medium text-[#F7F5F0]">{item}</span>
                      <Plus size={15} className="text-[#D98B2B]" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function CreateRoutinePage() {
  return (
    <Suspense fallback={<div className="p-8 text-[#85827A]">Loading...</div>}>
      <CreateRoutineInner />
    </Suspense>
  );
}
