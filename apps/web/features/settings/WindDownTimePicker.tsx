"use client";

import React, { useEffect, useRef, useState } from "react";
import { ChevronDown, Minus, Moon, Plus } from "lucide-react";

export interface WindDownTimePickerProps {
  value: string | null;
  onChange: (next: string | null) => void;
  saving?: boolean;
}

const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTE_STEPS = Array.from({ length: 12 }, (_, i) => i * 5);
const PRESETS: { label: string; value: string }[] = [
  { label: "9:30 PM", value: "21:30" },
  { label: "10:30 PM", value: "22:30" },
  { label: "11:30 PM", value: "23:30" },
  { label: "12:30 AM", value: "00:30" },
];

function parseHHMM(hhmm: string | null | undefined): {
  hour12: number;
  minute: number;
  period: "AM" | "PM";
} {
  if (!hhmm || hhmm.length !== 5 || hhmm[2] !== ":") {
    return { hour12: 11, minute: 30, period: "PM" };
  }
  const h = Number(hhmm.slice(0, 2));
  const m = Number(hhmm.slice(3, 5));
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return { hour12: 11, minute: 30, period: "PM" };
  }
  const period: "AM" | "PM" = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return { hour12, minute: m, period };
}

function toHHMM(hour12: number, minute: number, period: "AM" | "PM"): string {
  let h24 = hour12 % 12;
  if (period === "PM") h24 += 12;
  return `${String(h24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function formatWindDownDisplay(hhmm: string | null | undefined): string {
  if (!hhmm || hhmm.length !== 5 || hhmm[2] !== ":") return "Not set";
  const h = Number(hhmm.slice(0, 2));
  const m = Number(hhmm.slice(3, 5));
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return "Not set";
  }
  const period = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, "0")} ${period}`;
}

