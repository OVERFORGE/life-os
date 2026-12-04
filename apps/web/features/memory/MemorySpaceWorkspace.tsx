"use client";

import React, { useEffect, useLayoutEffect, useState, useCallback } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Search,
  Plus,
  Users,
  FolderKanban,
  BookmarkCheck,
  AlertCircle,
  Shield,
  Sparkles,
  X,
  ArrowRight,
} from "lucide-react";
import MemoryDetailDrawer from "./MemoryDetailDrawer";
import MemoryTimelineView from "./MemoryTimelineView";
import FocalConnectionMap from "./FocalConnectionMap";
import MemoryReviewInbox from "./MemoryReviewInbox";
import {
  MemoryItem,
  MemoryOverviewPayload,
  formatDomainLabel,
  formatHumanDate,
  formatStatusLabel,
} from "./types";
import {
  fetchMemories,
  fetchOverview,
  getMemoryCacheSnapshot,
  hydrateMemoryCacheFromStorage,
  optimisticAddMemory,
  optimisticDeleteMemory,
  optimisticUpdateMemory,
  prefetchAllMemoryViews,
  prefetchDossier,
  subscribeMemoryCache,
} from "./memoryClientCache";

type MemoryTab = "overview" | "memories" | "timeline" | "review";

function parseTabParam(raw: string | null): MemoryTab {
  return raw === "memories" || raw === "timeline" || raw === "review" ? raw : "overview";
}

