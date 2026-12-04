"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, User, FolderKanban, Clock, Sparkles, Trash2 } from "lucide-react";
import MemoryDetailDrawer from "./MemoryDetailDrawer";
import {
  EntityDossierPayload,
  MemoryItem,
  formatDomainLabel,
  formatHumanDate,
} from "./types";
import {
  fetchDossier,
  fetchOverview,
  getMemoryCacheSnapshot,
  hydrateMemoryCacheFromStorage,
  optimisticDeleteMemory,
  optimisticRemoveEntity,
  optimisticUpdateMemory,
  subscribeMemoryCache,
} from "./memoryClientCache";

interface EntityDossierViewProps {
  entityId: string;
  expectedKind: "person" | "project";
}

export default function EntityDossierView({
  entityId,
  expectedKind,
}: EntityDossierViewProps) {
  const router = useRouter();
  const [dossier, setDossier] = useState<EntityDossierPayload | null>(
    () => getMemoryCacheSnapshot().dossiers[entityId] || null
  );
  const [loading, setLoading] = useState(
    () => !getMemoryCacheSnapshot().dossiers[entityId]
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedMemory, setSelectedMemory] = useState<MemoryItem | null>(null);

  const loadDossier = useCallback(
    async (force = false) => {
      if (!getMemoryCacheSnapshot().dossiers[entityId]) {
        setLoading(true);
      }
      setErrorMsg(null);
      try {
        const next = await fetchDossier(entityId, force);
        if (!next) {
          setErrorMsg("Could not load this profile.");
          return;
        }
        setDossier(next);
      } catch {
        setErrorMsg("Could not load this profile right now.");
      } finally {
        setLoading(false);
      }
    },
    [entityId]
  );

  useEffect(() => {
    const unsub = subscribeMemoryCache(() => {
      const cached = getMemoryCacheSnapshot().dossiers[entityId];
      if (cached) setDossier(cached);
    });
    hydrateMemoryCacheFromStorage();
    void loadDossier(false);
    return unsub;
  }, [entityId, loadDossier]);

  const handleRemoveFromMap = async () => {
    if (!dossier) return;
    const rollback = optimisticRemoveEntity(dossier.entity.entityId);
    router.push("/memory");
    try {
      const res = await fetch(
        `/api/memory/entities/${encodeURIComponent(dossier.entity.entityId)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        rollback();
        return;
      }
      void fetchOverview(true);
    } catch {
      rollback();
    }
  };

  if (loading && !dossier) {
    return (
      <div className="flex-1 h-full w-full overflow-y-auto bg-[#111113] text-[#F7F5F0]">
        <div className="max-w-4xl mx-auto px-6 py-8 space-y-5">
          <div className="h-8 w-40 rounded-xl bg-[#17171A] animate-pulse" />
          <div className="h-32 rounded-2xl bg-[#17171A] animate-pulse" />
          <div className="h-48 rounded-2xl bg-[#17171A] animate-pulse" />
        </div>
      </div>
    );
  }

  if (errorMsg || !dossier) {
    return (
      <div className="flex-1 h-full w-full overflow-y-auto bg-[#111113] text-[#F7F5F0]">
        <div className="max-w-3xl mx-auto px-6 py-12 space-y-4">
          <Link
            href="/memory"
            className="inline-flex items-center gap-1.5 text-xs text-[#9BA1A6] hover:text-[#FFFDFC]"
          >
            <ArrowLeft size={14} />
            <span>Back to Memory</span>
          </Link>
          <div className="p-8 rounded-2xl bg-[#17171A] border border-[#23242A] text-center space-y-2">
            <p className="text-sm font-medium text-[#FFFDFC]">
              {errorMsg || "Profile not found"}
            </p>
          </div>
        </div>
      </div>
    );
  }

  const { entity, relationships, memories } = dossier;
  const isProject = entity.kind === "project" || expectedKind === "project";

  return (
    <div className="flex-1 h-full w-full overflow-y-auto bg-[#111113] text-[#F7F5F0] custom-h-scrollbar">
      <div className="max-w-4xl mx-auto px-6 py-8 space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href="/memory"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#17171A] hover:bg-[#1E1F24] border border-[#23242A] text-xs text-[#9BA1A6] hover:text-[#FFFDFC] transition-colors"
          >
            <ArrowLeft size={14} />
            <span>Back to Memory</span>
          </Link>

          {entity.displayName.trim().toLowerCase() !== "me" && (
            <button
              type="button"
              onClick={handleRemoveFromMap}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#17171A] hover:bg-[#1E1F24] border border-[#23242A] text-xs text-[#9BA1A6] hover:text-[#E85656] transition-colors cursor-pointer"
            >
              <Trash2 size={13} />
              <span>Remove from map</span>
            </button>
          )}
        </div>

      {/* Header Card */}
      <div className="p-6 rounded-2xl bg-[#17171A] border border-[#23242A] shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#23242A]/60 border border-[#23242A] flex items-center justify-center text-[#D98B2B]">
              {isProject ? <FolderKanban size={20} /> : <User size={20} />}
            </div>
            <div>
              <p className="text-[10px] font-mono uppercase tracking-wider text-[#85827A]">
                {entity.kind}
              </p>
              <h1 className="text-xl font-bold text-[#F7F5F0]">
                {entity.displayName}
              </h1>
            </div>
          </div>

          <span className="px-3 py-1 rounded-full bg-[#111113]/80 border border-[#23242A] text-[11px] font-mono text-[#85827A] tabular-nums">
            Mentioned {entity.mentionCount} {entity.mentionCount === 1 ? "time" : "times"}
          </span>
        </div>

        {entity.summary && (
          <div className="bg-[#111113]/80 border border-[#23242A] rounded-xl p-3.5">
            <p className="text-sm text-[#D8D5CD] leading-relaxed">{entity.summary}</p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-4 text-xs text-[#85827A] font-mono pt-1">
          <span>First remembered: {formatHumanDate(entity.firstSeenAt)}</span>
          <span className="text-[#32343D]">/</span>
          <span>Last updated: {formatHumanDate(entity.lastSeenAt)}</span>
        </div>
      </div>

      {/* How this evolved */}
      <section className="p-5 rounded-2xl bg-[#17171A] border border-[#23242A] space-y-4">
        <div className="flex items-center gap-2">
          <Clock size={15} className="text-[#D98B2B]" />
          <h2 className="text-sm font-semibold text-[#F7F5F0]">How this evolved</h2>
        </div>

        {relationships.length === 0 ? (
          <p className="text-xs text-[#9BA1A6]">
            No relationship changes recorded yet.
          </p>
        ) : (
          <div className="space-y-2.5">
            {relationships.map((rel) => {
              const isPast = Boolean(rel.validTo) || rel.lifecycleStatus === "superseded";
              const targetHref =
                rel.counterpartKind === "project" || rel.counterpartKind === "goal"
                  ? `/memory/projects/${encodeURIComponent(rel.counterpartId)}`
                  : `/memory/people/${encodeURIComponent(rel.counterpartId)}`;

              return (
                <div
                  key={rel.edgeId}
                  className="p-3.5 rounded-xl bg-[#111113] border border-[#23242A] flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-[#F7F5F0]">
                        {rel.label || rel.relationType.replace(/_/g, " ")}
                      </span>
                      <span className="text-xs text-[#9BA1A6]">with</span>
                      <Link
                        href={targetHref}
                        className="text-xs font-medium text-[#D98B2B] hover:text-[#EAA13F] hover:underline"
                      >
                        {rel.counterpartName}
                      </Link>
                    </div>
                    <p className="text-[11px] text-[#9BA1A6] tabular-nums">
                      {formatHumanDate(rel.validFrom)}
                      {rel.validTo ? ` – ${formatHumanDate(rel.validTo)}` : " – Present"}
                    </p>
                  </div>

                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] ${
                      isPast
                        ? "bg-[#1E1F24] text-[#9BA1A6]"
                        : "bg-[#6B8E7B]/15 text-[#8BB09B]"
                    }`}
                  >
                    {isPast ? "Updated / Past" : "Current"}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Related Memories */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Sparkles size={15} className="text-[#D98B2B]" />
          <h2 className="text-sm font-semibold text-[#FFFDFC]">
            What LifeOS remembers ({memories.length})
          </h2>
        </div>

        {memories.length === 0 ? (
          <div className="p-6 rounded-2xl bg-[#17171A] border border-[#23242A] text-xs text-[#9BA1A6]">
            No saved memories linked to {entity.displayName} yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {memories.map((mem) => (
              <button
                key={mem.memoryId}
                type="button"
                onClick={() => setSelectedMemory(mem)}
                className="w-full text-left p-5 rounded-2xl bg-[#17171A] hover:border-[#32343D] border border-[#23242A] transition-colors cursor-pointer space-y-2.5 shadow-lg"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#F7F5F0]">
                    {mem.summary || formatDomainLabel(mem.domain)}
                  </span>
                  <span className="text-[11px] font-mono text-[#85827A] tabular-nums">
                    {formatHumanDate(mem.validFrom || mem.firstObservedAt)}
                  </span>
                </div>
                <div className="bg-[#111113]/80 border border-[#23242A] rounded-xl p-3">
                  <p className="text-xs text-[#D8D5CD] line-clamp-2 leading-relaxed">
                    {mem.content}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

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
    </div>
  );
}

