import { Goal } from "../server/db/models/Goal";
import { GoalStatsModel } from "../server/db/models/GoalStatsModel";
import { QueryGoalsPayload } from "../orchestration/contracts/ActionPayloadSchemas";
import {
  assertReadDbReady,
  buildUserIdMatcher,
  clampPagination,
  escapeSearchRegex,
  redactInternalFields,
  STAGE1_READ_QUERY_TIMEOUT_MS,
} from "./readQueryUtils";

export interface GoalQueryResult {
  items: Record<string, any>[];
  totalCount: number;
  returnedCount: number;
  hasMore: boolean;
  emptyReason: string;
}

export interface GoalData {
  _id?: string;
  userId: string;
  title: string;
  category?: string;
  targetDate?: string;
  status: "active" | "completed" | "archived" | string;
  progress?: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export class GoalRepository {
  private static instance: GoalRepository;
  private goalModel: any;
  private goalStatsModel: any;

  constructor(deps?: { goalModel?: any; goalStatsModel?: any }) {
    this.goalModel = deps?.goalModel || Goal;
    this.goalStatsModel = deps?.goalStatsModel || GoalStatsModel;
  }

  static getInstance(): GoalRepository {
    if (!GoalRepository.instance) {
      GoalRepository.instance = new GoalRepository();
    }
    return GoalRepository.instance;
  }

  async findAllActiveGoals(userId: string): Promise<GoalData[]> {
    try {
      const docs = await this.goalModel.find({ userId }).lean();
      return docs as unknown as GoalData[];
    } catch (error) {
      console.warn("[GoalRepository] Query failed, returning fallback empty set.", error);
      return [];
    }
  }

  /**
   * Stage 1 bounded, tenant-scoped goal query with optional GoalStats join.
   */
  async queryGoals(userId: string, filter: QueryGoalsPayload = {}): Promise<GoalQueryResult> {
    assertReadDbReady("lifeos.goals.query", this.goalModel);

    const userMatcher = buildUserIdMatcher(userId, "MIXED");
    const mongoFilter: Record<string, any> = { userId: userMatcher };

    if (filter.status && filter.status !== "all") {
      mongoFilter.status = filter.status;
    }
    if (filter.nature) {
      mongoFilter.nature = filter.nature;
    }
    if (filter.cadence) {
      mongoFilter.cadence = filter.cadence;
    }
    if (filter.search && filter.search.trim().length > 0) {
      const regex = new RegExp(escapeSearchRegex(filter.search.trim()), "i");
      mongoFilter.$or = [{ title: regex }, { description: regex }];
    }

    const { limit, offset } = clampPagination(filter.limit, filter.offset, 50, 100, 1000);
    const includeMilestones = filter.includeMilestones !== false;
    const includeStats = filter.includeStats !== false;

    const projection: Record<string, number> = {
      _id: 1,
      userId: 1,
      title: 1,
      description: 1,
      status: 1,
      nature: 1,
      horizon: 1,
      definitionOfDone: 1,
      targetCompletionDate: 1,
      deliverableProgressPercent: 1,
      type: 1,
      cadence: 1,
      signals: 1,
      rules: 1,
      confirmedAt: 1,
      archivedAt: 1,
      createdAt: 1,
      updatedAt: 1,
    };
    if (includeMilestones) {
      projection.milestones = 1;
    }

    const [totalCount, docs] = await Promise.all([
      this.goalModel.countDocuments(mongoFilter).maxTimeMS(STAGE1_READ_QUERY_TIMEOUT_MS),
      this.goalModel
        .find(mongoFilter)
        .select(projection)
        .sort({ updatedAt: -1, _id: 1 })
        .skip(offset)
        .limit(limit)
        .maxTimeMS(STAGE1_READ_QUERY_TIMEOUT_MS)
        .lean()
        .exec(),
    ]);

    let statsByGoalId = new Map<string, Record<string, any>>();
    if (includeStats && docs.length > 0) {
      const goalIds = (docs as Record<string, any>[]).map((d) => String(d._id));
      const statsDocs = await this.goalStatsModel
        .find({
          userId: String(userId),
          goalId: { $in: goalIds },
        })
        .select({
          _id: 0,
          goalId: 1,
          nature: 1,
          currentScore: 1,
          deliverableProgressPercent: 1,
          completedMilestonesCount: 1,
          totalMilestonesCount: 1,
          completedTasksCount: 1,
          totalTasksCount: 1,
          state: 1,
          momentum: 1,
          bestScoreEver: 1,
          bestStreakEver: 1,
          currentStreak: 1,
          daysSinceProgress: 1,
          lastEvaluatedAt: 1,
        })
        .maxTimeMS(STAGE1_READ_QUERY_TIMEOUT_MS)
        .lean()
        .exec();

      for (const s of statsDocs as Record<string, any>[]) {
        statsByGoalId.set(String(s.goalId), s);
      }
    }

    const items = (docs as Record<string, any>[]).map((d) => {
      const sanitized = redactInternalFields(d);
      if (includeStats) {
        sanitized.stats = statsByGoalId.get(sanitized._id) || null;
      }
      return sanitized;
    });

    // Fix split-brain write/read: also surface pending GoalProposal drafts when querying
    // proposed/pending/all goals (or when no status filter is supplied).
    let proposalItems: Record<string, any>[] = [];
    const wantProposals =
      !filter.status ||
      filter.status === "all" ||
      filter.status === "proposed" ||
      (filter.status as string) === "pending";
    if (wantProposals && offset === 0) {
      try {
        const { GoalProposal } = await import("../server/db/models/GoalProposal");
        const pFilter: Record<string, any> = { userId: String(userId), status: "pending" };
        const pendingDocs = await GoalProposal.find(pFilter)
          .sort({ createdAt: -1 })
          .limit(10)
          .maxTimeMS(STAGE1_READ_QUERY_TIMEOUT_MS)
          .lean()
          .exec();

        for (const p of pendingDocs as Record<string, any>[]) {
          const draft = p.proposal || {};
          if (filter.nature && draft.nature && draft.nature !== filter.nature) continue;
          if (filter.cadence && draft.cadence && draft.cadence !== filter.cadence) continue;
          if (filter.search && filter.search.trim().length > 0) {
            const q = filter.search.trim().toLowerCase();
            const hay = `${draft.title || ""} ${draft.description || ""}`.toLowerCase();
            if (!hay.includes(q)) continue;
          }
          proposalItems.push({
            _id: String(p._id),
            id: String(p._id),
            proposalId: String(p._id),
            isPendingProposal: true,
            status: "proposed",
            title: draft.title || "Untitled Draft",
            description: draft.description || "",
            nature: draft.nature || "habitual_cadence",
            type: draft.type || "performance",
            cadence: draft.cadence || "daily",
            rules: draft.rules || null,
            signals: Array.isArray(draft.signals) ? draft.signals : [],
            newSignals: Array.isArray(draft.newSignals) ? draft.newSignals : [],
            horizon: draft.horizon || null,
            targetCompletionDate: draft.targetCompletionDate || null,
            definitionOfDone: draft.definitionOfDone || null,
            milestones: Array.isArray(draft.milestones) ? draft.milestones : [],
            createdAt: p.createdAt,
            updatedAt: p.updatedAt,
            stats: null,
          });
        }
      } catch {
        // Non-fatal: fallback to goals collection only
      }
    }

    const combinedItems = [...proposalItems, ...items];
    const combinedTotal = totalCount + proposalItems.length;
    const returnedCount = combinedItems.length;
    const hasMore = offset + items.length < totalCount;
    const emptyReason =
      combinedTotal === 0
        ? "NO_MATCHING_GOALS"
        : returnedCount === 0
          ? "OFFSET_BEYOND_RESULTS"
          : "NONE";

    return {
      items: combinedItems,
      totalCount: combinedTotal,
      returnedCount,
      hasMore,
      emptyReason,
    };
  }
}
