"use client";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Calendar as CalendarIcon, ChevronDown, ChevronLeft, ChevronRight, Clock, X } from "lucide-react";

interface CustomDatePickerProps {
  value: string; // YYYY-MM-DD
  onChange: (val: string) => void;
  label?: string;
  placeholder?: string;
  size?: "sm" | "md";
  className?: string;
}

interface PopoverCoords {
  top: number;
  left: number;
  openUp: boolean;
}

function computePopoverCoords(triggerEl: HTMLElement | null, popWidth: number, popHeight: number): PopoverCoords {
  if (!triggerEl || typeof window === "undefined") return { top: 0, left: 0, openUp: false };
  const rect = triggerEl.getBoundingClientRect();
  const spaceBelow = window.innerHeight - rect.bottom;
  const openUp = spaceBelow < popHeight + 16 && rect.top > popHeight + 16;
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - popWidth - 12));
  const top = openUp ? rect.top - 8 : rect.bottom + 6;
  return { top, left, openUp };
}

export function CustomDatePicker({
  value,
  onChange,
  label,
  placeholder = "Select date",
  size = "md",
  className = "",
}: CustomDatePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords>({ top: 0, left: 0, openUp: false });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const parseDate = (str: string) => {
    if (!str) return new Date();
    const [y, m, d] = str.split("-").map(Number);
    if (!y || !m || !d) return new Date();
    return new Date(y, m - 1, d);
  };

  const [viewDate, setViewDate] = useState<Date>(() => (value ? parseDate(value) : new Date()));

  const reposition = useCallback(() => {
    setCoords(computePopoverCoords(triggerRef.current, 280, 320));
  }, []);

  useLayoutEffect(() => {
    if (isOpen) {
      reposition();
      if (value) setViewDate(parseDate(value));
    }
  }, [isOpen, value, reposition]);

  useEffect(() => {
    if (!isOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onEsc);
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onEsc);
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [isOpen, reposition]);

  const viewYear = viewDate.getFullYear();
  const viewMonth = viewDate.getMonth();
  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  const shortMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const daysOfWeek = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
  const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

  const toIso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  const todayIso = toIso(new Date());

  const getDisplayLabel = () => {
    if (!value) return placeholder;
    const [y, m, d] = value.split("-").map(Number);
    if (!y || !m || !d) return value;
    const tmrw = new Date();
    tmrw.setDate(tmrw.getDate() + 1);
    const short = `${shortMonths[m - 1]} ${d}${y !== new Date().getFullYear() ? `, ${y}` : ""}`;
    if (value === todayIso) return `Today · ${shortMonths[m - 1]} ${d}`;
    if (value === toIso(tmrw)) return `Tomorrow · ${shortMonths[m - 1]} ${d}`;
    return short;
  };

  const applyPreset = (offsetDays: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    onChange(toIso(d));
    setIsOpen(false);
  };

  const isSm = size === "sm";

  return (
    <div className={`relative flex flex-col gap-1 ${className}`}>
      {label && (
        <span className="text-[10px] font-mono uppercase tracking-wider text-[#8E8E98]">
          {label}
        </span>
      )}

      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        className={`inline-flex items-center justify-between gap-2 bg-[#17171A] border transition-colors cursor-pointer tabular-nums ${
          isSm ? "px-2.5 py-1.5 rounded-lg text-[11.5px]" : "px-3.5 py-2.5 rounded-xl text-xs"
        } ${
          isOpen
            ? "border-[#D98B2B]/60 text-[#F5E6C8]"
            : "border-white/[0.08] hover:border-white/[0.16] text-[#F5E6C8]"
        }`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          <CalendarIcon className={`${isSm ? "w-3 h-3" : "w-3.5 h-3.5"} text-[#D98B2B] shrink-0`} />
          <span className={`truncate ${value ? "text-[#F5E6C8]" : "text-[#7A7A84]"}`}>
            {getDisplayLabel()}
          </span>
        </span>
        <ChevronDown className={`${isSm ? "w-3 h-3" : "w-3.5 h-3.5"} text-[#7A7A84] shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} />
      </button>

      {isOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              transform: coords.openUp ? "translateY(-100%)" : undefined,
              width: 280,
              zIndex: 9999,
            }}
            className="rounded-2xl bg-[#17171A] border border-white/[0.09] p-3 shadow-2xl"
          >
            {/* Quick Presets */}
            <div className="grid grid-cols-4 gap-1 pb-2.5 mb-2.5 border-b border-white/[0.06]">
              {[
                { label: "Today", days: 0 },
                { label: "Tmrw", days: 1 },
                { label: "+1 wk", days: 7 },
                { label: "+1 mo", days: 30 },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => applyPreset(p.days)}
                  className="py-1.5 rounded-lg text-[10.5px] font-medium bg-[#111113] hover:bg-[#D98B2B]/15 hover:text-[#D98B2B] text-[#B5B4AE] transition cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>

            {/* Month Navigation */}
            <div className="flex items-center justify-between mb-2 px-1">
              <span className="text-xs font-semibold text-[#F5E6C8]">
                {monthNames[viewMonth]} {viewYear}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setViewDate(new Date(viewYear, viewMonth - 1, 1))}
                  className="w-6 h-6 rounded-lg bg-[#111113] hover:bg-[#23242A] text-[#9A9AA4] hover:text-[#F5E6C8] flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewDate(new Date(viewYear, viewMonth + 1, 1))}
                  className="w-6 h-6 rounded-lg bg-[#111113] hover:bg-[#23242A] text-[#9A9AA4] hover:text-[#F5E6C8] flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Weekday Header */}
            <div className="grid grid-cols-7 gap-1 text-center mb-1">
              {daysOfWeek.map((d) => (
                <span key={d} className="text-[10px] font-medium text-[#71717A] py-0.5">
                  {d}
                </span>
              ))}
            </div>

            {/* Days Grid */}
            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: firstDayOfWeek }).map((_, i) => (
                <div key={`b-${i}`} className="h-8" />
              ))}
              {Array.from({ length: daysInMonth }).map((_, i) => {
                const day = i + 1;
                const ds = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                const selected = value === ds;
                const isToday = ds === todayIso;
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => {
                      onChange(ds);
                      setIsOpen(false);
                    }}
                    className={`h-8 rounded-lg text-xs tabular-nums transition flex items-center justify-center cursor-pointer ${
                      selected
                        ? "bg-[#D98B2B] text-[#111113] font-bold"
                        : isToday
                          ? "bg-[#D98B2B]/14 text-[#D98B2B] font-semibold"
                          : "text-[#C5C2BA] hover:bg-[#23242A] hover:text-[#F5E6C8]"
                    }`}
                  >
                    {day}
                  </button>
                );
              })}
            </div>

            {value && (
              <div className="mt-2.5 pt-2 border-t border-white/[0.06] flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    onChange("");
                    setIsOpen(false);
                  }}
                  className="text-[11px] text-[#8A8A94] hover:text-[#F5E6C8] cursor-pointer"
                >
                  Clear date
                </button>
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}

interface CustomTimePickerProps {
  value: string; // HH:mm 24h or empty
  onChange: (val: string) => void;
  label?: string;
  placeholder?: string;
  size?: "sm" | "md";
  className?: string;
}

const HOURS_12 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const MINUTES_STEP = ["00", "15", "30", "45"];

export function CustomTimePicker({
  value,
  onChange,
  label,
  placeholder = "Time",
  size = "md",
  className = "",
}: CustomTimePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords>({ top: 0, left: 0, openUp: false });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const parsed = (() => {
    if (!value || !value.includes(":")) return { hour12: 9, minute: "00", period: "AM" as "AM" | "PM" };
    const [hStr, mStr] = value.split(":");
    const h24 = Math.min(23, Math.max(0, parseInt(hStr, 10) || 0));
    const period: "AM" | "PM" = h24 >= 12 ? "PM" : "AM";
    const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
    const min = String(Math.min(59, Math.max(0, parseInt(mStr, 10) || 0))).padStart(2, "0");
    return { hour12, minute: min, period };
  })();

  const emit = (hour12: number, minute: string, period: "AM" | "PM") => {
    let h24 = hour12 % 12;
    if (period === "PM") h24 += 12;
    onChange(`${String(h24).padStart(2, "0")}:${minute}`);
  };

  const reposition = useCallback(() => {
    setCoords(computePopoverCoords(triggerRef.current, 260, 290));
  }, []);

  useLayoutEffect(() => {
    if (isOpen) reposition();
  }, [isOpen, reposition]);

  useEffect(() => {
    if (!isOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onEsc);
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onEsc);
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [isOpen, reposition]);

  const formatDisplay = (t: string) => {
    if (!t || !t.includes(":")) return placeholder;
    return `${parsed.hour12}:${parsed.minute} ${parsed.period}`;
  };

  const isSm = size === "sm";

  return (
    <div className={`relative flex flex-col gap-1 ${className}`}>
      {label && (
        <span className="text-[10px] font-mono uppercase tracking-wider text-[#8E8E98]">
          {label}
        </span>
      )}

      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        className={`inline-flex items-center justify-between gap-2 bg-[#17171A] border transition-colors cursor-pointer tabular-nums ${
          isSm ? "px-2.5 py-1.5 rounded-lg text-[11.5px]" : "px-3.5 py-2.5 rounded-xl text-xs"
        } ${
          isOpen
            ? "border-[#D98B2B]/60 text-[#F5E6C8]"
            : "border-white/[0.08] hover:border-white/[0.16] text-[#F5E6C8]"
        }`}
      >
        <span className="inline-flex items-center gap-1.5 truncate">
          <Clock className={`${isSm ? "w-3 h-3" : "w-3.5 h-3.5"} ${value ? "text-[#D98B2B]" : "text-[#7A7A84]"} shrink-0`} />
          <span className={value ? "text-[#F5E6C8]" : "text-[#7A7A84]"}>{formatDisplay(value)}</span>
        </span>
        {value ? (
          <span
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              onChange("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.stopPropagation();
                onChange("");
              }
            }}
            className="text-[#7A7A84] hover:text-rose-400 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </span>
        ) : (
          <ChevronDown className={`${isSm ? "w-3 h-3" : "w-3.5 h-3.5"} text-[#7A7A84] shrink-0`} />
        )}
      </button>

      {isOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              transform: coords.openUp ? "translateY(-100%)" : undefined,
              width: 260,
              zIndex: 9999,
            }}
            className="rounded-2xl bg-[#17171A] border border-white/[0.09] p-3 shadow-2xl flex flex-col gap-3"
          >
            {/* Header + AM/PM Toggle */}
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[#F5E6C8] tabular-nums">
                {value ? `${parsed.hour12}:${parsed.minute} ${parsed.period}` : "Pick time"}
              </span>
              <div className="flex items-center gap-0.5 bg-[#111113] rounded-lg p-0.5 border border-white/[0.06]">
                {(["AM", "PM"] as const).map((per) => (
                  <button
                    key={per}
                    type="button"
                    onClick={() => emit(parsed.hour12, parsed.minute, per)}
                    className={`px-2 py-1 rounded-md text-[10.5px] font-semibold transition cursor-pointer ${
                      parsed.period === per ? "bg-[#D98B2B] text-[#111113]" : "text-[#8A8A94] hover:text-[#F5E6C8]"
                    }`}
                  >
                    {per}
                  </button>
                ))}
              </div>
            </div>

            {/* Hours 1-12 Grid */}
            <div>
              <span className="text-[10px] font-medium text-[#71717A] block mb-1.5">Hour</span>
              <div className="grid grid-cols-6 gap-1">
                {HOURS_12.map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => emit(h, parsed.minute, parsed.period)}
                    className={`h-8 rounded-lg text-xs tabular-nums transition cursor-pointer ${
                      parsed.hour12 === h && value
                        ? "bg-[#D98B2B] text-[#111113] font-bold"
                        : "bg-[#111113] text-[#C5C2BA] hover:bg-[#23242A] hover:text-[#F5E6C8]"
                    }`}
                  >
                    {h}
                  </button>
                ))}
              </div>
            </div>

            {/* Minute Step Grid */}
            <div>
              <span className="text-[10px] font-medium text-[#71717A] block mb-1.5">Minute</span>
              <div className="grid grid-cols-4 gap-1">
                {MINUTES_STEP.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => emit(parsed.hour12, m, parsed.period)}
                    className={`h-8 rounded-lg text-xs tabular-nums transition cursor-pointer ${
                      parsed.minute === m && value
                        ? "bg-[#D98B2B]/20 text-[#D98B2B] font-semibold border border-[#D98B2B]/40"
                        : "bg-[#111113] text-[#C5C2BA] hover:bg-[#23242A] hover:text-[#F5E6C8]"
                    }`}
                  >
                    :{m}
                  </button>
                ))}
              </div>
            </div>

            {/* Quick Presets */}
            <div className="grid grid-cols-3 gap-1 pt-2 border-t border-white/[0.06]">
              {[
                { label: "9:00 AM", v: "09:00" },
                { label: "2:00 PM", v: "14:00" },
                { label: "7:00 PM", v: "19:00" },
              ].map((p) => (
                <button
                  key={p.v}
                  type="button"
                  onClick={() => {
                    onChange(p.v);
                    setIsOpen(false);
                  }}
                  className="py-1.5 rounded-lg text-[10.5px] tabular-nums bg-[#111113] text-[#9A9AA4] hover:text-[#D98B2B] hover:bg-[#D98B2B]/12 transition cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => {
                  onChange("");
                  setIsOpen(false);
                }}
                className="text-[11px] text-[#8A8A94] hover:text-[#F5E6C8] cursor-pointer"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="px-3 py-1 rounded-lg bg-[#D98B2B] text-[#111113] text-xs font-semibold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
