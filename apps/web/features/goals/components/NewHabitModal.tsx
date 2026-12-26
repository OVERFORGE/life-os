"use client";

import React, { useMemo, useState } from "react";
import { Flame, Trash2, X } from "lucide-react";

interface ActiveGoalOption {
  id: string;
  title: string;
}

interface NewHabitModalProps {
  activeGoals: ActiveGoalOption[];
  onClose: () => void;
  onCreated: () => void;
}

type CategoryId = "fitness" | "focus" | "sleep" | "mind" | "custom";

const SIGNAL_CATEGORIES: Array<{
  id: CategoryId;
  label: string;
  items: Array<{ key: string; label: string }>;
}> = [
  {
    id: "fitness",
    label: "Fitness",
    items: [
      { key: "physical.gym", label: "Gym" },
      { key: "physical.steps", label: "Steps" },
      { key: "physical.calories", label: "Calories" },
      { key: "physical.bodyFeeling", label: "Body readiness" },
    ],
  },
  {
    id: "focus",
    label: "Focus",
    items: [
      { key: "work.deepWorkHours", label: "Deep work" },
      { key: "work.coded", label: "Coding" },
      { key: "work.studied", label: "Studying" },
      { key: "intellect.reading", label: "Reading" },
    ],
  },
  {
    id: "sleep",
    label: "Sleep",
    items: [
      { key: "sleep.hours", label: "Sleep hours" },
      { key: "sleep.quality", label: "Sleep quality" },
      { key: "health.hydration", label: "Hydration" },
      { key: "health.meditation", label: "Meditation" },
    ],
  },
  {
    id: "mind",
    label: "Mind",
    items: [
      { key: "mental.energy", label: "Energy" },
      { key: "mental.focus", label: "Focus quality" },
      { key: "mental.mood", label: "Mood" },
      { key: "mental.stress", label: "Stress" },
    ],
  },
  {
    id: "custom",
    label: "Custom",
    items: [],
  },
];

const PRIORITIES = [
  { id: "low" as const, label: "Low", weight: 1 },
  { id: "medium" as const, label: "Medium", weight: 2 },
  { id: "high" as const, label: "High", weight: 4 },
];

interface DraftSignal {
  key: string;
  label: string;
  priority: "low" | "medium" | "high";
  targetDaysPerWeek: number;
  isCustom?: boolean;
}

const defaultDaysForKey = (key: string) =>
  key === "physical.gym" ? 4 : key === "physical.steps" || key.startsWith("work.") || key.startsWith("intellect.") ? 5 : 7;

