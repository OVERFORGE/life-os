"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  X,
  Edit3,
  Archive,
  Trash2,
  Check,
  MessageSquare,
  Calendar,
  Clock,
  Quote,
} from "lucide-react";
import {
  MemoryItem,
  MemorySourceDetail,
  formatDomainLabel,
  formatHumanDate,
  formatOriginLabel,
  formatSourceKindLabel,
  formatStatusLabel,
} from "./types";
import {
  fetchGraph,
  fetchMemories,
  fetchOverview,
  optimisticDeleteMemory,
  optimisticUpdateMemory,
} from "./memoryClientCache";

interface MemoryDetailDrawerProps {
  memory: MemoryItem | null;
  onClose: () => void;
  onUpdated: (updated: MemoryItem) => void;
  onDeleted: (memoryId: string) => void;
}

export default function MemoryDetailDrawer({
  memory,
  onClose,
  onUpdated,
  onDeleted,
}: MemoryDetailDrawerProps) {
  const [sourceDetail, setSourceDetail] = useState<MemorySourceDetail | null>(null);
  const [loadingSource, setLoadingSource] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editContent, setEditContent] = useState("");
  const [editSummary, setEditSummary] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!memory) return;
    setIsEditing(false);
    setConfirmDelete(false);
    setErrorMsg(null);
    setEditContent(memory.content || "");
    setEditSummary(memory.summary || "");
    setSourceDetail(null);

    if (memory.sourceRecordId) {
      let active = true;
      setLoadingSource(true);
      fetch(`/api/memory/source/${encodeURIComponent(memory.sourceRecordId)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => {
          if (active && json?.ok && json?.data) {
            setSourceDetail(json.data);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoadingSource(false);
        });
      return () => {
        active = false;
      };
    }
  }, [memory]);

  useEffect(() => {
    if (!memory) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [memory, onClose]);

  if (!memory) return null;

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editContent.trim() || busy) return;
    setErrorMsg(null);
    const optimisticItem: MemoryItem = {
      ...memory,
      content: editContent.trim(),
      ...(editSummary.trim().length >= 3 ? { summary: editSummary.trim() } : {}),
    };
    const rollback = optimisticUpdateMemory(optimisticItem);
    setIsEditing(false);
    onUpdated(optimisticItem);

    try {
      const res = await fetch(`/api/memory/${encodeURIComponent(memory.memoryId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: editContent.trim(),
          ...(editSummary.trim().length >= 3 ? { summary: editSummary.trim() } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) {
        rollback();
        setErrorMsg(json?.error?.message || "Could not save changes.");
        return;
      }
      optimisticUpdateMemory(json.data);
      onUpdated(json.data);
    } catch {
      rollback();
      setErrorMsg("Could not save changes right now.");
    }
  };

  const handleArchiveToggle = async () => {
    if (busy) return;
    setErrorMsg(null);
    const nextArchived = !memory.isArchived;
    const optimisticItem: MemoryItem = {
      ...memory,
      isArchived: nextArchived,
    };
    const rollback = optimisticUpdateMemory(optimisticItem);
    onUpdated(optimisticItem);

    try {
      const res = await fetch(`/api/memory/${encodeURIComponent(memory.memoryId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isArchived: nextArchived }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) {
        rollback();
        setErrorMsg(json?.error?.message || "Could not update memory status.");
        return;
      }
      optimisticUpdateMemory(json.data);
      onUpdated(json.data);
      void fetchOverview(true);
    } catch {
      rollback();
      setErrorMsg("Could not update memory status.");
    }
  };

  const handlePermanentDelete = async () => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    const targetId = memory.memoryId;
    const rollback = optimisticDeleteMemory(targetId);
    onDeleted(targetId);
    onClose();

    try {
      const res = await fetch(
        `/api/memory/${encodeURIComponent(targetId)}?mode=hard`,
        { method: "DELETE" }
      );
      const json = await res.json();
      if (!res.ok || !json?.ok) {
        rollback();
        return;
      }
      void Promise.allSettled([
        fetchOverview(true),
        fetchMemories("", "", true),
        fetchGraph("all", "", false, true),
      ]);
    } catch {
      rollback();
    } finally {
      setBusy(false);
    }
  };

  const originLabel = formatOriginLabel(memory.epistemicSource);
  const statusLabel = formatStatusLabel(memory.lifecycleStatus, memory.isArchived);
  const excerptText = sourceDetail?.excerpt || memory.sourceQuote;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Memory details"
    >
      <div
        className="w-full max-w-lg h-full bg-[#111113] border-l border-[#23242A] shadow-2xl flex flex-col text-[#F7F5F0]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-[#23242A] flex items-center justify-between">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-[#9BA1A6]">
              Memory Details
            </p>
            <h2 className="text-base font-semibold text-[#FFFDFC] mt-0.5">
              {memory.summary || "Saved Memory"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close memory details"
            className="p-2 rounded-xl bg-[#17171A] hover:bg-[#1E1F24] border border-[#23242A] text-[#9BA1A6] hover:text-[#FFFDFC] transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-[#DE4343]/10 border border-[#DE4343]/30 text-xs text-[#F7F5F0]">
              {errorMsg}
            </div>
          )}

          {/* Badges */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-1 rounded-full text-xs bg-[#17171A] border border-[#23242A] text-[#F7F5F0]">
              {formatDomainLabel(memory.domain)}
            </span>
            <span
              className={`px-2.5 py-1 rounded-full text-xs border ${
                statusLabel === "Active"
                  ? "bg-[#6B8E7B]/15 border-[#6B8E7B]/35 text-[#8BB09B]"
                  : statusLabel === "Needs your check"
                    ? "bg-[#D98B2B]/12 border-[#D98B2B]/35 text-[#D98B2B]"
                    : "bg-[#17171A] border-[#23242A] text-[#9BA1A6]"
              }`}
            >
              {statusLabel}
            </span>
            <span className="px-2.5 py-1 rounded-full text-xs bg-[#17171A] border border-[#23242A] text-[#9BA1A6]">
              {originLabel}
            </span>
          </div>

          {/* Content / Edit Form */}
          {isEditing ? (
            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label className="block text-xs text-[#9BA1A6] mb-1.5">
                  Short headline
                </label>
                <input
                  type="text"
                  value={editSummary}
                  onChange={(e) => setEditSummary(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-[#17171A] border border-[#23242A] focus:border-[#D98B2B] outline-none text-sm text-[#F7F5F0]"
                  placeholder="Optional short title"
                />
              </div>
              <div>
                <label className="block text-xs text-[#9BA1A6] mb-1.5">
                  What LifeOS remembers
                </label>
                <textarea
                  rows={4}
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#17171A] border border-[#23242A] focus:border-[#D98B2B] outline-none text-sm text-[#F7F5F0] leading-relaxed"
                  required
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Check size={14} />
                  <span>Save changes</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="px-4 py-2 rounded-xl bg-[#17171A] hover:bg-[#1E1F24] border border-[#23242A] text-xs text-[#9BA1A6] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div className="p-4 rounded-2xl bg-[#17171A] border border-[#23242A]">
              <p className="text-sm text-[#F7F5F0] leading-relaxed whitespace-pre-wrap">
                {memory.content}
              </p>
            </div>
          )}

          {/* Dates */}
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-[#17171A] border border-[#23242A]">
              <div className="flex items-center gap-1.5 text-[11px] text-[#9BA1A6]">
                <Calendar size={12} />
                <span>When this happened</span>
              </div>
              <p className="text-xs font-medium text-[#FFFDFC] mt-1 tabular-nums">
                {formatHumanDate(memory.validFrom || memory.firstObservedAt)}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#17171A] border border-[#23242A]">
              <div className="flex items-center gap-1.5 text-[11px] text-[#9BA1A6]">
                <Clock size={12} />
                <span>When LifeOS learned it</span>
              </div>
              <p className="text-xs font-medium text-[#FFFDFC] mt-1 tabular-nums">
                {formatHumanDate(memory.lastObservedAt || memory.firstObservedAt)}
              </p>
            </div>
          </div>

          {/* Where this came from */}
          <div className="p-4 rounded-2xl bg-[#17171A] border border-[#23242A] space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium text-[#F7F5F0]">
                <Quote size={14} className="text-[#D98B2B]" />
                <span>Where this came from</span>
              </div>
              {sourceDetail?.sourceKind && (
                <span className="text-[11px] text-[#9BA1A6]">
                  {formatSourceKindLabel(sourceDetail.sourceKind)}
                </span>
              )}
            </div>

            {loadingSource ? (
              <div className="h-12 rounded-xl bg-[#1E1F24] animate-pulse" />
            ) : excerptText ? (
              <blockquote className="text-xs text-[#C5C2BA] italic border-l-2 border-[#D98B2B]/60 pl-3 py-0.5 leading-relaxed">
                &ldquo;{excerptText}&rdquo;
              </blockquote>
            ) : (
              <p className="text-xs text-[#9BA1A6]">
                Saved directly in your personal memory space.
              </p>
            )}

            {sourceDetail?.conversationId && (
              <Link
                href="/aven"
                className="inline-flex items-center gap-1.5 text-xs text-[#D98B2B] hover:text-[#EAA13F] hover:underline"
              >
                <MessageSquare size={12} />
                <span>Open Aven conversations</span>
              </Link>
            )}
          </div>
        </div>

        {/* Footer Controls */}
        <div className="px-6 py-4 border-t border-[#23242A] bg-[#0B0B0C] space-y-3">
          {confirmDelete ? (
            <div className="p-3.5 rounded-xl bg-[#DE4343]/10 border border-[#DE4343]/30 space-y-2.5">
              <p className="text-xs text-[#F7F5F0]">
                Delete this memory permanently? It will be removed from search, your timeline, and future conversations.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePermanentDelete}
                  disabled={busy}
                  className="px-3.5 py-1.5 rounded-lg bg-[#DE4343] hover:bg-[#c53535] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  Confirm permanent delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-3 py-1.5 rounded-lg bg-[#17171A] border border-[#23242A] text-xs text-[#9BA1A6] cursor-pointer"
                >
                  Keep memory
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#17171A] hover:bg-[#1E1F24] border border-[#23242A] text-xs text-[#F7F5F0] cursor-pointer"
                >
                  <Edit3 size={13} />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={handleArchiveToggle}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#17171A] hover:bg-[#1E1F24] border border-[#23242A] text-xs text-[#9BA1A6] hover:text-[#F7F5F0] cursor-pointer"
                >
                  <Archive size={13} />
                  <span>{memory.isArchived ? "Restore" : "Hide"}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#DE4343]/10 hover:bg-[#DE4343]/20 border border-[#DE4343]/30 text-xs text-[#E85656] cursor-pointer"
              >
                <Trash2 size={13} />
                <span>Delete Permanently</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
