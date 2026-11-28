"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Check,
  Clock,
  Calendar,
  Zap,
  Target,
  Repeat,
  Plus,
  X,
  ArrowRight,
  ListTodo,
} from "lucide-react";
import type { TaskDraftCardItem } from "./sseStreamParser";

interface TaskDraftCardProps {
  card: TaskDraftCardItem;
  onSubmit?: (actionId: string, decision: "confirm" | "cancel", updatedDraft?: TaskDraftCardItem) => Promise<void> | void;
}

const DURATION_OPTIONS = [15, 30, 45, 60, 90];

export default function TaskDraftCard({ card, onSubmit }: TaskDraftCardProps) {
  const [title, setTitle] = useState(card.title || "");
  const [description, setDescription] = useState(card.description || "");
  const [dueDate, setDueDate] = useState(card.dueDate || new Date().toISOString().slice(0, 10));
  const [dueTime, setDueTime] = useState(card.dueTime || "");
  const [priority, setPriority] = useState<"low" | "medium" | "high">(card.priority || "medium");
  const [energyCost, setEnergyCost] = useState<number>(
    Math.min(5, Math.max(1, Number(card.energyCost) || 3))
  );
  const [estimatedDuration, setEstimatedDuration] = useState<number>(
    Number(card.estimatedDuration) || 30
  );
  const [recurringType, setRecurringType] = useState<"none" | "daily" | "weekly" | "custom">(
    card.recurring?.type || "none"
  );
  const [recurringInterval, setRecurringInterval] = useState<number>(
    card.recurring?.interval || 1
  );
  const [goalId, setGoalId] = useState<string | null>(card.goalId || null);
  const [subtasks, setSubtasks] = useState<Array<{ title: string; done: boolean }>>(
    Array.isArray(card.subtasks) ? card.subtasks : []
  );
  const [newSubtask, setNewSubtask] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isCreated = card.status === "created";
  const isCancelled = card.status === "cancelled";

  const selectedGoalTitle =
    card.availableGoals?.find((g) => g.id === goalId)?.title || card.goalTitle || null;

  const handleAddSubtask = () => {
    const trimmed = newSubtask.trim();
    if (!trimmed) return;
    setSubtasks([...subtasks, { title: trimmed, done: false }]);
    setNewSubtask("");
  };

  const handleConfirm = async () => {
    if (!title.trim() || busy || !onSubmit) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const updatedDraft: TaskDraftCardItem = {
        ...card,
        title: title.trim(),
        description: description.trim(),
        dueDate,
        dueTime: dueTime ? dueTime : null,
        priority,
        energyCost,
        estimatedDuration: Math.max(1, Number(estimatedDuration) || 30),
        recurring:
          recurringType === "none"
            ? null
            : {
                type: recurringType,
                interval: recurringType === "custom" ? Math.max(1, recurringInterval) : 1,
              },
        goalId,
        goalTitle: selectedGoalTitle,
        subtasks,
      };
      await onSubmit(card.actionId, "confirm", updatedDraft);
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not save task");
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (busy || !onSubmit) return;
    setBusy(true);
    try {
      await onSubmit(card.actionId, "cancel");
    } finally {
      setBusy(false);
    }
  };

  if (isCancelled) {
    return (
      <div className="w-full rounded-2xl bg-[#17171A] border border-[#23242A] p-4 mb-3 flex items-center justify-between">
        <div className="min-w-0">
          <div className="text-xs font-medium text-[#85827A] line-through truncate">{card.title}</div>
          <div className="text-[11px] text-[#85827A] mt-0.5">Task draft discarded</div>
        </div>
        <span className="text-[11px] px-2.5 py-1 rounded-full bg-[#111113] border border-[#23242A] text-[#85827A]">
          Cancelled
        </span>
      </div>
    );
  }

  if (isCreated) {
    return (
      <div className="w-full rounded-2xl bg-[#17171A] border border-[#ffb86c]/35 p-4 mb-3 shadow-sm space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-medium text-emerald-300">
                <Check className="w-3 h-3" />
                Added to Tasks
              </span>
              <span className="text-[11px] capitalize text-[#85827A]">
                {card.priority} priority
              </span>
            </div>
            <h4 className="text-sm font-semibold text-[#F7F5F0] mt-1.5">{card.title}</h4>
            {card.description && (
              <p className="text-xs text-[#C5C2BA] mt-0.5">{card.description}</p>
            )}
          </div>
          {card.taskId && (
            <Link
              href={`/tasks/${card.taskId}`}
              className="shrink-0 inline-flex items-center gap-1 text-xs font-medium text-[#ffb86c] hover:underline"
            >
              <span>Open</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#C5C2BA]">
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#111113] border border-[#23242A]">
            <Calendar className="w-3 h-3 text-[#ffb86c]" />
            {card.dueDate}
          </span>
          {card.dueTime && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#111113] border border-[#23242A]">
              <Clock className="w-3 h-3 text-[#ffb86c]" />
              {card.dueTime}
            </span>
          )}
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#111113] border border-[#23242A]">
            <Zap className="w-3 h-3 text-[#ffb86c]" />
            Effort {card.energyCost}/5
          </span>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#111113] border border-[#23242A]">
            <Clock className="w-3 h-3 text-[#85827A]" />
            {card.estimatedDuration} min
          </span>
          {card.recurring && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#111113] border border-[#23242A] capitalize">
              <Repeat className="w-3 h-3 text-[#85827A]" />
              {card.recurring.type}
            </span>
          )}
          {(card.goalTitle || selectedGoalTitle) && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#111113] border border-[#23242A]">
              <Target className="w-3 h-3 text-[#ffb86c]" />
              {card.goalTitle || selectedGoalTitle}
            </span>
          )}
        </div>

        {Array.isArray(card.subtasks) && card.subtasks.length > 0 && (
          <div className="pt-2 border-t border-[#23242A] space-y-1">
            {card.subtasks.map((st, idx) => (
              <div key={idx} className="flex items-center gap-2 text-xs text-[#C5C2BA]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#ffb86c]" />
                <span>{st.title}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="w-full rounded-2xl bg-[#17171A] border border-[#ffb86c]/30 p-4 mb-3 shadow-md space-y-3.5">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <span className="text-[11px] font-medium text-[#ffb86c]">New Task Details</span>
          <p className="text-xs text-[#85827A]">Adjust anything below, then save when ready.</p>
        </div>
      </div>

      {/* Title & Notes */}
      <div className="space-y-2">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="What needs to be done?"
          className="w-full bg-[#111113] border border-[#23242A] rounded-xl px-3 py-2 text-sm font-medium text-[#F7F5F0] focus:border-[#ffb86c]/60 focus:outline-none"
        />
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Add notes or details (optional)"
          rows={2}
          className="w-full bg-[#111113] border border-[#23242A] rounded-xl px-3 py-2 text-xs text-[#C5C2BA] placeholder:text-[#85827A]/60 focus:border-[#ffb86c]/60 focus:outline-none resize-none"
        />
      </div>

      {/* Date & Time */}
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="text-[11px] text-[#85827A] block mb-1">Date</label>
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="w-full bg-[#111113] border border-[#23242A] rounded-xl px-3 py-1.5 text-xs text-[#F7F5F0] focus:border-[#ffb86c]/60 focus:outline-none"
          />
        </div>
        <div>
          <label className="text-[11px] text-[#85827A] block mb-1">Time</label>
          <input
            type="time"
            value={dueTime}
            onChange={(e) => setDueTime(e.target.value)}
            className="w-full bg-[#111113] border border-[#23242A] rounded-xl px-3 py-1.5 text-xs text-[#F7F5F0] focus:border-[#ffb86c]/60 focus:outline-none"
          />
        </div>
      </div>

      {/* Priority & Effort (1-5) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="text-[11px] text-[#85827A] block mb-1">Priority</label>
          <div className="grid grid-cols-3 gap-1.5">
            {(["low", "medium", "high"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPriority(p)}
                className={`py-1.5 rounded-lg border text-xs capitalize transition cursor-pointer ${
                  priority === p
                    ? p === "high"
                      ? "bg-rose-500/15 border-rose-500/60 text-rose-300 font-medium"
                      : "bg-[#ffb86c]/15 border-[#ffb86c] text-[#ffb86c] font-medium"
                    : "bg-[#111113] border-[#23242A] text-[#85827A] hover:text-[#F7F5F0]"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="text-[11px] text-[#85827A] flex items-center justify-between mb-1">
            <span>Effort</span>
            <span className="text-[#ffb86c]">{energyCost}/5</span>
          </label>
          <div className="grid grid-cols-5 gap-1.5">
            {[1, 2, 3, 4, 5].map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setEnergyCost(lvl)}
                className={`py-1.5 rounded-lg border text-xs font-medium transition cursor-pointer ${
                  energyCost === lvl
                    ? "bg-[#ffb86c]/20 border-[#ffb86c] text-[#ffb86c]"
                    : energyCost > lvl
                    ? "bg-[#ffb86c]/10 border-[#ffb86c]/30 text-[#C5C2BA]"
                    : "bg-[#111113] border-[#23242A] text-[#85827A] hover:text-[#F7F5F0]"
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Duration & Repeat */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="text-[11px] text-[#85827A] block mb-1">Time needed</label>
          <div className="flex flex-wrap items-center gap-1.5">
            {DURATION_OPTIONS.map((mins) => (
              <button
                key={mins}
                type="button"
                onClick={() => setEstimatedDuration(mins)}
                className={`px-2 py-1 rounded-lg border text-xs transition cursor-pointer ${
                  estimatedDuration === mins
                    ? "bg-[#ffb86c]/15 border-[#ffb86c] text-[#ffb86c] font-medium"
                    : "bg-[#111113] border-[#23242A] text-[#85827A] hover:text-[#F7F5F0]"
                }`}
              >
                {mins >= 60 ? `${mins / 60}h` : `${mins}m`}
              </button>
            ))}
            <input
              type="number"
              min={1}
              max={480}
              value={estimatedDuration}
              onChange={(e) => setEstimatedDuration(Math.max(1, Number(e.target.value) || 15))}
              className="w-14 bg-[#111113] border border-[#23242A] rounded-lg px-2 py-1 text-xs text-[#F7F5F0] text-center focus:border-[#ffb86c]/60 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="text-[11px] text-[#85827A] block mb-1">Repeats</label>
          <div className="flex flex-wrap items-center gap-1.5">
            {(["none", "daily", "weekly", "custom"] as const).map((rt) => (
              <button
                key={rt}
                type="button"
                onClick={() => setRecurringType(rt)}
                className={`px-2.5 py-1 rounded-lg border text-xs capitalize transition cursor-pointer ${
                  recurringType === rt
                    ? "bg-[#ffb86c]/15 border-[#ffb86c] text-[#ffb86c] font-medium"
                    : "bg-[#111113] border-[#23242A] text-[#85827A] hover:text-[#F7F5F0]"
                }`}
              >
                {rt}
              </button>
            ))}
            {recurringType === "custom" && (
              <input
                type="number"
                min={1}
                value={recurringInterval}
                onChange={(e) => setRecurringInterval(Math.max(1, Number(e.target.value) || 1))}
                className="w-12 bg-[#111113] border border-[#23242A] rounded-lg px-2 py-1 text-xs text-[#F7F5F0] text-center"
                title="Every N days"
              />
            )}
          </div>
        </div>
      </div>

      {/* Goal Link (if user has active goals) */}
      {card.availableGoals && card.availableGoals.length > 0 && (
        <div>
          <label className="text-[11px] text-[#85827A] block mb-1">Link to a goal</label>
          <select
            value={goalId || ""}
            onChange={(e) => setGoalId(e.target.value || null)}
            className="w-full bg-[#111113] border border-[#23242A] rounded-xl px-3 py-1.5 text-xs text-[#F7F5F0] focus:border-[#ffb86c]/60 focus:outline-none"
          >
            <option value="">No goal linked</option>
            {card.availableGoals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Steps / Subtasks */}
      <div>
        <label className="text-[11px] text-[#85827A] flex items-center gap-1 mb-1">
          <ListTodo className="w-3 h-3" />
          <span>Steps ({subtasks.length})</span>
        </label>
        {subtasks.length > 0 && (
          <div className="space-y-1 mb-1.5">
            {subtasks.map((st, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#111113] border border-[#23242A] text-xs text-[#F7F5F0]"
              >
                <span className="truncate">{st.title}</span>
                <button
                  type="button"
                  onClick={() => setSubtasks(subtasks.filter((_, i) => i !== idx))}
                  className="text-[#85827A] hover:text-rose-400 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-1.5">
          <input
            type="text"
            value={newSubtask}
            onChange={(e) => setNewSubtask(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddSubtask();
              }
            }}
            placeholder="Add a step..."
            className="flex-1 bg-[#111113] border border-[#23242A] rounded-lg px-2.5 py-1.5 text-xs text-[#F7F5F0] placeholder:text-[#85827A]/60 focus:border-[#ffb86c]/60 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleAddSubtask}
            className="px-2.5 py-1.5 rounded-lg bg-[#1E1F24] border border-[#23242A] text-[#ffb86c] hover:bg-[#282930] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}

      {/* Actions */}
      <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#23242A]">
        <button
          type="button"
          disabled={busy}
          onClick={handleCancel}
          className="px-3.5 py-1.5 rounded-lg bg-[#26262a] hover:bg-[#353437] text-xs font-medium text-[#C5C2BA] hover:text-[#F7F5F0] transition cursor-pointer disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy || !title.trim()}
          onClick={handleConfirm}
          className="px-4 py-1.5 rounded-lg bg-[#ffb86c] hover:bg-[#ffb86c]/90 text-[#1A0F00] text-xs font-semibold shadow-sm transition active:scale-95 cursor-pointer disabled:opacity-50"
        >
          {busy ? "Saving..." : "Create Task"}
        </button>
      </div>
    </div>
  );
}
