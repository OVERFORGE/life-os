"use client";

import React, { useState, useCallback, useEffect, useLayoutEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Trash2,
  Coffee,
  Sun,
  Moon,
  Apple,
  Activity,
  Zap,
  BookOpen,
  Layers,
  X,
  Plus,
  Minus,
  Check,
  Search,
} from "lucide-react";
import { useReactiveInvalidation } from "@/features/runtime/hooks/useReactiveInvalidation";
import { CACHE_TTLS, getCacheEntry, setCacheEntry } from "@/lib/clientCache";
import { submitWithOfflineFallback } from "@/lib/offlineSyncQueue";

function getLocalDateString() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const MEAL_ICONS: Record<string, any> = {
  breakfast: Coffee,
  lunch: Sun,
  dinner: Moon,
  snack: Apple,
};

type SheetMode = null | "library" | "template";

function scaledMacros(macros: any, baseWeight: number, amount: number) {
  if (!macros || !baseWeight) return { calories: 0, protein: 0, carbs: 0, fats: 0 };
  const r = amount / baseWeight;
  return {
    calories: Math.round((macros.calories || 0) * r),
    protein: Math.round((macros.protein || 0) * r * 10) / 10,
    carbs: Math.round((macros.carbs || 0) * r * 10) / 10,
    fats: Math.round((macros.fats || 0) * r * 10) / 10,
  };
}

function MacroChip({
  label,
  value,
  unit = "g",
}: {
  label: string;
  value: number;
  unit?: string;
}) {
  return (
    <div className="flex flex-col items-center flex-1">
      <div className="text-lg font-bold text-[#F7F5F0] font-mono">
        {value}
        {unit}
      </div>
      <div className="text-[10px] font-medium text-[#85827A] uppercase tracking-wider mt-0.5">
        {label}
      </div>
    </div>
  );
}

function DailyLogContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const dateParam = searchParams?.get("date");

  const [log, setLog] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [library, setLibrary] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [sheetMode, setSheetMode] = useState<SheetMode>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedFood, setSelectedFood] = useState<any | null>(null);
  const [selectedMealType, setSelectedMealType] = useState<
    "breakfast" | "lunch" | "dinner" | "snack"
  >("snack");
  const [logAmount, setLogAmount] = useState("100");
  const [logQuantity, setLogQuantity] = useState(1);
  const [isLogging, setIsLogging] = useState(false);

  const today = getLocalDateString();
  const targetDate = dateParam || today;
  const isToday = targetDate === today;

  const useIsomorphicLayoutEffect =
    typeof window !== "undefined" ? useLayoutEffect : useEffect;

  useIsomorphicLayoutEffect(() => {
    const cLog = getCacheEntry<any>(`nutrition:log:${targetDate}`);
    if (cLog?.data) {
      setLog(cLog.data);
      setLoading(false);
    }
    const cLib = getCacheEntry<any[]>("nutrition:library");
    if (cLib?.data) setLibrary(cLib.data);
    const cTpl = getCacheEntry<any[]>("nutrition:templates");
    if (cTpl?.data) setTemplates(cTpl.data);
  }, [targetDate]);

  const loadLog = useCallback(
    async (force = false) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setLoading(false);
        return;
      }
      const needLog = force || !getCacheEntry(`nutrition:log:${targetDate}`)?.isFresh;
      const needLib = force || !getCacheEntry("nutrition:library")?.isFresh;
      const needTpl = force || !getCacheEntry("nutrition:templates")?.isFresh;
      if (!needLog && !needLib && !needTpl) {
        setLoading(false);
        return;
      }

      try {
        const [logRes, libRes, tplRes] = await Promise.allSettled([
          needLog ? fetch(`/api/nutrition/log?date=${targetDate}`) : Promise.resolve(null),
          needLib ? fetch("/api/nutrition/library") : Promise.resolve(null),
          needTpl ? fetch("/api/nutrition/templates") : Promise.resolve(null),
        ]);

        if (logRes.status === "fulfilled" && logRes.value && logRes.value.ok) {
          const data = await logRes.value.json();
          const nextLog = data.log || {
            date: targetDate,
            meals: [],
            dailyTotals: { calories: 0, protein: 0, carbs: 0, fats: 0 },
          };
          setLog(nextLog);
          setCacheEntry(`nutrition:log:${targetDate}`, nextLog, {
            ...CACHE_TTLS.nutrition,
            tags: ["nutrition", "vitals", "daily-log"],
          });
        }
        if (libRes.status === "fulfilled" && libRes.value && libRes.value.ok) {
          const data = await libRes.value.json();
          const foods = data.foods || [];
          setLibrary(foods);
          setCacheEntry("nutrition:library", foods, {
            ...CACHE_TTLS.nutrition,
            tags: ["nutrition", "vitals"],
          });
        }
        if (tplRes.status === "fulfilled" && tplRes.value && tplRes.value.ok) {
          const data = await tplRes.value.json();
          const tpls = data.templates || [];
          setTemplates(tpls);
          setCacheEntry("nutrition:templates", tpls, {
            ...CACHE_TTLS.nutrition,
            tags: ["nutrition", "vitals"],
          });
        }
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    },
    [targetDate]
  );

  useEffect(() => {
    void loadLog(false);
  }, [loadLog]);

  useReactiveInvalidation({
    tags: ["nutrition", "daily-log", "dashboard", "vitals"],
    onInvalidate: () => void loadLog(true),
  });

  const persistMeals = async (nextMealsForUi: any[]) => {
    const dailyTotals = nextMealsForUi.reduce(
      (acc: any, ml: any) => ({
        calories: acc.calories + (ml.macros?.calories || 0),
        protein: acc.protein + (ml.macros?.protein || 0),
        carbs: acc.carbs + (ml.macros?.carbs || 0),
        fats: acc.fats + (ml.macros?.fats || 0),
      }),
      { calories: 0, protein: 0, carbs: 0, fats: 0 }
    );

    const nextLog = {
      ...(log || { date: targetDate }),
      date: targetDate,
      meals: nextMealsForUi,
      dailyTotals,
    };
    setLog(nextLog);
    setCacheEntry(`nutrition:log:${targetDate}`, nextLog, {
      ...CACHE_TTLS.nutrition,
      tags: ["nutrition", "vitals", "daily-log"],
    });

    const sanitizedMeals = nextMealsForUi.map((ml: any) => ({
      mealType: ml.mealType || "snack",
      foodItemId:
        typeof ml.foodItemId === "object"
          ? ml.foodItemId._id || ml.foodItemId
          : ml.foodItemId,
      amount: ml.amount || 100,
      macros: ml.macros,
    }));

    const res = await submitWithOfflineFallback({
      domain: "nutrition",
      endpoint: "/api/nutrition/log",
      method: "POST",
      body: { date: targetDate, meals: sanitizedMeals, dailyTotals },
      coalesceKey: `nutrition_log:${targetDate}`,
      invalidateTags: ["nutrition", "vitals", "daily-log", "dashboard"],
    });

    if (!res.ok) {
      throw new Error(res.error || "Failed to save nutrition log");
    }
  };

  const deleteMeal = async (mealIndex: number) => {
    if (!log) return;
    setDeletingId(`${mealIndex}`);
    try {
      const newMeals = (log.meals || []).filter((_: any, i: number) => i !== mealIndex);
      await persistMeals(newMeals);
    } catch (e) {
      console.error(e);
    } finally {
      setDeletingId(null);
    }
  };

  const confirmLogFood = async () => {
    if (!selectedFood) return;
    const amt = parseInt(logAmount, 10) || 100;
    setIsLogging(true);
    try {
      const m = scaledMacros(selectedFood.macros, selectedFood.baseWeight, amt);
      const added = Array.from({ length: logQuantity }, () => ({
        mealType: selectedMealType,
        foodItemId: selectedFood,
        amount: amt,
        macros: m,
      }));
      await persistMeals([...(log?.meals || []), ...added]);
      setSheetMode(null);
      setSelectedFood(null);
      setLogQuantity(1);
    } catch (e) {
      console.error(e);
    } finally {
      setIsLogging(false);
    }
  };

  const logWholeTemplate = async (template: any) => {
    setIsLogging(true);
    try {
      const added: any[] = [];
      for (const m of template.meals || []) {
        const food = typeof m.foodItemId === "object" ? m.foodItemId : null;
        const id = food?._id || m.foodItemId;
        if (!id) continue;
        const resolved =
          food && food.macros
            ? food
            : library.find((f) => String(f._id) === String(id));
        if (!resolved?.macros) continue;
        const amt = m.customAmount || resolved.baseWeight || 100;
        const scaled = scaledMacros(resolved.macros, resolved.baseWeight, amt);
        added.push({
          mealType: m.mealType || "snack",
          foodItemId: resolved,
          amount: amt,
          macros: scaled,
        });
      }
      if (added.length > 0) {
        await persistMeals([...(log?.meals || []), ...added]);
      }
      setSheetMode(null);
    } catch (e) {
      console.error(e);
    } finally {
      setIsLogging(false);
    }
  };

  const closeSheet = () => {
    setSheetMode(null);
    setSelectedFood(null);
    setSearchQuery("");
  };

  const totals = log?.dailyTotals || { calories: 0, protein: 0, carbs: 0, fats: 0 };
  const meals: any[] = log?.meals || [];

  const grouped: Record<string, { meal: any; index: number }[]> = {};
  meals.forEach((m, i) => {
    const key = m.mealType || "snack";
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push({ meal: m, index: i });
  });

  const mealOrder = ["breakfast", "lunch", "dinner", "snack"];
  const filteredLibrary = library.filter((f) =>
    String(f.name || "")
      .toLowerCase()
      .includes(searchQuery.trim().toLowerCase())
  );

  return (
    <div className="h-full flex flex-col bg-[#111113] text-[#F7F5F0] animate-in fade-in duration-300 w-full relative font-sans">
      {/* Header */}
      <div className="flex items-center gap-3 px-6 md:px-10 pt-6 pb-5 border-b border-[#23242A]">
        <button
          type="button"
          onClick={() => router.push("/vitals?view=nutrition")}
          className="w-9 h-9 rounded-full bg-[#17171A] border border-[#23242A] flex items-center justify-center hover:bg-[#23242A] transition-colors cursor-pointer"
        >
          <ArrowLeft className="text-[#C5C2BA]" size={16} />
        </button>
        <div>
          <h1 className="text-xl font-bold text-[#F7F5F0] tracking-tight">
            {isToday ? "Today's Nutrition" : "Nutrition Log"}
          </h1>
          <p className="text-xs font-mono text-[#85827A]">{targetDate}</p>
        </div>
      </div>

      {loading && !log ? (
        <div className="flex-1 flex justify-center items-center">
          <div className="w-7 h-7 rounded-full border-2 border-[#D98B2B] border-t-transparent animate-spin" />
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto px-6 md:px-10 py-6 custom-h-scrollbar pb-28">
          <div className="max-w-4xl mx-auto space-y-6">
            {/* Daily Totals Card */}
            <div className="bg-[#17171A] rounded-2xl border border-[#23242A] p-6">
              <div className="flex items-center gap-2 mb-4">
                <Activity className="text-[#D98B2B]" size={15} />
                <span className="text-xs font-semibold text-[#85827A] uppercase tracking-wider">
                  Daily Totals
                </span>
              </div>

              <div className="flex items-baseline mb-6">
                <span className="text-4xl font-bold text-[#F7F5F0] font-mono">
                  {Math.round(totals.calories)}
                </span>
                <span className="text-xs font-semibold text-[#D98B2B] ml-2 tracking-wider">
                  KCAL
                </span>
              </div>

              <div className="flex justify-between items-center pt-4 border-t border-[#23242A]">
                <MacroChip label="Protein" value={Math.round(totals.protein || 0)} />
                <div className="w-px h-8 bg-[#23242A]" />
                <MacroChip label="Carbs" value={Math.round(totals.carbs || 0)} />
                <div className="w-px h-8 bg-[#23242A]" />
                <MacroChip label="Fats" value={Math.round(totals.fats || 0)} />
              </div>
            </div>

            {/* Meals */}
            {meals.length === 0 ? (
              <div className="flex flex-col items-center justify-center p-10 bg-[#17171A] rounded-2xl border border-[#23242A]">
                <Zap className="text-[#85827A] mb-3" size={32} />
                <div className="text-sm font-semibold text-[#F7F5F0] mb-1">
                  Nothing logged yet
                </div>
                <div className="text-xs text-[#85827A] text-center">
                  Use the buttons below to log from your food library or apply a template.
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                {mealOrder
                  .filter((key) => grouped[key])
                  .map((key) => {
                    const Icon = MEAL_ICONS[key] || Apple;
                    return (
                      <div key={key} className="space-y-2.5">
                        <div className="flex items-center gap-2 ml-1">
                          <Icon className="text-[#D98B2B]" size={14} />
                          <span className="text-xs font-semibold text-[#D98B2B] uppercase tracking-wider">
                            {key}
                          </span>
                        </div>

                        <div className="space-y-2">
                          {grouped[key].map(({ meal: m, index: i }) => {
                            const foodName =
                              typeof m.foodItemId === "object"
                                ? m.foodItemId?.name
                                : m.name || "Food Item";
                            return (
                              <div
                                key={i}
                                className="flex items-center bg-[#17171A] rounded-xl p-4 border border-[#23242A]"
                              >
                                <div className="flex-1 min-w-0">
                                  <div className="text-sm font-semibold text-[#F7F5F0] mb-1 truncate">
                                    {foodName}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#85827A] font-mono">
                                    <span className="bg-[#111113] px-2 py-0.5 rounded border border-[#23242A] text-[#D8D5CD]">
                                      {m.amount}g
                                    </span>
                                    <span>{Math.round(m.macros?.calories || 0)} kcal</span>
                                    <span>· {Math.round(m.macros?.protein || 0)}g P</span>
                                    <span>· {Math.round(m.macros?.carbs || 0)}g C</span>
                                    <span>· {Math.round(m.macros?.fats || 0)}g F</span>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void deleteMeal(i)}
                                  disabled={deletingId === `${i}`}
                                  className="w-8 h-8 rounded-lg bg-[#111113] border border-[#23242A] flex items-center justify-center hover:bg-rose-500/10 hover:border-rose-500/30 hover:text-rose-400 transition-colors ml-3 text-[#85827A] disabled:opacity-50 cursor-pointer"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Quick Actions Footer */}
      <div className="absolute bottom-0 left-0 right-0 p-4 md:px-10 bg-[#111113]/95 backdrop-blur-md border-t border-[#23242A] flex gap-3">
        <button
          type="button"
          onClick={() => setSheetMode("library")}
          className="flex-1 py-3 bg-[#D98B2B] hover:bg-[#EAA13F] rounded-xl text-[#111113] font-semibold text-sm transition-colors cursor-pointer"
        >
          Log Food
        </button>
        <button
          type="button"
          onClick={() => setSheetMode("template")}
          className="flex-1 py-3 bg-[#17171A] border border-[#23242A] hover:bg-[#23242A] rounded-xl text-[#F7F5F0] font-semibold text-sm transition-colors cursor-pointer"
        >
          Use Template
        </button>
      </div>

      {/* SHEET OVERLAYS */}
      {sheetMode !== null && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end">
          <div className="absolute inset-0 bg-black/75 backdrop-blur-sm" onClick={closeSheet} />

          <div className="relative w-full max-w-2xl mx-auto bg-[#17171A] border-t border-[#23242A] rounded-t-3xl max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between p-5 border-b border-[#23242A]">
              <h2 className="text-base font-bold text-[#F7F5F0]">
                {sheetMode === "library"
                  ? selectedFood
                    ? "Set Amount"
                    : "From Food Library"
                  : "Apply Day Template"}
              </h2>
              <button
                type="button"
                onClick={closeSheet}
                className="w-8 h-8 rounded-full bg-[#111113] border border-[#23242A] flex items-center justify-center hover:bg-[#23242A] text-[#85827A] hover:text-[#F7F5F0] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 custom-h-scrollbar">
              {sheetMode === "library" && !selectedFood && (
                <div className="space-y-3">
                  <div className="bg-[#111113] border border-[#23242A] rounded-xl px-3.5 flex items-center h-10 mb-2">
                    <Search size={15} className="text-[#85827A] shrink-0" />
                    <input
                      placeholder="Search saved foods..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="bg-transparent border-none text-xs text-[#F7F5F0] focus:outline-none w-full ml-2 placeholder:text-[#66635B]"
                      autoFocus
                    />
                  </div>

                  {filteredLibrary.length === 0 ? (
                    <div className="text-center py-10">
                      <BookOpen className="text-[#85827A] mx-auto mb-3" size={32} />
                      <p className="text-xs text-[#85827A]">
                        {library.length === 0
                          ? "Your food library is empty. Add foods in Food Library."
                          : "No matching foods found."}
                      </p>
                    </div>
                  ) : (
                    filteredLibrary.map((food) => (
                      <button
                        key={food._id}
                        type="button"
                        onClick={() => {
                          setSelectedFood(food);
                          setLogAmount(String(food.baseWeight || 100));
                          setLogQuantity(1);
                        }}
                        className="w-full flex items-center bg-[#111113] p-3.5 rounded-xl border border-[#23242A] hover:border-[#D98B2B]/40 transition-colors text-left cursor-pointer"
                      >
                        <div className="flex-1">
                          <div className="text-sm font-semibold text-[#F7F5F0] mb-0.5">
                            {food.name}
                          </div>
                          <div className="text-xs text-[#85827A] font-mono">
                            {food.macros?.calories} kcal · {food.macros?.protein}g P · base{" "}
                            {food.baseWeight}g
                          </div>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}

              {sheetMode === "library" && selectedFood && (
                <div className="space-y-5">
                  <button
                    type="button"
                    onClick={() => setSelectedFood(null)}
                    className="text-xs font-semibold text-[#D98B2B] hover:text-[#ffb86c] cursor-pointer"
                  >
                    ← Back
                  </button>

                  <div>
                    <h3 className="text-lg font-bold text-[#F7F5F0]">{selectedFood.name}</h3>
                  </div>

                  {/* Meal Type Selector */}
                  <div className="flex gap-2">
                    {mealOrder.map((mt) => (
                      <button
                        key={mt}
                        type="button"
                        onClick={() => setSelectedMealType(mt as any)}
                        className={`flex-1 py-2 rounded-xl text-xs font-medium capitalize border transition cursor-pointer ${
                          selectedMealType === mt
                            ? "bg-[#D98B2B]/15 border-[#D98B2B] text-[#ffb86c]"
                            : "bg-[#111113] border-[#23242A] text-[#85827A]"
                        }`}
                      >
                        {mt}
                      </button>
                    ))}
                  </div>

                  {(() => {
                    const m = scaledMacros(
                      selectedFood.macros,
                      selectedFood.baseWeight,
                      parseInt(logAmount, 10) || 100
                    );
                    const totalM = {
                      calories: m.calories * logQuantity,
                      protein: Math.round(m.protein * logQuantity * 10) / 10,
                      carbs: Math.round(m.carbs * logQuantity * 10) / 10,
                      fats: Math.round(m.fats * logQuantity * 10) / 10,
                    };
                    return (
                      <div className="flex justify-between bg-[#111113] rounded-xl p-4 border border-[#23242A]">
                        {[
                          { v: totalM.calories, l: "KCAL" },
                          { v: totalM.protein, l: "P" },
                          { v: totalM.carbs, l: "C" },
                          { v: totalM.fats, l: "F" },
                        ].map(({ v, l }) => (
                          <div key={l} className="text-center">
                            <div className="text-lg font-bold text-[#F7F5F0] font-mono">
                              {Math.round(v)}
                              {l !== "KCAL" ? "g" : ""}
                            </div>
                            <div className="text-[10px] text-[#85827A] mt-0.5">{l}</div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}

                  <div className="flex gap-4">
                    <div className="flex-1">
                      <div className="text-[11px] text-[#85827A] text-center mb-2">Grams</div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setLogAmount(String(Math.max(10, (parseInt(logAmount, 10) || 0) - 10)))
                          }
                          className="w-9 h-9 rounded-full bg-[#111113] border border-[#23242A] flex items-center justify-center hover:bg-[#23242A] cursor-pointer"
                        >
                          <Minus className="text-[#C5C2BA]" size={14} />
                        </button>
                        <div className="flex-1 bg-[#111113] rounded-xl border border-[#23242A] py-1.5">
                          <input
                            type="number"
                            value={logAmount}
                            onChange={(e) => setLogAmount(e.target.value)}
                            className="w-full bg-transparent text-center text-base font-bold text-[#F7F5F0] focus:outline-none font-mono"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setLogAmount(String((parseInt(logAmount, 10) || 0) + 10))
                          }
                          className="w-9 h-9 rounded-full bg-[#111113] border border-[#23242A] flex items-center justify-center hover:bg-[#23242A] cursor-pointer"
                        >
                          <Plus className="text-[#C5C2BA]" size={14} />
                        </button>
                      </div>
                    </div>
                    <div className="flex-1">
                      <div className="text-[11px] text-[#85827A] text-center mb-2">Quantity</div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setLogQuantity((q) => Math.max(1, q - 1))}
                          className="w-9 h-9 rounded-full bg-[#111113] border border-[#23242A] flex items-center justify-center hover:bg-[#23242A] cursor-pointer"
                        >
                          <Minus className="text-[#C5C2BA]" size={14} />
                        </button>
                        <div className="flex-1 bg-[#111113] rounded-xl border border-[#23242A] py-2 text-center">
                          <span className="text-base font-bold text-[#F7F5F0] font-mono">
                            {logQuantity}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setLogQuantity((q) => q + 1)}
                          className="w-9 h-9 rounded-full bg-[#111113] border border-[#23242A] flex items-center justify-center hover:bg-[#23242A] cursor-pointer"
                        >
                          <Plus className="text-[#C5C2BA]" size={14} />
                        </button>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void confirmLogFood()}
                    disabled={isLogging}
                    className="w-full py-3.5 rounded-xl bg-[#D98B2B] hover:bg-[#EAA13F] disabled:opacity-50 transition-colors text-[#111113] font-semibold text-sm flex justify-center items-center cursor-pointer"
                  >
                    {isLogging ? "Saving..." : `Log to ${targetDate}`}
                  </button>
                </div>
              )}

              {sheetMode === "template" && (
                <div className="space-y-3">
                  {templates.length === 0 ? (
                    <div className="text-center py-10">
                      <Layers className="text-[#85827A] mx-auto mb-3" size={32} />
                      <p className="text-xs text-[#85827A]">No templates yet.</p>
                    </div>
                  ) : (
                    templates.map((t) => {
                      const tplCals = (t.meals || []).reduce((sum: number, m: any) => {
                        const food =
                          typeof m.foodItemId === "object"
                            ? m.foodItemId
                            : library.find((f) => String(f._id) === String(m.foodItemId));
                        if (!food?.macros) return sum;
                        const r = (m.customAmount || food.baseWeight) / food.baseWeight;
                        return sum + Math.round(food.macros.calories * r);
                      }, 0);
                      return (
                        <button
                          key={t._id}
                          type="button"
                          onClick={() => void logWholeTemplate(t)}
                          disabled={isLogging}
                          className="w-full flex items-center bg-[#111113] p-4 rounded-xl border border-[#23242A] hover:border-[#D98B2B]/40 transition-colors text-left group cursor-pointer"
                        >
                          <div className="flex-1">
                            <div className="text-sm font-semibold text-[#F7F5F0] mb-0.5">
                              {t.name}
                            </div>
                            <div className="text-xs text-[#85827A] font-mono">
                              {t.meals?.length || 0} meals
                              {tplCals > 0 ? ` · ${tplCals} kcal` : ""}
                            </div>
                          </div>
                          <Check
                            className="text-[#D98B2B] opacity-0 group-hover:opacity-100 transition-opacity"
                            size={18}
                          />
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function DailyLogPage() {
  return (
    <Suspense
      fallback={
        <div className="flex-1 flex justify-center items-center h-screen bg-[#111113]">
          <div className="w-7 h-7 rounded-full border-2 border-[#D98B2B] border-t-transparent animate-spin" />
        </div>
      }
    >
      <DailyLogContent />
    </Suspense>
  );
}
