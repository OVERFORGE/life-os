import mongoose from "mongoose";
import {
  EntityResolutionStatus,
  ResolutionMethod,
  EntityResolutionEvidence,
  IContextEntityRef,
  SemanticReferenceKind,
} from "../contracts/SemanticTurnContracts";
import { RelationshipRepository } from "../../relationships/RelationshipRepository";


export interface EntityResolutionRequest {
  userId: string;
  rawExpression: string;
  semanticDescriptor?: string;
  kind?: SemanticReferenceKind;
  contextualRelation?: "ACTIVE_FOCUS" | "PENDING_OPERATION" | "RECENT_OPERATION" | "GENERAL_SEARCH";
  entityType?: "task" | "goal" | "workout" | "meal" | "activity" | "weight" | "context_mode" | "schedule_block" | "temporal_series" | "occurrence" | "event" | "contact" | "relationship" | "alarm" | "sleep_session";
  statusFilter?: string; // e.g. "pending"
  activeFocus?: IContextEntityRef | null;
  recentEntities?: IContextEntityRef[];
  pendingCandidates?: Array<{ entityId: string; displayName: string; temporalAnchor?: string }>;
  knownTasks?: Array<{ id: string; title: string }>;
  temporalFilter?: string;
  matchAll?: boolean;
  startTime?: string;
  daysOfWeek?: number[];
}

export type EntityResolutionOutcome =
  | {
      status: "RESOLVED";
      entityId: string;
      title: string;
      entityType: string;
      candidateIds?: string[];
      candidateTitles?: string[];
      clarificationQuestion?: string;
      evidence?: EntityResolutionEvidence;
    }
  | {
      status: "AMBIGUOUS";
      entityId?: string;
      title?: string;
      entityType?: string;
      candidateIds: string[];
      candidateTitles: string[];
      clarificationQuestion: string;
      evidence?: EntityResolutionEvidence;
    }
  | {
      status: "NOT_FOUND";
      entityId?: string;
      title?: string;
      entityType?: string;
      candidateIds?: string[];
      candidateTitles?: string[];
      clarificationQuestion: string;
      evidence?: EntityResolutionEvidence;
    }
  | {
      status: "UNRESOLVED";
      entityId?: string;
      title?: string;
      entityType?: string;
      candidateIds?: string[];
      candidateTitles?: string[];
      clarificationQuestion?: string;
      evidence?: EntityResolutionEvidence;
    };

/**
 * Authoritative Entity Resolution Service
 * 
 * Invariant S-4: Material Ambiguity Safety. Never silently pick an entity by recency
 * when meaningful ambiguity remains.
 * Resolution precedence:
 * 1. Active Pending Operation Candidates (scoped to pending clarification)
 * 2. STM Active Focus (when user expression aligns with active focus)
 * 3. Authoritative DB match (exact or single candidate)
 * 4. Disambiguation (temporal/status differentiation; if materially ambiguous, strictly CLARIFY)
 */
export class AuthoritativeEntityResolver {
  private static instance: AuthoritativeEntityResolver;

  static getInstance(): AuthoritativeEntityResolver {
    if (!AuthoritativeEntityResolver.instance) {
      AuthoritativeEntityResolver.instance = new AuthoritativeEntityResolver();
    }
    return AuthoritativeEntityResolver.instance;
  }

  async resolveEntity(req: EntityResolutionRequest): Promise<EntityResolutionOutcome> {
    const type = req.entityType || "task";
    switch (type) {
      case "goal":
        return this.resolveGoal(req.userId, req.rawExpression, {
          activeFocus: req.activeFocus,
          recentEntities: req.recentEntities,
          pendingCandidates: req.pendingCandidates,
          semanticDescriptor: req.semanticDescriptor,
          kind: req.kind,
          contextualRelation: req.contextualRelation,
        });
      case "workout":
        return this.resolveWorkout(req.userId, req.rawExpression, {
          activeFocus: req.activeFocus,
          recentEntities: req.recentEntities,
          pendingCandidates: req.pendingCandidates,
        });
      case "schedule_block":
      case "temporal_series":
      case "occurrence":
      case "event":
        return this.resolveScheduleBlock(req.userId, req.rawExpression, {
          activeFocus: req.activeFocus,
          recentEntities: req.recentEntities,
          pendingCandidates: req.pendingCandidates,
          semanticDescriptor: req.semanticDescriptor,
          temporalFilter: req.temporalFilter,
          matchAll: req.matchAll,
          startTime: req.startTime,
          daysOfWeek: req.daysOfWeek,
        });
      case "contact":
      case "relationship":
        return this.resolveContact(req.userId, req.rawExpression);
      case "task":
      default:
        return this.resolveTask(
          req.userId,
          req.rawExpression,
          req.statusFilter || "pending",
          req.knownTasks,
          {
            activeFocus: req.activeFocus,
            recentEntities: req.recentEntities,
            pendingCandidates: req.pendingCandidates,
            semanticDescriptor: req.semanticDescriptor,
            kind: req.kind,
            contextualRelation: req.contextualRelation,
          }
        );
    }
  }