export function WindDownTimePicker({
  value,
  onChange,
  saving = false,
}: WindDownTimePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [draftHour12, setDraftHour12] = useState<number>(() => parseHHMM(value).hour12);
  const [draftMinute, setDraftMinute] = useState<number>(() => parseHHMM(value).minute);
  const [draftPeriod, setDraftPeriod] = useState<"AM" | "PM">(() => parseHHMM(value).period);

  const containerRef = useRef<HTMLDivElement>(null);
  const activeHourRef = useRef<HTMLButtonElement>(null);
  const activeMinuteRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const parsed = parseHHMM(value);
    setDraftHour12(parsed.hour12);
    setDraftMinute(parsed.minute);
    setDraftPeriod(parsed.period);
  }, [isOpen, value]);

  useEffect(() => {
    if (!isOpen) return;
    const id = requestAnimationFrame(() => {
      activeHourRef.current?.scrollIntoView({ block: "nearest" });
      activeMinuteRef.current?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(id);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [isOpen]);

  const draftHHMM = toHHMM(draftHour12, draftMinute, draftPeriod);
  const draftDisplay = `${draftHour12}:${String(draftMinute).padStart(2, "0")} ${draftPeriod}`;

  const adjustMinute = (delta: number) => {
    setDraftMinute((prev) => (((prev + delta) % 60) + 60) % 60);
  };

  const applyPreset = (presetVal: string) => {
    const parsed = parseHHMM(presetVal);
    setDraftHour12(parsed.hour12);
    setDraftMinute(parsed.minute);
    setDraftPeriod(parsed.period);
  };

  const handleApply = () => {
    setIsOpen(false);
    onChange(draftHHMM);
  };

  const handleTurnOff = () => {
    setIsOpen(false);
    onChange(null);
  };

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        disabled={saving}
        onClick={() => setIsOpen((prev) => !prev)}
        className={`flex items-center gap-2.5 px-3.5 py-2 rounded-xl border text-xs font-medium transition-all cursor-pointer disabled:opacity-60 ${
          isOpen
            ? "bg-[#1A1B20] border-[#D98B2B] text-[#F7F5F0] ring-1 ring-[#D98B2B]/30"
            : value
            ? "bg-[#111113] border-[#2A2C34] hover:border-[#D98B2B]/60 text-[#F7F5F0]"
            : "bg-[#111113] border-[#23242A] hover:border-[#3A3C46] text-[#85827A]"
        }`}
      >
        <Moon
          size={14}
          className={value ? "text-[#E29D52] shrink-0" : "text-[#85827A] shrink-0"}
        />
        <span className="font-mono tabular-nums">
          {saving ? "Saving..." : formatWindDownDisplay(value)}
        </span>
        <ChevronDown
          size={13}
          className={`text-[#85827A] transition-transform ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      {isOpen && (
        <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-[304px] rounded-2xl bg-[#16171B] border border-[#2A2C34] shadow-2xl p-4 space-y-3.5 animate-in fade-in zoom-in-95 duration-150">
          {/* Top Preview Bar */}
          <div className="flex items-center justify-between pb-2.5 border-b border-[#23242A]">
            <div className="flex items-center gap-2">
              <Moon size={14} className="text-[#E29D52]" />
              <span className="text-base font-mono font-semibold tabular-nums text-[#F7F5F0]">
                {draftDisplay}
              </span>
            </div>
            {value && (
              <button
                type="button"
                onClick={handleTurnOff}
                className="text-[11px] font-medium text-[#85827A] hover:text-rose-400 transition-colors cursor-pointer"
              >
                Turn off
              </button>
            )}
          </div>

          {/* Quick Evening Presets */}
          <div className="grid grid-cols-4 gap-1.5">
            {PRESETS.map((preset) => {
              const active = draftHHMM === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => applyPreset(preset.value)}
                  className={`py-1.5 px-1 rounded-lg text-[10px] font-mono tabular-nums border transition-all cursor-pointer ${
                    active
                      ? "bg-[#D98B2B]/15 border-[#D98B2B] text-[#E29D52] font-semibold"
                      : "bg-[#111113] border-[#23242A] text-[#C5C2BA] hover:border-[#32343D] hover:text-[#F7F5F0]"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* Custom 3-Column Selector */}
          <div className="grid grid-cols-[1fr_1fr_76px] gap-2">
            {/* Hour Column */}
            <div className="space-y-1">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#85827A] text-center">
                HR
              </div>
              <div className="h-36 overflow-y-auto rounded-xl bg-[#111113] border border-[#23242A] p-1 space-y-0.5 custom-h-scrollbar">
                {HOURS_12.map((hr) => {
                  const active = draftHour12 === hr;
                  return (
                    <button
                      key={hr}
                      ref={active ? activeHourRef : undefined}
                      type="button"
                      onClick={() => setDraftHour12(hr)}
                      className={`w-full py-1.5 rounded-lg text-xs font-mono tabular-nums transition-all cursor-pointer ${
                        active
                          ? "bg-[#D98B2B] text-[#111113] font-bold"
                          : "text-[#C5C2BA] hover:bg-[#1E1F24] hover:text-[#F7F5F0]"
                      }`}
                    >
                      {String(hr).padStart(2, "0")}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Minute Column + Fine 1m Stepper */}
            <div className="space-y-1">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#85827A] text-center">
                MIN
              </div>
              <div className="h-28 overflow-y-auto rounded-xl bg-[#111113] border border-[#23242A] p-1 space-y-0.5 custom-h-scrollbar">
                {MINUTE_STEPS.map((min) => {
                  const active = draftMinute === min;
                  return (
                    <button
                      key={min}
                      ref={active ? activeMinuteRef : undefined}
                      type="button"
                      onClick={() => setDraftMinute(min)}
                      className={`w-full py-1.5 rounded-lg text-xs font-mono tabular-nums transition-all cursor-pointer ${
                        active
                          ? "bg-[#D98B2B] text-[#111113] font-bold"
                          : "text-[#C5C2BA] hover:bg-[#1E1F24] hover:text-[#F7F5F0]"
                      }`}
                    >
                      {String(min).padStart(2, "0")}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-2 gap-1 pt-0.5">
                <button
                  type="button"
                  onClick={() => adjustMinute(-1)}
                  className="flex items-center justify-center gap-0.5 py-1 rounded-lg bg-[#111113] border border-[#23242A] hover:border-[#3A3C46] text-[10px] font-mono text-[#C5C2BA] hover:text-[#F7F5F0] transition-colors cursor-pointer"
                  title="Minus 1 minute"
                >
                  <Minus size={10} />
                  <span>1m</span>
                </button>
                <button
                  type="button"
                  onClick={() => adjustMinute(1)}
                  className="flex items-center justify-center gap-0.5 py-1 rounded-lg bg-[#111113] border border-[#23242A] hover:border-[#3A3C46] text-[10px] font-mono text-[#C5C2BA] hover:text-[#F7F5F0] transition-colors cursor-pointer"
                  title="Plus 1 minute"
                >
                  <Plus size={10} />
                  <span>1m</span>
                </button>
              </div>
            </div>

            {/* AM/PM Column */}
            <div className="space-y-1">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#85827A] text-center">
                AM/PM
              </div>
              <div className="h-36 rounded-xl bg-[#111113] border border-[#23242A] p-1 flex flex-col gap-1">
                {(["AM", "PM"] as const).map((p) => {
                  const active = draftPeriod === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setDraftPeriod(p)}
                      className={`flex-1 rounded-lg text-xs font-mono transition-all cursor-pointer ${
                        active
                          ? "bg-[#D98B2B] text-[#111113] font-bold"
                          : "text-[#C5C2BA] hover:bg-[#1E1F24] hover:text-[#F7F5F0]"
                      }`}
                    >
                      {p}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between pt-2 border-t border-[#23242A]">
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="px-3 py-1.5 rounded-lg text-xs text-[#85827A] hover:text-[#F7F5F0] transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApply}
              className="px-4 py-1.5 rounded-xl bg-[#D98B2B] hover:bg-[#E29D52] text-[#111113] text-xs font-semibold transition-colors cursor-pointer"
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
