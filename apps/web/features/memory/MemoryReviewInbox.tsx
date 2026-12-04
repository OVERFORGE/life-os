"use client";

import React, { useEffect, useState, useCallback } from "react";
import { Check, Trash2, Users, CheckCircle2, Edit3 } from "lucide-react";
import { ReviewInboxPayload, formatHumanDate } from "./types";
import {
  fetchGraph,
  fetchMemories,
  fetchOverview,
  fetchReview,
  getMemoryCacheSnapshot,
  hydrateMemoryCacheFromStorage,
  optimisticApproveReviewMemory,
  optimisticDismissReviewMemory,
  optimisticResolveAmbiguousEntity,
  subscribeMemoryCache,
} from "./memoryClientCache";

interface MemoryReviewInboxProps {
  onResolved: () => void;
}

export default function MemoryReviewInbox({ onResolved }: MemoryReviewInboxProps) {
  const [data, setData] = useState<ReviewInboxPayload | null>(
    () => getMemoryCacheSnapshot().review
  );
  const [loading, setLoading] = useState(() => !getMemoryCacheSnapshot().review);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftContent, setDraftContent] = useState("");
  const [selectedMergeTarget, setSelectedMergeTarget] = useState<Record<string, string>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadReview = useCallback(async (force = false) => {
    if (!getMemoryCacheSnapshot().review) {
      setLoading(true);
    }
    try {
      const next = await fetchReview(force);
      if (next) {
        setData(next);
      }
    } catch {
      // Keep calm state
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsub = subscribeMemoryCache(() => {
      const snap = getMemoryCacheSnapshot().review;
      if (snap) setData(snap);
    });
    hydrateMemoryCacheFromStorage();
    void loadReview(false);
    return unsub;
  }, [loadReview]);

  const handleMemoryDecision = async (
    memoryId: string,
    decision: "approve" | "edit_and_approve" | "dismiss"
  ) => {
    setErrorMsg(null);
    const trimmedDraft = draftContent.trim();
    const rollback =
      decision === "dismiss"
        ? optimisticDismissReviewMemory(memoryId)
        : optimisticApproveReviewMemory(
            memoryId,
            decision === "edit_and_approve" ? trimmedDraft : undefined
          );
    setEditingId(null);
    onResolved();

    try {
      const res = await fetch(`/api/memory/review/${encodeURIComponent(memoryId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          ...(decision === "edit_and_approve" ? { content: trimmedDraft } : {}),
        }),
      });
      if (!res.ok) {
        rollback();
        setErrorMsg("Could not save that change. Please try again.");
        return;
      }
      void Promise.allSettled([
        fetchReview(true),
        fetchOverview(true),
        fetchMemories("", "", true),
      ]);
    } catch {
      rollback();
      setErrorMsg("Could not save that change. Please try again.");
    }
  };

  const handleEntityDecision = async (
    entityId: string,
    decision: "confirm_distinct" | "merge_into",
    targetEntityId?: string
  ) => {
    setErrorMsg(null);
    const rollback = optimisticResolveAmbiguousEntity(entityId);
    onResolved();

    try {
      const res = await fetch(`/api/memory/entities/${encodeURIComponent(entityId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          ...(decision === "merge_into" ? { targetEntityId } : {}),
        }),
      });
      if (!res.ok) {
        rollback();
        setErrorMsg("Could not update that connection. Please try again.");
        return;
      }
      void Promise.allSettled([
        fetchReview(true),
        fetchOverview(true),
        fetchGraph("all", "", false, true),
      ]);
    } catch {
      rollback();
      setErrorMsg("Could not update that connection. Please try again.");
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-3">
        {[1, 2].map((n) => (
          <div
            key={n}
            className="h-28 rounded-2xl bg-[#17171A] border border-[#23242A] animate-pulse"
          />
        ))}
      </div>
    );
  }

  const pendingMemories = data?.pendingMemories || [];
  const ambiguousEntities = data?.ambiguousEntities || [];

  if (pendingMemories.length === 0 && ambiguousEntities.length === 0) {
    return (
      <div className="p-10 rounded-2xl bg-[#17171A] border border-[#23242A] text-center space-y-2">
        <CheckCircle2 size={28} className="mx-auto text-emerald-400" />
        <h3 className="text-sm font-medium text-[#FFFDFC]">
          You&apos;re all caught up
        </h3>
        <p className="text-xs text-[#9BA1A6]">
          Nothing is waiting for your review right now.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="p-3 rounded-xl bg-[#DE4343]/10 border border-[#DE4343]/30 text-xs text-[#F7F5F0] flex items-center justify-between">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-[#9BA1A6] hover:text-[#F7F5F0] cursor-pointer ml-3"
          >
            Dismiss
          </button>
        </div>
      )}
      {pendingMemories.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-xs font-medium uppercase tracking-wider text-[#9BA1A6]">
            Suggested — Needs your check ({pendingMemories.length})
          </h3>
          {pendingMemories.map((mem) => {
            const isEditing = editingId === mem.memoryId;
            return (
              <div
                key={mem.memoryId}
                className="p-4 rounded-2xl bg-[#17171A] border border-[#23242A] space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] bg-[#D98B2B]/12 border border-[#D98B2B]/30 text-[#D98B2B]">
                    Suggested — Needs your check
                  </span>
                  <span className="text-[11px] text-[#9BA1A6] tabular-nums">
                    {formatHumanDate(mem.firstObservedAt)}
                  </span>
                </div>

                {isEditing ? (
                  <textarea
                    rows={3}
                    value={draftContent}
                    onChange={(e) => setDraftContent(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#111113] border border-[#23242A] focus:border-[#D98B2B] outline-none text-sm text-[#F7F5F0]"
                  />
                ) : (
                  <p className="text-sm text-[#F7F5F0] leading-relaxed">
                    {mem.content}
                  </p>
                )}

                {mem.sourceQuote && (
                  <p className="text-xs text-[#9BA1A6] italic border-l-2 border-[#23242A] pl-3">
                    &ldquo;{mem.sourceQuote}&rdquo;
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {isEditing ? (
                    <>
                      <button
                        type="button"
                        disabled={!draftContent.trim()}
                        onClick={() => handleMemoryDecision(mem.memoryId, "edit_and_approve")}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <Check size={13} />
                        <span>Save & keep</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="px-3 py-1.5 rounded-full bg-[#111113] border border-[#23242A] text-xs text-[#9BA1A6] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => handleMemoryDecision(mem.memoryId, "approve")}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-semibold cursor-pointer"
                      >
                        <Check size={13} />
                        <span>Confirm & keep</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(mem.memoryId);
                          setDraftContent(mem.content);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#111113] hover:bg-[#1E1F24] border border-[#23242A] text-xs text-[#F7F5F0] cursor-pointer"
                      >
                        <Edit3 size={13} />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMemoryDecision(mem.memoryId, "dismiss")}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#111113] hover:bg-[#1E1F24] border border-[#23242A] text-xs text-[#9BA1A6] hover:text-[#E85656] cursor-pointer"
                      >
                        <Trash2 size={13} />
                        <span>Remove</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {ambiguousEntities.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-xs font-medium uppercase tracking-wider text-[#9BA1A6]">
            People & Projects to clarify ({ambiguousEntities.length})
          </h3>
          {ambiguousEntities.map((entity) => {
            const chosenTarget =
              selectedMergeTarget[entity.entityId] || entity.candidates[0]?.entityId || "";
            return (
              <div
                key={entity.entityId}
                className="p-4 rounded-2xl bg-[#17171A] border border-[#23242A] space-y-3"
              >
                <div className="flex items-center gap-2">
                  <Users size={15} className="text-[#D98B2B]" />
                  <span className="text-sm font-medium text-[#F7F5F0]">
                    Is &ldquo;{entity.displayName}&rdquo; someone new or someone you already know?
                  </span>
                </div>
                {entity.summary && (
                  <p className="text-xs text-[#9BA1A6]">{entity.summary}</p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleEntityDecision(entity.entityId, "confirm_distinct")}
                    className="px-3.5 py-1.5 rounded-full bg-[#111113] hover:bg-[#1E1F24] border border-[#23242A] text-xs text-[#F7F5F0] cursor-pointer"
                  >
                    Keep separate
                  </button>

                  {entity.candidates.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={chosenTarget}
                        onChange={(e) =>
                          setSelectedMergeTarget((prev) => ({
                            ...prev,
                            [entity.entityId]: e.target.value,
                          }))
                        }
                        className="px-2.5 py-1.5 rounded-full bg-[#111113] border border-[#23242A] text-xs text-[#F7F5F0]"
                      >
                        {entity.candidates.map((cand) => (
                          <option key={cand.entityId} value={cand.entityId}>
                            {cand.displayName}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!chosenTarget}
                        onClick={() =>
                          handleEntityDecision(entity.entityId, "merge_into", chosenTarget)
                        }
                        className="px-3.5 py-1.5 rounded-full bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        Combine with existing
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
