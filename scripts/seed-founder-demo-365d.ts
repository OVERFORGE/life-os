import fs from "fs";
import path from "path";
import crypto from "crypto";
import dotenv from "dotenv";
import mongoose from "mongoose";

// Load apps/web/.env before connecting or building EmbeddingProviderRegistry
const webEnvPath = path.resolve(process.cwd(), "apps/web/.env");
const rootEnvPath = path.resolve(process.cwd(), ".env");
if (fs.existsSync(webEnvPath)) dotenv.config({ path: webEnvPath });
if (!process.env.MONGODB_URI && fs.existsSync(rootEnvPath)) dotenv.config({ path: rootEnvPath });

import { User } from "../apps/web/server/db/models/User";
import { DailyLog } from "../apps/web/server/db/models/DailyLog";
import { DailySession } from "../apps/web/features/dailySession/models/DailySession";
import { DailyCheckinScheduleModel } from "../apps/web/server/db/models/DailyCheckinScheduleModel";
import { CognitiveStateHistoryModel } from "../apps/web/server/db/models/CognitiveStateHistoryModel";
import { StateDailySnapshotModel } from "../apps/web/server/db/models/StateDailySnapshotModel";
import { StateHistoryModel } from "../apps/web/server/db/models/StateHistoryModel";
import { LifeEraModel } from "../apps/web/server/db/models/LifeEraModel";
import { BehavioralProfile } from "../apps/web/server/db/models/BehavioralProfile";
import { UserDeepProfileModel } from "../apps/web/server/db/models/UserDeepProfileModel";
import { RelationshipModel } from "../apps/web/server/db/models/RelationshipModel";
import { MorningBriefingModel } from "../apps/web/server/db/models/MorningBriefingModel";
import { Gym } from "../apps/web/server/db/models/Gym";
import { WorkoutRoutine } from "../apps/web/server/db/models/WorkoutRoutine";
import { WorkoutSession } from "../apps/web/server/db/models/WorkoutSession";
import { FoodItem } from "../apps/web/server/db/models/FoodItem";
import { DayTemplate } from "../apps/web/server/db/models/DayTemplate";
import { NutritionLog } from "../apps/web/server/db/models/NutritionLog";
import { WeightLog } from "../apps/web/server/db/models/WeightLog";
import { Task } from "../apps/web/server/db/models/Task";
import { Goal } from "../apps/web/features/goals/models/Goal";
import { GoalStatsModel } from "../apps/web/server/db/models/GoalStatsModel";
import { GoalHistory } from "../apps/web/server/db/models/GoalHistory";
import { LifeCategory } from "../apps/web/features/schema/models/LifeCategory";
import { LifeSignal } from "../apps/web/features/signals/models/LifeSignal";
import { LifeSystemSettings } from "../apps/web/features/settings/models/LifeSystemSettings";
import { TemporalSeriesTemplate } from "../apps/web/server/db/models/TemporalSeriesTemplate";
import { TemporalOccurrence } from "../apps/web/server/db/models/TemporalOccurrence";
import { ExecutionChronicle } from "../apps/web/server/db/models/ExecutionChronicle";
import { ExecutionGraphDerivedModel } from "../apps/web/server/db/models/ExecutionGraphDerivedModel";
import { PersonalMemory } from "../apps/web/server/db/models/PersonalMemory";
import { MemoryEntityModel } from "../apps/web/server/db/models/MemoryEntityModel";
import { MemoryEdgeModel } from "../apps/web/server/db/models/MemoryEdgeModel";
import { MemorySourceRecord } from "../apps/web/server/db/models/MemorySourceRecord";
import { CoreMemoryBlockModel } from "../apps/web/server/db/models/CoreMemoryBlockModel";
import { MemoryCausalCounter } from "../apps/web/server/db/models/MemoryCausalCounter";
import { MemoryRetrievalSnapshotModel } from "../apps/web/server/db/models/MemoryRetrievalSnapshotModel";
import { rebuildGoalStats } from "../apps/web/features/goals/engine/updateGoalStats";

import { ExecutionGraph } from "../packages/execution-kernel/src/kernel/ExecutionGraph";
import { ObservationMapper } from "../packages/execution-kernel/src/telemetry/ObservationMapper";
import { evaluateCanonicalPipeline } from "../packages/execution-kernel/src/worldv2/CanonicalPipelineEvaluator";
import {
  BaselineSeriesInput,
  personalBaselineEngine,
} from "../packages/execution-kernel/src/worldv2/PersonalBaselineEngine";
import {
  computeSleepMidpointMinutes,
  NightSleepRecord,
  sleepRecoveryEngine,
} from "../packages/execution-kernel/src/worldv2/SleepRecoveryEngine";
import {
  DailyStateEvaluationInput,
  stateHistoryEngine,
} from "../packages/execution-kernel/src/worldv2/StateHistoryEngine";
import { lifeEraEngine } from "../packages/execution-kernel/src/worldv2/LifeEraEngine";
import {
  normalizeRatingSignal,
  validateSleepDurationHours,
} from "../packages/execution-kernel/src/pipeline/CanonicalPipelineContracts";
import { EmbeddingProviderRegistry } from "../packages/execution-kernel/src/memory/EmbeddingProvider";

import {
  DEMO_ANCHOR_DATE,
  DEMO_ROLLOVER_HOUR,
  DEMO_TIMEZONE,
  DEMO_TOMORROW_DATE,
  FOOD_ITEMS,
  GOAL_SEEDS,
  GYM_EQUIPMENT_LIST,
  TASK_TEMPLATES_COMPLETED,
  TEMPORAL_SERIES_SPECS,
  WORKOUT_ROUTINES_SEED,
} from "./demo-seed/personaData";
import {
  CORE_BLOCKS_SEED,
  EDGE_SEEDS,
  ENTITY_SEEDS,
  ERA_NARRATIVE_OVERRIDES,
  MEMORY_SEEDS,
} from "./demo-seed/memoryDataset";
import {
  addDaysIso,
  buildCheckinSlotTimesForDay,
  clampNum,
  formatHHMM,
  generate365DayHistory,
  GeneratedDayTelemetry,
  istDateMinutesToUtcMs,
  mulberry32,
} from "./demo-seed/telemetryGenerator";

function parseArgs() {
  const argv = process.argv.slice(2);
  let email = "";
  let userId = "";
  let reset = false;
  let skipEmbeddings = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--email" && argv[i + 1]) {
      email = argv[++i].trim().toLowerCase();
    } else if (a === "--userId" && argv[i + 1]) {
      userId = argv[++i].trim();
    } else if (a === "--reset") {
      reset = true;
    } else if (a === "--skip-embeddings") {
      skipEmbeddings = true;
    }
  }
  return { email, userId, reset, skipEmbeddings };
}

function sha256Hex(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}

function pickReflectionNote(day: GeneratedDayTelemetry, rng: () => number) {
  const ch = day.chapter.id;
  if (day.isToday) {
    return {
      win: "Woke up clear-headed for final Demo Day prep day",
      mistake: "",
      learned: "Protecting 8h rest before live pitch beats another 3 AM refactor.",
      bothering: "",
    };
  }
  const winPool: Record<string, string[]> = {
    winter_foundation: [
      "Wrapped Veltrix PR before 5:30 PM & hit heavy IronVault session",
      "Prototyped PulseFlow telemetry ingest pipeline cleanly at midnight",
      "Closed first week of Aether audit ahead of client schedule",
    ],
    dual_engine_momentum: [
      "Shipped Aether webhook idempotency patch + stayed on protein macros",
      "Hit 3 hours clean late-night PulseFlow build flow after dinner",
      "Nailed compound lift progressions without missing Veltrix standup",
    ],
    april_crunch_burnout: [
      "Kept production PgBouncer from cascading during traffic spike",
      "Delivered hotfix under extreme pressure",
      "Got through client deadline without corrupting settlement rows",
    ],
    goa_reset_recovery: [
      "Left laptop closed till noon and slept before 1:30 AM",
      "Returned to IronVault smoothly after post-Goa rest",
      "Finished 2 chapters of systems design + dinner with Ananya",
    ],
    summer_context_drift: [
      "Deleted social distraction apps from home screen cleanly",
      "Trimmed redundant PulseFlow queues into single canonical outbox",
      "Checked in with Marcus & reset weekly engineering priorities",
    ],
    mvp_lock_autumn_strength: [
      "Design-partner teams kept PulseFlow cockpit open all afternoon",
      "Strong squat & deadlift block + 2,680 kcal whole-food meals",
      "Paired with Neha on dark-obsidian polish and cut latency cleanly",
    ],
    demo_day_countdown: [
      "Completed clean 4-minute Demo Day pitch timing with Siddharth",
      "Verified Whisper + Kokoro local latency + 365d telemetry readiness",
      "Zero regressions in Veltrix billing cutover ahead of Monday leave",
    ],
  };

  const learnedPool = [
    "Consistent 2h energy check-ins reveal true evening flow peaks.",
    "Commute windows work best as transition buffers, never deep tasks.",
    "Protein timing + 7h sleep stabilizes cognitive clarity far better than caffeine.",
    "Simple canonical state beats chasing distributed microservice sprawl.",
    "Hard client SLA boundaries prevent dual-job burnout spills.",
  ];

  const wins = winPool[ch] || winPool.winter_foundation;
  return {
    win: wins[Math.floor(rng() * wins.length)],
    mistake:
      ch === "april_crunch_burnout"
        ? "Stacked late freelance sprint directly on top of Veltrix incident."
        : rng() < 0.25
          ? "Drifted into debugging edge config past 2:45 AM."
          : "",
    learned: learnedPool[Math.floor(rng() * learnedPool.length)],
    bothering:
      ch === "april_crunch_burnout"
        ? "Sleep debt piling up from overlapping deploys."
        : "",
  };
}