  async resolveTask(
    userId: string,
    rawExpression: string,
    statusFilter: string = "pending",
    knownTasks?: Array<{ id: string; title: string }>,
    context?: {
      activeFocus?: IContextEntityRef | null;
      recentEntities?: IContextEntityRef[];
      pendingCandidates?: Array<{ entityId: string; displayName: string; temporalAnchor?: string }>;
      semanticDescriptor?: string;
      kind?: SemanticReferenceKind;
      contextualRelation?: "ACTIVE_FOCUS" | "PENDING_OPERATION" | "RECENT_OPERATION" | "GENERAL_SEARCH";
    }
  ): Promise<EntityResolutionOutcome> {
    const trimmed = (rawExpression || "").trim().toLowerCase();
    if (!trimmed && !context?.semanticDescriptor) {
      return {
        status: "NOT_FOUND",
        clarificationQuestion: "Could you specify which task you're referring to?",
        evidence: {
          status: "NOT_FOUND",
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: 0,
          evidenceDetails: {},
          clarificationReason: "Empty task reference expression",
        },
      };
    }

    const cleanExpr = trimmed
      .replace(/^(?:the|a|an|my|that|this)\s+/i, "")
      .replace(/^(?:task\s+(?:to\s+)?)/i, "")
      .trim();

    const searchTerm = (context?.semanticDescriptor || cleanExpr || trimmed).toLowerCase().trim();

    // 1. Check Pending Operation Candidates (Continuation Precedence)
    if (context?.pendingCandidates && context.pendingCandidates.length > 0) {
      const pendingMatch = context.pendingCandidates.find((c) => {
        const dLower = c.displayName.toLowerCase();
        return (
          dLower === trimmed ||
          dLower === searchTerm ||
          dLower.includes(searchTerm) ||
          searchTerm.includes(dLower)
        );
      });
      if (pendingMatch) {
        return {
          status: "RESOLVED",
          entityId: pendingMatch.entityId,
          title: pendingMatch.displayName,
          entityType: "task",
          evidence: {
            status: "RESOLVED",
            selectedEntityId: pendingMatch.entityId,
            selectedDisplayName: pendingMatch.displayName,
            method: "PENDING_OPERATION_CANDIDATE",
            confidence: 0.98,
            evidenceDetails: { domainMatch: true },
          },
        };
      }
    }

    // 2. Check STM Active Focus (Structured Contextual Anaphora Precedence)
    const isAnaphoric =
      context?.kind === "CONTEXTUAL_ANAPHORIC" ||
      context?.contextualRelation === "ACTIVE_FOCUS";

    if (context?.activeFocus && context.activeFocus.entityType === "task") {
      const focusTitleLower = context.activeFocus.displayName.toLowerCase();
      const matchesFocus =
        isAnaphoric ||
        focusTitleLower === trimmed ||
        focusTitleLower === searchTerm ||
        focusTitleLower.includes(searchTerm) ||
        searchTerm.includes(focusTitleLower);
      if (matchesFocus) {
        return {
          status: "RESOLVED",
          entityId: context.activeFocus.entityId,
          title: context.activeFocus.displayName,
          entityType: "task",
          evidence: {
            status: "RESOLVED",
            selectedEntityId: context.activeFocus.entityId,
            selectedDisplayName: context.activeFocus.displayName,
            method: "STM_ACTIVE_FOCUS",
            confidence: 0.95,
            evidenceDetails: { domainMatch: true },
          },
        };
      }
    }

    // 3. Query Active Candidates (knownTasks or live MongoDB)
    let candidates: Array<{ _id: string; title: string; dueDate?: string; dueTime?: string }> = [];

    if (knownTasks && knownTasks.length > 0) {
      candidates = knownTasks
        .filter((t) => {
          const tLower = t.title.toLowerCase();
          const tId = (t.id || "").toLowerCase();
          return (
            t.id === rawExpression ||
            tId === trimmed ||
            tId === searchTerm ||
            tLower.includes(searchTerm) ||
            searchTerm.includes(tLower) ||
            tLower.includes(trimmed)
          );
        })
        .map((t) => ({ _id: t.id, title: t.title, dueDate: (t as any).dueDate, dueTime: (t as any).dueTime }));
    } else if (mongoose.connection && mongoose.connection.readyState === 1) {
      const { Task } = await import("../../server/db/models/Task");
      const userObjId = mongoose.isValidObjectId(userId) ? new mongoose.Types.ObjectId(userId) : userId;

      const query: any = { userId: { $in: [userId, userObjId] } };
      if (statusFilter) {
        query.status = statusFilter;
      }

      // If anaphoric reference and no active focus matched, return all recent pending tasks
      if (!isAnaphoric) {
        const queryTerm = searchTerm.length > 0 ? searchTerm : trimmed;
        const escaped = queryTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        query.title = { $regex: escaped, $options: "i" };
      }

      const dbCandidates = await Task.find(query)
        .sort({ updatedAt: -1, createdAt: -1 })
        .limit(10)
        .select("_id title status dueDate dueTime")
        .lean();

      candidates = dbCandidates.map((c: any) => ({
        _id: c._id.toString(),
        title: c.title,
        dueDate: c.dueDate,
        dueTime: c.dueTime,
      }));

      // Fallback: token-overlap + inflection-aware matching when strict substring regex finds 0 results
      if (candidates.length === 0 && !isAnaphoric) {
        const stopWords = new Set(["the", "a", "an", "my", "to", "for", "of", "on", "in", "that", "this", "task", "is", "was"]);
        const normalizeStem = (w: string) =>
          w.replace(/(?:ing|ed|es|s)$/i, "").toLowerCase();
        const rawTokens = (searchTerm || trimmed)
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length > 1 && !stopWords.has(w));
        const hintStems = Array.from(new Set(rawTokens.map(normalizeStem).filter((s) => s.length >= 2)));

        if (hintStems.length > 0) {
          const poolQuery: any = { userId: { $in: [userId, userObjId] } };
          if (statusFilter) poolQuery.status = statusFilter;
          const pool = await Task.find(poolQuery)
            .sort({ updatedAt: -1, createdAt: -1 })
            .limit(50)
            .select("_id title status dueDate dueTime")
            .lean();

          const scored = (pool as any[])
            .map((t) => {
              const titleTokens = String(t.title || "")
                .toLowerCase()
                .split(/[^a-z0-9]+/)
                .filter((w) => w.length > 1 && !stopWords.has(w));
              const titleStems = titleTokens.map(normalizeStem);
              let hits = 0;
              for (const hs of hintStems) {
                if (titleStems.some((ts) => ts === hs || ts.includes(hs) || hs.includes(ts))) {
                  hits++;
                }
              }
              const ratio = hits / hintStems.length;
              return { task: t, hits, ratio };
            })
            .filter((s) => s.hits > 0 && s.ratio >= 0.5)
            .sort((a, b) => b.hits - a.hits || b.ratio - a.ratio);

          if (scored.length > 0) {
            const topHits = scored[0].hits;
            const topGroup = scored.filter((s) => s.hits === topHits);
            candidates = topGroup.map((s) => ({
              _id: s.task._id.toString(),
              title: s.task.title,
              dueDate: s.task.dueDate,
              dueTime: s.task.dueTime,
            }));
          }
        }
      }
    } else {
      return {
        status: "NOT_FOUND",
        clarificationQuestion: `I couldn't verify tasks for "${rawExpression}" while database is disconnected.`,
        evidence: {
          status: "NOT_FOUND",
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: 0,
          evidenceDetails: {},
          clarificationReason: "Database disconnected",
        },
      };
    }

