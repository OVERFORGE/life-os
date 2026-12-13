"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Calendar, Clock, X } from "lucide-react";
import {
  CREATE_KIND_OPTIONS,
  CreateItemKind,
  DraftCreateSelection,
  formatDurationCompact,
  formatTimeRange,
  minutesToTimeInput,
  timeInputToMinutes,
} from "./calendarLabels";

interface QuickCreatePopoverProps {
  draft: DraftCreateSelection;
  onDraftChange: (next: DraftCreateSelection) => void;
  onSubmit: (payload: {
    title: string;
    dateOnly: string;
    startMinute: number;
    durationMinutes: number;
    kind: CreateItemKind;
  }) => void;
  onCancel: () => void;
}

const QUICK_DURATIONS = [
  { label: "30m", value: 30 },
  { label: "45m", value: 45 },
  { label: "1h", value: 60 },
  { label: "1.5h", value: 90 },
];

export function QuickCreatePopover({
  draft,
  onDraftChange,
  onSubmit,
  onCancel,
}: QuickCreatePopoverProps) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<CreateItemKind>("WORK_SESSION");
  const [editingTime, setEditingTime] = useState(false);

  const cardRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      inputRef.current?.focus();
    }, 20);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    const onPointerDownOutside = (e: PointerEvent) => {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) {
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDownOutside, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDownOutside, true);
    };
  }, [onCancel]);

  const positionStyle = useMemo(() => {
    const POPOVER_W = 336;
    const POPOVER_H = 260;
    const MARGIN = 16;
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
    const vh = typeof window !== "undefined" ? window.innerHeight : 800;

    let left = draft.anchorRect.x + 12;
    if (left + POPOVER_W + MARGIN > vw) {
      left = Math.max(MARGIN, draft.anchorRect.x - POPOVER_W - 12);
    }
    left = Math.max(MARGIN, Math.min(vw - POPOVER_W - MARGIN, left));

    let top = draft.anchorRect.y - 24;
    top = Math.max(MARGIN, Math.min(vh - POPOVER_H - MARGIN, top));

    return { left, top, width: POPOVER_W };
  }, [draft.anchorRect]);

  const dateLabel = useMemo(() => {
    const [y, m, d] = draft.dateOnly.split("-").map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    return dt.toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  }, [draft.dateOnly]);

  const endMinute = Math.min(1440, draft.startMinute + draft.durationMinutes);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      inputRef.current?.focus();
      return;
    }
    onSubmit({
      title: trimmed,
      dateOnly: draft.dateOnly,
      startMinute: draft.startMinute,
      durationMinutes: draft.durationMinutes,
      kind,
    });
  };

  return (
    <div className="fixed inset-0 z-50 pointer-events-none">
      <motion.div
        ref={cardRef}
        initial={{ opacity: 0, scale: 0.97, y: 4 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
        style={positionStyle}
        className="fixed pointer-events-auto bg-[#17171A] border border-[#2D2E36] rounded-2xl p-4 shadow-[0_20px_50px_rgba(0,0,0,0.65)] text-[#F7F5F0]"
      >
        <form onSubmit={handleFormSubmit} className="flex flex-col gap-3">
          {/* Top bar */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] text-stone-400">
              <Calendar className="w-3.5 h-3.5 text-[#D98B2B]" />
              <span>{dateLabel}</span>
            </div>
            <button
              type="button"
              onClick={onCancel}
              className="text-stone-500 hover:text-stone-200 p-0.5 rounded-md transition-colors"
              aria-label="Close"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Title input */}
          <input
            ref={inputRef}
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              kind === "TASK"
                ? "New task..."
                : kind === "TRANSITION_BUFFER"
                ? "Commute or transit..."
                : "New title..."
            }
            className="w-full bg-[#111113] border border-[#2A2B33] focus:border-[#D98B2B] rounded-xl px-3 py-2 text-sm font-medium text-[#F7F5F0] placeholder:text-stone-500 outline-none transition-colors"
          />

          {/* Time & duration summary / inline editor */}
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setEditingTime((prev) => !prev)}
              className="flex items-center justify-between text-left px-2.5 py-1.5 rounded-lg bg-[#1E1F24]/70 hover:bg-[#1E1F24] border border-[#25262E] transition-colors"
            >
              <span className="flex items-center gap-1.5 text-xs text-stone-200 font-medium">
                <Clock className="w-3.5 h-3.5 text-[#D98B2B]" />
                {formatTimeRange(draft.startMinute, endMinute)}
              </span>
              <span className="text-[11px] text-stone-400 font-mono">
                {formatDurationCompact(draft.durationMinutes)}
              </span>
            </button>

            {editingTime && (
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <input
                  type="time"
                  value={minutesToTimeInput(draft.startMinute)}
                  onChange={(e) => {
                    const nextStart = timeInputToMinutes(e.target.value);
                    onDraftChange({
                      ...draft,
                      startMinute: Math.max(0, Math.min(1425, nextStart)),
                    });
                  }}
                  className="bg-[#111113] border border-[#2A2B33] focus:border-[#D98B2B] rounded-lg px-2.5 py-1.5 text-xs text-stone-200 outline-none"
                />
                <input
                  type="date"
                  value={draft.dateOnly}
                  onChange={(e) => {
                    if (e.target.value) {
                      onDraftChange({ ...draft, dateOnly: e.target.value });
                    }
                  }}
                  className="bg-[#111113] border border-[#2A2B33] focus:border-[#D98B2B] rounded-lg px-2.5 py-1.5 text-xs text-stone-200 outline-none"
                />
              </div>
            )}

            {/* Quick duration chips */}
            <div className="flex items-center gap-1.5">
              {QUICK_DURATIONS.map((chip) => {
                const active = draft.durationMinutes === chip.value;
                return (
                  <button
                    key={chip.value}
                    type="button"
                    onClick={() =>
                      onDraftChange({ ...draft, durationMinutes: chip.value })
                    }
                    className={`flex-1 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                      active
                        ? "bg-[#D98B2B]/15 border-[#D98B2B]/60 text-[#F5E6C8]"
                        : "bg-[#111113] border-[#25262E] text-stone-400 hover:text-stone-200"
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Category pills (human-friendly 1-word labels) */}
          <div className="grid grid-cols-5 gap-1">
            {CREATE_KIND_OPTIONS.map((opt) => {
              const selected = kind === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setKind(opt.value)}
                  className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-medium border transition-colors ${
                    selected
                      ? "bg-[#23252C] border-[#D98B2B]/60 text-[#F7F5F0]"
                      : "bg-[#111113] border-[#25262E] text-stone-400 hover:text-stone-200"
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${opt.dot}`} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {/* Actions */}
          <div className="flex items-center justify-between pt-2 border-t border-[#23242A]">
            <span className="text-[10px] text-stone-500">Enter to save · Esc</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onCancel}
                className="px-3 py-1.5 rounded-lg text-xs text-stone-400 hover:text-stone-200 hover:bg-[#1E1F24] transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#E29D52] hover:bg-[#F0AF62] text-[#141517] transition-colors shadow-sm"
              >
                Save
              </button>
            </div>
          </div>
        </form>
      </motion.div>
    </div>
  );
}