async function computePipelineForAllDays(
  userIdStr: string,
  days: GeneratedDayTelemetry[],
  allTasksLean: any[],
  allGoalsLean: any[]
) {
  const dailyEvaluations: DailyStateEvaluationInput[] = [];
  const cognitiveSnapshots: any[] = [];
  let lastSnapshot: any = null;

  const syntheticLogsForEval = days.map((d) => ({
    _id: `dl_${d.date}`,
    date: d.date,
    mental: {
      energy: d.avgEnergy,
      mood: d.avgMood,
      stress: d.avgStrain,
      anxiety: clampNum(Math.round(d.avgStrain * 0.8), 1, 5),
      focus: clampNum(Math.round((d.avgEnergy + (6 - d.avgStrain)) / 2), 1, 5),
      scaleVersion: 5 as const,
      energyCheckins: d.energyCheckins,
    },
    sleep: {
      hours: d.sleepHours,
      quality: d.sleepQuality,
      morningQualityScale: 5 as const,
      sleepTime: formatHHMM(d.sleepMinute),
      wakeTime: formatHHMM(d.wakeMinute),
    },
    physical: {
      gym: d.didGym,
      steps: d.steps,
      calories: d.nutritionCalories,
      bodyFeeling: d.bodyFeeling,
    },
    work: {
      deepWorkHours: d.deepWorkHours,
      coded: d.habits.coding,
    },
    habits: d.habits,
  }));

  for (let idx = 0; idx < days.length; idx++) {
    const day = days[idx];
    const windowStart = Math.max(0, idx - 13);
    const windowLogs = syntheticLogsForEval.slice(windowStart, idx + 1);
    const refTs = istDateMinutesToUtcMs(day.date, Math.min(day.sleepMinute - 30, 23 * 60));

    // Replicate TelemetryIngestionService baseline & sleep recovery over rolling 14d window
    const series: BaselineSeriesInput = {
      sleepHours: [],
      sleepMidpointMin: [],
      sleepQuality: [],
      energy: [],
      strain: [],
      mood: [],
    };
    const nightRecords: NightSleepRecord[] = [];

    for (const l of windowLogs) {
      const ts = new Date(l.date).getTime();
      const hSig = validateSleepDurationHours(l.sleep.hours, "DIRECT_USER", ts);
      if (hSig.value !== null) {
        series.sleepHours!.push({ value: hSig.value, observedAtMs: ts, provenance: "DIRECT_USER" });
      }
      const mid = computeSleepMidpointMinutes(l.sleep.sleepTime, l.sleep.wakeTime, l.sleep.hours);
      if (mid !== null) {
        series.sleepMidpointMin!.push({ value: mid, observedAtMs: ts, provenance: "DIRECT_USER" });
      }
      const qSig = normalizeRatingSignal(l.sleep.quality, 5, "DIRECT_USER", ts);
      if (qSig.value !== null) {
        series.sleepQuality!.push({ value: qSig.value, observedAtMs: ts, provenance: "DIRECT_USER" });
      }
      const eSig = normalizeRatingSignal(l.mental.energy, 5, "DIRECT_USER", ts);
      if (eSig.value !== null) {
        series.energy!.push({ value: eSig.value, observedAtMs: ts, provenance: "DIRECT_USER" });
      }
      const sSig = normalizeRatingSignal(l.mental.stress, 5, "DIRECT_USER", ts);
      if (sSig.value !== null) {
        series.strain!.push({ value: sSig.value, observedAtMs: ts, provenance: "DIRECT_USER" });
      }
      const mSig = normalizeRatingSignal(l.mental.mood, 5, "DIRECT_USER", ts);
      if (mSig.value !== null) {
        series.mood!.push({ value: mSig.value, observedAtMs: ts, provenance: "DIRECT_USER" });
      }
      nightRecords.push({
        date: l.date,
        observedAtMs: ts,
        hours: l.sleep.hours,
        qualityRaw: l.sleep.quality,
        qualityScale: 5,
        sleepTime: l.sleep.sleepTime,
        wakeTime: l.sleep.wakeTime,
        provenance: "DIRECT_USER",
      });
    }

    const personalBaseline = personalBaselineEngine.compute(userIdStr, series, refTs);
    const sleepRecovery = sleepRecoveryEngine.compute(nightRecords, refTs, personalBaseline);
    const observations = ObservationMapper.toObservations({
      userId: userIdStr,
      generationTimestamp: refTs,
      dailyLogs: windowLogs as any,
      tasks: allTasksLean,
      goals: allGoalsLean,
    });

    const evalOut = evaluateCanonicalPipeline({
      userId: userIdStr,
      generationTimestamp: refTs,
      observations,
      dailyLogs: windowLogs as any,
      tasks: allTasksLean,
      goals: allGoalsLean,
      personalBaseline,
      sleepRecovery,
    });

    lastSnapshot = { evalOut, personalBaseline, sleepRecovery };

    // Compute canonical daily score & realistic pre-transition easing so StateHistoryEngine commits genuine phase shifts
    const eNorm = normalizeRatingSignal(day.avgEnergy, 5, "DIRECT_USER", refTs).value ?? 0.5;
    const sNorm = normalizeRatingSignal(day.avgStrain, 5, "DIRECT_USER", refTs).value ?? 0.4;
    const mNorm = normalizeRatingSignal(day.avgMood, 5, "DIRECT_USER", refTs).value ?? 0.5;
    const sleepRecNorm = sleepRecovery.overallSleepRecoveryScore ?? Math.min(1, day.sleepHours / 8);

    const daysLeftInChapter = day.chapter.endDayIdx - idx;
    const daysIntoChapter = idx - day.chapter.startDayIdx;
    let candidateState = day.chapter.targetState;
    let candidateScore = 0.65;

    if (day.chapter.id === "winter_foundation") {
      candidateState = "Stable";
      candidateScore = daysLeftInChapter < 4 ? 0.58 : 0.68;
    } else if (day.chapter.id === "dual_engine_momentum") {
      candidateState = "FocusedExecution";
      candidateScore = daysIntoChapter < 6 ? 0.78 : daysLeftInChapter < 4 ? 0.64 : Math.max(0.74, eNorm);
    } else if (day.chapter.id === "april_crunch_burnout") {
      candidateState = "Burnout";
      candidateScore = daysLeftInChapter < 5 ? 0.63 : Math.max(0.84, sNorm);
    } else if (day.chapter.id === "goa_reset_recovery") {
      if (idx <= 178) {
        candidateState = "Recovery";
        candidateScore = daysIntoChapter < 6 ? 0.78 : idx >= 175 ? 0.62 : 0.74;
      } else {
        candidateState = "Stable";
        candidateScore = idx >= 191 ? 0.6 : 0.76;
      }
    } else if (day.chapter.id === "summer_context_drift") {
      candidateState = "Stagnant";
      candidateScore = daysIntoChapter < 6 ? 0.72 : daysLeftInChapter < 5 ? 0.62 : 0.69;
    } else if (day.chapter.id === "mvp_lock_autumn_strength") {
      candidateState = "HighMomentum";
      candidateScore = daysIntoChapter < 6 ? 0.78 : daysLeftInChapter < 5 ? 0.66 : Math.max(0.76, eNorm);
    } else if (day.chapter.id === "demo_day_countdown") {
      candidateState = "FocusedExecution";
      candidateScore = daysIntoChapter < 6 ? 0.79 : Math.max(0.77, eNorm);
    }

    dailyEvaluations.push({
      date: day.date,
      candidateState,
      candidateScore: Number(candidateScore.toFixed(4)),
      confidence: Number(Math.max(0.72, evalOut.lifeState.confidence).toFixed(4)),
      skipStateHistoryCommit: false,
      capacityScore: Number((evalOut.capacity.rawCapacity ?? eNorm).toFixed(4)),
      strainScore: Number(sNorm.toFixed(4)),
      sleepRecoveryScore: Number(sleepRecNorm.toFixed(4)),
      executionVelocity: Number(clampNum(day.deepWorkHours / 8, 0.1, 1).toFixed(4)),
      moodScore: Number(mNorm.toFixed(4)),
      reason: `${day.chapter.title}: energy ${Math.round(eNorm * 100)}%, strain ${Math.round(sNorm * 100)}%, sleep ${day.sleepHours}h`,
    });

    // Store last 28 days of CognitiveStateHistoryModel (TTL = 30 days)
    if (idx >= days.length - 28 && !day.isToday) {
      for (const ck of day.energyCheckins) {
        const ckEnergy = normalizeRatingSignal(ck.energy, 5, "DIRECT_USER", ck.timestampUtc).value ?? 0.5;
        const ckStrain = normalizeRatingSignal(ck.strain, 5, "DIRECT_USER", ck.timestampUtc).value ?? 0.4;
        const ckFocus = Number(clampNum(ckEnergy * 0.75 + (1 - ckStrain) * 0.25, 0.15, 0.96).toFixed(3));
        cognitiveSnapshots.push({
          userId: userIdStr,
          timestamp: ck.timestampUtc,
          stress: { estimate: Number(ckStrain.toFixed(3)), confidence: 0.9, primaryFactors: [ck.source] },
          energy: { estimate: Number(ckEnergy.toFixed(3)), confidence: 0.92, primaryFactors: [ck.source] },
          cognitiveLoad: { estimate: Number(clampNum(ckStrain * 0.7 + 0.2, 0.15, 0.95).toFixed(3)), confidence: 0.85, primaryFactors: ["daily_rhythm"] },
          focusReadiness: { estimate: ckFocus, confidence: 0.9, primaryFactors: ["sleep_recovery", ck.source] },
          provenance: "USER_MICRO_CHECKIN",
          temporalValidity: {
            validFrom: ck.timestampUtc,
            validUntil: ck.timestampUtc + 2 * 3600_000,
            freshnessTimestamp: ck.timestampUtc,
          },
          lastEventId: `cog_${userIdStr}_${ck.timestampUtc}`,
        });
      }
    }
  }

  // Run StateHistoryEngine hysteresis compression + LifeEraEngine chapter segmentation
  const compressedBlocks = stateHistoryEngine.compressSequence(dailyEvaluations);
  const rawEras = lifeEraEngine.segment(compressedBlocks);

  const enrichedEras = rawEras.map((era, idx) => {
    const match = ERA_NARRATIVE_OVERRIDES[Math.min(idx, ERA_NARRATIVE_OVERRIDES.length - 1)];
    return {
      userId: userIdStr,
      eraId: era.eraId,
      fromDate: era.fromDate,
      toDate: era.toDate,
      dominantState: era.dominantState,
      direction: era.direction,
      volatility: era.volatility,
      stability: era.stability,
      confidence: era.confidence,
      title: match.title,
      subtitle: match.subtitle,
      theme: match.theme,
      story: match.story,
      risks: match.risks,
      opportunities: match.opportunities,
      summaryVector: era.summaryVector,
    };
  });

  return {
    dailyEvaluations,
    compressedBlocks,
    enrichedEras,
    cognitiveSnapshots,
    lastSnapshot,
  };
}