export function NewHabitModal({ activeGoals, onClose, onCreated }: NewHabitModalProps) {
  const [title, setTitle] = useState("");
  const [cadence, setCadence] = useState<"daily" | "weekly" | "flexible">("daily");
  const [linkedGoalTitle, setLinkedGoalTitle] = useState("");
  const [activeCat, setActiveCat] = useState<CategoryId>("fitness");
  const [selected, setSelected] = useState<DraftSignal[]>([]);
  const [customName, setCustomName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const shares = useMemo(() => {
    const raw = selected.map((s) => PRIORITIES.find((p) => p.id === s.priority)?.weight || 2);
    const total = raw.reduce((a, b) => a + b, 0);
    if (total <= 0) return {} as Record<string, number>;
    const out: Record<string, number> = {};
    let used = 0;
    selected.forEach((s, idx) => {
      if (idx === selected.length - 1) out[s.key] = Math.max(1, 100 - used);
      else {
        const pct = Math.max(1, Math.round((raw[idx] / total) * 100));
        used += pct;
        out[s.key] = pct;
      }
    });
    return out;
  }, [selected]);

  const toggleSignal = (item: { key: string; label: string }) => {
    setSelected((prev) =>
      prev.some((s) => s.key === item.key)
        ? prev.filter((s) => s.key !== item.key)
        : [...prev, { key: item.key, label: item.label, priority: "medium", targetDaysPerWeek: defaultDaysForKey(item.key) }]
    );
  };

  const addCustom = () => {
    const clean = customName.trim();
    if (!clean) return;
    const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    const key = `custom.${slug || "signal"}`;
    if (!selected.some((s) => s.key === key)) {
      setSelected((prev) => [...prev, { key, label: clean, priority: "medium", targetDaysPerWeek: 7, isCustom: true }]);
    }
    setCustomName('');
  };

  const handleSave = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/goals/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          nature: "habitual_cadence",
          type: "identity",
          cadence,
          description: linkedGoalTitle ? `Supports: ${linkedGoalTitle}` : undefined,
          signals: selected.map((s) => ({
            key: s.key,
            weight: shares[s.key] || 25,
            direction: "higher_better",
            targetDaysPerWeek: s.targetDaysPerWeek,
          })),
          newSignals: selected
            .filter((s) => s.isCustom)
            .map((s) => ({
              key: s.key,
              label: s.label,
              inputType: "boolean",
              categoryKey: "habits",
              weight: shares[s.key] || 25,
            })),
          status: "active",
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        setError(j?.error || "Could not create habit.");
        return;
      }
      onCreated();
      onClose();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const currentItems = SIGNAL_CATEGORIES.find((c) => c.id === activeCat)?.items || [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md">
      <div className="w-full max-w-lg bg-[#17171A] border border-[#23242A] rounded-2xl p-6 shadow-2xl flex flex-col gap-5 max-h-[90vh] overflow-y-auto custom-h-scrollbar">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-[#23242A]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#6B8E7B]/15 border border-[#6B8E7B]/25 flex items-center justify-center text-[#6B8E7B]">
              <Flame className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[#F5E6C8]">New Habit</h3>
              <p className="text-xs text-[#85827A]">Track an ongoing routine with daily signals.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-[#1E1F24] flex items-center justify-center text-[#A1A1AA] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Title */}
        <div>
          <label className="text-[10px] font-mono uppercase tracking-wider text-[#8E8E98] block mb-1.5">
            Habit
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Morning Workout"
            className="w-full bg-[#111113] border border-[#23242A] focus:border-[#D98B2B]/50 rounded-xl px-3.5 py-2.5 text-sm text-[#F5E6C8] placeholder:text-[#5C5C66] outline-none"
          />
        </div>

        {/* Frequency */}
        <div>
          <label className="text-[10px] font-mono uppercase tracking-wider text-[#8E8E98] block mb-1.5">
            Frequency
          </label>
          <div className="grid grid-cols-3 gap-1 bg-[#111113] border border-[#23242A] rounded-xl p-1">
            {(["daily", "weekly", "flexible"] as const).map((c) => {
              const active = cadence === c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCadence(c)}
                  className={`py-2 rounded-lg text-xs font-medium capitalize transition cursor-pointer ${
                    active ? "bg-[#23242C] text-[#F5E6C8]" : "text-[#8A8A94] hover:text-[#F5E6C8]"
                  }`}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </div>

        {/* Optional linked goal */}
        {activeGoals.length > 0 && (
          <div>
            <label className="text-[10px] font-mono uppercase tracking-wider text-[#8E8E98] block mb-1.5">
              Supports goal (optional)
            </label>
            <select
              value={linkedGoalTitle}
              onChange={(e) => setLinkedGoalTitle(e.target.value)}
              className="w-full bg-[#111113] border border-[#23242A] rounded-xl px-3 py-2 text-xs text-[#F5E6C8] outline-none"
            >
              <option value="">None</option>
              {activeGoals.map((g) => (
                <option key={g.id} value={g.title}>
                  {g.title}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Categorized Signal Picker */}
        <div className="flex flex-col gap-3">
          <label className="text-[10px] font-mono uppercase tracking-wider text-[#8E8E98]">
            Track with
          </label>
          <div className="flex flex-wrap gap-1.5">
            {SIGNAL_CATEGORIES.map((cat) => {
              const active = activeCat === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCat(cat.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                    active ? "bg-[#262730] text-[#F5E6C8]" : "bg-[#111113] text-[#80808A] hover:text-[#C5C2BA]"
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          {activeCat === "custom" ? (
            <div className="flex gap-2">
              <input
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addCustom();
                  }
                }}
                placeholder="e.g. Guitar practice"
                className="flex-1 bg-[#111113] border border-[#23242A] rounded-xl px-3 py-2 text-xs text-[#F5E6C8] placeholder:text-[#5C5C66] outline-none"
              />
              <button
                type="button"
                onClick={addCustom}
                className="px-4 py-2 rounded-xl bg-[#D98B2B] text-[#111113] text-xs font-semibold cursor-pointer"
              >
                Add
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {currentItems.map((item) => {
                const isOn = selected.some((s) => s.key === item.key);
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => toggleSignal(item)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                      isOn
                        ? "bg-[#D98B2B]/14 border-[#D98B2B]/45 text-[#D98B2B]"
                        : "bg-[#111113] border-[#23242A] text-[#9A9AA4] hover:text-[#F5E6C8]"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Selected Priority Mix */}
        {selected.length > 0 && (
          <div className="flex flex-col gap-2">
            <label className="text-[10px] font-mono uppercase tracking-wider text-[#8E8E98]">
              Priority mix
            </label>
            {selected.map((sig) => (
              <div
                key={sig.key}
                className="flex items-center gap-3 rounded-xl bg-[#111113] border border-[#23242A] px-3 py-2.5"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium text-[#F5E6C8] truncate">{sig.label}</p>
                  <p className="text-[11px] font-mono text-[#8A8A94] tabular-nums">{shares[sig.key] || 0}%</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setSelected((prev) =>
                      prev.map((x) =>
                        x.key === sig.key
                          ? { ...x, targetDaysPerWeek: x.targetDaysPerWeek >= 7 ? 1 : x.targetDaysPerWeek + 1 }
                          : x
                      )
                    )
                  }
                  className="px-2 py-1 rounded-md bg-[#1C1D24] border border-white/[0.06] text-[11px] font-mono text-[#F5E6C8] tabular-nums cursor-pointer"
                  title="Tap to change days per week"
                >
                  {sig.targetDaysPerWeek}d/wk
                </button>
                <div className="flex items-center gap-1">
                  {PRIORITIES.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setSelected((prev) =>
                          prev.map((x) => (x.key === sig.key ? { ...x, priority: p.id } : x))
                        )
                      }
                      className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                        sig.priority === p.id
                          ? "bg-[#D98B2B]/20 text-[#D98B2B]"
                          : "bg-[#1C1D24] text-[#80808A] hover:text-[#C5C2BA]"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => toggleSignal(sig)}
                  className="text-[#6E6E78] hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {error && <p className="text-xs text-rose-400">{error}</p>}

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#23242A]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-medium text-[#9A9AA4] hover:text-[#F5E6C8] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!title.trim() || saving}
            onClick={handleSave}
            className="px-5 py-2 rounded-xl bg-[#D98B2B] hover:bg-[#D98B2B]/90 text-[#111113] font-semibold text-xs transition disabled:opacity-45 cursor-pointer"
          >
            {saving ? "Creating..." : "Create Habit"}
          </button>
        </div>
      </div>
    </div>
  );
}
