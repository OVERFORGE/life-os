import { ExecutionGraphSnapshot } from "../kernel/ExecutionGraph";
import { LifeStateResult } from "./LifeStateEngine";
import { IncidentRecord } from "../incidents/IncidentContracts";
import { PersonalMemoryRecord } from "../memory/PersonalMemoryContracts";
import { ContextModeRecord } from "../context/ContextModeContracts";
import { CapacitySnapshot } from "../pipeline/CanonicalPipelineContracts";
import { ENDSTATE_PRESSURE_WEIGHTS } from "../pipeline/PipelineConstants";

export interface GoalTensionAxes {
  urgency: number;            // 0.0 - 1.0: Deadline proximity & overdue pressure
  friction: number;           // 0.0 - 1.0: Blockage ratio & task churn
  capacityMatch: number;      // 0.0 - 1.0: Alignment with user biological capacity
  momentum: number;           // 0.0 - 1.0: 14-day completion velocity
  strategicAlignment: number; // 0.0 - 1.0: Critical path & priority importance
}

export type GoalTensionStatus = "aligned" | "strained" | "conflicting" | "toxic";

export interface GoalIntelligenceResult {
  goalId: string;
  goalTitle: string;
  pressureScore: number;       // 0 - 100 (Backwards compatible with GoalPressureResult)
  trend: "rising" | "stable" | "falling";
  status: GoalTensionStatus;
  axes: GoalTensionAxes;
  factors: string[];
  adaptations: string[];
  explanation: string;
}

export interface GoalIntelligenceInput {
  graphSnapshot?: ExecutionGraphSnapshot | null;
  goals?: any[];
  capacity?: CapacitySnapshot | null;
  lifeState?: LifeStateResult | null;
  activeIncidents?: IncidentRecord[];
  historicalFrictionScores?: Map<string, number>; // goalId -> friction
  historicalMemories?: PersonalMemoryRecord[];
  contextMode?: ContextModeRecord | null;
  referenceTimestampMs?: number;
}

export class GoalIntelligenceEngine {
  private static instance: GoalIntelligenceEngine;

  static getInstance(): GoalIntelligenceEngine {
    if (!GoalIntelligenceEngine.instance) {
      GoalIntelligenceEngine.instance = new GoalIntelligenceEngine();
    }
    return GoalIntelligenceEngine.instance;
  }