async function main() {
  const args = parseArgs();
  if (!args.email && !args.userId) {
    console.error("Safety stop: pass --email <demo-email> or --userId <id>");
    process.exit(1);
  }
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error("MONGODB_URI is not configured.");
    process.exit(1);
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  (global as any).mongoose = { conn: mongoose, promise: Promise.resolve(mongoose) };

  const targetUser = args.userId
    ? await User.findById(args.userId)
    : await User.findOne({ email: args.email });

  if (!targetUser) {
    console.error(`Target user not found for email="${args.email}" userId="${args.userId}"`);
    process.exit(1);
  }

  const userObjId = targetUser._id as mongoose.Types.ObjectId;
  const userIdStr = String(userObjId);
  const shortUid = userIdStr.slice(-6);
  const rng = mulberry32(842109);

  console.log(`Targeting Demo User: ${targetUser.name} (${targetUser.email}) [${userIdStr}]`);

  if (args.reset) {
    console.log("Cleaning existing domain data for target demo user (preserving User, Sessions, Connections)...");
    const mixedFilter = { userId: { $in: [userObjId, userIdStr] } };
    await Promise.all([
      DailyLog.deleteMany(mixedFilter),
      DailySession.deleteMany(mixedFilter),
      DailyCheckinScheduleModel.deleteMany({ userId: userIdStr }),
      CognitiveStateHistoryModel.deleteMany({ userId: userIdStr }),
      StateDailySnapshotModel.deleteMany({ userId: userIdStr }),
      StateHistoryModel.deleteMany({ userId: userIdStr }),
      LifeEraModel.deleteMany({ userId: userIdStr }),
      BehavioralProfile.deleteMany(mixedFilter),
      UserDeepProfileModel.deleteMany({ userId: userIdStr }),
      RelationshipModel.deleteMany({ userId: userIdStr }),
      MorningBriefingModel.deleteMany({ userId: userIdStr }),
      Gym.deleteMany(mixedFilter),
      WorkoutRoutine.deleteMany(mixedFilter),
      WorkoutSession.deleteMany(mixedFilter),
      FoodItem.deleteMany(mixedFilter),
      DayTemplate.deleteMany(mixedFilter),
      NutritionLog.deleteMany(mixedFilter),
      WeightLog.deleteMany(mixedFilter),
      Task.deleteMany(mixedFilter),
      Goal.deleteMany(mixedFilter),
      GoalStatsModel.deleteMany({ userId: userIdStr }),
      GoalHistory.deleteMany(mixedFilter),
      LifeCategory.deleteMany(mixedFilter),
      LifeSignal.deleteMany(mixedFilter),
      TemporalSeriesTemplate.deleteMany({ userId: userIdStr }),
      TemporalOccurrence.deleteMany({ userId: userIdStr }),
      ExecutionChronicle.deleteMany({ userId: userIdStr }),
      ExecutionGraphDerivedModel.deleteMany({ userId: userIdStr }),
      PersonalMemory.deleteMany({ userId: userObjId }),
      MemoryEntityModel.deleteMany({ userId: userObjId }),
      MemoryEdgeModel.deleteMany({ userId: userObjId }),
      MemorySourceRecord.deleteMany({ userId: userObjId }),
      CoreMemoryBlockModel.deleteMany({ userId: userObjId }),
      MemoryCausalCounter.deleteMany({ userId: userIdStr }),
      MemoryRetrievalSnapshotModel.deleteMany({ userId: userIdStr }),
    ]);
  }

  // 1. Update Demo User Profile & Preferences (preserving name/email/avatar)
  await User.updateOne(
    { _id: userObjId },
    {
      $set: {
        age: 25,
        gender: "male",
        height: 178,
        heightUnit: "cm",
        weight: 74.3,
        targetCalories: 2650,
        maintenanceCalories: 2450,
        dietMode: "slight_bulk",
        dietModeCalorieOffset: 200,
        settings: {
          timezone: DEMO_TIMEZONE,
          weekStartsOn: 1,
          units: { weight: "kg", calories: "kcal" },
        },
        preferences: {
          weightReminderEnabled: true,
          weightReminderDay: 0,
          weightReminderHour: 9,
          dayRolloverHour: DEMO_ROLLOVER_HOUR,
          usualWakeTime: "08:25",
          usualSleepTime: "02:00",
          windDownTime: "01:30",
          energyCheckinCount: 8,
          checkinIntervalHours: 2,
          checkinMode: "manual",
          ambientFocusEnabled: true,
          savedLocations: [
            { name: "Home Studio (HSR Layout)", lat: 12.9116, lng: 77.6389, radius: 180, voiceAssistantEnabled: true },
            { name: "Veltrix Cloud HQ (Indiranagar)", lat: 12.9718, lng: 77.6412, radius: 220, voiceAssistantEnabled: false },
            { name: "IronVault Athletic", lat: 12.9182, lng: 77.6431, radius: 150, voiceAssistantEnabled: false },
          ],
          phoneticName: "Daksh",
          pronunciationPreference: { mode: "auto", phoneticSpelling: "Duksh" },
          mobileShortcuts: ["vitals", "tasks", "timeline", "memory"],
          ambientSpontaneousVoice: false,
        },
      },
    }
  );

  await LifeSystemSettings.findOneAndUpdate(
    { userId: userObjId },
    { $setOnInsert: { userId: userObjId } },
    { upsert: true }
  );

  // 2. Seed LifeCategory & LifeSignal definitions (including habit keys + water + core signals)
  const categoryDefs = [
    { key: "habits", label: "Daily Habits", order: 0 },
    { key: "health", label: "Physical & Gym", order: 1 },
    { key: "work", label: "Work & Startup", order: 2 },
    { key: "learning", label: "Tech Learning", order: 3 },
    { key: "wellbeing", label: "Rest & Mind", order: 4 },
  ];
  await LifeCategory.insertMany(
    categoryDefs.map((c) => ({ userId: userObjId, ...c })),
    { ordered: false }
  ).catch(() => {});

  const signalDefs = [
    { key: "gymHabit", label: "Gym", categoryKey: "habits", inputType: "checkbox", direction: "higher_better", enabled: true },
    { key: "codingHabit", label: "Founder Build Sprint", categoryKey: "habits", inputType: "checkbox", direction: "higher_better", enabled: true },
    { key: "learning", label: "Tech Jargon & Study", categoryKey: "habits", inputType: "checkbox", direction: "higher_better", enabled: true },
    { key: "reading", label: "Reading", categoryKey: "habits", inputType: "checkbox", direction: "higher_better", enabled: true },
    { key: "meditationHabit", label: "Meditation", categoryKey: "habits", inputType: "checkbox", direction: "higher_better", enabled: true },
    { key: "content", label: "Build-in-Public Writing", categoryKey: "habits", inputType: "checkbox", direction: "higher_better", enabled: true },
    { key: "noFap", label: "Clean Focus Discipline", categoryKey: "habits", inputType: "checkbox", direction: "higher_better", enabled: true },
    { key: "socialMediaOveruse", label: "Doomscrolling / X Threads", categoryKey: "habits", inputType: "checkbox", direction: "lower_better", enabled: true },
    { key: "junkFood", label: "Late-Night Junk Food", categoryKey: "habits", inputType: "checkbox", direction: "lower_better", enabled: true },
    { key: "water", label: "Water Intake (Glasses)", categoryKey: "health", inputType: "number", unit: "glasses", target: 8, min: 0, max: 12, direction: "higher_better", enabled: true },
    { key: "gymSession", label: "Strength Training Session", categoryKey: "health", inputType: "checkbox", direction: "higher_better", enabled: true },
  ];
  await LifeSignal.insertMany(
    signalDefs.map((s) => ({ userId: userObjId, ...s, isCore: false })),
    { ordered: false }
  ).catch(() => {});

  // 3. Generate 365-Day Telemetry, Nutrition, Workouts & Weight
  console.log("Generating 365 days of telemetry, nutrition, workouts, and weight history...");
  const history = generate365DayHistory();

  // 4. Create Gym & Workout Routines + 365d WorkoutSessions
  const gymDoc = await Gym.create({
    userId: userObjId,
    name: "IronVault Athletic — HSR Layout",
    customEquipment: [
      { name: "Competition Calibrated Deadlift Bar", category: "Barbell" },
      { name: "Concept2 Rowing Ergometer", category: "Conditioning" },
    ],
    selectedPreSeeded: GYM_EQUIPMENT_LIST,
  });

  const routineMap = new Map<string, mongoose.Types.ObjectId>();
  for (const rSpec of WORKOUT_ROUTINES_SEED) {
    const r = await WorkoutRoutine.create({
      userId: userObjId,
      gymId: gymDoc._id,
      routineName: rSpec.routineName,
      isActive: rSpec.isActive,
      splitDays: rSpec.splitDays,
    });
    routineMap.set(rSpec.slug, r._id as mongoose.Types.ObjectId);
  }

  await WorkoutSession.insertMany(
    history.workoutSessions.map((ws) => ({
      userId: userIdStr, // WorkoutSession uses String(userId)
      routineId: routineMap.get(ws.routineSlug),
      splitDayName: ws.splitDayName,
      workoutType: ws.workoutType,
      date: ws.date,
      dateOnly: ws.dateOnly,
      durationSeconds: ws.durationSeconds,
      calories: ws.calories,
      strainScore: ws.strainScore,
      status: "active",
      exercises: ws.exercises,
      clientSessionId: `demo_${shortUid}_ws_${ws.dateOnly}`,
    }))
  );

  // 5. Create Nutrition FoodItems, DayTemplates & 365d NutritionLogs + WeightLogs
  const foodIdMap = new Map<string, mongoose.Types.ObjectId>();
  for (const fSpec of FOOD_ITEMS) {
    const f = await FoodItem.create({
      userId: userObjId,
      name: fSpec.name,
      description: fSpec.description,
      baseWeight: fSpec.baseWeight,
      macros: {
        calories: fSpec.calories,
        protein: fSpec.protein,
        carbs: fSpec.carbs,
        fats: fSpec.fats,
      },
      micros: fSpec.micros,
    });
    foodIdMap.set(fSpec.slug, f._id as mongoose.Types.ObjectId);
  }

  const templateConfigs = [
    {
      name: "Clean Lean Bulk Workday",
      slugs: ["protein_oats_almonds", "chicken_jeera_rice", "whey_banana_creatine", "soya_stir_fry_quinoa"],
    },
    {
      name: "High-Focus Founder Sprint Day",
      slugs: ["eggs_paneer_bhurji", "paneer_rajma_rice", "greek_yogurt_berries", "fish_curry_rice_greens"],
    },
    {
      name: "Sunday Recovery & Refeed",
      slugs: ["masala_omelette_poha", "dal_roti_chicken_curry", "makhana_chai_nuts", "palak_paneer_rotis"],
    },
  ];
  for (const tc of templateConfigs) {
    await DayTemplate.create({
      userId: userObjId,
      name: tc.name,
      meals: tc.slugs.map((slug) => {
        const spec = FOOD_ITEMS.find((f) => f.slug === slug)!;
        return {
          mealType: spec.mealSlot,
          foodItemId: foodIdMap.get(slug),
          customAmount: spec.baseWeight,
        };
      }),
    });
  }

  await NutritionLog.insertMany(
    history.nutritionLogs.map((nl) => ({
      userId: userObjId,
      date: nl.date,
      meals: nl.meals.map((m) => ({
        mealType: m.mealType,
        foodItemId: foodIdMap.get(m.foodSlug),
        amount: m.amount,
        macros: m.macros,
        micros: m.micros,
      })),
      dailyTotals: nl.dailyTotals,
    }))
  );

  await WeightLog.insertMany(
    history.weightLogs.map((wl) => ({
      userId: userObjId,
      date: wl.date,
      weight: wl.weight,
    }))
  );

  // 6. Insert 365 DailyLogs, DailySessions & 21d DailyCheckinScheduleModel
  const dailyLogDocs = history.days.map((d) => {
    const refl = pickReflectionNote(d, rng);
    const wakeHHMM = formatHHMM(d.wakeMinute);
    const sleepHHMM = formatHHMM(d.sleepMinute);
    const splitName = WORKOUT_ROUTINES_SEED[0].splitDays[d.workoutSplitIndex % 4].dayName;
    const medianWakeMin = 505; // ~08:25 AM

    return {
      userId: userObjId,
      date: d.date,
      mental: {
        energy: d.avgEnergy,
        mood: d.avgMood,
        stress: d.avgStrain,
        anxiety: clampNum(Math.round(d.avgStrain * 0.78), 1, 5),
        focus: clampNum(Math.round((d.avgEnergy + (6 - d.avgStrain)) / 2), 1, 5),
        scaleVersion: 5,
        energyCheckins: d.energyCheckins,
        eodMood: d.isToday ? undefined : d.eodMood,
        eodStrain: d.isToday ? undefined : d.eodStrain,
        notes: refl.win,
      },
      sleep: {
        hours: d.sleepHours,
        quality: d.sleepQuality,
        morningQualityScale: 5,
        regularityDeltaMin: Math.round(d.wakeMinute - medianWakeMin),
        sleepTime: sleepHHMM,
        wakeTime: wakeHHMM,
      },
      physical: {
        gym: d.didGym,
        workoutType: d.didGym ? splitName : undefined,
        calories: d.nutritionCalories > 0 ? d.nutritionCalories : undefined,
        meals: d.nutritionMealsCount,
        dietNote:
          d.nutritionCalories > 0
            ? d.habits.junkFood
              ? "Mixed day with late-night comfort meal"
              : "Hit protein targets across balanced meals"
            : "Skipped formal tracking",
        steps: d.steps,
        bodyFeeling: d.bodyFeeling,
        painNote:
          d.didGym && d.workoutSplitIndex % 4 === 3
            ? "Mild posterior chain tightness post-deadlifts"
            : "",
      },
      work: {
        deepWorkHours: d.deepWorkHours,
        coded: d.habits.coding,
        executioners: true,
        studied: d.habits.learning,
        mainWork:
          d.chapter.id === "april_crunch_burnout"
            ? "Veltrix outage triage + Aether settlement deadline"
            : d.isWeekend
              ? "PulseFlow startup architecture & tech learning"
              : "Veltrix 9–5 core billing + evening PulseFlow / Aether sprint",
      },
      habits: {
        gym: d.habits.gym,
        reading: d.habits.reading,
        meditation: d.habits.meditation,
        coding: d.habits.coding,
        content: d.habits.content,
        learning: d.habits.learning,
        noFap: d.habits.noFap,
        socialMediaOveruse: d.habits.socialMediaOveruse,
      },
      planning: {
        plannedTasks: d.isWeekend ? 4 : 6,
        completedTasks: d.isToday
          ? 0
          : d.chapter.id === "april_crunch_burnout"
            ? 3
            : d.isWeekend
              ? 3
              : 5,
      },
      reflection: refl,
      signals: {
        water: d.waterGlasses,
        gymHabit: d.habits.gym,
        gymSession: d.habits.gym,
        codingHabit: d.habits.coding,
        learning: d.habits.learning,
        reading: d.habits.reading,
        meditationHabit: d.habits.meditation,
        content: d.habits.content,
        noFap: d.habits.noFap,
        socialMediaOveruse: d.habits.socialMediaOveruse,
        junkFood: d.habits.junkFood,
      },
    };
  });
  await DailyLog.insertMany(dailyLogDocs);

  await DailySession.insertMany(
    history.days.map((d) => ({
      userId: userObjId,
      date: d.date,
      wakeTime: formatHHMM(d.wakeMinute),
      sleepTime: d.isToday ? undefined : formatHHMM(d.sleepMinute),
      wakeTimestampUtc: d.wakeTimestampUtc,
      sleepTimestampUtc: d.isToday ? undefined : d.sleepTimestampUtc,
      estimatedSleepWindowEndUtc: istDateMinutesToUtcMs(d.date, 25 * 60 + 30),
      wakingWindowMinutes: Math.max(480, d.sleepMinute - d.wakeMinute),
      configuredCheckinCount: 8,
      autoClosed: false,
      isComplete: !d.isToday,
    }))
  );

  const recent21Days = history.days.slice(-21);
  await DailyCheckinScheduleModel.insertMany(
    recent21Days.map((d) => ({
      userId: userIdStr,
      date: d.date,
      timezone: DEMO_TIMEZONE,
      wakeTimestampUtc: d.wakeTimestampUtc,
      targetSleepTimestampUtc: istDateMinutesToUtcMs(d.date, 26 * 60),
      wakingWindowMinutes: Math.max(480, d.sleepMinute - d.wakeMinute),
      intervalMinutes: 120,
      configuredCount: 8,
      eodPromptAtUtc: istDateMinutesToUtcMs(d.date, 25 * 60 + 30),
      slots: buildCheckinSlotTimesForDay(d),
    }))
  );

  // 7. Create Goals & Milestones (6 finite + 5 habitual)
  console.log("Creating Goals, Habits, Tasks, Dependencies & Execution Graph...");
  const goalMap = new Map<string, any>();
  for (const gSpec of GOAL_SEEDS) {
    const targetDate = new Date(
      Date.parse(`${DEMO_ANCHOR_DATE}T12:00:00Z`) + gSpec.targetOffsetDays * 86400_000
    );
    const createdGoal = await Goal.create({
      userId: userIdStr,
      title: gSpec.title,
      description: gSpec.description,
      category: gSpec.category,
      type: gSpec.type,
      nature: gSpec.nature,
      status: gSpec.status,
      horizon: gSpec.horizon,
      definitionOfDone: gSpec.definitionOfDone,
      targetCompletionDate: targetDate,
      completedAt: gSpec.status === "completed" ? targetDate : undefined,
      deliverableProgressPercent:
        gSpec.milestones && gSpec.milestones.length > 0
          ? Math.round(
              (gSpec.milestones.filter((m) => m.completed).length / gSpec.milestones.length) * 100
            )
          : undefined,
      milestones: (gSpec.milestones || []).map((m) => ({
        milestoneId: m.milestoneId,
        title: m.title,
        completed: m.completed,
        completedAt:
          m.completed && m.completedDaysAgo !== undefined
            ? new Date(Date.parse(`${DEMO_ANCHOR_DATE}T12:00:00Z`) - m.completedDaysAgo * 86400_000)
            : undefined,
        order: m.order,
      })),
      cadence: gSpec.cadence,
      signals: gSpec.signals,
      rules: gSpec.rules,
    });
    goalMap.set(gSpec.slug, createdGoal);
  }

  // 8. Create Rich Task Graph (In Progress, Today, Demo Day Tomorrow, Waiting/Blocked w/ Dependencies, Stale Backlog, Recurring, Completed History)
  const pulseflowGoalId = goalMap.get("pulseflow_beta")!._id;
  const veltrixGoalId = goalMap.get("veltrix_billing_v2")!._id;
  const deadliftGoalId = goalMap.get("deadlift_150_mass")!._id;
  const runwayGoalId = goalMap.get("runway_18l")!._id;
  const learningGoalId = goalMap.get("tech_jargon_mastery")!._id;
  const aetherGoalId = goalMap.get("aether_mvp_completed")!._id;

  // Dependency prerequisite task (ready / completed blocker or in-progress upstream)
  const stagingPrereqTask = await Task.create({
    userId: userObjId,
    title: "Verify zero-downtime PgBouncer failover dry-run",
    description: "Required before switching Veltrix tier-1 enterprise shard onto Billing v2.",
    dueDate: DEMO_ANCHOR_DATE,
    dueTime: "15:00",
    priority: "high",
    status: "in_progress",
    goalId: veltrixGoalId,
    metadata: { estimatedDuration: 55, energyCost: 4, categoryKey: "work", archetypeKey: "infra_ops" },
    subtasks: [
      { title: "Capture baseline connection saturation metrics", done: true },
      { title: "Run read-replica drain test in staging", done: true },
      { title: "Sign off rollback runbook with Vikram", done: false },
    ],
  });

  const demoDayTopTask = await Task.create({
    userId: userObjId,
    title: "Finalize Demo Day live walkthrough & voice latency check",
    description: "Walk through Cockpit -> Timeline -> Vitals -> 2001–2026 Memory Graph at full 60fps with local Whisper + Kokoro active.",
    dueDate: DEMO_ANCHOR_DATE,
    dueTime: "08:30",
    priority: "high",
    status: "in_progress",
    goalId: pulseflowGoalId,
    metadata: { estimatedDuration: 75, energyCost: 4, categoryKey: "work", archetypeKey: "demo_prep" },
    subtasks: [
      { title: "Verify 365-day diurnal energy curve across 1D/7D/14D", done: true },
      { title: "Rehearse 4-minute stage narrative with Siddharth timing notes", done: true },
      { title: "Verify local Kokoro TTS speaker switch works on Windows", done: true },
      { title: "Check offline cache sync before switching laptops", done: false },
    ],
  });

  const todayTasksDocs = await Task.create([
    {
      userId: userObjId,
      title: "Send Aether Fintech Q4 reconciliation memo & invoice",
      description: "Monthly closing summary + hours breakdown for CTO Marcus.",
      dueDate: DEMO_ANCHOR_DATE,
      dueTime: "14:30",
      priority: "medium",
      status: "pending",
      goalId: runwayGoalId,
      metadata: { estimatedDuration: 45, energyCost: 3, categoryKey: "work", archetypeKey: "freelance_ops" },
      subtasks: [
        { title: "Export November webhook latency audit table", done: true },
        { title: "Generate GST-compliant PDF invoice", done: false },
      ],
    },
    {
      userId: userObjId,
      title: "Pick up Blue Tokai beans & filter coffee with Ananya",
      description: "Sunday slow-morning / afternoon break.",
      dueDate: DEMO_ANCHOR_DATE,
      dueTime: "11:15",
      priority: "low",
      status: "pending",
      metadata: { estimatedDuration: 45, energyCost: 1, categoryKey: "wellbeing", archetypeKey: "errand" },
    },
    {
      userId: userObjId,
      title: "IronVault Mobility + Pull Primer Session",
      description: "Keep traps & lower back snappy ahead of next 150 kg working set.",
      dueDate: DEMO_ANCHOR_DATE,
      dueTime: "18:30",
      priority: "medium",
      status: "pending",
      goalId: deadliftGoalId,
      metadata: { estimatedDuration: 60, energyCost: 3, categoryKey: "health", archetypeKey: "gym" },
    },
    {
      userId: userObjId,
      title: "Read DDIA Ch. 9 Linearizability & Raft Consensus Notes",
      description: "45m focused study block before night wind-down.",
      dueDate: DEMO_ANCHOR_DATE,
      dueTime: "21:15",
      priority: "medium",
      status: "pending",
      goalId: learningGoalId,
      metadata: { estimatedDuration: 45, energyCost: 3, categoryKey: "learning", archetypeKey: "study" },
      subtasks: [
        { title: "Compare Raft term election invariants vs Paxos", done: true },
        { title: "Write concise personal flashcards in Obsidian", done: false },
      ],
    },
  ]);

  const demoDayPitchTask = await Task.create({
    userId: userObjId,
    title: "Present LifOS / PulseFlow Live at Demo Day",
    description: "Main stage 4-minute product walkthrough + founder Q&A.",
    dueDate: DEMO_TOMORROW_DATE,
    dueTime: "17:30",
    priority: "high",
    status: "pending",
    goalId: pulseflowGoalId,
    metadata: { estimatedDuration: 90, energyCost: 5, categoryKey: "work", archetypeKey: "launch" },
    subtasks: [
      { title: "Double-check localhost build & offline hotspot backup", done: false },
      { title: "Run 2-minute live Aven voice command check backstage", done: false },
      { title: "Collect design-partner waitlist signups after session", done: false },
    ],
  });

  // Untouched / stale human backlog tasks sitting for months with partial/untouched subtasks
  const staleTaskSpecs = [
    {
      title: "Sort 4,200 camera roll photos & GoPro clips from Anjuna Goa trip",
      description: "Still untouched since returning from Goa in May — make shared album for Ananya & Kabir.",
      dueDate: addDaysIso(DEMO_ANCHOR_DATE, -140),
      priority: "low" as const,
      estimatedDuration: 120,
      energyCost: 2,
      categoryKey: "wellbeing",
      subtasks: [
        { title: "Deduplicate RAW photos on external SSD", done: false },
        { title: "Select top 30 shots for Ananya", done: false },
        { title: "Upload compressed archive to Google Photos", done: false },
      ],
      staleDate: new Date("2026-05-18T12:00:00Z"),
    },
    {
      title: "Migrate personal technical blog from Next 13 to static Astro",
      description: "Started outlining over a rainy weekend in July, untouched since.",
      dueDate: addDaysIso(DEMO_ANCHOR_DATE, -95),
      priority: "low" as const,
      estimatedDuration: 180,
      energyCost: 3,
      categoryKey: "learning",
      subtasks: [
        { title: "Export MDX drafts & normalize frontmatter", done: true },
        { title: "Port RSS & syntax highlighter theme", done: false },
        { title: "Point custom domain DNS cleanly", done: false },
      ],
      staleDate: new Date("2026-07-12T15:00:00Z"),
    },
    {
      title: "Untangle balcony storage box & donate spare USB-C/SATA cables",
      description: "Zero urgency, kept getting pushed behind client sprints since September.",
      dueDate: addDaysIso(DEMO_ANCHOR_DATE, -62),
      priority: "low" as const,
      estimatedDuration: 60,
      energyCost: 1,
      categoryKey: "wellbeing",
      subtasks: [
        { title: "Test old Raspberry Pi 4 boards", done: false },
        { title: "Drop working routers at local college makerspace", done: false },
      ],
      staleDate: new Date("2026-09-04T10:00:00Z"),
    },
  ];
  for (const st of staleTaskSpecs) {
    const doc = await Task.create({
      userId: userObjId,
      title: st.title,
      description: st.description,
      dueDate: st.dueDate,
      priority: st.priority,
      status: "pending",
      metadata: { estimatedDuration: st.estimatedDuration, energyCost: st.energyCost, categoryKey: st.categoryKey },
      subtasks: st.subtasks,
    });
    await Task.collection.updateOne(
      { _id: doc._id },
      { $set: { createdAt: st.staleDate, updatedAt: st.staleDate } }
    );
  }

  await Task.create([
    {
      userId: userObjId,
      title: "Production cutover for Veltrix Tier-1 Billing Shard",
      description: "Execute final migration once staging dry-run signs off.",
      dueDate: addDaysIso(DEMO_ANCHOR_DATE, 2),
      dueTime: "11:30",
      priority: "high",
      status: "blocked",
      goalId: veltrixGoalId,
      dependencies: [stagingPrereqTask._id],
      metadata: { estimatedDuration: 90, energyCost: 4, categoryKey: "work", archetypeKey: "infra_ops" },
    },
    {
      userId: userObjId,
      title: "Northstar Logistics staging VPN credentials (waiting on DevOps)",
      description: "Follow up on Slack if infra team doesn't provision certs by Tuesday.",
      dueDate: addDaysIso(DEMO_ANCHOR_DATE, 3),
      priority: "medium",
      status: "waiting",
      metadata: { estimatedDuration: 25, energyCost: 2, categoryKey: "work" },
    },
    {
      userId: userObjId,
      title: "SOC2 Type-I vendor questionnaire sign-off (waiting on legal)",
      description: "Aether compliance check waiting on Stockholm legal counsel.",
      dueDate: addDaysIso(DEMO_ANCHOR_DATE, 4),
      priority: "medium",
      status: "waiting",
      metadata: { estimatedDuration: 30, energyCost: 2, categoryKey: "work" },
    },
    {
      userId: userObjId,
      title: "Ship Rust Tokio SSE fan-out microbenchmark",
      description: "Measure memory overhead vs Node event loop at 50k concurrent connections.",
      dueDate: addDaysIso(DEMO_ANCHOR_DATE, 6),
      priority: "medium",
      status: "pending",
      goalId: learningGoalId,
      metadata: { estimatedDuration: 90, energyCost: 4, categoryKey: "learning" },
    },
    {
      userId: userObjId,
      title: "File Q1 2027 founder entity & tax escrow prep with CA",
      description: "Lock bookkeeping before crossing full-time startup transition.",
      dueDate: addDaysIso(DEMO_ANCHOR_DATE, 9),
      priority: "medium",
      status: "pending",
      goalId: runwayGoalId,
      metadata: { estimatedDuration: 60, energyCost: 3, categoryKey: "work" },
    },
  ]);

  // Recurring tasks (parents + current instances, ensuring unique dueDate per recurringParentId)
  const recConfigs = [
    {
      title: "Daily Top-3 Engineering & Founder Triage",
      priority: "high" as const,
      recurring: { type: "daily" as const, interval: 1, unit: "day" as const, timesPerDay: 1 },
      dueTime: "09:00",
      dur: 15,
      cost: 2,
    },
    {
      title: "Posture & Shoulder Mobility Break",
      priority: "low" as const,
      recurring: {
        type: "daily" as const,
        interval: 1,
        unit: "day" as const,
        timesPerDay: 2,
        timesOfDay: ["13:30", "17:00"],
      },
      dueTime: "13:30",
      dur: 10,
      cost: 1,
    },
    {
      title: "Bi-weekly Cloud Cost & Freelance Runway Audit",
      priority: "medium" as const,
      recurring: { type: "weekly" as const, interval: 2, unit: "week" as const, daysOfWeek: [0] },
      dueTime: "17:00",
      dur: 45,
      cost: 2,
      goalId: runwayGoalId,
    },
    {
      title: "Weekly Distributed Systems & AI Jargon Synthesis",
      priority: "medium" as const,
      recurring: { type: "weekly" as const, interval: 1, unit: "week" as const, daysOfWeek: [6] },
      dueTime: "14:00",
      dur: 60,
      cost: 3,
      goalId: learningGoalId,
    },
  ];
  for (const rc of recConfigs) {
    const parent = await Task.create({
      userId: userObjId,
      title: rc.title,
      priority: rc.priority,
      status: "pending",
      dueDate: DEMO_TOMORROW_DATE,
      dueTime: rc.dueTime,
      recurring: rc.recurring,
      goalId: rc.goalId,
      metadata: { estimatedDuration: rc.dur, energyCost: rc.cost, categoryKey: "habits" },
    });
    // Completed instance from recent cycle + today instance for daily ones
    await Task.create({
      userId: userObjId,
      title: rc.title,
      priority: rc.priority,
      status: "completed",
      dueDate: addDaysIso(DEMO_ANCHOR_DATE, -2),
      dueTime: rc.dueTime,
      completedAt: new Date(istDateMinutesToUtcMs(addDaysIso(DEMO_ANCHOR_DATE, -2), 18 * 60)),
      recurringParentId: parent._id,
      goalId: rc.goalId,
      metadata: {
        estimatedDuration: rc.dur,
        actualDurationMinutes: rc.dur,
        energyCost: rc.cost,
        actualEnergyCost: rc.cost,
      },
    });
  }

  // Completed historical tasks (90 realistic records across 365 days linked across all finite goals)
  const completedTaskBatch: any[] = [];
  const allGoalCycle = [
    pulseflowGoalId,
    veltrixGoalId,
    deadliftGoalId,
    runwayGoalId,
    learningGoalId,
    aetherGoalId,
  ];
  for (let i = 0; i < 88; i++) {
    const daysAgo = clampNum(Math.round((i / 88) * 355) + 1, 1, 360);
    const dueStr = addDaysIso(DEMO_ANCHOR_DATE, -daysAgo);
    const compMs = istDateMinutesToUtcMs(dueStr, 17 * 60 + ((i * 37) % 240));
    const title = TASK_TEMPLATES_COMPLETED[i % TASK_TEMPLATES_COMPLETED.length];
    const gId = allGoalCycle[i % allGoalCycle.length];
    completedTaskBatch.push({
      userId: userObjId,
      title: `${title}`,
      priority: i % 4 === 0 ? "high" : i % 3 === 0 ? "low" : "medium",
      status: "completed",
      dueDate: dueStr,
      completedAt: new Date(compMs),
      goalId: gId,
      metadata: {
        estimatedDuration: 30 + ((i % 4) * 15),
        actualDurationMinutes: 25 + ((i % 5) * 15),
        energyCost: 2 + (i % 3),
        actualEnergyCost: 2 + (i % 3),
      },
      createdAt: new Date(compMs - 86400_000),
      updatedAt: new Date(compMs),
    });
  }
  await Task.insertMany(completedTaskBatch);

  // Rebuild GoalStats & historical GoalHistory
  for (const [, gDoc] of goalMap.entries()) {
    await rebuildGoalStats(String(gDoc._id));
  }
  const goalHistoryDocs: any[] = [];
  for (const [slug, gDoc] of goalMap.entries()) {
    for (let w = 0; w < 24; w++) {
      const dateStr = addDaysIso(DEMO_ANCHOR_DATE, -w * 14);
      const baseScore =
        slug === "aether_mvp_completed"
          ? 100
          : Math.max(18, Math.min(92, Math.round(88 - w * 2.6 + ((w % 3) - 1) * 4)));
      goalHistoryDocs.push({
        userId: userObjId,
        goalId: gDoc._id,
        date: dateStr,
        score: baseScore,
        state: baseScore >= 70 ? "on_track" : baseScore >= 45 ? "slow" : "drifting",
      });
    }
  }
  await GoalHistory.insertMany(goalHistoryDocs);

  await ExecutionGraph.buildFromDatabase(userIdStr);

  // Sync canonical GoalStatsModel.pressureScore (0..1) from live GoalPressureEngineV2 evaluations
  const worldForGoals = await (await import("../packages/execution-kernel/src/services/LifeOSApplication")).LifeOSApplication.world.getWorld(userIdStr);
  for (const gp of worldForGoals.goalPressures || []) {
    const gid = String(gp.goalId || "");
    if (!gid) continue;
    const rawPct = typeof gp.pressureScore === "number" ? gp.pressureScore : 35;
    const clamped01 = Number(clampNum(rawPct > 1 ? rawPct / 100 : rawPct, 0.05, 0.98).toFixed(3));
    const pStatus =
      clamped01 >= 0.78
        ? "HIGH"
        : clamped01 >= 0.55
          ? "ELEVATED"
          : clamped01 <= 0.25
            ? "LOW"
            : "BALANCED";
    await GoalStatsModel.updateOne(
      { goalId: gid, userId: userIdStr },
      { $set: { pressureScore: clamped01, pressureStatus: pStatus } }
    );
  }

  // 9. TemporalSeriesTemplate, 60-day TemporalOccurrence (-44d..+15d incl. Continuous Stream today & Demo Day tomorrow), ExecutionChronicle (30d)
  console.log("Populating Timeline (TemporalSeriesTemplate, TemporalOccurrence, ExecutionChronicle)...");
  const seriesIdBySlug = new Map<string, string>();
  for (const sSpec of TEMPORAL_SERIES_SPECS) {
    const sid = `ser_${shortUid}_${sSpec.slug}`;
    seriesIdBySlug.set(sSpec.slug, sid);
    await TemporalSeriesTemplate.create({
      seriesId: sid,
      userId: userIdStr,
      title: sSpec.title,
      kind: sSpec.kind,
      locationContext: {
        category: sSpec.locationCategory,
        label: sSpec.locationLabel,
        requiresPhysicalTransit: sSpec.requiresPhysicalTransit,
      },
      recurrence: {
        frequency: sSpec.frequency,
        interval: sSpec.interval,
        daysOfWeek: sSpec.daysOfWeek || [],
        effectiveStartDate: addDaysIso(DEMO_ANCHOR_DATE, -364),
      },
      baseStartTime: sSpec.baseStartTime,
      baseDurationMinutes: sSpec.baseDurationMinutes,
      status: "ACTIVE",
    });
  }

  const dayLookup = new Map(history.days.map((d) => [d.date, d]));
  const occurrenceDocs: any[] = [];
  const chronicleDocs: any[] = [];

  for (let delta = -44; delta <= 15; delta++) {
    const dateStr = addDaysIso(DEMO_ANCHOR_DATE, delta);
    const dObj = new Date(`${dateStr}T12:00:00Z`);
    const dow = dObj.getUTCDay();
    const dom = dObj.getUTCDate();
    const isPast = delta < 0;
    const isToday = dateStr === DEMO_ANCHOR_DATE;
    const isTomorrow = dateStr === DEMO_TOMORROW_DATE;
    const histDay = dayLookup.get(dateStr);

    const pushOcc = (
      slug: string,
      title: string,
      kind: "HARD_EVENT" | "ROUTINE_BLOCK" | "WORK_SESSION" | "TRANSITION_BUFFER",
      locCat: string,
      locLabel: string,
      transit: boolean,
      startMin: number,
      durMin: number,
      status: "SCHEDULED" | "IN_PROGRESS" | "COMPLETED" | "SKIPPED",
      rigidity: "UNMOVABLE" | "ELASTIC" | "OPTIONAL",
      linked?: { entityType: "task" | "goal" | "none"; entityId?: string; taskTitle?: string },
      writeChronicle = false
    ) => {
      const startMs = istDateMinutesToUtcMs(dateStr, startMin);
      const endMs = startMs + durMin * 60_000;
      const occId = `occ_${shortUid}_${dateStr}_${slug}_${startMin}`;
      occurrenceDocs.push({
        occurrenceId: occId,
        userId: userIdStr,
        seriesId: seriesIdBySlug.get(slug),
        title,
        kind,
        dateOnly: dateStr,
        plannedInterval: {
          dateOnly: dateStr,
          startMinute: startMin,
          endMinute: Math.min(1439, startMin + durMin),
          durationMinutes: durMin,
          startIsoUtc: new Date(startMs).toISOString(),
          endIsoUtc: new Date(endMs).toISOString(),
          timezone: DEMO_TIMEZONE,
          isMidnightCrossing: startMin + durMin >= 1440,
        },
        locationContext: {
          category: locCat,
          label: locLabel,
          requiresPhysicalTransit: transit,
        },
        rigidity,
        status,
        linkedEntity: linked || { entityType: "none" },
      });

      if (writeChronicle && status === "COMPLETED" && delta >= -30 && delta < 0) {
        chronicleDocs.push({
          chronicleId: `chr_${occId}`,
          userId: userIdStr,
          occurrenceId: occId,
          entityType:
            linked?.entityType === "task"
              ? "task"
              : kind === "ROUTINE_BLOCK"
                ? "routine"
                : "general",
          entityId: linked?.entityId,
          title,
          startedAtMs: startMs,
          endedAtMs: endMs,
          durationMinutes: durMin,
          interruptionsCount: delta % 3 === 0 ? 1 : 0,
          completedWorkUnits: [title],
          source: "desktop_heartbeat",
        });
      }
    };

    if (isToday) {
      // Dec 13, 2026 (Sunday) — 4 crisp Continuous Stream cards starting around current 08:45 AM IST + night study block
      pushOcc(
        "pulseflow_build_sprint",
        "Demo Day Live Walkthrough & Latency Check",
        "WORK_SESSION",
        "HOME",
        "Home Studio · HSR Layout",
        false,
        8 * 60 + 30, // 08:30 – 10:30 AM (active right now at 08:45 AM IST!)
        120,
        "IN_PROGRESS",
        "ELASTIC",
        {
          entityType: "task",
          entityId: String(demoDayTopTask._id),
          taskTitle: demoDayTopTask.title,
        }
      );
      pushOcc(
        "weekly_planning_family",
        "Sunday Coffee Brunch with Ananya",
        "HARD_EVENT",
        "THIRD_PLACE",
        "Third Wave Roasters · HSR",
        true,
        11 * 60 + 15, // 11:15 AM – 01:00 PM
        105,
        "SCHEDULED",
        "UNMOVABLE",
        { entityType: "task", entityId: String(todayTasksDocs[1]._id), taskTitle: todayTasksDocs[1].title }
      );
      pushOcc(
        "weekly_planning_family",
        "Weekly Reset, Aether Invoice & Family Call",
        "ROUTINE_BLOCK",
        "HOME",
        "Home Studio · HSR Layout",
        false,
        15 * 60, // 3:00 PM – 4:30 PM
        90,
        "SCHEDULED",
        "ELASTIC",
        { entityType: "task", entityId: String(todayTasksDocs[0]._id), taskTitle: todayTasksDocs[0].title }
      );
      pushOcc(
        "ironvault_gym",
        "IronVault Mobility & Heavy Pull Primer",
        "ROUTINE_BLOCK",
        "GYM",
        "IronVault Athletic · HSR",
        true,
        18 * 60 + 30, // 6:30 PM – 7:45 PM
        75,
        "SCHEDULED",
        "ELASTIC",
        { entityType: "task", entityId: String(todayTasksDocs[2]._id), taskTitle: todayTasksDocs[2].title }
      );
      pushOcc(
        "tech_jargon_study",
        "DDIA Ch. 9 Consensus & Demo Deck Dry-Run",
        "WORK_SESSION",
        "HOME",
        "Home Studio · HSR Layout",
        false,
        21 * 60 + 15, // 9:15 PM – 10:45 PM
        90,
        "SCHEDULED",
        "ELASTIC",
        { entityType: "task", entityId: String(todayTasksDocs[3]._id), taskTitle: todayTasksDocs[3].title }
      );
      continue;
    }

    if (isTomorrow) {
      // Dec 14, 2026 (Monday — DEMO DAY!)
      pushOcc(
        "pulseflow_build_sprint",
        "Morning Staging Sanity Check & Backup",
        "WORK_SESSION",
        "HOME",
        "Home Studio · HSR Layout",
        false,
        8 * 60 + 45,
        60,
        "SCHEDULED",
        "ELASTIC"
      );
      pushOcc(
        "veltrix_standup",
        "Veltrix Standup & Async Coverage Handoff",
        "HARD_EVENT",
        "WORK_SITE",
        "Veltrix Cloud HQ · Indiranagar",
        false,
        10 * 60,
        45,
        "SCHEDULED",
        "UNMOVABLE"
      );
      pushOcc(
        "veltrix_core_shift",
        "Veltrix Billing Engine Focus Block (Half-Day)",
        "HARD_EVENT",
        "WORK_SITE",
        "Veltrix Cloud HQ · Indiranagar",
        false,
        11 * 60,
        270, // 11:00–15:30
        "SCHEDULED",
        "UNMOVABLE"
      );
      pushOcc(
        "evening_commute_buffer",
        "Transit Buffer: Office -> Demo Day Venue",
        "TRANSITION_BUFFER",
        "TRANSIT",
        "Indiranagar -> Koramangala Venue",
        true,
        16 * 60,
        60,
        "SCHEDULED",
        "ELASTIC"
      );
      pushOcc(
        "pulseflow_build_sprint",
        "Live Stage Demo — LifOS / PulseFlow Demo Day",
        "HARD_EVENT",
        "THIRD_PLACE",
        "Demo Day Auditorium · Bengaluru",
        true,
        17 * 60 + 30,
        120,
        "SCHEDULED",
        "UNMOVABLE",
        { entityType: "task", entityId: String(demoDayPitchTask._id), taskTitle: demoDayPitchTask.title }
      );
      continue;
    }

    // Standard past & future days matching TEMPORAL_SERIES_SPECS
    const skipTravel = dateStr >= "2026-11-06" && dateStr <= "2026-11-11";
    const statusPastOrFuture = (skip = false) =>
      !isPast ? "SCHEDULED" : skip ? "SKIPPED" : "COMPLETED";

    if (dow >= 1 && dow <= 5 && !skipTravel) {
      pushOcc(
        "veltrix_standup",
        "Veltrix Engineering Standup & PR Review",
        "HARD_EVENT",
        "WORK_SITE",
        "Veltrix Cloud HQ · Indiranagar",
        false,
        10 * 60,
        45,
        statusPastOrFuture(false),
        "UNMOVABLE"
      );
      pushOcc(
        "veltrix_core_shift",
        "Veltrix Core Platform Engineering (9–5 Block)",
        "HARD_EVENT",
        "WORK_SITE",
        "Veltrix Cloud HQ · Indiranagar",
        false,
        11 * 60,
        390,
        statusPastOrFuture(false),
        "UNMOVABLE",
        undefined,
        true
      );
      pushOcc(
        "evening_commute_buffer",
        "Commute: Indiranagar Office -> HSR Studio",
        "TRANSITION_BUFFER",
        "TRANSIT",
        "Indiranagar -> HSR Layout",
        true,
        17 * 60 + 45,
        35,
        statusPastOrFuture(false),
        "ELASTIC"
      );
      if (histDay?.didGym || (!isPast && [1, 2, 4, 5].includes(dow))) {
        pushOcc(
          "ironvault_gym",
          "IronVault Strength Session (Upper / Lower PPL)",
          "ROUTINE_BLOCK",
          "GYM",
          "IronVault Athletic · HSR",
          true,
          18 * 60 + 45,
          75,
          statusPastOrFuture(false),
          "ELASTIC",
          undefined,
          true
        );
      }
      if ([1, 3, 5].includes(dow)) {
        pushOcc(
          "pulseflow_build_sprint",
          "PulseFlow Startup Night Build Sprint",
          "WORK_SESSION",
          "HOME",
          "Home Studio · HSR Layout",
          false,
          21 * 60 + 30,
          150,
          statusPastOrFuture(delta % 7 === -3),
          "ELASTIC",
          undefined,
          true
        );
      } else {
        pushOcc(
          "freelance_client_sprint",
          "Freelance Retainer Architecture (Aether / Northstar)",
          "WORK_SESSION",
          "VIRTUAL",
          "Remote Client Workspace",
          false,
          21 * 60 + 30,
          105,
          statusPastOrFuture(false),
          "ELASTIC",
          undefined,
          true
        );
      }
    } else if (dow === 6 && !skipTravel) {
      pushOcc(
        "tech_jargon_study",
        "Tech Jargon & Systems Paper Deep Dive",
        "WORK_SESSION",
        "HOME",
        "Home Studio · HSR Layout",
        false,
        14 * 60,
        90,
        statusPastOrFuture(false),
        "OPTIONAL",
        undefined,
        true
      );
      if (histDay?.didGym || !isPast) {
        pushOcc(
          "ironvault_gym",
          "IronVault Conditioning & Accessories",
          "ROUTINE_BLOCK",
          "GYM",
          "IronVault Athletic · HSR",
          true,
          18 * 60 + 15,
          75,
          statusPastOrFuture(false),
          "ELASTIC"
        );
      }
    } else if (dow === 0 && !skipTravel) {
      pushOcc(
        "weekly_planning_family",
        "Weekly Reset, Finances & Chandigarh Family Call",
        "ROUTINE_BLOCK",
        "HOME",
        "Home Studio · HSR Layout",
        false,
        16 * 60 + 30,
        60,
        statusPastOrFuture(false),
        "ELASTIC"
      );
      pushOcc(
        "pulseflow_build_sprint",
        "Sunday Evening PulseFlow Build & Triage",
        "WORK_SESSION",
        "HOME",
        "Home Studio · HSR Layout",
        false,
        21 * 60 + 15,
        120,
        statusPastOrFuture(false),
        "ELASTIC",
        undefined,
        true
      );
    }

    // Monthly cadence events (1st & 15th)
    if (dom === 1) {
      pushOcc(
        "monthly_invoicing_runway",
        "Monthly Freelance Invoicing, SIPs & Runway Audit",
        "HARD_EVENT",
        "HOME",
        "Home Studio · HSR Layout",
        false,
        20 * 60,
        60,
        statusPastOrFuture(false),
        "ELASTIC"
      );
    }
    if (dom === 15) {
      pushOcc(
        "monthly_founder_roundtable",
        "Bangalore Systems & Indie Founders Roundtable",
        "HARD_EVENT",
        "THIRD_PLACE",
        "Third Wave Roasters · Indiranagar",
        true,
        19 * 60 + 30,
        90,
        statusPastOrFuture(false),
        "OPTIONAL"
      );
    }
  }

  await TemporalOccurrence.insertMany(occurrenceDocs);
  if (chronicleDocs.length > 0) {
    await ExecutionChronicle.insertMany(chronicleDocs);
  }

  // 10. Canonical 365-Day WorldModelV2 / StateHistoryEngine / LifeEraEngine Pipeline
  console.log("Running canonical WorldModelV2 + StateHistoryEngine + LifeEraEngine across 365 days...");
  const allTasksLean = await Task.find({ userId: userObjId }).lean();
  const allGoalsLean = await Goal.find({ userId: userIdStr }).lean();
  const pipelineRes = await computePipelineForAllDays(
    userIdStr,
    history.days,
    allTasksLean,
    allGoalsLean
  );

  await StateDailySnapshotModel.insertMany(
    pipelineRes.dailyEvaluations.map((ev) => ({
      userId: userIdStr,
      date: ev.date,
      candidateState: ev.candidateState,
      committedState: ev.candidateState,
      candidateScore: ev.candidateScore,
      confidence: ev.confidence,
      skipStateHistoryCommit: Boolean(ev.skipStateHistoryCommit),
      capacityScore: ev.capacityScore ?? null,
      strainScore: ev.strainScore ?? null,
      sleepRecoveryScore: ev.sleepRecoveryScore ?? null,
      executionVelocity: ev.executionVelocity ?? null,
      moodScore: ev.moodScore ?? null,
      evidence: ev.reason ? [ev.reason] : [],
    }))
  );

  await StateHistoryModel.insertMany(
    pipelineRes.compressedBlocks.map((b) => ({
      userId: userIdStr,
      state: b.state,
      startDate: b.startDate,
      endDate: b.endDate,
      durationDays: b.durationDays,
      contextMode: b.contextMode ?? null,
      confidence: b.confidence,
      avgCapacity: b.avgCapacity,
      avgStrain: b.avgStrain,
      avgSleepRecovery: b.avgSleepRecovery,
      avgExecutionVelocity: b.avgExecutionVelocity,
      avgMood: b.avgMood,
      pendingCandidateState: b.pendingCandidateState ?? null,
      pendingDays: b.pendingDays ?? 0,
      lastCommittedScore: b.lastCommittedScore ?? b.confidence,
      reason: b.reason,
    }))
  );

  await LifeEraModel.insertMany(pipelineRes.enrichedEras);

  if (pipelineRes.cognitiveSnapshots.length > 0) {
    await CognitiveStateHistoryModel.insertMany(pipelineRes.cognitiveSnapshots, {
      ordered: false,
    }).catch(() => {});
  }

  // Persist derived BehavioralProfile, UserDeepProfileModel, and MorningBriefingModel
  await BehavioralProfile.findOneAndUpdate(
    { userId: userIdStr },
    {
      $set: {
        userId: userIdStr,
        projectionRevision: 1,
        lastRecalculatedAt: new Date(),
        wakeWindow: { averageMinutes: 505, variance: 32, confidence: 0.94 },
        sleepWindow: { averageMinutes: 1560, variance: 58, confidence: 0.91 },
        chronotype: {
          type: "night",
          confidence: 0.92,
          peakProductiveMinutes: [630, 690, 1290, 1380],
          sourceSignals: ["daily_rhythm", "execution_chronicle"],
        },
        peakFocusWindows: [
          { startMinute: 630, endMinute: 780, score: 0.84, confidence: 0.91 },
          { startMinute: 1290, endMinute: 1455, score: 0.87, confidence: 0.93 },
        ],
        workoutConsistency: {
          expectedPerWeek: 4,
          actualPerWeek: 3.6,
          consistencyScore: 0.86,
          confidence: 0.95,
        },
        behaviorStabilityScore: 0.84,
        personalBaselines: pipelineRes.lastSnapshot?.personalBaseline ?? null,
        sleepMetrics: pipelineRes.lastSnapshot?.sleepRecovery ?? null,
        metadata: {
          analyzedDays: 365,
          lastUpdated: new Date(),
          dataQualityScore: 0.94,
          circadianDriftDirection: "stable",
          profileHealth: {
            dataCoverageScore: 0.96,
            temporalCoverageDays: 365,
            sparsityScore: 0.08,
            confidenceIntegrityScore: 0.95,
            temporalDistributionScore: 0.94,
            validationWarnings: [],
            uncertaintyLevel: "low",
            inferenceQuality: "strong",
            plannerSafe: true,
          },
        },
      },
    },
    { upsert: true }
  );

  await UserDeepProfileModel.findOneAndUpdate(
    { userId: userIdStr },
    {
      $set: {
        userId: userIdStr,
        identity: {
          name: targetUser.name || "Daksh",
          timezone: DEMO_TIMEZONE,
          role: "Senior Platform Engineer (Veltrix 9–5) & Bootstrapped Founder (PulseFlow)",
        },
        preferences: [
          {
            key: "commute_is_transition_buffer",
            value: true,
            authority: "EXPLICIT_HARD",
            confidence: 0.98,
            lastReinforced: Date.now(),
          },
          {
            key: "energy_checkin_interval_hours",
            value: 2,
            authority: "EXPLICIT_HARD",
            confidence: 0.97,
            lastReinforced: Date.now(),
          },
          {
            key: "wind_down_time",
            value: "01:30",
            authority: "EXPLICIT_HARD",
            confidence: 0.95,
            lastReinforced: Date.now(),
          },
        ],
        operationalConstraints: [
          "Protect Mon–Fri 10:00–17:30 core Veltrix Cloud engineering hours",
          "Never treat Indiranagar commute transition buffers as productive backlog tasks",
          "Cap nocturnal sprints at 02:30 AM outside declared launch weeks",
        ],
        cognitiveBaseline: { avgFocusMinutes: 55, peakHours: [10, 11, 16, 22, 23] },
      },
    },
    { upsert: true }
  );

  await MorningBriefingModel.findOneAndUpdate(
    { userId: userIdStr, date: DEMO_ANCHOR_DATE },
    {
      $set: {
        briefingId: `brief_${shortUid}_${DEMO_ANCHOR_DATE}`,
        userId: userIdStr,
        date: DEMO_ANCHOR_DATE,
        transcript:
          "Morning Daksh — you logged 7.4 hours of solid rest (quality 4/5). Tomorrow is Demo Day, so keep Sunday steady: lock your 08:30 voice & walkthrough check first, enjoy coffee with Ananya at 11:15, wrap Aether's Q4 invoice mid-afternoon, and hit an evening mobility primer before a calm wind-down.",
        keyInsights: [
          "Sustained 14-day sleep regularity around 08:20 AM wake keeps Demo Day readiness high.",
          "₹18.4L runway milestone & 4 active design-partner teams are locked.",
          "Post-work IronVault pulls stay trending upward toward 150 kg working sets.",
        ],
        proposedScheduleAdjustments: [],
        readinessScore: 0.86,
        userInteracted: false,
        generatedAt: istDateMinutesToUtcMs(DEMO_ANCHOR_DATE, 8 * 60 + 20),
      },
    },
    { upsert: true }
  );

  // 11. Seed 2001–2026 Memory Graph, Entities, Edges, Relationships, Sources & Core Blocks
  console.log("Seeding 2001–2026 Memory Graph, Entities, Edges, Sources & Core Blocks...");
  const entityIdBySlug = new Map<string, string>();
  const nowMs = istDateMinutesToUtcMs(DEMO_ANCHOR_DATE, 8 * 60 + 30);

  for (const eSpec of ENTITY_SEEDS) {
    const eid = `ent_${shortUid}_${eSpec.slug}`;
    entityIdBySlug.set(eSpec.slug, eid);
    await MemoryEntityModel.create({
      userId: userObjId,
      entityId: eid,
      kind: eSpec.kind,
      displayName: eSpec.displayName,
      normalizedName: eSpec.normalizedName,
      aliases: eSpec.aliases,
      summary: eSpec.summary,
      firstSeenAt: new Date(eSpec.firstSeenIso),
      lastSeenAt: new Date(eSpec.lastSeenIso),
      mentionCount: eSpec.mentionCount,
      privacyTier: eSpec.privacyTier || "normal",
    });

    if (eSpec.kind === "person" && eSpec.relationshipMeta) {
      await RelationshipModel.create({
        userId: userIdStr,
        entityId: `rel_${shortUid}_${eSpec.slug}`,
        name: eSpec.displayName,
        aliases: eSpec.aliases,
        role: eSpec.relationshipMeta.role,
        importanceScore: eSpec.relationshipMeta.importanceScore,
        interactionCadenceDays: eSpec.relationshipMeta.interactionCadenceDays,
        lastInteractedAt: Date.parse(eSpec.lastSeenIso),
        notes: eSpec.relationshipMeta.notes,
        activeCommitments: eSpec.relationshipMeta.activeCommitments.map((c, idx) => ({
          commitmentId: `cmt_${shortUid}_${eSpec.slug}_${idx}`,
          title: c.title,
          dueTimestamp: istDateMinutesToUtcMs(addDaysIso(DEMO_ANCHOR_DATE, c.offsetDays), 18 * 60),
          status: c.status,
        })),
      });
    }
  }

  // Generate 384-dim embeddings (real ONNX SentenceTransformer when USE_LOCAL_EMBEDDINGS=true, fallback deterministic 384 if unavailable)
  let embeddingProvider: { modelName: string; generateEmbedding: (t: string) => Promise<number[]> } | null = null;
  if (!args.skipEmbeddings) {
    try {
      const reg = EmbeddingProviderRegistry.getInstance().getProvider();
      // Test one sample warmup
      const probe = await reg.generateEmbedding("warmup test");
      if (Array.isArray(probe) && probe.length === 384) {
        embeddingProvider = reg;
        console.log(`Using embedding provider: ${reg.modelName} (${probe.length}d)`);
      }
    } catch (err: any) {
      console.warn("Local embedding warmup skipped:", err?.message || err);
    }
  }

  const memoryIdBySlug = new Map<string, string>();
  const sourceRecordDocs: any[] = [];
  const personalMemoryDocs: any[] = [];

  for (const mSpec of MEMORY_SEEDS) {
    const mid = `mem_${shortUid}_${mSpec.slug}`;
    memoryIdBySlug.set(mSpec.slug, mid);
  }

  for (const mSpec of MEMORY_SEEDS) {
    const mid = memoryIdBySlug.get(mSpec.slug)!;
    const srcId = `src_${shortUid}_${mSpec.slug}`;
    const occDate = new Date(mSpec.occurredIso);
    const relEntityIds = mSpec.entitySlugs
      .map((s) => entityIdBySlug.get(s))
      .filter((v): v is string => Boolean(v));
    const textForVec = `${mSpec.summary}. ${mSpec.content}`;
    let vec384: number[] = [];
    let embStatus: "READY" | "LEXICAL_ONLY" = "LEXICAL_ONLY";
    let embModel = "sentence-transformers/all-MiniLM-L6-v2";

    if (embeddingProvider) {
      try {
        vec384 = await embeddingProvider.generateEmbedding(textForVec);
        embStatus = "READY";
        embModel = embeddingProvider.modelName;
      } catch {
        vec384 = [];
        embStatus = "LEXICAL_ONLY";
      }
    }

    sourceRecordDocs.push({
      sourceRecordId: srcId,
      userId: userObjId,
      sourceKind: mSpec.sourceKind,
      sourceRefId: mid,
      excerpt: mSpec.sourceExcerpt,
      occurredAt: occDate,
      learnedAt: new Date(Math.max(occDate.getTime(), Date.parse("2025-12-14T00:00:00Z"))),
      privacyTier: "normal",
      contentHash: sha256Hex(mSpec.sourceExcerpt),
      isRedacted: false,
    });

    personalMemoryDocs.push({
      userId: userObjId,
      memoryId: mid,
      memoryType: mSpec.memoryType,
      domain: mSpec.domain,
      epistemicKind: mSpec.epistemicKind,
      summary: mSpec.summary,
      content: mSpec.content,
      source:
        mSpec.memoryType === "behavioral_pattern"
          ? "behavioral_telemetry"
          : mSpec.sourceKind === "life_era"
            ? "system_inference"
            : "explicit_user_statement",
      confidence: mSpec.confidence,
      importance: mSpec.importance,
      evidenceCount: mSpec.importance >= 0.9 ? 3 : 2,
      firstObservedAt: occDate,
      lastReinforcedAt: new Date(Math.max(occDate.getTime(), nowMs - 45 * 86400_000)),
      validFrom: occDate,
      validTo: mSpec.lifecycleStatus === "superseded" ? new Date("2026-06-01T00:00:00Z") : null,
      occurredStart: occDate,
      occurredEnd: null,
      timePrecision: mSpec.timePrecision,
      learnedAt: occDate,
      txFrom: occDate,
      txTo: null,
      isArchived: false,
      lifecycleStatus: mSpec.lifecycleStatus || "verified",
      supersededByMemoryId: mSpec.supersededBySlug ? memoryIdBySlug.get(mSpec.supersededBySlug) : undefined,
      relatedEntityIds: relEntityIds,
      entityIds: relEntityIds,
      topicTags: mSpec.topicTags,
      sourceRecordId: srcId,
      sourceQuote: mSpec.sourceExcerpt,
      sourceStatus: "intact",
      contentHash: sha256Hex(mSpec.content),
      embedding384: vec384,
      embeddingStatus: embStatus,
      embeddingModel: embModel,
      schemaVersion: 2,
    });
  }

  await MemorySourceRecord.insertMany(sourceRecordDocs);
  await PersonalMemory.insertMany(personalMemoryDocs);

  const edgeDocs = EDGE_SEEDS.map((ed, idx) => {
    const fromEntityId = entityIdBySlug.get(ed.fromSlug);
    const toEntityId = entityIdBySlug.get(ed.toSlug);
    if (!fromEntityId || !toEntityId) {
      throw new Error(`Missing entity slug for edge ${ed.fromSlug} -> ${ed.toSlug}`);
    }
    const matchingMemIds = MEMORY_SEEDS.filter(
      (m) => m.entitySlugs.includes(ed.fromSlug) && m.entitySlugs.includes(ed.toSlug)
    ).map((m) => memoryIdBySlug.get(m.slug)!);

    return {
      edgeId: `edge_${shortUid}_${idx}`,
      userId: userObjId,
      fromEntityId,
      toEntityId,
      relationType: ed.relationType,
      label: ed.label,
      confidence: ed.confidence ?? 0.92,
      validFrom: new Date(ed.validFromIso),
      validTo: ed.validToIso ? new Date(ed.validToIso) : null,
      txFrom: new Date(ed.validFromIso),
      txTo: null,
      sourceMemoryIds: matchingMemIds.slice(0, 4),
      lifecycleStatus: ed.lifecycleStatus || "active",
    };
  });
  await MemoryEdgeModel.insertMany(edgeDocs);

  for (const cb of CORE_BLOCKS_SEED) {
    await CoreMemoryBlockModel.create({
      userId: userObjId,
      blockKey: cb.blockKey,
      title: cb.title,
      content: cb.content,
      supportingMemoryIds: cb.supportingSlugs
        .map((s) => memoryIdBySlug.get(s))
        .filter((v): v is string => Boolean(v)),
      lastCuratedAt: new Date(nowMs),
      version: 1,
    });
  }

  await MemoryCausalCounter.findOneAndUpdate(
    { userId: userIdStr, scope: "memory_ledger" },
    { $set: { userId: userIdStr, scope: "memory_ledger", nextSeq: personalMemoryDocs.length + edgeDocs.length } },
    { upsert: true }
  );

  // Print final verification summary from MongoDB
  const [
    dlCount,
    dsCount,
    phaseCount,
    eraCount,
    occCount,
    taskCount,
    goalCount,
    wsCount,
    nlCount,
    wlCount,
    memCount,
    entCount,
    edgeCount,
  ] = await Promise.all([
    DailyLog.countDocuments({ userId: userObjId }),
    DailySession.countDocuments({ userId: userObjId }),
    StateHistoryModel.countDocuments({ userId: userIdStr }),
    LifeEraModel.countDocuments({ userId: userIdStr }),
    TemporalOccurrence.countDocuments({ userId: userIdStr }),
    Task.countDocuments({ userId: userObjId }),
    Goal.countDocuments({ userId: userIdStr }),
    WorkoutSession.countDocuments({ userId: userIdStr }),
    NutritionLog.countDocuments({ userId: userObjId }),
    WeightLog.countDocuments({ userId: userObjId }),
    PersonalMemory.countDocuments({ userId: userObjId }),
    MemoryEntityModel.countDocuments({ userId: userObjId }),
    MemoryEdgeModel.countDocuments({ userId: userObjId }),
  ]);

  console.log("\n=== SEED COMPLETE ===");
  console.log(
    JSON.stringify(
      {
        userId: userIdStr,
        email: targetUser.email,
        counts: {
          dailyLogs: dlCount,
          dailySessions: dsCount,
          phases: phaseCount,
          eras: eraCount,
          timelineOccurrences: occCount,
          tasks: taskCount,
          goals: goalCount,
          workouts: wsCount,
          nutritionLogs: nlCount,
          weightLogs: wlCount,
          memories2001to2026: memCount,
          memoryEntities: entCount,
          memoryEdges: edgeCount,
        },
        phasesSummary: pipelineRes.compressedBlocks.map((b) => ({
          state: b.state,
          start: b.startDate,
          end: b.endDate,
          days: b.durationDays,
        })),
        erasSummary: pipelineRes.enrichedEras.map((e) => ({
          title: e.title,
          state: e.dominantState,
          from: e.fromDate,
          to: e.toDate,
          direction: e.direction,
        })),
      },
      null,
      2
    )
  );

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error("Seed error:", err);
  process.exit(1);
});
