"use client";

import React, { useState } from "react";
import { Calendar, Clock, Plus, Target, Trash2, X } from "lucide-react";

interface DraftTask {
  id: string;
  title: string;
  dueDate: string;
  dueTime: string;
}

interface DraftMilestone {
  id: string;
  title: string;
  targetDate: string;
  targetTime: string;
  tasks: DraftTask[];
}

interface NewGoalModalProps {
  onClose: () => void;
  onCreated: () => void;
}

const HORIZONS = ["1 Month", "3 Months", "6 Months", "1 Year", "Custom"] as const;

function addMonthsIso(months: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

export function NewGoalModal({ onClose, onCreated }: NewGoalModalProps) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [horizon, setHorizon] = useState<(typeof HORIZONS)[number]>("3 Months");
  const [targetDate, setTargetDate] = useState("");
  const [milestones, setMilestones] = useState<DraftMilestone[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const pickHorizon = (h: (typeof HORIZONS)[number]) => {
    setHorizon(h);
    if (h === "1 Month") setTargetDate(addMonthsIso(1));
    else if (h === "3 Months") setTargetDate(addMonthsIso(3));
    else if (h === "6 Months") setTargetDate(addMonthsIso(6));
    else if (h === "1 Year") setTargetDate(addMonthsIso(12));
  };

  const addMilestone = () => {
    setMilestones((prev) => [
      ...prev,
      {
        id: `ms_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: "",
        targetDate: "",
        targetTime: "",
        tasks: [],
      },
    ]);
  };

  const updateMilestone = (msId: string, patch: Partial<DraftMilestone>) => {
    setMilestones((prev) => prev.map((m) => (m.id === msId ? { ...m, ...patch } : m)));
  };

  const removeMilestone = (msId: string) => {
    setMilestones((prev) => prev.filter((m) => m.id !== msId));
  };

  const addTask = (msId: string) => {
    setMilestones((prev) =>
      prev.map((m) =>
        m.id === msId
          ? {
              ...m,
              tasks: [
                ...m.tasks,
                {
                  id: `tk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  title: "",
                  dueDate: m.targetDate || "",
                  dueTime: "",
                },
              ],
            }
          : m
      )
    );
  };

  const updateTask = (msId: string, taskId: string, patch: Partial<DraftTask>) => {
    setMilestones((prev) =>
      prev.map((m) =>
        m.id === msId
          ? { ...m, tasks: m.tasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t)) }
          : m
      )
    );
  };

  const removeTask = (msId: string, taskId: string) => {
    setMilestones((prev) =>
      prev.map((m) => (m.id === msId ? { ...m, tasks: m.tasks.filter((t) => t.id !== taskId) } : m))
    );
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
          description: description.trim() || undefined,
          nature: "finite_deliverable",
          type: "performance",
          horizon,
          targetCompletionDate: targetDate || undefined,
          milestones: milestones
            .filter((m) => m.title.trim())
            .map((m, idx) => ({
              title: m.title.trim(),
              targetDate: m.targetDate || undefined,
              targetTime: m.targetTime || undefined,
              order: idx,
              tasks: m.tasks
                .filter((t) => t.title.trim())
                .map((t) => ({
                  title: t.title.trim(),
                  dueDate: t.dueDate || m.targetDate || undefined,
                  dueTime: t.dueTime || undefined,
                })),
            })),
          status: "active",
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        setError(j?.error || "Could not create goal.");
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md">
      <div className="w-full max-w-xl bg-[#17171A] border border-[#23242A] rounded-2xl p-6 shadow-2xl flex flex-col gap-5 max-h-[90vh] overflow-y-auto custom-h-scrollbar">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-[#23242A]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#D98B2B]/12 border border-[#D98B2B]/25 flex items-center justify-center text-[#D98B2B]">
              <Target className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[#F5E6C8]">New Goal</h3>
              <p className="text-xs text-[#85827A]">Set a target with milestones and tasks.</p>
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
            Title
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Launch LifeOS Beta"
            className="w-full bg-[#111113] border border-[#23242A] focus:border-[#D98B2B]/50 rounded-xl px-3.5 py-2.5 text-sm text-[#F5E6C8] placeholder:text-[#5C5C66] outline-none"
          />
        </div>

        {/* Description */}
        <div>
          <label className="text-[10px] font-mono uppercase tracking-wider text-[#8E8E98] block mb-1.5">
            Description (optional)
          </label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            placeholder="What does done look like?"
            className="w-full bg-[#111113] border border-[#23242A] focus:border-[#D98B2B]/50 rounded-xl px-3.5 py-2 text-sm text-[#F5E6C8] placeholder:text-[#5C5C66] outline-none resize-none"
          />
        </div>

        {/* Target Date */}
        <div>
          <label className="text-[10px] font-mono uppercase tracking-wider text-[#8E8E98] block mb-1.5">
            Target Date
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {HORIZONS.map((h) => {
              const active = horizon === h;
              return (
                <button
                  key={h}
                  type="button"
                  onClick={() => pickHorizon(h)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                    active
                      ? "bg-[#D98B2B]/14 border-[#D98B2B]/45 text-[#D98B2B]"
                      : "bg-[#111113] border-[#23242A] text-[#9A9AA4] hover:text-[#F5E6C8]"
                  }`}
                >
                  {h}
                </button>
              );
            })}
            <input
              type="date"
              value={targetDate}
              onChange={(e) => {
                setTargetDate(e.target.value);
                setHorizon("Custom");
              }}
              className="bg-[#111113] border border-[#23242A] rounded-lg px-2.5 py-1.5 text-xs font-mono text-[#F5E6C8] outline-none"
            />
          </div>
        </div>

        {/* Milestones & Tasks (Starts EMPTY — zero hardcoded milestones!) */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-mono uppercase tracking-wider text-[#8E8E98]">
              Milestones ({milestones.length})
            </label>
            <button
              type="button"
              onClick={addMilestone}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#D98B2B] hover:text-[#E5B45B] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add milestone
            </button>
          </div>

          {milestones.length === 0 ? (
            <div className="rounded-xl bg-[#111113] border border-[#23242A] px-4 py-3 text-xs text-[#7E7E88]">
              No milestones yet. Break this goal down into dated steps whenever you’re ready.
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {milestones.map((ms, idx) => (
                <div key={ms.id} className="rounded-xl bg-[#111113] border border-[#23242A] p-3.5 flex flex-col gap-2.5">
                  <div className="flex items-center gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-[#D98B2B]/14 text-[#D98B2B] text-[10px] font-mono font-bold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <input
                      type="text"
                      value={ms.title}
                      onChange={(e) => updateMilestone(ms.id, { title: e.target.value })}
                      placeholder="Milestone title"
                      className="flex-1 bg-transparent text-sm text-[#F5E6C8] placeholder:text-[#5C5C66] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => removeMilestone(ms.id)}
                      className="text-[#6E6E78] hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pl-7">
                    <label className="inline-flex items-center gap-1.5 bg-[#17171A] border border-[#23242A] rounded-lg px-2 py-1 text-[11px] font-mono text-[#9A9AA4]">
                      <Calendar className="w-3 h-3" />
                      <input
                        type="date"
                        value={ms.targetDate}
                        onChange={(e) => updateMilestone(ms.id, { targetDate: e.target.value })}
                        className="bg-transparent outline-none text-[#F5E6C8]"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5 bg-[#17171A] border border-[#23242A] rounded-lg px-2 py-1 text-[11px] font-mono text-[#9A9AA4]">
                      <Clock className="w-3 h-3" />
                      <input
                        type="time"
                        value={ms.targetTime}
                        onChange={(e) => updateMilestone(ms.id, { targetTime: e.target.value })}
                        className="bg-transparent outline-none text-[#F5E6C8]"
                      />
                    </label>
                  </div>

                  {/* Nested Tasks */}
                  <div className="pl-7 pt-2 border-t border-[#23242A]/70 flex flex-col gap-2">
                    {ms.tasks.map((tk) => (
                      <div key={tk.id} className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={tk.title}
                          onChange={(e) => updateTask(ms.id, tk.id, { title: e.target.value })}
                          placeholder="Task title"
                          className="flex-1 min-w-[140px] bg-[#17171A] border border-[#23242A] rounded-lg px-2.5 py-1.5 text-xs text-[#E5E4DE] placeholder:text-[#5C5C66] outline-none"
                        />
                        <input
                          type="date"
                          value={tk.dueDate}
                          onChange={(e) => updateTask(ms.id, tk.id, { dueDate: e.target.value })}
                          className="bg-[#17171A] border border-[#23242A] rounded-lg px-2 py-1 text-[11px] font-mono text-[#C5C2BA] outline-none"
                        />
                        <input
                          type="time"
                          value={tk.dueTime}
                          onChange={(e) => updateTask(ms.id, tk.id, { dueTime: e.target.value })}
                          className="bg-[#17171A] border border-[#23242A] rounded-lg px-2 py-1 text-[11px] font-mono text-[#C5C2BA] outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => removeTask(ms.id, tk.id)}
                          className="text-[#6E6E78] hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => addTask(ms.id)}
                      className="inline-flex items-center gap-1 text-[11px] text-[#8E8E98] hover:text-[#F5E6C8] w-fit cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Add task
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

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
            {saving ? "Creating..." : "Create Goal"}
          </button>
        </div>
      </div>
    </div>
  );
}
