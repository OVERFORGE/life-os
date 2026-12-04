"use client";

import React, { useEffect, useState, useCallback, useMemo } from "react";
import { Calendar, Sparkles, Users, ArrowRight } from "lucide-react";
import {
  MemoryTimelineEntry,
  formatDomainLabel,
  formatHumanDate,
} from "./types";
import {
  fetchTimeline,
  getMemoryCacheSnapshot,
  hydrateMemoryCacheFromStorage,
  makeTimelineKey,
  subscribeMemoryCache,
} from "./memoryClientCache";

interface MemoryTimelineViewProps {
  onSelectMemoryId: (memoryId: string) => void;
}

const DOMAIN_OPTIONS = [
  { id: "", label: "All" },
  { id: "productivity", label: "Work & Focus" },
  { id: "identity", label: "Personal" },
  { id: "health", label: "Health" },
  { id: "wellness", label: "Wellbeing" },
];

export default function MemoryTimelineView({
  onSelectMemoryId,
}: MemoryTimelineViewProps) {
  const [domain, setDomain] = useState("");
  const [includeSuperseded, setIncludeSuperseded] = useState(true);
  const [items, setItems] = useState<MemoryTimelineEntry[]>(
    () => getMemoryCacheSnapshot().timelines[makeTimelineKey("", true)] || []
  );
  const [loading, setLoading] = useState(
    () => !getMemoryCacheSnapshot().timelines[makeTimelineKey("", true)]
  );

  const loadTimeline = useCallback(async () => {
    const key = makeTimelineKey(domain, includeSuperseded);
    const cached = getMemoryCacheSnapshot().timelines[key];
    if (cached) {
      setItems(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    try {
      const next = await fetchTimeline(domain, includeSuperseded);
      setItems(next);
    } catch {
      // Keep calm empty state
    } finally {
      setLoading(false);
    }
  }, [domain, includeSuperseded]);

  useEffect(() => {
    const unsub = subscribeMemoryCache(() => {
      const key = makeTimelineKey(domain, includeSuperseded);
      const cached = getMemoryCacheSnapshot().timelines[key];
      if (cached) setItems(cached);
    });
    hydrateMemoryCacheFromStorage();
    void loadTimeline();
    return unsub;
  }, [domain, includeSuperseded, loadTimeline]);

  const groupedByDate = useMemo(() => {
    const groups: Array<{ dateLabel: string; entries: MemoryTimelineEntry[] }> = [];
    const byDate = new Map<string, MemoryTimelineEntry[]>();
    for (const item of items) {
      const dateLabel = formatHumanDate(item.timestamp);
      const bucket = byDate.get(dateLabel);
      if (bucket) {
        bucket.push(item);
      } else {
        const arr = [item];
        byDate.set(dateLabel, arr);
        groups.push({ dateLabel, entries: arr });
      }
    }
    return groups;
  }, [items]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center bg-[#17171A] border border-[#23242A] p-1 rounded-full gap-1">
          {DOMAIN_OPTIONS.map((opt) => (
            <button
              key={opt.id || "all"}
              type="button"
              onClick={() => setDomain(opt.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer ${
                domain === opt.id
                  ? "bg-[#23242A] text-[#F7F5F0] shadow-sm font-semibold"
                  : "text-[#85827A] hover:text-[#F7F5F0]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-[#9BA1A6] cursor-pointer">
          <input
            type="checkbox"
            checked={includeSuperseded}
            onChange={(e) => setIncludeSuperseded(e.target.checked)}
            className="accent-[#D98B2B]"
          />
          <span>Show past updates</span>
        </label>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-24 rounded-2xl bg-[#17171A] border border-[#23242A] animate-pulse"
            />
          ))}
        </div>
      ) : groupedByDate.length === 0 ? (
        <div className="p-12 rounded-2xl bg-[#17171A] border border-[#23242A] text-center space-y-2.5 shadow-lg">
          <div className="w-11 h-11 rounded-2xl bg-[#23242A]/60 text-[#D98B2B] flex items-center justify-center mx-auto">
            <Calendar size={20} />
          </div>
          <h3 className="text-sm font-semibold text-[#F7F5F0]">
            No moments in this view yet
          </h3>
          <p className="text-xs text-[#85827A]">
            Important moments, life chapters, and memory updates will appear here chronologically.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {groupedByDate.map((group) => (
            <section key={group.dateLabel} className="space-y-3">
              <div className="flex items-center gap-2.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#D98B2B]" />
                <h3 className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#85827A]">
                  {group.dateLabel}
                </h3>
              </div>

              <div className="relative pl-5 border-l border-[#23242A] space-y-3">
                {group.entries.map((item) => {
                  const isPast = item.lifecycleStatus === "superseded";
                  const isEra = item.kind === "life_era";
                  const isTransition = item.kind === "relationship_transition";
                  const kindLabel = isEra
                    ? "Chapter"
                    : isTransition
                      ? "Connection"
                      : "Memory";

                  return (
                    <div
                      key={`${item.kind}-${item.id}`}
                      className="relative p-5 rounded-2xl bg-[#17171A] border border-[#23242A] hover:border-[#32343D] transition-colors shadow-lg space-y-2.5"
                    >
                      <span
                        className={`absolute -left-[25px] top-6 w-2.5 h-2.5 rounded-full border-2 border-[#111113] ${
                          isEra
                            ? "bg-[#D98B2B]"
                            : isTransition
                              ? "bg-[#6B8E7B]"
                              : isPast
                                ? "bg-[#66635B]"
                                : "bg-[#F5E6C8]"
                        }`}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {isEra ? (
                            <Sparkles size={13} className="text-[#D98B2B]" />
                          ) : isTransition ? (
                            <Users size={13} className="text-[#6B8E7B]" />
                          ) : null}
                          <span className="text-sm font-semibold text-[#F7F5F0]">
                            {item.title}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#111113] border border-[#23242A] text-[#C5C2BA]">
                            {kindLabel}
                          </span>
                          {item.domain && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#111113] border border-[#23242A] text-[#85827A]">
                              {formatDomainLabel(item.domain)}
                            </span>
                          )}
                          {isPast && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#111113] border border-[#23242A] text-[#85827A]">
                              Past
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-mono text-[#85827A] tabular-nums">
                          {formatHumanDate(item.timestamp)}
                        </span>
                      </div>

                      {item.description && (
                        <div className="bg-[#111113]/80 border border-[#23242A] rounded-xl px-3.5 py-2.5">
                          <p className="text-xs text-[#D8D5CD] leading-relaxed">
                            {item.description}
                          </p>
                        </div>
                      )}

                      {item.kind === "memory" && (
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={() => onSelectMemoryId(item.id)}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#D98B2B] hover:text-[#EAA13F] transition-colors cursor-pointer group"
                          >
                            <span>Inspect or edit</span>
                            <ArrowRight
                              size={12}
                              className="transition-transform group-hover:translate-x-0.5"
                            />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