    if (candidates.length === 0) {
      return {
        status: "NOT_FOUND",
        clarificationQuestion: `I couldn't find a pending task matching "${rawExpression}". Could you clarify the task title?`,
        evidence: {
          status: "NOT_FOUND",
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: 0,
          evidenceDetails: {},
          clarificationReason: `No pending task found matching "${rawExpression}"`,
        },
      };
    }

    // 4. Single candidate match
    if (candidates.length === 1) {
      return {
        status: "RESOLVED",
        entityId: candidates[0]._id,
        title: candidates[0].title,
        entityType: "task",
        evidence: {
          status: "RESOLVED",
          selectedEntityId: candidates[0]._id,
          selectedDisplayName: candidates[0].title,
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: 0.90,
          evidenceDetails: { matchedField: "title" },
        },
      };
    }

    // 5. Evaluate Exact Matches
    const exactMatches = candidates.filter((c) => {
      const cLower = c.title.toLowerCase().trim();
      return cLower === trimmed || cLower === searchTerm;
    });
    if (exactMatches.length === 1) {
      return {
        status: "RESOLVED",
        entityId: exactMatches[0]._id,
        title: exactMatches[0].title,
        entityType: "task",
        evidence: {
          status: "RESOLVED",
          selectedEntityId: exactMatches[0]._id,
          selectedDisplayName: exactMatches[0].title,
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: 0.95,
          evidenceDetails: { matchedField: "title" },
        },
      };
    }

