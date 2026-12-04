"use client";

import { useEffect, useState } from "react";
import { Card } from "@/features/daily-log/ui/Card";
import { useRouter } from "next/navigation";

const STATE_DISPLAY_LABELS: Record<string, string> = {
  FocusedExecution: "Focused Execution",
  HighMomentum: "High Momentum",
  Stable: "Balanced",
  Recovery: "Recovery",
  Stagnant: "Low Momentum",
  Burnout: "Burnout",
  InsufficientData: "Not enough check-ins yet",
};

type KernelSystemInsight = {
  phase: string;
  confidence: number;
  capacity?: { rawCapacity?: number; raw?: number; effectiveBudget?: number } | null;
  demand?: { loadRatio?: number } | null;
  insights?: Array<{ title?: string; message?: string; severity?: string }>;
};

export function SystemInsightCard() {
  const [insight, setInsight] = useState<KernelSystemInsight | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  useEffect(() => {
    fetch("/api/insights/system")
      .then((r) => r.json())
      .then((d) => {
        if (d?.insight) {
          setInsight(d.insight);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <Card title="Aven Insight" subtitle="System intelligence">
        <div className="text-sm text-gray-400">Analyzing system...</div>
      </Card>
    );
  }

  if (!insight) return null;

  const isLowConfidence =
    insight.phase === "InsufficientData" || (insight.confidence ?? 0) < 0.25;
  const label = isLowConfidence
    ? "Not enough check-ins yet"
    : STATE_DISPLAY_LABELS[insight.phase] || insight.phase;

  return (
    <div onClick={() => router.push("/insights")} className="cursor-pointer">
      <Card title="Aven Insight" subtitle="Canonical Kernel V1 intelligence">
        <div className="space-y-4">
          <div className="pb-4 border-b border-[#2A2B2F]/50 flex items-center justify-between">
            <div>
              <div className="text-xs font-bold tracking-widest text-gray-500 mb-1 uppercase">
                LifeState
              </div>
              <div className="text-lg font-semibold text-gray-100">{label}</div>
            </div>
            <div className="text-xs font-mono text-[#D98B2B]">
              {Math.round((insight.confidence ?? 0) * 100)}% conf
            </div>
          </div>

          {!isLowConfidence && insight.capacity && (
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="bg-[#1F2023] rounded-xl p-3 border border-[#2A2B2F]">
                <div className="text-gray-500 uppercase tracking-wider mb-1">Capacity</div>
                <div className="text-base font-semibold text-gray-100">
                  {Math.round(((insight.capacity.rawCapacity ?? insight.capacity.raw ?? 0)) * 100)}%
                </div>
              </div>
              <div className="bg-[#1F2023] rounded-xl p-3 border border-[#2A2B2F]">
                <div className="text-gray-500 uppercase tracking-wider mb-1">Load Ratio</div>
                <div className="text-base font-semibold text-gray-100">
                  {((insight.demand?.loadRatio ?? 0) * 100).toFixed(0)}%
                </div>
              </div>
            </div>
          )}

          {Array.isArray(insight.insights) && insight.insights.length > 0 && (
            <ul className="space-y-1.5">
              {insight.insights.slice(0, 3).map((item, i) => (
                <li
                  key={i}
                  className="text-sm text-gray-300 flex items-start gap-2 leading-relaxed"
                >
                  <span className="text-[#D98B2B] mt-0.5">•</span>
                  <span>{item.message || item.title}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </div>
  );
}
