"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import {
  AdminPageHeader,
  AdminCard,
  AdminCardHeader,
  AdminCardTitle,
} from "@/components/admin";
import {
  Play,
  Database,
  Cpu,
  Users,
  Activity,
  Server,
  Layers,
  RefreshCw,
  AlertCircle,
  ArrowRight,
} from "lucide-react";

interface OverviewMetrics {
  totalPersonas: number;
  activePersonas: number;
  totalRuns: number;
  activeRuns: number;
  completedRuns: number;
  totalDaySnapshots: number;
  kernelVersion: string;
  generatorVersion: string;
  simulationDbName: string;
}

interface LatestRunSummary {
  id: string;
  runUid: string;
  status: string;
  mode: string;
  currentDay: number;
  durationDays: number;
  seed: number;
  startDate: string | null;
  timezone: string;
  runHash: string | null;
  personaName: string;
  personaCode: string;
  createdAt: string | null;
}

export default function AdminDashboardPage() {
  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [latestRuns, setLatestRuns] = useState<LatestRunSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchOverview = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/overview");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setMetrics(data.metrics);
      setLatestRuns(data.latestRuns ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load overview metrics");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  return (
    <div className="space-y-6 font-sans">
      <AdminPageHeader
        title="Admin Console & System Overview"
        description="Internal engineering platform for monitoring, validating, and testing the deterministic LifeOS Execution Kernel."
        badge={metrics ? `DB: ${metrics.simulationDbName}` : "LOADING"}
      />

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-red-900/40 bg-red-950/30 px-4 py-3 text-xs font-mono text-red-400">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            onClick={fetchOverview}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-900/30 hover:bg-red-900/50 transition-colors"
          >
            <RefreshCw className="w-3 h-3" />
            Retry
          </button>
        </div>
      )}

      {/* Primary Live DB Metrics Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <AdminCard>
          <div className="flex items-center justify-between text-[#71717A] mb-2">
            <span className="text-[11px] font-mono uppercase tracking-wider">Simulation Runs</span>
            <Play className="w-4 h-4 text-[#E8414A]" />
          </div>
          <div className="text-2xl font-mono font-bold text-white mb-1">
            {isLoading ? "—" : metrics?.totalRuns ?? 0}
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono text-[#A1A1AA]">
            <span>Active: {isLoading ? "—" : metrics?.activeRuns ?? 0}</span>
            <span>Completed: {isLoading ? "—" : metrics?.completedRuns ?? 0}</span>
          </div>
        </AdminCard>

        <AdminCard>
          <div className="flex items-center justify-between text-[#71717A] mb-2">
            <span className="text-[11px] font-mono uppercase tracking-wider">Day Snapshots</span>
            <Database className="w-4 h-4 text-[#E8414A]" />
          </div>
          <div className="text-2xl font-mono font-bold text-white mb-1">
            {isLoading ? "—" : metrics?.totalDaySnapshots ?? 0}
          </div>
          <div className="text-[10px] font-mono text-[#A1A1AA]">
            Persisted Canonical Projections
          </div>
        </AdminCard>

        <AdminCard>
          <div className="flex items-center justify-between text-[#71717A] mb-2">
            <span className="text-[11px] font-mono uppercase tracking-wider">Personas</span>
            <Users className="w-4 h-4 text-[#E8414A]" />
          </div>
          <div className="text-2xl font-mono font-bold text-white mb-1">
            {isLoading ? "—" : metrics?.activePersonas ?? 0}
          </div>
          <div className="text-[10px] font-mono text-[#A1A1AA]">
            Total Registered: {isLoading ? "—" : metrics?.totalPersonas ?? 0}
          </div>
        </AdminCard>

        <AdminCard>
          <div className="flex items-center justify-between text-[#71717A] mb-2">
            <span className="text-[11px] font-mono uppercase tracking-wider">Kernel Spec</span>
            <Cpu className="w-4 h-4 text-[#E8414A]" />
          </div>
          <div className="text-lg font-mono font-bold text-white mb-1 truncate">
            {metrics?.kernelVersion ?? "v1.1.0-canonical"}
          </div>
          <div className="text-[10px] font-mono text-[#A1A1AA]">
            Generator: {metrics?.generatorVersion ?? "sim-gen-v1.1"}
          </div>
        </AdminCard>
      </div>

      {/* Latest Persisted Runs + Lab Links */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <AdminCard className="lg:col-span-2">
          <AdminCardHeader>
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#E8414A]" />
              <AdminCardTitle>Recent Persisted Simulation Runs</AdminCardTitle>
            </div>
            <button
              onClick={fetchOverview}
              className="text-[10px] font-mono text-[#A1A1AA] hover:text-white inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              Refresh
            </button>
          </AdminCardHeader>

          {isLoading ? (
            <div className="py-8 text-center text-xs font-mono text-[#71717A]">
              Loading persisted runs...
            </div>
          ) : latestRuns.length === 0 ? (
            <div className="py-8 text-center space-y-3">
              <div className="text-xs font-mono text-[#71717A]">
                No simulation runs persisted in {metrics?.simulationDbName ?? "lifeos_simulation"} yet.
              </div>
              <Link
                href="/admin/kernel-lab/simulation"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#E8414A] hover:bg-[#D62C35] text-white text-xs font-mono"
              >
                Open Simulation Lab <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          ) : (
            <div className="space-y-2 font-mono text-xs">
              {latestRuns.map((run) => (
                <Link
                  key={run.runUid}
                  href={`/admin/kernel-lab/simulation?run=${encodeURIComponent(run.runUid)}`}
                  className="p-2.5 rounded bg-[#18181B] border border-[#27272A] hover:border-[#3F3F46] flex items-center justify-between gap-3 transition-colors"
                >
                  <div className="min-w-0 flex items-center gap-2.5">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        run.status === "COMPLETED"
                          ? "bg-indigo-400"
                          : run.status === "RUNNING"
                            ? "bg-emerald-400"
                            : run.status === "PAUSED"
                              ? "bg-amber-400"
                              : "bg-[#71717A]"
                      }`}
                    />
                    <span className="text-white truncate">{run.runUid}</span>
                    <span className="text-[#71717A] hidden sm:inline">
                      ({run.personaName})
                    </span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 text-[10px]">
                    <span className="px-1.5 py-0.5 rounded bg-[#27272A] text-[#A1A1AA]">
                      {run.mode}
                    </span>
                    <span className="text-[#A1A1AA]">
                      Day {run.currentDay}/{run.durationDays}
                    </span>
                    <span className="text-[#E8414A]">{run.status}</span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </AdminCard>

        <div className="space-y-4">
          <AdminCard>
            <AdminCardHeader>
              <div className="flex items-center gap-2">
                <Server className="w-4 h-4 text-[#E8414A]" />
                <AdminCardTitle>Simulation Isolation</AdminCardTitle>
              </div>
            </AdminCardHeader>
            <div className="space-y-3 font-mono text-xs">
              <div className="flex justify-between items-center pb-2 border-b border-[#1E1E22]">
                <span className="text-[#A1A1AA]">Target DB</span>
                <span className="text-emerald-400 font-semibold">
                  {metrics?.simulationDbName ?? "lifeos_simulation"}
                </span>
              </div>
              <div className="flex justify-between items-center pb-2 border-b border-[#1E1E22]">
                <span className="text-[#A1A1AA]">Outbox Mode</span>
                <span className="text-white">8-Consumer SimOutboxDrain</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-[#A1A1AA]">Production DB</span>
                <span className="text-emerald-400">Strictly Isolated</span>
              </div>
            </div>
          </AdminCard>

          <AdminCard>
            <AdminCardHeader>
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#E8414A]" />
                <AdminCardTitle>Kernel Lab Navigation</AdminCardTitle>
              </div>
            </AdminCardHeader>
            <div className="space-y-2 font-mono text-xs">
              <Link
                href="/admin/kernel-lab/simulation"
                className="flex items-center justify-between text-white bg-[#18181B] hover:bg-[#27272A] px-3 py-2 rounded border border-[#27272A] transition-colors"
              >
                <span>Longitudinal Simulation Lab</span>
                <ArrowRight className="w-3.5 h-3.5 text-[#E8414A]" />
              </Link>
              <Link
                href="/admin/kernel-lab/personas"
                className="flex items-center justify-between text-white bg-[#18181B] hover:bg-[#27272A] px-3 py-2 rounded border border-[#27272A] transition-colors"
              >
                <span>Persona Registry & Profiles</span>
                <ArrowRight className="w-3.5 h-3.5 text-[#E8414A]" />
              </Link>
              <Link
                href="/admin/observability"
                className="flex items-center justify-between text-white bg-[#18181B] hover:bg-[#27272A] px-3 py-2 rounded border border-[#27272A] transition-colors"
              >
                <span>Runtime Observability</span>
                <ArrowRight className="w-3.5 h-3.5 text-[#E8414A]" />
              </Link>
            </div>
          </AdminCard>
        </div>
      </div>
    </div>
  );
}