  evaluateGoals(input: GoalIntelligenceInput): GoalIntelligenceResult[] {
    const {
      graphSnapshot,
      goals = [],
      capacity,
      lifeState,
      activeIncidents = [],
      historicalFrictionScores = new Map(),
      historicalMemories = [],
      contextMode,
    } = input;

    if (!graphSnapshot && (!goals || goals.length === 0)) return [];

    const goalMetaMap = new Map<string, any>();
    for (const g of goals) {
      const gid = String(g?._id ?? g?.goalId ?? g?.id ?? "").trim();
      if (gid && gid !== "undefined" && gid !== "null") {
        goalMetaMap.set(gid, g);
      }
    }

    const goalMap = new Map<
      string,
      {
        title: string;
        readyTasks: any[];
        blockedTasks: any[];
        isCritical: boolean;
        earliestDueDate?: number;
      }
    >();

    // Seed finite deliverable goals even if they have zero graph tasks yet (unscheduled guard)
    for (const [gid, meta] of goalMetaMap.entries()) {
      if (meta?.nature === "finite_deliverable" && meta?.status !== "archived" && meta?.status !== "completed") {
        const milestoneDates = Array.isArray(meta.milestones)
          ? meta.milestones
              .filter((m: any) => !m?.completed && m?.targetDate)
              .map((m: any) => new Date(m.targetDate).getTime())
              .filter((t: number) => Number.isFinite(t))
          : [];
        const goalDue = meta.targetCompletionDate ? new Date(meta.targetCompletionDate).getTime() : NaN;
        const allDates = [...milestoneDates, ...(Number.isFinite(goalDue) ? [goalDue] : [])];
        goalMap.set(gid, {
          title: meta.title || `Goal ${gid}`,
          readyTasks: [],
          blockedTasks: [],
          isCritical: false,
          earliestDueDate: allDates.length > 0 ? Math.min(...allDates) : undefined,
        });
      }
    }

    // Group ready nodes
    for (const ready of graphSnapshot?.readyNodes || []) {
      const gId = ready.entityType === "goal" ? ready.id : ready.metadata?.goalId;
      if (!gId) continue;

      if (!goalMap.has(gId)) {
        goalMap.set(gId, {
          title: ready.entityType === "goal" ? ready.title : `Goal ${gId}`,
          readyTasks: [],
          blockedTasks: [],
          isCritical: false,
        });
      }

      const entry = goalMap.get(gId)!;
      if (ready.entityType === "goal") {
        entry.title = ready.title;
      } else {
        entry.readyTasks.push(ready);
        if (ready.metadata?.dueDate) {
          const dueTime = new Date(ready.metadata.dueDate).getTime();
          if (!isNaN(dueTime)) {
            entry.earliestDueDate = Math.min(entry.earliestDueDate || Infinity, dueTime);
          }
        }
      }
    }

    // Group blocked nodes
    for (const b of graphSnapshot?.blockedNodes || []) {
      const gId = b.node.metadata?.goalId;
      if (!gId) continue;

      if (!goalMap.has(gId)) {
        goalMap.set(gId, {
          title: `Goal ${gId}`,
          readyTasks: [],
          blockedTasks: [],
          isCritical: false,
        });
      }
      goalMap.get(gId)!.blockedTasks.push(b.node);
    }

    // Identify critical path presence
    for (const c of graphSnapshot?.criticalPath || []) {
      const gId = c.metadata?.goalId || (c.entityType === "goal" ? c.id : undefined);
      if (gId && goalMap.has(gId)) {
        goalMap.get(gId)!.isCritical = true;
      }
    }

    const results: GoalIntelligenceResult[] = [];
    const now = input.referenceTimestampMs ?? Date.now();

    for (const [goalId, data] of goalMap.entries()) {
      const factors: string[] = [];
      const adaptations: string[] = [];

      const totalTasks = data.readyTasks.length + data.blockedTasks.length;
      const blockedRatio = totalTasks > 0 ? data.blockedTasks.length / totalTasks : 0;

      // 1. Urgency Axis (includes Goal targetCompletionDate, Milestone deadlines, & zero-task unscheduled guard)
      const meta = goalMetaMap.get(goalId);
      let urgency = 0.2; // Baseline
      if (data.earliestDueDate) {
        const hoursUntilDue = (data.earliestDueDate - now) / (1000 * 3600);
        if (hoursUntilDue <= 0) {
          urgency = 1.0;
          factors.push("Milestone or target deadline is overdue [urgency: 1.00]");
        } else if (hoursUntilDue <= 24) {
          urgency = 0.95;
          factors.push("Imminent deadline within 24h [urgency: 0.95]");
        } else if (hoursUntilDue <= 72) {
          urgency = 0.75;
          factors.push("Approaching deadline within 3 days [urgency: 0.75]");
        } else if (hoursUntilDue <= 168) {
          urgency = 0.50;
          factors.push("Deadline within 7 days [urgency: 0.50]");
        } else if (hoursUntilDue <= 336) {
          urgency = 0.35;
          factors.push("Deadline within 14 days [urgency: 0.35]");
        }

        if (totalTasks === 0 && hoursUntilDue <= 336) {
          urgency = Math.max(urgency, 0.55);
          factors.push("Unscheduled plan: deadline within 14 days with no active tasks");
          adaptations.push("Break the next milestone into dated tasks");
        }
      }
      if (meta?.milestones?.length > 0) {
        const incompleteMilestones = meta.milestones.filter((m: any) => !m?.completed);
        const overdueMilestones = incompleteMilestones.filter(
          (m: any) => m?.targetDate && new Date(m.targetDate).getTime() < now
        );
        if (overdueMilestones.length > 0) {
          urgency = Math.min(1.0, urgency + 0.15);
          factors.push(`${overdueMilestones.length} overdue milestone(s)`);
        }
      }
      if (data.isCritical) {
        urgency = Math.min(1.0, urgency + 0.20);
        factors.push("Goal contains Critical Path nodes [+0.20 urgency]");
      }

      // Context Mode Seasonal Urgency Modulation
      const isSprint = contextMode?.isActive && contextMode.mode === "sprint";
      const isTargetGoal = isSprint && Boolean(contextMode?.config?.targetGoalIds?.includes(goalId));
      const hasSpecificSprintTargets = isSprint && (contextMode?.config?.targetGoalIds?.length ?? 0) > 0;
      const isPausedInSeason = Boolean(contextMode?.isActive && contextMode?.config?.pausedGoalIds?.includes(goalId));
      const isSabbaticalOrSanctuary = contextMode?.isActive && (contextMode.mode === "sabbatical" || contextMode.mode === "sanctuary");

      if (isPausedInSeason) {
        urgency = 0.05;
        factors.push(`Goal explicitly paused in current ${contextMode?.mode} season`);
        adaptations.push("Goal execution frozen during active season");
      } else if (isSabbaticalOrSanctuary || (contextMode?.isActive && contextMode?.config?.allowUrgencyElevation === false)) {
        urgency = Math.min(urgency, 0.15);
        factors.push(`Urgency elevation suspended under active ${contextMode?.mode} season`);
      } else if (hasSpecificSprintTargets && !isTargetGoal) {
        urgency = Math.min(urgency, 0.20);
        factors.push("Secondary goal deferred to protect sprint focus [urgency: 0.20]");
        adaptations.push("Defer non-sprint goal tasks until active sprint completes");
      } else if (isTargetGoal) {
        factors.push("Designated target goal of active Sprint Season");
      }

      // 2. Friction Axis
      const historicalFriction = historicalFrictionScores.get(goalId) || 0;
      let friction = Number(
        (0.60 * blockedRatio + 0.40 * Math.min(1.0, historicalFriction)).toFixed(3)
      );
      if (data.blockedTasks.length > 0) {
        factors.push(
          `${data.blockedTasks.length} blocked task(s) (${(blockedRatio * 100).toFixed(0)}% blockage)`
        );
      }

      // Check historical friction/post-mortem memories (Invariant 14) — never penalize positive semantic facts
      const matchingMemories = historicalMemories.filter(
        (m) =>
          (m.memoryType === "goal_intelligence" || m.memoryType === "incident") &&
          (m.relatedEntityIds?.includes(goalId) ||
            m.content.toLowerCase().includes(data.title.toLowerCase()))
      );
      if (matchingMemories.length > 0) {
        friction = Math.min(1.0, friction + 0.20);
        factors.push(
          `Historical memory indicates recurring friction [${matchingMemories[0].summary}] (+0.20 friction)`
        );
        adaptations.push("Adjust goal pacing based on previous post-mortem lessons");
      }

      // 3. Capacity Match Axis (Higher is better match; prefer canonical CapacitySnapshot)
      let capacityMatch = 0.85; // Baseline healthy match
      if (capacity && capacity.rawCapacity !== null) {
        capacityMatch = capacity.rawCapacity;
        if (capacity.status === "DEPLETED" || capacity.status === "LOW") {
          factors.push(`Capacity is ${capacity.status}: reduced bandwidth for goal demand`);
        }
      } else if (lifeState) {
        if (lifeState.state === "Burnout") {
          capacityMatch = 0.20;
          factors.push("LifeState is Burnout: execution capacity severely restricted");
        } else if (lifeState.state === "Recovery") {
          capacityMatch = 0.40;
          factors.push("LifeState is Recovery: reduced capacity for high-strain goals");
        } else if (lifeState.mentalState?.stressLevel && lifeState.mentalState.stressLevel > 0.7) {
          capacityMatch = 0.40;
          factors.push("Elevated mental stress reduces execution capacity");
        } else if (lifeState.mentalState?.energyLevel && lifeState.mentalState.energyLevel < 0.3) {
          capacityMatch = 0.35;
          factors.push("Low energy level conflicts with goal demands");
        }
      }

      // Check active incidents affecting this goal
      const activeIncidentsForGoal = activeIncidents.filter((inc) =>
        inc.operationalConstraints?.suspendedGoalIds?.includes(goalId)
      );
      if (activeIncidentsForGoal.length > 0) {
        capacityMatch = 0.10;
        factors.push(`Active incident [${activeIncidentsForGoal[0].title}] suspends/limits goal`);
        adaptations.push("Temporarily pause goal until incident resolves");
      }

      // 4. Momentum Axis
      const momentum = totalTasks > 0 ? Math.max(0.1, 1.0 - blockedRatio) : 0.5;

      // 5. Strategic Alignment & Conflict Axes
      let strategicAlignment = data.isCritical ? 0.90 : 0.60;
      if (isTargetGoal) {
        strategicAlignment = 1.0;
      } else if (hasSpecificSprintTargets && !isTargetGoal) {
        strategicAlignment = 0.30;
      }
      const strategicConflict = Math.max(0, Math.min(1, 1.0 - strategicAlignment));
      const workDemand = Math.min(1.0, totalTasks / 8);

      // Composite Weighted Pressure Score (0 - 100) using canonical ENDSTATE_PRESSURE_WEIGHTS
      // High Urgency, High Friction, Low Capacity Match, High Work Demand, and High Strategic Conflict increase pressure.
      const rawPressure =
        ENDSTATE_PRESSURE_WEIGHTS.URGENCY * urgency +
        ENDSTATE_PRESSURE_WEIGHTS.FRICTION * friction +
        ENDSTATE_PRESSURE_WEIGHTS.CAPACITY_MISMATCH * (1.0 - capacityMatch) +
        ENDSTATE_PRESSURE_WEIGHTS.WORK_DEMAND * workDemand +
        ENDSTATE_PRESSURE_WEIGHTS.STRATEGIC_CONFLICT * strategicConflict;

      const pressureScore = Math.min(100, Math.max(0, Math.round(rawPressure * 100)));

      // Trend & Status
      const trend: "rising" | "stable" | "falling" =
        pressureScore >= 65 ? "rising" : pressureScore <= 25 ? "falling" : "stable";

      let status: GoalTensionStatus = "aligned";
      if (isPausedInSeason) {
        status = "aligned";
        adaptations.push("Goal intentionally resting; zero tension expected");
      } else if (isSabbaticalOrSanctuary && friction <= 0.30) {
        status = "aligned";
        adaptations.push(`Goal maintained in protected restful alignment under ${contextMode?.mode} season`);
      } else if (pressureScore >= 75) {
        status = "toxic";
        adaptations.push("Severe tension: Prune scope or defer lower-priority tasks");
      } else if (pressureScore >= 50) {
        status = (friction > 0.20 || capacityMatch < 0.60) ? "conflicting" : "aligned";
        if (blockedRatio > 0.4) {
          adaptations.push("Resolve blocked dependency tasks to unfreeze momentum");
        }
      } else if (pressureScore >= 30) {
        // High urgency with zero friction and healthy capacity represents an active, aligned sprint;
        // Strained status is reserved for situations with actual friction or capacity deficit
        status = (friction > 0.15 || capacityMatch < 0.60) ? "strained" : "aligned";
      }

      const explanation = `Goal "${data.title}" has tension score ${pressureScore}/100 (${status}, ${trend}) derived from 5-axis intelligence.`;

      results.push({
        goalId,
        goalTitle: data.title,
        pressureScore,
        trend,
        status,
        axes: {
          urgency: Number(urgency.toFixed(3)),
          friction: Number(friction.toFixed(3)),
          capacityMatch: Number(capacityMatch.toFixed(3)),
          momentum: Number(momentum.toFixed(3)),
          strategicAlignment: Number(strategicAlignment.toFixed(3)),
        },
        factors,
        adaptations,
        explanation,
      });
    }

    return results.sort((a, b) => b.pressureScore - a.pressureScore);
  }
}