export default function MemorySpaceWorkspace() {
  const searchParams = useSearchParams();
  const viewParam = searchParams.get("view");
  const [activeTab, setActiveTabState] = useState<MemoryTab>(() => parseTabParam(viewParam));

  const [overview, setOverview] = useState<MemoryOverviewPayload | null>(
    () => getMemoryCacheSnapshot().overview
  );
  const [memories, setMemories] = useState<MemoryItem[]>(
    () => getMemoryCacheSnapshot().memories || []
  );
  const [loadingOverview, setLoadingOverview] = useState(
    () => !getMemoryCacheSnapshot().overview
  );
  const [loadingMemories, setLoadingMemories] = useState(
    () => !getMemoryCacheSnapshot().memories
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [domainFilter, setDomainFilter] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(24);
  const [selectedMemory, setSelectedMemory] = useState<MemoryItem | null>(null);

  // Add Memory Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [newContent, setNewContent] = useState("");
  const [newSummary, setNewSummary] = useState("");
  const [newDomain, setNewDomain] = useState<string>("general");
  const [savingNew, setSavingNew] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  useEffect(() => {
    setActiveTabState(parseTabParam(viewParam));
  }, [viewParam]);

  const setTab = (tab: MemoryTab) => {
    setActiveTabState(tab);
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (tab === "overview") {
        params.delete("view");
      } else {
        params.set("view", tab);
      }
      const qs = params.toString();
      window.history.replaceState(null, "", qs ? `/memory?${qs}` : "/memory");
    }
  };

  const loadOverview = useCallback(async (force = false) => {
    if (!getMemoryCacheSnapshot().overview) {
      setLoadingOverview(true);
    }
    try {
      const next = await fetchOverview(force);
      if (next) setOverview(next);
    } catch {
      // Calm fallback
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const loadMemories = useCallback(async (queryText: string, domain: string, force = false) => {
    const isDefaultList = !queryText.trim() && !domain;
    if (isDefaultList && getMemoryCacheSnapshot().memories) {
      setMemories(getMemoryCacheSnapshot().memories || []);
      setLoadingMemories(false);
    } else if (!isDefaultList) {
      setLoadingMemories(true);
    }
    try {
      const items = await fetchMemories(queryText, domain, force);
      setMemories(items);
    } catch {
      // Calm fallback
    } finally {
      setLoadingMemories(false);
    }
  }, []);

  const useIsomorphicLayoutEffect =
    typeof window !== "undefined" ? useLayoutEffect : useEffect;

  useIsomorphicLayoutEffect(() => {
    hydrateMemoryCacheFromStorage();
    const snap = getMemoryCacheSnapshot();
    if (snap.overview) {
      setOverview(snap.overview);
      setLoadingOverview(false);
    }
    if (snap.memories) {
      setMemories(snap.memories);
      setLoadingMemories(false);
    }
  }, []);

  useEffect(() => {
    const unsub = subscribeMemoryCache(() => {
      const snap = getMemoryCacheSnapshot();
      if (snap.overview) setOverview(snap.overview);
      if (!searchQuery.trim() && !domainFilter && snap.memories) {
        setMemories(snap.memories);
      }
    });
    void loadOverview(false);
    prefetchAllMemoryViews();
    return unsub;
  }, [loadOverview, searchQuery, domainFilter]);

  useEffect(() => {
    if (!searchQuery.trim() && !domainFilter) {
      void loadMemories("", "", false);
      return;
    }
    const timer = setTimeout(() => {
      void loadMemories(searchQuery, domainFilter, true);
    }, 150);
    return () => clearTimeout(timer);
  }, [searchQuery, domainFilter, loadMemories]);

  const handleSelectMemoryById = async (memoryId: string) => {
    const existing = memories.find((m) => m.memoryId === memoryId);
    if (existing) {
      setSelectedMemory(existing);
      return;
    }
    try {
      const res = await fetch(`/api/memory/${encodeURIComponent(memoryId)}`);
      const json = await res.json();
      if (res.ok && json?.ok && json?.data) {
        setSelectedMemory(json.data);
      }
    } catch {
      // Ignore transient error
    }
  };

  const handleCreateMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContent.trim() || savingNew) return;
    setAddError(null);
    const trimmedContent = newContent.trim();
    const trimmedSummary = newSummary.trim();
    const nowIso = new Date().toISOString();
    const tempItem: MemoryItem = {
      memoryId: `temp_${Date.now()}`,
      content: trimmedContent,
      summary: trimmedSummary || trimmedContent.slice(0, 60),
      memoryType: "semantic_fact",
      domain: newDomain,
      epistemicSource: "explicit_user_statement",
      lifecycleStatus: "verified",
      isArchived: false,
      firstObservedAt: nowIso,
      lastObservedAt: nowIso,
      validFrom: nowIso,
    };
    const rollback = optimisticAddMemory(tempItem);
    setNewContent("");
    setNewSummary("");
    setShowAddModal(false);

    try {
      const res = await fetch("/api/memory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: trimmedContent,
          ...(trimmedSummary ? { summary: trimmedSummary } : {}),
          domain: newDomain,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) {
        rollback();
        setAddError(json?.error?.message || "Could not save memory.");
        setShowAddModal(true);
        return;
      }
      void Promise.allSettled([
        loadOverview(true),
        loadMemories(searchQuery, domainFilter, true),
      ]);
    } catch {
      rollback();
      setAddError("Could not save memory right now.");
      setShowAddModal(true);
    }
  };

  const stats = overview?.stats;
  const reviewCount = overview?.reviewCount ?? 0;
  const displayedMemories = memories.slice(0, visibleLimit);
  const activeCount = stats?.activeMemories ?? 0;
  const peopleCount = overview?.topPeople.length ?? 0;
  const projectsCount = overview?.topProjects.length ?? 0;
  const recentPreviews = memories.slice(0, 3);

  const compactStatsCard = (
    <div className="flex items-center bg-[#17171A] border border-[#23242A] rounded-2xl px-5 py-3 shadow-lg">
      <button
        type="button"
        onClick={() => setTab("memories")}
        className="flex flex-col gap-1 pr-5 border-r border-[#23242A] text-left cursor-pointer group"
      >
        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#85827A] group-hover:text-[#F7F5F0] transition-colors">
          <span>MEMORIES</span>
          <BookmarkCheck size={11} className="text-[#D98B2B]" />
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-lg font-bold text-[#F7F5F0] tabular-nums leading-none">
            {loadingOverview ? "—" : activeCount}
          </span>
          <span className="text-[10px] text-[#66635B] font-mono">Active</span>
        </div>
      </button>

      <div className="flex flex-col gap-1 px-5 border-r border-[#23242A]">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#85827A]">
          <span>PEOPLE</span>
          <Users size={11} className="text-[#F5E6C8]" />
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-lg font-bold text-[#F7F5F0] tabular-nums leading-none">
            {loadingOverview ? "—" : peopleCount}
          </span>
          <span className="text-[10px] text-[#66635B] font-mono">Remembered</span>
        </div>
      </div>

      <div className="flex flex-col gap-1 px-5 border-r border-[#23242A]">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#85827A]">
          <span>PROJECTS</span>
          <FolderKanban size={11} className="text-[#6B8E7B]" />
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-lg font-bold text-[#F7F5F0] tabular-nums leading-none">
            {loadingOverview ? "—" : projectsCount}
          </span>
          <span className="text-[10px] text-[#66635B] font-mono">Tracked</span>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setTab("review")}
        className="flex flex-col gap-1 pl-5 text-left cursor-pointer group"
      >
        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#85827A] group-hover:text-[#F7F5F0] transition-colors">
          <span>REVIEW</span>
          <AlertCircle
            size={11}
            className={reviewCount > 0 ? "text-[#D98B2B]" : "text-[#85827A]"}
          />
        </div>
        <div className="flex items-baseline gap-2">
          <span
            className={`text-lg font-bold tabular-nums leading-none ${
              reviewCount > 0 ? "text-[#D98B2B]" : "text-[#F7F5F0]"
            }`}
          >
            {loadingOverview ? "—" : reviewCount}
          </span>
          <span className="text-[10px] text-[#66635B] font-mono">
            {reviewCount > 0 ? "Needs input" : "All clear"}
          </span>
        </div>
      </button>
    </div>
  );

  return (
    <div className="flex-1 h-full w-full overflow-y-auto bg-[#111113] text-[#F7F5F0] custom-h-scrollbar font-sans selection:bg-[#D98B2B]/30">
      <div className="max-w-[1440px] mx-auto px-5 py-3.5 md:py-4 flex flex-col gap-3.5">
        {/* Top Bar (Warm Intelligence / Vitals-aligned) */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 sm:gap-6">
            <div className="flex items-center gap-2.5">
              <span className="w-2 h-2 rounded-full bg-[#D98B2B] shadow-[0_0_8px_#D98B2B]" />
              <h1 className="text-xl md:text-2xl font-bold tracking-tight text-[#F7F5F0]">
                Memory
              </h1>
            </div>

            <nav
              aria-label="Memory views"
              className="flex items-center bg-[#17171A] border border-[#23242A] p-1 rounded-full text-xs overflow-x-auto"
            >
              {(
                [
                  { id: "overview", label: "Overview" },
                  { id: "memories", label: "All Memories" },
                  { id: "timeline", label: "Timeline" },
                  {
                    id: "review",
                    label: reviewCount > 0 ? `Review (${reviewCount})` : "Review",
                  },
                ] as const
              ).map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTab(tab.id)}
                    className={`px-3.5 py-1.5 rounded-full font-medium transition-all cursor-pointer whitespace-nowrap ${
                      isActive
                        ? "bg-[#23242A] text-[#F7F5F0] shadow-sm font-semibold"
                        : "text-[#85827A] hover:text-[#F7F5F0]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              href="/settings?tab=privacy"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#17171A] hover:bg-[#23242A]/70 border border-[#23242A] text-xs text-[#C5C2BA] hover:text-[#F7F5F0] transition-colors"
            >
              <Shield size={13} />
              <span>Privacy &amp; Export</span>
            </Link>
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="px-4 py-1.5 rounded-full bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-semibold flex items-center gap-1.5 transition-all shadow-md active:scale-95 cursor-pointer"
            >
              <Plus size={14} className="stroke-[2.5]" />
              <span>Add Memory</span>
            </button>
          </div>
        </header>

        {/* OVERVIEW: Full-bleed Interactive Connection Graph + 3 Summary Cards (People, Projects, All Memories) */}
        {activeTab === "overview" && (
          <div className="flex flex-col gap-6">
            <section>
              <FocalConnectionMap topRightSlot={compactStatsCard} />
            </section>

            <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* People Card */}
              <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col justify-between hover:border-[#32343D] transition-colors shadow-lg">
                <div className="space-y-4">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-[#23242A]/60 text-[#F5E6C8]">
                        <Users size={16} />
                      </div>
                      <div>
                        <h2 className="text-sm font-bold text-[#F7F5F0]">People</h2>
                        <p className="text-[10px] text-[#85827A] uppercase tracking-wider font-mono">
                          REMEMBERED CONNECTIONS
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-mono text-[#85827A] tabular-nums">
                      {peopleCount}
                    </span>
                  </div>

                  {!overview || overview.topPeople.length === 0 ? (
                    <p className="text-xs text-[#85827A]">No people remembered yet.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {overview.topPeople.map((person) => (
                        <Link
                          key={person.entityId}
                          href={`/memory/people/${encodeURIComponent(person.entityId)}`}
                          onMouseEnter={() => prefetchDossier(person.entityId)}
                          onFocus={() => prefetchDossier(person.entityId)}
                          className="px-3 py-1.5 rounded-full bg-[#111113]/80 hover:bg-[#23242A] border border-[#23242A] text-xs text-[#F7F5F0] transition-colors"
                        >
                          {person.displayName}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-4 border-t border-[#23242A]/80 mt-4">
                  <button
                    type="button"
                    onClick={() => setTab("timeline")}
                    className="w-full flex items-center justify-between text-xs text-[#85827A] hover:text-[#F7F5F0] transition-colors group cursor-pointer"
                  >
                    <span>View timeline</span>
                    <ArrowRight size={13} className="transition-transform group-hover:translate-x-1 text-[#D98B2B]" />
                  </button>
                </div>
              </div>

              {/* Projects Card */}
              <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col justify-between hover:border-[#32343D] transition-colors shadow-lg">
                <div className="space-y-4">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-[#23242A]/60 text-[#6B8E7B]">
                        <FolderKanban size={16} />
                      </div>
                      <div>
                        <h2 className="text-sm font-bold text-[#F7F5F0]">Projects</h2>
                        <p className="text-[10px] text-[#85827A] uppercase tracking-wider font-mono">
                          ACTIVE &amp; PAST WORK
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-mono text-[#85827A] tabular-nums">
                      {projectsCount}
                    </span>
                  </div>

                  {!overview || overview.topProjects.length === 0 ? (
                    <p className="text-xs text-[#85827A]">No projects remembered yet.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {overview.topProjects.map((proj) => (
                        <Link
                          key={proj.entityId}
                          href={`/memory/projects/${encodeURIComponent(proj.entityId)}`}
                          onMouseEnter={() => prefetchDossier(proj.entityId)}
                          onFocus={() => prefetchDossier(proj.entityId)}
                          className="px-3 py-1.5 rounded-full bg-[#111113]/80 hover:bg-[#23242A] border border-[#23242A] text-xs text-[#F7F5F0] transition-colors"
                        >
                          {proj.displayName}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-4 border-t border-[#23242A]/80 mt-4">
                  <button
                    type="button"
                    onClick={() => setTab("memories")}
                    className="w-full flex items-center justify-between text-xs text-[#85827A] hover:text-[#F7F5F0] transition-colors group cursor-pointer"
                  >
                    <span>Browse by area</span>
                    <ArrowRight size={13} className="transition-transform group-hover:translate-x-1 text-[#6B8E7B]" />
                  </button>
                </div>
              </div>

              {/* All Memories Summary Card */}
              <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col justify-between hover:border-[#32343D] transition-colors shadow-lg">
                <div className="space-y-4">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-[#23242A]/60 text-[#D98B2B]">
                        <BookmarkCheck size={16} />
                      </div>
                      <div>
                        <h2 className="text-sm font-bold text-[#F7F5F0]">All Memories</h2>
                        <p className="text-[10px] text-[#85827A] uppercase tracking-wider font-mono">
                          SAVED FACTS &amp; PREFERENCES
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-mono text-[#85827A] tabular-nums">
                      {activeCount}
                    </span>
                  </div>

                  {loadingMemories ? (
                    <div className="space-y-2">
                      <div className="h-9 rounded-xl bg-[#111113]/80 animate-pulse" />
                      <div className="h-9 rounded-xl bg-[#111113]/80 animate-pulse" />
                    </div>
                  ) : recentPreviews.length === 0 ? (
                    <p className="text-xs text-[#85827A]">No memories saved yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {recentPreviews.map((mem) => (
                        <button
                          key={mem.memoryId}
                          type="button"
                          onClick={() => setSelectedMemory(mem)}
                          className="w-full text-left px-3 py-2 rounded-xl bg-[#111113]/80 hover:bg-[#1E1F24] border border-[#23242A] transition-colors cursor-pointer flex items-center justify-between gap-2"
                        >
                          <span className="text-xs text-[#D8D5CD] truncate">
                            {mem.summary || mem.content}
                          </span>
                          <span className="text-[10px] font-mono text-[#85827A] shrink-0">
                            {formatHumanDate(mem.validFrom || mem.firstObservedAt)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-4 border-t border-[#23242A]/80 mt-4">
                  <button
                    type="button"
                    onClick={() => setTab("memories")}
                    className="w-full flex items-center justify-between text-xs text-[#85827A] hover:text-[#F7F5F0] transition-colors group cursor-pointer"
                  >
                    <span>Open all memories ({activeCount})</span>
                    <ArrowRight size={13} className="transition-transform group-hover:translate-x-1 text-[#D98B2B]" />
                  </button>
                </div>
              </div>
            </section>

            {/* Core Blocks ("What LifeOS Remembers Most") */}
            {overview && overview.coreBlocks.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#85827A]">
                  WHAT LIFEOS REMEMBERS MOST
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {overview.coreBlocks.slice(0, 3).map((block) => (
                    <div
                      key={block.blockId}
                      className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col gap-3 hover:border-[#32343D] transition-colors shadow-lg"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="p-2 rounded-xl bg-[#23242A]/60 text-[#D98B2B]">
                          <Sparkles size={14} />
                        </div>
                        <p className="text-sm font-bold text-[#F7F5F0]">
                          {block.title}
                        </p>
                      </div>
                      <div className="bg-[#111113]/80 border border-[#23242A] rounded-xl p-3">
                        <p className="text-xs text-[#D8D5CD] leading-relaxed line-clamp-4">
                          {block.content}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* ALL MEMORIES TAB: Searchable Full Grid */}
        {activeTab === "memories" && (
          <div className="flex flex-col gap-6">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search
                  size={15}
                  className="absolute left-4 top-1/2 -translate-y-1/2 text-[#85827A]"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search people, projects, moments, or decisions..."
                  aria-label="Search your memories"
                  className="w-full pl-10 pr-4 py-2.5 rounded-full bg-[#17171A] border border-[#23242A] focus:border-[#D98B2B] outline-none text-sm text-[#F7F5F0] placeholder:text-[#85827A] transition-colors"
                />
              </div>
              <select
                value={domainFilter}
                onChange={(e) => setDomainFilter(e.target.value)}
                aria-label="Filter memories by area"
                className="px-4 py-2.5 rounded-full bg-[#17171A] border border-[#23242A] text-xs text-[#F7F5F0] outline-none focus:border-[#D98B2B] cursor-pointer"
              >
                <option value="">All areas</option>
                <option value="productivity">Work &amp; Focus</option>
                <option value="identity">Personal</option>
                <option value="health">Health</option>
                <option value="wellness">Wellbeing</option>
                <option value="general">General</option>
              </select>
            </div>

            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#85827A]">
                  {searchQuery ? `SEARCH RESULTS (${memories.length})` : `SAVED MEMORIES (${memories.length})`}
                </h2>
              </div>

              {loadingMemories ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {[1, 2, 3].map((n) => (
                    <div
                      key={n}
                      className="h-44 rounded-2xl bg-[#17171A] border border-[#23242A] animate-pulse"
                    />
                  ))}
                </div>
              ) : displayedMemories.length === 0 ? (
                <div className="p-12 rounded-2xl bg-[#17171A] border border-[#23242A] text-center space-y-2.5 shadow-lg">
                  <div className="w-11 h-11 rounded-2xl bg-[#23242A]/60 text-[#D98B2B] flex items-center justify-center mx-auto">
                    <Sparkles size={20} />
                  </div>
                  <h3 className="text-sm font-semibold text-[#F7F5F0]">
                    {searchQuery
                      ? "No matching memories found"
                      : "Your personal memory space is ready"}
                  </h3>
                  <p className="text-xs text-[#85827A] max-w-md mx-auto leading-relaxed">
                    {searchQuery
                      ? "Try another phrase or clear your filters."
                      : "Share things naturally with Aven or add a memory directly to keep track of preferences, people, and decisions."}
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                    {displayedMemories.map((mem) => (
                      <button
                        key={mem.memoryId}
                        type="button"
                        onClick={() => setSelectedMemory(mem)}
                        className="text-left bg-[#17171A] border border-[#23242A] rounded-2xl p-5 flex flex-col justify-between hover:border-[#32343D] transition-colors shadow-lg cursor-pointer group"
                      >
                        <div className="flex flex-col gap-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="p-2 rounded-xl bg-[#23242A]/60 text-[#D98B2B] shrink-0">
                                <BookmarkCheck size={14} />
                              </div>
                              <div className="min-w-0">
                                <h3 className="text-sm font-bold text-[#F7F5F0] truncate">
                                  {mem.summary || formatDomainLabel(mem.domain)}
                                </h3>
                                <p className="text-[10px] text-[#85827A] uppercase tracking-wider font-mono">
                                  {formatDomainLabel(mem.domain)} · {formatStatusLabel(mem.lifecycleStatus, mem.isArchived)}
                                </p>
                              </div>
                            </div>
                            <span className="text-[11px] text-[#85827A] font-mono tabular-nums shrink-0">
                              {formatHumanDate(mem.validFrom || mem.firstObservedAt)}
                            </span>
                          </div>

                          <div className="bg-[#111113]/80 border border-[#23242A] rounded-xl p-3">
                            <p className="text-xs text-[#D8D5CD] line-clamp-3 leading-relaxed">
                              {mem.content}
                            </p>
                          </div>
                        </div>

                        <div className="pt-4 border-t border-[#23242A]/80 mt-4 flex items-center justify-between text-xs text-[#85827A] group-hover:text-[#F7F5F0] transition-colors">
                          <span>Inspect memory</span>
                          <ArrowRight size={13} className="transition-transform group-hover:translate-x-1 text-[#D98B2B]" />
                        </div>
                      </button>
                    ))}
                  </div>

                  {memories.length > visibleLimit && (
                    <div className="pt-2 text-center">
                      <button
                        type="button"
                        onClick={() => setVisibleLimit((prev) => prev + 24)}
                        className="px-5 py-2 rounded-full bg-[#17171A] hover:bg-[#23242A] border border-[#23242A] text-xs font-medium text-[#F7F5F0] cursor-pointer transition-colors"
                      >
                        Show more ({memories.length - visibleLimit} remaining)
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        )}

        {activeTab === "timeline" && (
          <MemoryTimelineView onSelectMemoryId={handleSelectMemoryById} />
        )}

        {activeTab === "review" && (
          <MemoryReviewInbox
            onResolved={() => {
              // Optimistic state is already updated synchronously in memoryClientCache
            }}
          />
        )}
      </div>

      {/* Add Memory Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4"
          onClick={() => setShowAddModal(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Add memory"
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#17171A] border border-[#23242A] p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#F7F5F0]">
                Add a memory
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-[#9BA1A6] hover:text-[#F7F5F0] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {addError && (
              <div className="p-3 rounded-xl bg-[#DE4343]/10 border border-[#DE4343]/30 text-xs text-[#F7F5F0]">
                {addError}
              </div>
            )}

            <form onSubmit={handleCreateMemory} className="space-y-3.5">
              <div>
                <label className="block text-xs text-[#9BA1A6] mb-1">
                  Short title (optional)
                </label>
                <input
                  type="text"
                  value={newSummary}
                  onChange={(e) => setNewSummary(e.target.value)}
                  placeholder="e.g., Morning focus hours"
                  className="w-full px-3.5 py-2 rounded-xl bg-[#111113] border border-[#23242A] focus:border-[#D98B2B] outline-none text-sm text-[#F7F5F0]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#9BA1A6] mb-1">
                  What should LifeOS remember?
                </label>
                <textarea
                  rows={3}
                  value={newContent}
                  onChange={(e) => setNewContent(e.target.value)}
                  placeholder="e.g., I do my best deep work before noon."
                  className="w-full px-3.5 py-2 rounded-xl bg-[#111113] border border-[#23242A] focus:border-[#D98B2B] outline-none text-sm text-[#F7F5F0]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-[#9BA1A6] mb-1">Area</label>
                <select
                  value={newDomain}
                  onChange={(e) => setNewDomain(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-[#111113] border border-[#23242A] focus:border-[#D98B2B] outline-none text-sm text-[#F7F5F0]"
                >
                  <option value="general">General</option>
                  <option value="productivity">Work &amp; Focus</option>
                  <option value="identity">Personal</option>
                  <option value="health">Health</option>
                  <option value="wellness">Wellbeing</option>
                </select>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-full bg-[#111113] border border-[#23242A] text-xs text-[#9BA1A6] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingNew || !newContent.trim()}
                  className="px-4 py-2 rounded-full bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingNew ? "Saving..." : "Save Memory"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <MemoryDetailDrawer
        memory={selectedMemory}
        onClose={() => setSelectedMemory(null)}
        onUpdated={(updated) => {
          setSelectedMemory(updated);
          optimisticUpdateMemory(updated);
        }}
        onDeleted={(deletedId) => {
          setSelectedMemory(null);
          optimisticDeleteMemory(deletedId);
        }}
      />
    </div>
  );
}