    // 6. Multiple candidates: check STM Active Focus or Duplicate Consolidation
    if (context?.activeFocus) {
      const activeMatch = candidates.find((c) => c._id === context.activeFocus?.entityId);
      if (activeMatch) {
        return {
          status: "RESOLVED",
          entityId: activeMatch._id,
          title: activeMatch.title,
          entityType: "task",
          evidence: {
            status: "RESOLVED",
            selectedEntityId: activeMatch._id,
            selectedDisplayName: activeMatch.title,
            method: "STM_ACTIVE_FOCUS",
            confidence: 0.92,
            evidenceDetails: { domainMatch: true },
          },
        };
      }
    }

    // Check if candidates are identical duplicates (same title and date)
    const titlesAreIdentical = candidates.every((c) => c.title.toLowerCase().trim() === candidates[0].title.toLowerCase().trim());
    if (titlesAreIdentical) {
      // Identical titles: check if temporal parameters differentiate them
      const timesDifferentiate = candidates.some((c) => c.dueTime && c.dueTime !== candidates[0].dueTime);
      if (timesDifferentiate) {
        // Material ambiguity: multiple tasks with same title at different times
        const candidateTitles = candidates.map((c) => `${c.title} (${c.dueTime || "no time"})`);
        const candidateIds = candidates.map((c) => c._id);
        const formattedList = candidateTitles.map((t) => `"${t}"`).join(" or ");
        return {
          status: "AMBIGUOUS",
          candidateIds,
          candidateTitles,
          clarificationQuestion: `I found multiple tasks with that title at different times: ${formattedList}. Which one did you mean?`,
          evidence: {
            status: "AMBIGUOUS",
            candidateIds,
            candidateTitles,
            method: "AMBIGUOUS_MULTI_CANDIDATE",
            confidence: 0.5,
            evidenceDetails: { matchedField: "dueTime" },
            clarificationReason: "Multiple identical-title tasks at different times",
          },
        };
      }

      // Exact identical duplicates on same slot: consolidate to the first/oldest pending instance
      return {
        status: "RESOLVED",
        entityId: candidates[0]._id,
        title: candidates[0].title,
        entityType: "task",
        evidence: {
          status: "RESOLVED",
          selectedEntityId: candidates[0]._id,
          selectedDisplayName: candidates[0].title,
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: 0.85,
          evidenceDetails: { matchedField: "duplicate_consolidation" },
        },
      };
    }

    // 7. Materially Ambiguous distinct candidates -> strictly CLARIFY
    const candidateTitles = Array.from(new Set(candidates.map((c) => c.title)));
    const candidateIds = candidates.map((c) => c._id);
    const formattedList = candidateTitles.map((t) => `"${t}"`).join(" or ");

