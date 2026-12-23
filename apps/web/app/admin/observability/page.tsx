"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  ExternalLink,
  Radio,
  RefreshCw,
  Search,
} from "lucide-react";
import { TraceWaterfallAndGraph } from "@/features/admin/observability/TraceWaterfallAndGraph";
import {
  ErrorExplorerPanel,
  SimulationComparePanel,
} from "@/features/admin/observability/ErrorsAndSimulationsPanels";
import {
  EventExplorerPanel,
  ReplayExplorerPanel,
} from "@/features/admin/observability/EventAndReplayPanels";

interface TraceSummary {
  traceId: string;
  parentTraceId?: string;
  requestId: string;
  executionId: string;
  conversationId?: string;
  userId: string;
  environment?: string;
  surface: string;
  status: string;
  routingStrategy?: string;
  terminationReason?: string;
  errorCode?: string;
  startedAt: string;
  durationMs: number;
  userMessagePreview?: string;
  finalResponsePreview?: string;
  langsmithRunId?: string;
  langsmithUrl?: string;
  stepCount?: number;
  llmCallCount?: number;
  failedStepCount?: number;
}

interface TraceStep {
  stepId: string;
  parentSpanId?: string;
  layer: string;
  component: string;
  operation: string;
  status: string;
  startedAtMs: number;
  durationMs: number;
  errorCode?: string;
  inputs?: any;
  decision?: any;
  outputs?: any;
  error?: string;
}

interface TraceDetailResponse {
  trace: TraceSummary & {
    steps: TraceStep[];
    llmCalls: any[];
    kernelActionIds: string[];
    outboxEventIds: string[];
    finalFrontendPayload?: any;
  };
  correlated: {
    workspace: any;
    audits: any[];
    executionEvents: any[];
    evidence: any[];
    outboxEvents: any[];
    mutationReceipts?: any[];
    consumerLedger?: any[];
    memorySnapshots?: any[];
    pendingApprovals?: any[];
    linkedWorkerTraces: any[];
  };
  rca?: {
    observedFacts: string[];
    hypotheses: string[];
    failedSteps: any[];
    slowestStep: any;
    integrityChecks: {
      hasOutboxEvents: boolean;
      hasMutationReceipts: boolean;
      failedConsumers: number;
      pendingApprovals: number;
      orphanOutboxDetected: boolean;
    };
  };
}

type PageMode = "traces" | "errors" | "events" | "simulations" | "replay";
type TraceWideTab = "llm" | "kernel_outbox" | "consumers_memory" | "rca" | "frontend" | "workers";

const STATUS_BADGE: Record<string, string> = {
  COMPLETED: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  AWAITING_CONFIRMATION: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  AWAITING_CLARIFICATION: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  FAILED: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  RUNNING: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
};

const PRE_STYLE =
  "p-3 rounded-lg bg-stone-900 border border-stone-800 whitespace-pre-wrap break-words text-xs font-mono leading-relaxed";

