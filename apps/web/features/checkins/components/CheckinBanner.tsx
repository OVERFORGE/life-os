"use client";

import React, { useEffect, useState, useCallback } from "react";
import { Sun, Moon, Zap, Clock, X } from "lucide-react";
import { useReactiveInvalidation } from "@/features/runtime/hooks/useReactiveInvalidation";

interface CheckinSlot {
  slotIndex: number;
  kind: "wake" | "pulse";
  scheduledAtUtc: number;
  expireAtUtc: number;
  status: "pending" | "completed" | "snoozed" | "suppressed" | "missed";
}

interface SchedulePayload {
  date?: string;
  wakeTimestampUtc?: number;
  targetSleepTimestampUtc?: number;
  slots?: CheckinSlot[];
}

export function CheckinBanner() {
  const [schedule, setSchedule] = useState<SchedulePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [showEod, setShowEod] = useState(false);
  const [eodMood, setEodMood] = useState(4);
  const [eodStrain, setEodStrain] = useState(3);
  const [wakeSleepQuality, setWakeSleepQuality] = useState(4);
  const [wakeEnergy, setWakeEnergy] = useState(4);
  const [showWakeForm, setShowWakeForm] = useState(false);

  const loadSchedule = useCallback(async () => {
    try {
      const res = await fetch("/api/checkins/schedule");
      if (!res.ok) {
        setSchedule(null);
        return;
      }
      const data = await res.json();
      setSchedule(data?.schedule || data || null);
    } catch {
      setSchedule(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSchedule();
  }, [loadSchedule]);

  useReactiveInvalidation({
    tags: ["dashboard", "world", "daily-log", "telemetry", "surface", "all"],
    onInvalidate: () => {
      void loadSchedule();
    },
  });

  if (loading) return null;

  const now = Date.now();
  const slots = Array.isArray(schedule?.slots) ? schedule!.slots! : [];
  const dueSlot = slots.find(
    (s) =>
      (s.status === "pending" || s.status === "snoozed") &&
      s.scheduledAtUtc <= now &&
      s.expireAtUtc > now
  );
  const hasWokenToday = Boolean(schedule?.wakeTimestampUtc || slots.length > 0);

  const handleWake = async () => {
    setSubmitting(true);
    try {
      await fetch("/api/daily-session/wake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sleepQuality: wakeSleepQuality,
          morningEnergy: wakeEnergy,
        }),
      });
      setShowWakeForm(false);
      await loadSchedule();
    } finally {
      setSubmitting(false);
    }
  };

  const handleRespond = async (slotIndex: number, action: "complete" | "snooze" | "skip", energy?: number) => {
    setSubmitting(true);
    try {
      await fetch("/api/checkins/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slotIndex,
          action,
          ...(energy !== undefined ? { energy } : {}),
        }),
      });
      await loadSchedule();
    } finally {
      setSubmitting(false);
    }
  };

  const handleEodSleep = async () => {
    setSubmitting(true);
    try {
      await fetch("/api/daily-session/sleep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eodMood,
          eodStrain,
        }),
      });
      setShowEod(false);
      await loadSchedule();
    } finally {
      setSubmitting(false);
    }
  };

  if (!hasWokenToday) {
    return (
      <div className="relative z-10 mb-5 rounded-2xl border border-[#D98B2B]/30 bg-[#17171A] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Sun size={18} className="text-[#D98B2B]" />
          <div>
            <div className="text-xs font-semibold text-[#F7F5F0]">Start Today&apos;s Session</div>
            <div className="text-[11px] text-[#85827A]">Log your wake check-in to schedule today&apos;s energy pulses.</div>
          </div>
        </div>
        {showWakeForm ? (
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-[11px] text-[#85827A] flex items-center gap-1.5">
              Sleep (1-5):
              <select
                value={wakeSleepQuality}
                onChange={(e) => setWakeSleepQuality(Number(e.target.value))}
                className="bg-[#111113] border border-[#23242A] rounded px-2 py-1 text-xs text-[#F7F5F0]"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
            <label className="text-[11px] text-[#85827A] flex items-center gap-1.5">
              Energy (1-5):
              <select
                value={wakeEnergy}
                onChange={(e) => setWakeEnergy(Number(e.target.value))}
                className="bg-[#111113] border border-[#23242A] rounded px-2 py-1 text-xs text-[#F7F5F0]"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={submitting}
              onClick={handleWake}
              className="px-3 py-1.5 rounded-lg bg-[#D98B2B] text-[#111113] text-xs font-semibold hover:bg-[#D98B2B]/90 disabled:opacity-50"
            >
              {submitting ? "Saving..." : "Confirm Wake"}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowWakeForm(true)}
            className="px-3.5 py-1.5 rounded-lg bg-[#D98B2B]/20 border border-[#D98B2B]/40 text-[#D98B2B] text-xs font-semibold hover:bg-[#D98B2B]/30"
          >
            Wake Check-In
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative z-10 mb-5 flex flex-col gap-2">
      {dueSlot && (
        <div className="rounded-2xl border border-[#D98B2B]/35 bg-[#17171A] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Zap size={16} className="text-[#D98B2B]" />
            <div>
              <div className="text-xs font-semibold text-[#F7F5F0]">
                {dueSlot.kind === "wake" ? "Morning Energy Check-In" : `Energy Pulse (Slot ${dueSlot.slotIndex})`}
              </div>
              <div className="text-[11px] text-[#85827A]">How is your energy right now? (1–5)</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                disabled={submitting}
                onClick={() => handleRespond(dueSlot.slotIndex, "complete", n)}
                className="w-7 h-7 rounded-lg bg-[#23242A] hover:bg-[#D98B2B] hover:text-[#111113] text-xs font-semibold text-[#F7F5F0] transition-colors"
              >
                {n}
              </button>
            ))}
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleRespond(dueSlot.slotIndex, "snooze")}
              className="ml-2 px-2.5 py-1 rounded-lg bg-[#111113] border border-[#23242A] text-[11px] text-[#85827A] hover:text-[#F7F5F0] flex items-center gap-1"
            >
              <Clock size={12} /> Snooze
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleRespond(dueSlot.slotIndex, "skip")}
              className="p-1 text-[#85827A] hover:text-[#F7F5F0]"
              aria-label="Skip check-in"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      <div className="flex justify-end">
        {showEod ? (
          <div className="rounded-xl border border-[#23242A] bg-[#17171A] px-3.5 py-2 flex flex-wrap items-center gap-3 text-xs">
            <Moon size={14} className="text-indigo-300" />
            <label className="text-[11px] text-[#85827A] flex items-center gap-1">
              EOD Mood (1-5):
              <select
                value={eodMood}
                onChange={(e) => setEodMood(Number(e.target.value))}
                className="bg-[#111113] border border-[#23242A] rounded px-1.5 py-0.5 text-[#F7F5F0]"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
            <label className="text-[11px] text-[#85827A] flex items-center gap-1">
              Strain (1-5):
              <select
                value={eodStrain}
                onChange={(e) => setEodStrain(Number(e.target.value))}
                className="bg-[#111113] border border-[#23242A] rounded px-1.5 py-0.5 text-[#F7F5F0]"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={submitting}
              onClick={handleEodSleep}
              className="px-2.5 py-1 rounded bg-indigo-500/20 border border-indigo-500/40 text-indigo-300 font-semibold"
            >
              Close Day
            </button>
            <button
              type="button"
              onClick={() => setShowEod(false)}
              className="text-[#85827A] hover:text-[#F7F5F0]"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowEod(true)}
            className="text-[11px] text-[#85827A] hover:text-[#F7F5F0] flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#23242A] bg-[#17171A]"
          >
            <Moon size={12} /> End-of-Day Check-In
          </button>
        )}
      </div>
    </div>
  );
}