    return {
      status: "AMBIGUOUS",
      candidateIds,
      candidateTitles,
      clarificationQuestion: `I found multiple tasks matching "${rawExpression}": ${formattedList}. Which one did you mean?`,
      evidence: {
        status: "AMBIGUOUS",
        candidateIds,
        candidateTitles,
        method: "AMBIGUOUS_MULTI_CANDIDATE",
        confidence: 0.5,
        evidenceDetails: {},
        clarificationReason: "Multiple materially distinct candidate tasks matched without disambiguating criteria",
      },
    };
  }

  async resolveGoal(
    userId: string,
    rawExpression: string,
    context?: {
      activeFocus?: IContextEntityRef | null;
      recentEntities?: IContextEntityRef[];
      pendingCandidates?: Array<{ entityId: string; displayName: string }>;
      semanticDescriptor?: string;
      kind?: SemanticReferenceKind;
      contextualRelation?: "ACTIVE_FOCUS" | "PENDING_OPERATION" | "RECENT_OPERATION" | "GENERAL_SEARCH";
      statusFilter?: string;
    }
  ): Promise<EntityResolutionOutcome> {
    const trimmed = (rawExpression || "").trim().toLowerCase();
    const searchTerm = (context?.semanticDescriptor || trimmed).toLowerCase().trim();
    if (!trimmed && !searchTerm) {
      return {
        status: "NOT_FOUND",
        clarificationQuestion: "Could you specify which goal you're referring to?",
        evidence: {
          status: "NOT_FOUND",
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: 0,
          evidenceDetails: {},
          clarificationReason: "Empty goal reference expression",
        },
      };
    }

    // 1. Pending Candidates
    if (context?.pendingCandidates && context.pendingCandidates.length > 0) {
      const match = context.pendingCandidates.find((c) => {
        const dLower = c.displayName.toLowerCase();
        return dLower === searchTerm || dLower.includes(searchTerm) || searchTerm.includes(dLower);
      });
      if (match) {
        return {
          status: "RESOLVED",
          entityId: match.entityId,
          title: match.displayName,
          entityType: "goal",
          evidence: {
            status: "RESOLVED",
            selectedEntityId: match.entityId,
            selectedDisplayName: match.displayName,
            method: "PENDING_OPERATION_CANDIDATE",
            confidence: 0.98,
            evidenceDetails: { domainMatch: true },
          },
        };
      }
    }

    // 2. STM Active Focus (Structured Contextual Anaphora)
    const isAnaphoric =
      context?.kind === "CONTEXTUAL_ANAPHORIC" ||
      context?.contextualRelation === "ACTIVE_FOCUS";

    if (context?.activeFocus && context.activeFocus.entityType === "goal") {
      const focusLower = context.activeFocus.displayName.toLowerCase();
      if (isAnaphoric || focusLower === searchTerm || focusLower.includes(searchTerm) || searchTerm.includes(focusLower)) {
        return {
          status: "RESOLVED",
          entityId: context.activeFocus.entityId,
          title: context.activeFocus.displayName,
          entityType: "goal",
          evidence: {
            status: "RESOLVED",
            selectedEntityId: context.activeFocus.entityId,
            selectedDisplayName: context.activeFocus.displayName,
            method: "STM_ACTIVE_FOCUS",
            confidence: 0.95,
            evidenceDetails: { domainMatch: true },
          },
        };
      }
    }

    if (!mongoose.connection || mongoose.connection.readyState !== 1) {
      return {
        status: "NOT_FOUND",
        clarificationQuestion: `Cannot resolve goals while database is disconnected.`,
        evidence: {
          status: "NOT_FOUND",
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: 0,
          evidenceDetails: {},
          clarificationReason: "Database disconnected",
        },
      };
    }

    const { Goal } = await import("../../server/db/models/Goal");
    const userObjId = mongoose.isValidObjectId(userId) ? new mongoose.Types.ObjectId(userId) : userId;

    const escaped = searchTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const candidates = await Goal.find({
      userId: { $in: [userId, userObjId] },
      status: { $in: ["active", "proposed"] },
      title: { $regex: escaped, $options: "i" },
    }).select("_id title status").lean();

    if (candidates.length === 0) {
      return {
        status: "NOT_FOUND",
        clarificationQuestion: `I couldn't find an active goal matching "${rawExpression}".`,
        evidence: {
          status: "NOT_FOUND",
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: 0,
          evidenceDetails: {},
          clarificationReason: `No goal found matching "${rawExpression}"`,
        },
      };
    }

    if (candidates.length === 1) {
      return {
        status: "RESOLVED",
        entityId: (candidates[0] as any)._id.toString(),
        title: (candidates[0] as any).title,
        entityType: "goal",
        evidence: {
          status: "RESOLVED",
          selectedEntityId: (candidates[0] as any)._id.toString(),
          selectedDisplayName: (candidates[0] as any).title,
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: 0.90,
          evidenceDetails: { matchedField: "title" },
        },
      };
    }

    // Check exact matches
    const exactMatch = candidates.find(
      (c: any) => c.title.toLowerCase().trim() === searchTerm || c.title.toLowerCase().trim() === trimmed
    );
    if (exactMatch) {
      return {
        status: "RESOLVED",
        entityId: (exactMatch as any)._id.toString(),
        title: (exactMatch as any).title,
        entityType: "goal",
        evidence: {
          status: "RESOLVED",
          selectedEntityId: (exactMatch as any)._id.toString(),
          selectedDisplayName: (exactMatch as any).title,
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: 0.95,
          evidenceDetails: { matchedField: "title" },
        },
      };
    }

    const candidateTitles = candidates.map((c: any) => c.title);
    const candidateIds = candidates.map((c: any) => c._id.toString());
    const formattedList = candidateTitles.map((t: string) => `"${t}"`).join(" or ");

    return {
      status: "AMBIGUOUS",
      candidateIds,
      candidateTitles,
      clarificationQuestion: `I found multiple goals matching "${rawExpression}": ${formattedList}. Which one did you mean?`,
      evidence: {
        status: "AMBIGUOUS",
        candidateIds,
        candidateTitles,
        method: "AMBIGUOUS_MULTI_CANDIDATE",
        confidence: 0.5,
        evidenceDetails: {},
        clarificationReason: "Multiple goals matched",
      },
    };
  }

  async resolveWorkout(
    userId: string,
    rawExpression: string,
    context?: {
      activeFocus?: IContextEntityRef | null;
      recentEntities?: IContextEntityRef[];
      pendingCandidates?: Array<{ entityId: string; displayName: string }>;
      referenceKind?: string;
    }
  ): Promise<EntityResolutionOutcome> {
    const trimmed = (rawExpression || "").trim().toLowerCase();

    // 1. STM Active Focus
    if (context?.activeFocus && context.activeFocus.entityType === "workout") {
      return {
        status: "RESOLVED",
        entityId: context.activeFocus.entityId,
        title: context.activeFocus.displayName,
        entityType: "workout",
        evidence: {
          status: "RESOLVED",
          selectedEntityId: context.activeFocus.entityId,
          selectedDisplayName: context.activeFocus.displayName,
          method: "STM_ACTIVE_FOCUS",
          confidence: 0.95,
          evidenceDetails: { domainMatch: true },
        },
      };
    }

    if (!mongoose.connection || mongoose.connection.readyState !== 1) {
      return {
        status: "NOT_FOUND",
        clarificationQuestion: `Cannot resolve workouts while database is disconnected.`,
      };
    }

    const { WorkoutSession } = await import("../../server/db/models/WorkoutSession");
    const userObjId = mongoose.isValidObjectId(userId) ? new mongoose.Types.ObjectId(userId) : userId;

    const query: any = { userId: { $in: [userId, userObjId] } };
    if (trimmed && context?.referenceKind !== "CONTEXTUAL_ANAPHORIC") {
      const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      query.$or = [{ name: { $regex: escaped, $options: "i" } }, { workoutType: { $regex: escaped, $options: "i" } }];
    }

    const sessions = await WorkoutSession.find(query)
      .sort({ date: -1, createdAt: -1 })
      .limit(5)
      .lean();

    if (sessions.length === 0) {
      return {
        status: "NOT_FOUND",
        clarificationQuestion: `I couldn't find a workout session matching "${rawExpression}".`,
      };
    }

    if (sessions.length === 1) {
      const s = sessions[0] as any;
      return {
        status: "RESOLVED",
        entityId: s._id.toString(),
        title: s.name || s.workoutType || "Workout",
        entityType: "workout",
        evidence: {
          status: "RESOLVED",
          selectedEntityId: s._id.toString(),
          selectedDisplayName: s.name || s.workoutType || "Workout",
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: 0.90,
          evidenceDetails: {},
        },
      };
    }

    const candidateIds = sessions.map((s: any) => s._id.toString());
    const candidateTitles = sessions.map((s: any) => `${s.name || s.workoutType} on ${new Date(s.date).toISOString().split("T")[0]}`);
    return {
      status: "AMBIGUOUS",
      candidateIds,
      candidateTitles,
      clarificationQuestion: `I found multiple workout sessions: ${candidateTitles.map((t) => `"${t}"`).join(" or ")}. Which one would you like to modify?`,
      evidence: {
        status: "AMBIGUOUS",
        candidateIds,
        candidateTitles,
        method: "AMBIGUOUS_MULTI_CANDIDATE",
        confidence: 0.5,
        evidenceDetails: {},
      },
    };
  }

  async resolveContact(userId: string, rawExpression: string): Promise<EntityResolutionOutcome> {
    const repository = RelationshipRepository.getInstance();
    const candidates = await repository.findAmbiguousContacts(userId, rawExpression);

    if (candidates.length === 0) {
      return {
        status: "NOT_FOUND",
        entityType: "contact",
        clarificationQuestion: `I couldn't find anyone matching "${rawExpression}" in your network directory. Who is your ${rawExpression}?`,
      };
    }

    if (candidates.length === 1) {
      const match = candidates[0];
      return {
        status: "RESOLVED",
        entityId: match.entityId,
        title: match.name,
        entityType: "contact",
        evidence: {
          status: "RESOLVED",
          selectedEntityId: match.entityId,
          selectedDisplayName: match.name,
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: match.importanceScore,
          evidenceDetails: { matchedField: "name", domainMatch: true, role: match.role, aliases: match.aliases } as any,
        },
      };
    }

    // Material ambiguity: multiple contacts match (e.g. Alex Chen vs Alex Smith)
    const candidateTitles = candidates.map((c) => `${c.name} (${c.role})`);
    return {
      status: "AMBIGUOUS",
      entityType: "contact",
      candidateIds: candidates.map((c) => c.entityId),
      candidateTitles,
      clarificationQuestion: `Did you mean ${candidateTitles.join(" or ")}?`,
      evidence: {
        status: "AMBIGUOUS",
        candidateIds: candidates.map((c) => c.entityId),
        candidateTitles,
        method: "AMBIGUOUS_MULTI_CANDIDATE",
        confidence: 0.5,
        evidenceDetails: {},
      },
    };
  }

  async resolveScheduleBlock(
    userId: string,
    rawExpression: string,
    context?: {
      activeFocus?: IContextEntityRef | null;
      recentEntities?: IContextEntityRef[];
      pendingCandidates?: Array<{ entityId: string; displayName: string; temporalAnchor?: string }>;
      semanticDescriptor?: string;
      temporalFilter?: string;
      matchAll?: boolean;
      startTime?: string;
      daysOfWeek?: number[];
    }
  ): Promise<EntityResolutionOutcome> {
    const trimmed = (rawExpression || context?.semanticDescriptor || "").trim();
    if (!trimmed) {
      return {
        status: "NOT_FOUND",
        entityType: "schedule_block",
        clarificationQuestion: "Which schedule block or recurring routine are you referring to?",
      };
    }

    if (!mongoose.connection || mongoose.connection.readyState !== 1) {
      return {
        status: "NOT_FOUND",
        entityType: "schedule_block",
        clarificationQuestion: "Cannot resolve schedule blocks while database is disconnected.",
      };
    }

    const { TemporalSeriesTemplate } = await import("../../server/db/models/TemporalSeriesTemplate");
    const { TemporalOccurrence } = await import("../../server/db/models/TemporalOccurrence");

    const stopWords = new Set(["the", "a", "an", "my", "all", "of", "for", "from", "in", "on", "to", "that", "this", "schedule", "block", "blocks", "time", "timeline", "routine", "class", "classes", "event", "events", "series"]);
    const normalizeStem = (w: string) => w.replace(/(?:ing|ed|es|s)$/i, "").toLowerCase();
    const rawTokens = trimmed
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 1 && !stopWords.has(w));
    const queryStems = Array.from(new Set(rawTokens.map(normalizeStem).filter((s) => s.length >= 2)));
    const fallbackLower = trimmed.toLowerCase();

    const scoreTitle = (title?: string, label?: string): number => {
      const hay = `${title || ""} ${label || ""}`.toLowerCase().trim();
      if (!hay) return 0;
      if (hay === fallbackLower) return 1.0;
      if (hay.includes(fallbackLower) || fallbackLower.includes(hay)) return 0.9;
      if (queryStems.length === 0) return 0;
      const hayTokens = hay.split(/[^a-z0-9]+/).filter((w) => w.length > 1).map(normalizeStem);
      let hits = 0;
      for (const qs of queryStems) {
        if (hayTokens.some((ht) => ht === qs || ht.includes(qs) || qs.includes(ht))) hits++;
      }
      return hits > 0 ? hits / queryStems.length : 0;
    };

    const activeSeries = await TemporalSeriesTemplate.find({
      userId: String(userId),
      status: "ACTIVE",
    }).lean();

    let matchedSeries = (activeSeries as any[])
      .map((s) => ({ doc: s, score: scoreTitle(s.title, s.locationContext?.label) }))
      .filter((m) => m.score >= 0.5)
      .sort((a, b) => b.score - a.score);

    // Secondary disambiguation by structured startTime if provided
    if (matchedSeries.length > 1 && context?.startTime) {
      const targetTime = context.startTime.trim().slice(0, 5);
      const timeFiltered = matchedSeries.filter(
        (m) => String(m.doc.baseStartTime || "").trim().slice(0, 5) === targetTime
      );
      if (timeFiltered.length > 0) {
        matchedSeries = timeFiltered;
      }
    }

    // Secondary disambiguation by structured daysOfWeek if provided
    if (matchedSeries.length > 1 && Array.isArray(context?.daysOfWeek) && context.daysOfWeek.length > 0) {
      const daySet = new Set(context.daysOfWeek.map(Number));
      const dayFiltered = matchedSeries.filter((m) => {
        const serDays: number[] = Array.isArray(m.doc.recurrence?.daysOfWeek)
          ? m.doc.recurrence.daysOfWeek.map(Number)
          : [];
        return serDays.length === 0 || serDays.some((d) => daySet.has(d));
      });
      if (dayFiltered.length > 0) {
        matchedSeries = dayFiltered;
      }
    }

    // If caller explicitly requested all matching series (matchAll: true), resolve all of them as one bulk target
    if (context?.matchAll && matchedSeries.length >= 1) {
      const allSeriesIds = matchedSeries.map((m) => m.doc.seriesId);
      const primary = matchedSeries[0].doc;
      return {
        status: "RESOLVED",
        entityId: primary.seriesId,
        title: primary.title,
        entityType: "schedule_block",
        evidence: {
          status: "RESOLVED",
          selectedEntityId: primary.seriesId,
          selectedDisplayName: primary.title,
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: matchedSeries[0].score,
          evidenceDetails: {
            seriesId: primary.seriesId,
            seriesIds: allSeriesIds,
            matchAll: true,
            isRecurring: true,
            daysOfWeek: primary.recurrence?.daysOfWeek || [],
            baseStartTime: primary.baseStartTime,
            kind: primary.kind,
          } as any,
        },
      };
    }

    // Collapse exact duplicates sharing the same (title, baseStartTime, daysOfWeek)
    if (matchedSeries.length > 1) {
      const sig = (s: any) =>
        `${String(s.title || "").trim().toLowerCase()}|${String(s.baseStartTime || "").trim()}|${(
          Array.isArray(s.recurrence?.daysOfWeek) ? [...s.recurrence.daysOfWeek].sort().join(",") : ""
        )}`;
      const uniqueGroups = new Map<string, any[]>();
      for (const m of matchedSeries) {
        const key = sig(m.doc);
        const list = uniqueGroups.get(key) || [];
        list.push(m.doc);
        uniqueGroups.set(key, list);
      }

      if (uniqueGroups.size === 1) {
        const dupDocs = Array.from(uniqueGroups.values())[0];
        const primary = dupDocs[0];
        return {
          status: "RESOLVED",
          entityId: primary.seriesId,
          title: primary.title,
          entityType: "schedule_block",
          evidence: {
            status: "RESOLVED",
            selectedEntityId: primary.seriesId,
            selectedDisplayName: primary.title,
            method: "AUTHORITATIVE_EXACT_MATCH",
            confidence: matchedSeries[0].score,
            evidenceDetails: {
              seriesId: primary.seriesId,
              seriesIds: dupDocs.map((d) => d.seriesId),
              isRecurring: true,
              daysOfWeek: primary.recurrence?.daysOfWeek || [],
              baseStartTime: primary.baseStartTime,
              kind: primary.kind,
            } as any,
          },
        };
      }

      const dedupedRepresentative = Array.from(uniqueGroups.values()).map((g) => g[0]);
      const candidateIds = dedupedRepresentative.map((d) => d.seriesId);
      const candidateTitles = dedupedRepresentative.map((d) => `${d.title} (${d.baseStartTime})`);
      return {
        status: "AMBIGUOUS",
        entityType: "schedule_block",
        candidateIds,
        candidateTitles,
        clarificationQuestion: `I found multiple recurring schedule blocks: ${candidateTitles.join(" or ")}. Which one did you mean (or should I remove all of them)?`,
        evidence: {
          status: "AMBIGUOUS",
          candidateIds,
          candidateTitles,
          method: "AMBIGUOUS_MULTI_CANDIDATE",
          confidence: 0.5,
          evidenceDetails: {},
        },
      };
    }

    if (matchedSeries.length === 1) {
      const s = matchedSeries[0].doc;
      return {
        status: "RESOLVED",
        entityId: s.seriesId,
        title: s.title,
        entityType: "schedule_block",
        evidence: {
          status: "RESOLVED",
          selectedEntityId: s.seriesId,
          selectedDisplayName: s.title,
          method: "AUTHORITATIVE_EXACT_MATCH",
          confidence: matchedSeries[0].score,
          evidenceDetails: {
            seriesId: s.seriesId,
            isRecurring: true,
            daysOfWeek: s.recurrence?.daysOfWeek || [],
            baseStartTime: s.baseStartTime,
            kind: s.kind,
          } as any,
        },
      };
    }

    // Fallback to upcoming concrete TemporalOccurrence records
    const todayIso = new Date().toISOString().slice(0, 10);
    const upcomingOccs = await TemporalOccurrence.find({
      userId: String(userId),
      status: "SCHEDULED",
      dateOnly: { $gte: todayIso },
    })
      .sort({ dateOnly: 1 })
      .limit(100)
      .lean();

    const matchedOccs = (upcomingOccs as any[])
      .map((o) => ({ doc: o, score: scoreTitle(o.title, o.locationContext?.label) }))
      .filter((m) => m.score >= 0.5)
      .sort((a, b) => b.score - a.score);

    if (matchedOccs.length > 0) {
      const first = matchedOccs[0].doc;
      const distinctTitles = Array.from(new Set(matchedOccs.map((m) => m.doc.title)));
      if (distinctTitles.length === 1) {
        return {
          status: "RESOLVED",
          entityId: first.seriesId || first.occurrenceId,
          title: first.title,
          entityType: "schedule_block",
          evidence: {
            status: "RESOLVED",
            selectedEntityId: first.seriesId || first.occurrenceId,
            selectedDisplayName: first.title,
            method: "AUTHORITATIVE_EXACT_MATCH",
            confidence: matchedOccs[0].score,
            evidenceDetails: {
              seriesId: first.seriesId,
              occurrenceId: first.occurrenceId,
              isRecurring: Boolean(first.seriesId || matchedOccs.length > 1),
              matchingCount: matchedOccs.length,
              dateOnly: first.dateOnly,
            } as any,
          },
        };
      }

      const candidateIds = matchedOccs.slice(0, 5).map((m) => m.doc.occurrenceId);
      const candidateTitles = matchedOccs.slice(0, 5).map((m) => `${m.doc.title} (${m.doc.dateOnly})`);
      return {
        status: "AMBIGUOUS",
        entityType: "schedule_block",
        candidateIds,
        candidateTitles,
        clarificationQuestion: `I found multiple matching schedule blocks: ${candidateTitles.join(" or ")}. Which one did you mean?`,
        evidence: {
          status: "AMBIGUOUS",
          candidateIds,
          candidateTitles,
          method: "AMBIGUOUS_MULTI_CANDIDATE",
          confidence: 0.5,
          evidenceDetails: {},
        },
      };
    }

    return {
      status: "NOT_FOUND",
      entityType: "schedule_block",
      clarificationQuestion: `I couldn't find an active schedule block or recurring series matching "${rawExpression}".`,
    };
  }
}