export default function AdminObservabilityPage() {
  const [pageMode, setPageMode] = useState<PageMode>("traces");
  const [traces, setTraces] = useState<TraceSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const [pendingNewCount, setPendingNewCount] = useState(0);
  const [detail, setDetail] = useState<TraceDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [activeStepIdx, setActiveStepIdx] = useState<number>(0);
  const [traceWideTab, setTraceWideTab] = useState<TraceWideTab>("llm");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [environmentFilter, setEnvironmentFilter] = useState("ALL");
  const [surfaceFilter, setSurfaceFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [componentFilter, setComponentFilter] = useState("");
  const [errorCodeFilter, setErrorCodeFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [liveFollow, setLiveFollow] = useState(true);
  const [liveSpanCount, setLiveSpanCount] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  const handleCopy = useCallback(async (key: string, payload: unknown) => {
    try {
      const text = typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch (_) {}
  }, []);

  const loadTraces = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (environmentFilter !== "ALL") params.set("environment", environmentFilter);
      if (surfaceFilter !== "ALL") params.set("surface", surfaceFilter);
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (componentFilter.trim()) params.set("component", componentFilter.trim());
      if (errorCodeFilter.trim()) params.set("errorCode", errorCodeFilter.trim());
      if (searchQuery.trim()) params.set("q", searchQuery.trim());
      params.set("page", String(page));
      params.set("limit", "40");

      const res = await fetch(`/api/admin/observability/traces?${params.toString()}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setErrorMsg(body.error || `Failed to load traces (${res.status})`);
        return;
      }
      const data = await res.json();
      const list: TraceSummary[] = data.traces || [];
      setTraces(list);
      setTotalPages(data.pagination?.totalPages ?? 1);
      setTotalCount(data.pagination?.total ?? list.length);
      setErrorMsg(null);
      setPendingNewCount(0);
      if (!selectedIdRef.current && list.length > 0) {
        setSelectedId(list[0].traceId);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Network error");
    } finally {
      setLoadingList(false);
    }
  }, [environmentFilter, surfaceFilter, statusFilter, componentFilter, errorCodeFilter, searchQuery, page]);

  const loadDetail = useCallback(async (traceId: string) => {
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/admin/observability/traces/${encodeURIComponent(traceId)}`);
      if (!res.ok) {
        setDetail(null);
        return;
      }
      const data: TraceDetailResponse = await res.json();
      setDetail(data);
      setActiveStepIdx(0);
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadTraces();
  }, [loadTraces]);

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
    }
  }, [selectedId, loadDetail]);

  // Fixed Live Follow: never auto-hijacks selectedId while a user is inspecting a trace.
  useEffect(() => {
    if (!liveFollow || pageMode !== "traces") return;
    const es = new EventSource("/api/admin/observability/stream");
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data);
        if (parsed.type === "live_span") {
          setLiveSpanCount((c) => c + 1);
        } else if (parsed.type === "traces_update" && Array.isArray(parsed.traces) && parsed.traces.length > 0) {
          const newestId = parsed.traces[0]?.traceId;
          if (!selectedIdRef.current && newestId) {
            setSelectedId(newestId);
            void loadTraces();
          } else if (newestId && newestId !== selectedIdRef.current) {
            setPendingNewCount((c) => c + 1);
          }
        }
      } catch (_) {}
    };
    return () => {
      es.close();
    };
  }, [liveFollow, pageMode, loadTraces]);

  const steps = useMemo(() => detail?.trace?.steps || [], [detail]);
  const currentStep = steps[activeStepIdx] || null;

  const openTraceFromOtherTab = useCallback((traceId: string) => {
    setPageMode("traces");
    setSelectedId(traceId);
  }, []);

  return (
    <div className="p-6 space-y-5 text-stone-100">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-800 pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-amber-400">
            <Activity className="w-4 h-4" />
            Live & Post-Run Execution Debugger
          </div>
          <h1 className="text-2xl font-bold tracking-tight mt-1">
            LifeOS Observability Inspector
          </h1>
          <p className="text-xs text-stone-400 mt-1">
            Walk end-to-end across Ingress → Intent → Routing → Kernel/Outbox → Consumers → Memory → RCA.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pendingNewCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setPage(1);
                void loadTraces();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono bg-amber-500/20 border border-amber-500/50 text-amber-200 hover:bg-amber-500/30"
            >
              {pendingNewCount} new trace{pendingNewCount === 1 ? "" : "s"} — Load
            </button>
          )}
          <button
            type="button"
            onClick={() => setLiveFollow((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono border transition ${
              liveFollow
                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                : "bg-stone-900 border-stone-700 text-stone-400"
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            {liveFollow ? `Live Alerts: ON (${liveSpanCount} spans)` : "Live Alerts: OFF"}
          </button>
          <button
            type="button"
            onClick={() => void loadTraces()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono bg-stone-900 hover:bg-stone-800 border border-stone-700 text-stone-200"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-stone-800 pb-2">
        {(
          [
            ["traces", "Execution Explorer"],
            ["errors", "Error Explorer"],
            ["events", "Event Explorer"],
            ["simulations", "Simulation Comparator"],
            ["replay", "Replay Explorer"],
          ] as [PageMode, string][]
        ).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            onClick={() => setPageMode(mode)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-mono border transition ${
              pageMode === mode
                ? "bg-amber-500/15 border-amber-500/50 text-amber-200"
                : "bg-stone-950 border-stone-800 text-stone-400 hover:text-stone-200"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {pageMode === "errors" ? (
        <ErrorExplorerPanel
          environmentFilter={environmentFilter}
          onOpenTrace={openTraceFromOtherTab}
        />
      ) : pageMode === "events" ? (
        <EventExplorerPanel />
      ) : pageMode === "simulations" ? (
        <SimulationComparePanel />
      ) : pageMode === "replay" ? (
        <ReplayExplorerPanel defaultTraceId={selectedId} />
      ) : (
        <>
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-stone-500 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setPage(1);
                  setSearchQuery(e.target.value);
                }}
                placeholder="Filter by traceId, requestId, executionId, userId, prompt..."
                className="w-full pl-9 pr-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono text-stone-200 focus:outline-none focus:border-amber-500/50"
              />
            </div>
            <select
              value={environmentFilter}
              onChange={(e) => {
                setPage(1);
                setEnvironmentFilter(e.target.value);
              }}
              className="px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono text-stone-200"
            >
              <option value="ALL">All Envs</option>
              <option value="production">Production</option>
              <option value="staging">Staging</option>
              <option value="development">Development</option>
              <option value="simulation">Simulation</option>
              <option value="replay">Replay</option>
            </select>
            <select
              value={surfaceFilter}
              onChange={(e) => {
                setPage(1);
                setSurfaceFilter(e.target.value);
              }}
              className="px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono text-stone-200"
            >
              <option value="ALL">All Surfaces</option>
              <option value="aven_chat">Aven Chat</option>
              <option value="voice">Voice</option>
              <option value="desktop_hud">Desktop HUD</option>
              <option value="kernel_dispatch">Kernel Dispatch</option>
              <option value="inngest_worker">Inngest Worker</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value);
              }}
              className="px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono text-stone-200"
            >
              <option value="ALL">All Statuses</option>
              <option value="COMPLETED">Completed</option>
              <option value="AWAITING_CONFIRMATION">Awaiting Confirmation</option>
              <option value="AWAITING_CLARIFICATION">Awaiting Clarification</option>
              <option value="FAILED">Failed</option>
            </select>
            <input
              type="text"
              value={componentFilter}
              onChange={(e) => {
                setPage(1);
                setComponentFilter(e.target.value);
              }}
              placeholder="Component..."
              className="w-32 px-2.5 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono text-stone-200"
            />
            <input
              type="text"
              value={errorCodeFilter}
              onChange={(e) => {
                setPage(1);
                setErrorCodeFilter(e.target.value);
              }}
              placeholder="Error code..."
              className="w-32 px-2.5 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono text-stone-200"
            />
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs font-mono text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* Main 3-Pane Debugger */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left: Interaction Feed + Pagination */}
            <div className="lg:col-span-4 bg-stone-950 border border-stone-800 rounded-xl overflow-hidden flex flex-col max-h-[82vh]">
              <div className="px-3 py-2.5 border-b border-stone-800 text-[11px] font-mono uppercase tracking-wider text-stone-400 flex items-center justify-between">
                <span>Traces ({totalCount})</span>
                {loadingList && <span className="text-amber-400">Loading...</span>}
              </div>
              <div className="overflow-y-auto divide-y divide-stone-900 flex-1">
                {traces.length === 0 ? (
                  <div className="p-6 text-xs text-stone-500 text-center">
                    No traces match the current filters.
                  </div>
                ) : (
                  traces.map((t) => {
                    const isSelected = t.traceId === selectedId;
                    return (
                      <button
                        key={t.traceId}
                        type="button"
                        onClick={() => setSelectedId(t.traceId)}
                        className={`w-full text-left p-3 transition hover:bg-stone-900/70 ${
                          isSelected ? "bg-stone-900 border-l-2 border-amber-400" : ""
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono text-stone-400 uppercase truncate">
                            {t.surface} · {t.environment || "prod"}
                          </span>
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded border shrink-0 ${
                              STATUS_BADGE[t.status] || "bg-stone-800 text-stone-300 border-stone-700"
                            }`}
                          >
                            {t.status}
                          </span>
                        </div>
                        <div className="text-xs text-stone-100 font-medium mt-1 truncate">
                          {t.userMessagePreview || t.terminationReason || t.executionId}
                        </div>
                        <div className="flex items-center justify-between mt-1.5 text-[10px] font-mono text-stone-500">
                          <span>
                            {t.durationMs}ms · {t.stepCount ?? 0} steps
                            {t.failedStepCount ? ` · ${t.failedStepCount} err` : ""}
                          </span>
                          <span>{new Date(t.startedAt).toLocaleTimeString()}</span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
              <div className="px-3 py-2 border-t border-stone-800 flex items-center justify-between text-[11px] font-mono text-stone-400">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2 py-1 rounded bg-stone-900 border border-stone-800 disabled:opacity-30"
                >
                  Prev
                </button>
                <span>
                  Page {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2 py-1 rounded bg-stone-900 border border-stone-800 disabled:opacity-30"
                >
                  Next
                </button>
              </div>
            </div>

            {/* Right: Complete Trace Inspection */}
            <div className="lg:col-span-8 space-y-4">
              {!detail ? (
                <div className="bg-stone-950 border border-stone-800 rounded-xl p-10 text-center text-xs text-stone-500">
                  {loadingDetail
                    ? "Loading trace details..."
                    : "Select a trace from the left feed to inspect step-by-step execution."}
                </div>
              ) : (
                <>
                  {/* Trace Summary */}
                  <div className="bg-stone-950 border border-stone-800 rounded-xl p-4 flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono uppercase tracking-wider">
                        <span className="px-2 py-0.5 rounded border border-stone-700 bg-stone-900 text-stone-300">
                          Recorded Trace Inspection
                        </span>
                        <span className="px-2 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-amber-200">
                          env: {detail.trace.environment || "unknown"}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-stone-400 break-all">
                        Trace <span className="text-stone-200">{detail.trace.traceId}</span> · Exec{" "}
                        <span className="text-stone-200">{detail.trace.executionId}</span>
                      </div>
                      <div className="text-sm font-semibold text-stone-100 break-words">
                        {detail.trace.userMessagePreview || detail.trace.terminationReason || "Execution Run"}
                      </div>
                      <div className="text-[11px] font-mono text-stone-400">
                        Env: {detail.trace.environment || "—"} · Route:{" "}
                        {detail.trace.routingStrategy || "—"} · Outcome:{" "}
                        {detail.trace.terminationReason || detail.trace.status} · Duration:{" "}
                        {detail.trace.durationMs}ms
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCopy("full_trace", detail)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-700 text-stone-200 text-xs font-mono"
                      >
                        {copiedKey === "full_trace" ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copy Trace JSON
                          </>
                        )}
                      </button>
                      {detail.trace.langsmithUrl && (
                        <a
                          href={detail.trace.langsmithUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-mono hover:bg-amber-500/25"
                        >
                          LangSmith <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Waterfall & True Causal Relationship Graph */}
                  <TraceWaterfallAndGraph
                    traceId={detail.trace.traceId}
                    parentTraceId={detail.trace.parentTraceId}
                    executionId={detail.trace.executionId}
                    steps={steps}
                    totalDurationMs={detail.trace.durationMs}
                    activeStepIdx={activeStepIdx}
                    onSelectStep={setActiveStepIdx}
                    audits={detail.correlated.audits}
                    outboxEvents={detail.correlated.outboxEvents}
                    mutationReceipts={detail.correlated.mutationReceipts}
                    consumerLedger={detail.correlated.consumerLedger}
                    pendingApprovals={detail.correlated.pendingApprovals}
                    linkedWorkerTraces={detail.correlated.linkedWorkerTraces}
                  />

                  {/* Step-by-Step Debugger */}
                  <div className="bg-stone-950 border border-stone-800 rounded-xl p-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-mono uppercase tracking-wider text-amber-400">
                        Step-by-Step Flow ({steps.length} steps)
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={steps.length === 0 || activeStepIdx === 0}
                          onClick={() => setActiveStepIdx(0)}
                          className="p-1.5 rounded bg-stone-900 border border-stone-800 disabled:opacity-30"
                        >
                          <ChevronsLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={steps.length === 0 || activeStepIdx === 0}
                          onClick={() => setActiveStepIdx((i) => Math.max(0, i - 1))}
                          className="p-1.5 rounded bg-stone-900 border border-stone-800 disabled:opacity-30"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <span className="px-2 text-xs font-mono text-stone-300">
                          {steps.length > 0 ? `${activeStepIdx + 1} / ${steps.length}` : "0 / 0"}
                        </span>
                        <button
                          type="button"
                          disabled={steps.length === 0 || activeStepIdx >= steps.length - 1}
                          onClick={() => setActiveStepIdx((i) => Math.min(steps.length - 1, i + 1))}
                          className="p-1.5 rounded bg-stone-900 border border-stone-800 disabled:opacity-30"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={steps.length === 0 || activeStepIdx >= steps.length - 1}
                          onClick={() => setActiveStepIdx(Math.max(0, steps.length - 1))}
                          className="p-1.5 rounded bg-stone-900 border border-stone-800 disabled:opacity-30"
                        >
                          <ChevronsRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex gap-2 overflow-x-auto pb-1">
                      {steps.map((s, idx) => (
                        <button
                          key={s.stepId || idx}
                          type="button"
                          onClick={() => setActiveStepIdx(idx)}
                          className={`shrink-0 px-2.5 py-1.5 rounded-lg border text-left transition ${
                            idx === activeStepIdx
                              ? "bg-amber-500/15 border-amber-500/50 text-amber-200"
                              : s.status === "FAILED"
                                ? "bg-rose-500/10 border-rose-500/40 text-rose-200"
                                : "bg-stone-900/70 border-stone-800 text-stone-300 hover:border-stone-700"
                          }`}
                        >
                          <div className="text-[10px] font-mono uppercase opacity-75">
                            #{idx + 1} · {s.layer}
                          </div>
                          <div className="text-xs font-mono font-semibold">{s.operation}</div>
                          <div className="text-[10px] font-mono opacity-60">{s.durationMs}ms</div>
                        </button>
                      ))}
                    </div>

                    {currentStep ? (
                      <div className="pt-2 border-t border-stone-800/80 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                          <div className="text-stone-300">
                            <span className="text-stone-500">Step #{activeStepIdx + 1}:</span>{" "}
                            <span className="text-amber-300">{currentStep.component}</span> →{" "}
                            {currentStep.operation} · {currentStep.status} ({currentStep.durationMs}ms)
                            {currentStep.errorCode ? ` · ${currentStep.errorCode}` : ""}
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCopy(`step_${activeStepIdx}`, currentStep)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-stone-900 border border-stone-800 text-[11px] text-stone-300"
                          >
                            {copiedKey === `step_${activeStepIdx}` ? "Copied" : "Copy Step JSON"}
                          </button>
                        </div>
                        {currentStep.error && (
                          <pre className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/30 text-rose-200 whitespace-pre-wrap break-words text-xs font-mono">
                            {currentStep.error}
                          </pre>
                        )}
                        <div className="grid grid-cols-1 gap-3 max-h-[32vh] overflow-y-auto pr-1">
                          <div>
                            <div className="text-[10px] font-mono uppercase text-stone-500 mb-1">Input</div>
                            <pre className={PRE_STYLE}>
                              {JSON.stringify(currentStep.inputs ?? null, null, 2)}
                            </pre>
                          </div>
                          {currentStep.decision !== undefined && (
                            <div>
                              <div className="text-[10px] font-mono uppercase text-stone-500 mb-1">Decision</div>
                              <pre className={PRE_STYLE}>
                                {JSON.stringify(currentStep.decision, null, 2)}
                              </pre>
                            </div>
                          )}
                          <div>
                            <div className="text-[10px] font-mono uppercase text-stone-500 mb-1">Output</div>
                            <pre className={PRE_STYLE}>
                              {JSON.stringify(currentStep.outputs ?? null, null, 2)}
                            </pre>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-stone-500">No steps recorded for this trace.</div>
                    )}
                  </div>

                  {/* Trace-Wide Artifacts */}
                  <div className="bg-stone-950 border border-stone-800 rounded-xl overflow-hidden">
                    <div className="flex flex-wrap border-b border-stone-800 bg-stone-900/30">
                      {(
                        [
                          ["llm", `LLM Calls (${detail.trace.llmCalls?.length || 0})`],
                          [
                            "kernel_outbox",
                            `Mutations & Events (${detail.correlated.audits.length}/${detail.correlated.executionEvents.length}/${detail.correlated.outboxEvents.length})`,
                          ],
                          [
                            "consumers_memory",
                            `Consumers & Memory (${detail.correlated.consumerLedger?.length || 0}/${detail.correlated.memorySnapshots?.length || 0})`,
                          ],
                          ["rca", "Facts & RCA"],
                          ["frontend", "Frontend Payload"],
                          ["workers", `Workers (${detail.correlated.linkedWorkerTraces.length})`],
                        ] as [TraceWideTab, string][]
                      ).map(([tabId, label]) => (
                        <button
                          key={tabId}
                          type="button"
                          onClick={() => setTraceWideTab(tabId)}
                          className={`px-3.5 py-2.5 text-xs font-mono border-b-2 transition ${
                            traceWideTab === tabId
                              ? "border-amber-400 text-amber-300 bg-stone-900/60"
                              : "border-transparent text-stone-400 hover:text-stone-200"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="p-4 max-h-[45vh] overflow-y-auto space-y-4">
                      {traceWideTab === "llm" &&
                        (detail.trace.llmCalls?.length ? (
                          detail.trace.llmCalls.map((call: any, idx: number) => (
                            <div
                              key={call.callId || idx}
                              className="rounded-lg border border-stone-800 bg-stone-900/40 p-3 space-y-2"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                                <span className="text-amber-300 font-semibold">
                                  LLM Call #{idx + 1} · {call.model} ({call.durationMs}ms)
                                </span>
                                <span className="text-stone-500">{call.provider}</span>
                              </div>
                              <pre className={PRE_STYLE}>
                                {typeof call.responsePreview === "string"
                                  ? call.responsePreview
                                  : JSON.stringify(call.responsePreview ?? null, null, 2)}
                              </pre>
                              <details className="text-xs font-mono">
                                <summary className="cursor-pointer text-stone-400 hover:text-stone-200 py-1">
                                  Prompt Sent to Model
                                </summary>
                                <pre className={PRE_STYLE}>
                                  {typeof call.promptPreview === "string"
                                    ? call.promptPreview
                                    : JSON.stringify(call.promptPreview ?? null, null, 2)}
                                </pre>
                              </details>
                            </div>
                          ))
                        ) : (
                          <div className="text-xs font-mono text-stone-500">No LLM calls recorded.</div>
                        ))}

                      {traceWideTab === "kernel_outbox" && (
                        <div className="space-y-4">
                          <div>
                            <div className="text-[10px] font-mono uppercase text-stone-500 mb-1">
                              Mutation Receipts ({detail.correlated.mutationReceipts?.length || 0})
                            </div>
                            <pre className={PRE_STYLE}>
                              {JSON.stringify(detail.correlated.mutationReceipts || [], null, 2)}
                            </pre>
                          </div>
                          <div>
                            <div className="text-[10px] font-mono uppercase text-stone-500 mb-1">
                              Execution Events ({detail.correlated.executionEvents.length})
                            </div>
                            <pre className={PRE_STYLE}>
                              {JSON.stringify(detail.correlated.executionEvents, null, 2)}
                            </pre>
                          </div>
                          <div>
                            <div className="text-[10px] font-mono uppercase text-stone-500 mb-1">
                              Action Audit Records ({detail.correlated.audits.length})
                            </div>
                            <pre className={PRE_STYLE}>
                              {JSON.stringify(detail.correlated.audits, null, 2)}
                            </pre>
                          </div>
                          <div>
                            <div className="text-[10px] font-mono uppercase text-stone-500 mb-1">
                              Outbox Events ({detail.correlated.outboxEvents.length})
                            </div>
                            <pre className={PRE_STYLE}>
                              {JSON.stringify(detail.correlated.outboxEvents, null, 2)}
                            </pre>
                          </div>
                        </div>
                      )}

                      {traceWideTab === "consumers_memory" && (
                        <div className="space-y-4">
                          <div>
                            <div className="text-[10px] font-mono uppercase text-stone-500 mb-1">
                              Consumer Processing Ledger ({detail.correlated.consumerLedger?.length || 0})
                            </div>
                            <pre className={PRE_STYLE}>
                              {JSON.stringify(detail.correlated.consumerLedger || [], null, 2)}
                            </pre>
                          </div>
                          <div>
                            <div className="text-[10px] font-mono uppercase text-stone-500 mb-1">
                              Memory Snapshots ({detail.correlated.memorySnapshots?.length || 0})
                            </div>
                            <pre className={PRE_STYLE}>
                              {JSON.stringify(detail.correlated.memorySnapshots || [], null, 2)}
                            </pre>
                          </div>
                          <div>
                            <div className="text-[10px] font-mono uppercase text-stone-500 mb-1">
                              Pending Approvals ({detail.correlated.pendingApprovals?.length || 0})
                            </div>
                            <pre className={PRE_STYLE}>
                              {JSON.stringify(detail.correlated.pendingApprovals || [], null, 2)}
                            </pre>
                          </div>
                        </div>
                      )}

                      {traceWideTab === "rca" && (
                        <div className="space-y-4 text-xs font-mono">
                          <div className="p-3 rounded-lg bg-stone-900 border border-stone-800 space-y-1.5">
                            <div className="text-[10px] uppercase text-emerald-400">Observed Facts</div>
                            {(detail.rca?.observedFacts || []).map((fact, idx) => (
                              <div key={idx} className="text-stone-200">
                                • {fact}
                              </div>
                            ))}
                          </div>
                          <div className="p-3 rounded-lg bg-stone-900 border border-amber-500/30 space-y-1.5">
                            <div className="text-[10px] uppercase text-amber-400">Hypotheses</div>
                            {(detail.rca?.hypotheses || []).map((h, idx) => (
                              <div key={idx} className="text-amber-100/90">
                                • {h}
                              </div>
                            ))}
                          </div>
                          <pre className={PRE_STYLE}>
                            {JSON.stringify(detail.rca?.integrityChecks || {}, null, 2)}
                          </pre>
                        </div>
                      )}

                      {traceWideTab === "frontend" && (
                        <pre className={PRE_STYLE}>
                          {JSON.stringify(
                            {
                              finalResponsePreview: detail.trace.finalResponsePreview,
                              finalFrontendPayload: detail.trace.finalFrontendPayload,
                            },
                            null,
                            2
                          )}
                        </pre>
                      )}

                      {traceWideTab === "workers" && (
                        <pre className={PRE_STYLE}>
                          {JSON.stringify(detail.correlated.linkedWorkerTraces || [], null, 2)}
                        </pre>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
