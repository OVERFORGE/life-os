"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  CloudOff,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Utensils,
} from "lucide-react";
import { CACHE_TTLS, setCacheEntry } from "@/lib/clientCache";
import { flushOfflineQueue, submitWithOfflineFallback } from "@/lib/offlineSyncQueue";

interface NutritionHubPanelProps {
  todayStr: string;
  nutritionLog: any | null;
  foodLibrary: any[];
  templates: any[];
  calorieTarget: number;
  pendingSyncCount: number;
  isOnline: boolean;
  onNutritionLogChange: (next: any) => void;
  onRefresh: () => void;
  onToast: (msg: string) => void;
}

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

function computeTotals(meals: any[]) {
  return meals.reduce(
    (acc, ml) => ({
      calories: acc.calories + (ml.macros?.calories || 0),
      protein: acc.protein + (ml.macros?.protein || 0),
      carbs: acc.carbs + (ml.macros?.carbs || 0),
      fats: acc.fats + (ml.macros?.fats || 0),
    }),
    { calories: 0, protein: 0, carbs: 0, fats: 0 }
  );
}

export function NutritionHubPanel({
  todayStr,
  nutritionLog,
  foodLibrary,
  templates,
  calorieTarget,
  pendingSyncCount,
  isOnline,
  onNutritionLogChange,
  onRefresh,
  onToast,
}: NutritionHubPanelProps) {
  const router = useRouter();
  const [syncingNow, setSyncingNow] = useState(false);

  const calTarget = calorieTarget > 0 ? calorieTarget : 2200;
  const proteinTarget = 160;
  const carbTarget = 220;
  const fatTarget = 65;

  const totals = nutritionLog?.dailyTotals || {
    calories: 0,
    protein: 0,
    carbs: 0,
    fats: 0,
  };
  const meals: any[] = nutritionLog?.meals || [];

  const handleSyncNow = async () => {
    if (syncingNow || !isOnline) return;
    setSyncingNow(true);
    try {
      const res = await flushOfflineQueue();
      if (res.synced > 0) {
        onToast(`Synced ${res.synced} nutrition update${res.synced > 1 ? "s" : ""}`);
        onRefresh();
      }
    } finally {
      setSyncingNow(false);
    }
  };

  const persistMeals = async (nextMealsForUi: any[], toastLabel: string) => {
    const dailyTotals = computeTotals(nextMealsForUi);
    const nextLog = {
      ...(nutritionLog || { date: todayStr }),
      date: todayStr,
      meals: nextMealsForUi,
      dailyTotals,
    };
    onNutritionLogChange(nextLog);
    setCacheEntry(`nutrition:log:${todayStr}`, nextLog, {
      ...CACHE_TTLS.nutrition,
      tags: ["nutrition", "vitals", "daily-log"],
    });

    const sanitizedMeals = nextMealsForUi.map((ml: any) => ({
      mealType: ml.mealType || "snack",
      foodItemId:
        typeof ml.foodItemId === "object" ? ml.foodItemId._id || ml.foodItemId : ml.foodItemId,
      amount: ml.amount || 100,
      macros: ml.macros,
    }));

    const res = await submitWithOfflineFallback({
      domain: "nutrition",
      endpoint: "/api/nutrition/log",
      method: "POST",
      body: { date: todayStr, meals: sanitizedMeals, dailyTotals },
      coalesceKey: `nutrition_log:${todayStr}`,
      invalidateTags: ["nutrition", "vitals", "daily-log", "dashboard"],
    });

    if (res.ok) {
      onToast(res.queuedOffline ? `${toastLabel} (saved offline)` : toastLabel);
    } else {
      onToast(res.error || "Failed to save meal");
      onRefresh();
    }
  };

  const handleDeleteMeal = async (idx: number) => {
    const nextMeals = meals.filter((_, i) => i !== idx);
    await persistMeals(nextMeals, "Meal removed");
  };

  const handleQuickAddFood = async (food: any) => {
    const amount = Number(food.baseWeight) || 100;
    const macros = scaledMacros(food.macros, food.baseWeight, amount);
    const nextMeals = [
      ...meals,
      {
        mealType: "snack",
        foodItemId: food,
        amount,
        macros,
      },
    ];
    await persistMeals(nextMeals, `Logged ${food.name}`);
  };

  const handleApplyTemplate = async (template: any) => {
    const added: any[] = [];
    for (const m of template.meals || []) {
      const food = typeof m.foodItemId === "object" ? m.foodItemId : null;
      const id = food?._id || m.foodItemId;
      if (!id) continue;
      const resolved =
        food && food.macros ? food : foodLibrary.find((f) => String(f._id) === String(id));
      if (!resolved?.macros) continue;
      const amount = m.customAmount || resolved.baseWeight || 100;
      const macros = scaledMacros(resolved.macros, resolved.baseWeight, amount);
      added.push({
        mealType: m.mealType || "snack",
        foodItemId: resolved,
        amount,
        macros,
      });
    }
    if (added.length === 0) return;
    await persistMeals([...meals, ...added], `Applied ${template.name}`);
  };

  return (
    <div className="flex flex-col gap-6 animate-in fade-in duration-200">
      {/* Header */}
      <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <Utensils size={16} className="text-[#D98B2B]" />
            <h2 className="text-lg font-bold text-[#F7F5F0]">Nutrition Hub</h2>
            {!isOnline && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] font-medium text-[#ffb86c]">
                <CloudOff size={11} />
                Offline mode
              </span>
            )}
            {pendingSyncCount > 0 && (
              <button
                type="button"
                onClick={handleSyncNow}
                disabled={!isOnline || syncingNow}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#D98B2B]/15 border border-[#D98B2B]/30 text-[11px] font-medium text-[#ffb86c] hover:bg-[#D98B2B]/25 transition cursor-pointer disabled:opacity-60"
              >
                <RefreshCw size={11} className={syncingNow ? "animate-spin" : ""} />
                <span>{pendingSyncCount} pending sync</span>
              </button>
            )}
          </div>
          <p className="text-xs text-[#85827A] mt-1">
            Daily target: {calTarget.toLocaleString()} kcal · {foodLibrary.length} saved foods
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => router.push("/nutrition/library")}
            className="px-3.5 py-2 rounded-xl bg-[#1E1F24] hover:bg-[#282930] border border-[#282930] text-[#F7F5F0] text-xs font-medium flex items-center gap-1.5 transition cursor-pointer"
          >
            <Search size={13} />
            <span>Food Library</span>
          </button>
          <button
            type="button"
            onClick={() => router.push("/nutrition/daily-log")}
            className="px-4 py-2 rounded-xl bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-semibold flex items-center gap-1.5 transition shadow-sm cursor-pointer"
          >
            <Plus size={13} />
            <span>Log Food</span>
          </button>
        </div>
      </div>

      {/* Macro Totals */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-4 flex flex-col gap-2">
          <span className="text-[11px] font-mono uppercase tracking-wider text-[#85827A]">
            Calories
          </span>
          <div className="text-2xl font-bold text-[#F7F5F0]">
            {Math.round(totals.calories)}{" "}
            <span className="text-xs font-normal text-[#85827A]">/ {calTarget}</span>
          </div>
          <div className="w-full bg-[#23242A] h-1.5 rounded-full overflow-hidden">
            <div
              style={{ width: `${Math.min(100, (totals.calories / calTarget) * 100)}%` }}
              className="h-full bg-[#D98B2B] rounded-full transition-all"
            />
          </div>
        </div>

        <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-4 flex flex-col gap-2">
          <span className="text-[11px] font-mono uppercase tracking-wider text-[#85827A]">
            Protein
          </span>
          <div className="text-2xl font-bold text-[#F7F5F0]">
            {Math.round(totals.protein)}g{" "}
            <span className="text-xs font-normal text-[#85827A]">/ {proteinTarget}g</span>
          </div>
          <div className="w-full bg-[#23242A] h-1.5 rounded-full overflow-hidden">
            <div
              style={{ width: `${Math.min(100, (totals.protein / proteinTarget) * 100)}%` }}
              className="h-full bg-emerald-400 rounded-full transition-all"
            />
          </div>
        </div>

        <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-4 flex flex-col gap-2">
          <span className="text-[11px] font-mono uppercase tracking-wider text-[#85827A]">
            Carbs
          </span>
          <div className="text-2xl font-bold text-[#F7F5F0]">
            {Math.round(totals.carbs)}g{" "}
            <span className="text-xs font-normal text-[#85827A]">/ {carbTarget}g</span>
          </div>
          <div className="w-full bg-[#23242A] h-1.5 rounded-full overflow-hidden">
            <div
              style={{ width: `${Math.min(100, (totals.carbs / carbTarget) * 100)}%` }}
              className="h-full bg-sky-400 rounded-full transition-all"
            />
          </div>
        </div>

        <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-4 flex flex-col gap-2">
          <span className="text-[11px] font-mono uppercase tracking-wider text-[#85827A]">
            Fats
          </span>
          <div className="text-2xl font-bold text-[#F7F5F0]">
            {Math.round(totals.fats)}g{" "}
            <span className="text-xs font-normal text-[#85827A]">/ {fatTarget}g</span>
          </div>
          <div className="w-full bg-[#23242A] h-1.5 rounded-full overflow-hidden">
            <div
              style={{ width: `${Math.min(100, (totals.fats / fatTarget) * 100)}%` }}
              className="h-full bg-amber-400 rounded-full transition-all"
            />
          </div>
        </div>
      </div>

      {/* Meals Today + Quick Add */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#F7F5F0]">Meals Today</h3>
            <span className="text-xs text-[#85827A] font-mono">{meals.length} items</span>
          </div>

          {meals.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#85827A]">
              No meals logged today.
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {meals.map((m, idx) => (
                <div
                  key={idx}
                  className="p-3 bg-[#111113] border border-[#23242A] rounded-xl flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#F7F5F0] capitalize truncate">
                      {m.mealType}: {m.foodItemId?.name || m.name || "Food"}
                    </div>
                    <div className="text-[11px] text-[#85827A] font-mono mt-0.5">
                      {m.amount}g · {Math.round(m.macros?.calories || 0)} kcal · P{" "}
                      {Math.round(m.macros?.protein || 0)}g · C{" "}
                      {Math.round(m.macros?.carbs || 0)}g · F{" "}
                      {Math.round(m.macros?.fats || 0)}g
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteMeal(idx)}
                    title="Remove meal"
                    className="p-1.5 rounded-lg text-[#85827A] hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer shrink-0"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Quick Log from Library / Templates (works offline!) */}
        <div className="lg:col-span-5 bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#F7F5F0]">Quick Add</h3>
            <span className="text-xs text-[#85827A]">1-tap log</span>
          </div>

          {templates.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-mono uppercase tracking-wider text-[#85827A] flex items-center gap-1.5">
                <Layers size={11} className="text-[#D98B2B]" />
                <span>Templates</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {templates.slice(0, 4).map((t) => (
                  <button
                    key={t._id}
                    type="button"
                    onClick={() => void handleApplyTemplate(t)}
                    className="px-3 py-1.5 rounded-xl bg-[#111113] border border-[#23242A] hover:border-[#D98B2B]/50 text-xs text-[#F7F5F0] transition cursor-pointer"
                  >
                    + {t.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {foodLibrary.length === 0 ? (
            <div className="py-4 text-xs text-[#85827A]">
              Add foods in the Food Library for 1-tap logging.
            </div>
          ) : (
            <div className="space-y-2">
              {foodLibrary.slice(0, 5).map((f) => (
                <div
                  key={f._id}
                  className="p-2.5 bg-[#111113] border border-[#23242A] rounded-xl flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[#F7F5F0] truncate">{f.name}</div>
                    <div className="text-[11px] text-[#85827A] font-mono">
                      {f.baseWeight}g · {Math.round(f.macros?.calories || 0)} kcal
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleQuickAddFood(f)}
                    className="px-2.5 py-1 rounded-lg bg-[#1E1F24] hover:bg-[#D98B2B] text-[#F7F5F0] hover:text-[#111113] text-xs font-medium transition cursor-pointer shrink-0"
                  >
                    + Add
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
