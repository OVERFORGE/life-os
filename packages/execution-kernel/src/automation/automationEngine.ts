import { getActiveDate, isPastHour } from "./timeUtils";
import { dailyLoop } from "./dailyLoop";
import { syncEngine } from "./syncEngine";
import { missedDayRecovery } from "./missedDayRecovery";
import { NotificationLog } from "../server/db/models/Notification";
import { User } from "../server/db/models/User";
import { TemporalConflictConsumer } from "../events/consumers/TemporalConflictConsumer";
import { runOutboxDispatchBatch } from "../events/dispatch/OutboxWorkerService";
import { DailyCheckinScheduleModel } from "../server/db/models/DailyCheckinScheduleModel";
import { dailyCheckinScheduler } from "../worldv2/DailyCheckinScheduler";

/**
 * automationEngine.ts
 * The Deterministic Brain of LifeOS. 
 * Orchestrates background loop operations (Sync, Loop, Recovery, Projection Sweeper).
 */

export async function reconcileStaleScheduleReports(userId: string, activeDateStr: string): Promise<string[]> {
    try {
        const consumer = new TemporalConflictConsumer();
        const res = await consumer.sweepPartition(userId, activeDateStr);
        if (res.status === "SUCCEEDED") {
            return [`Reconciled schedule conflict report for date ${activeDateStr}`];
        }
        return [`Schedule sweep status: ${res.status} (${res.error || "none"})`];
    } catch (err: any) {
        return [`Schedule conflict reconciliation error: ${err?.message}`];
    }
}

export async function runAutomation(userId: string) {
    const startTime = Date.now();
    let actions: string[] = [];

    try {
        // 1. Context Gather
        const user = await User.findById(userId).select("settings preferences").lean();
        const timezone = (user as any)?.settings?.timezone;
        const preferences = (user as any)?.preferences || {};
        const rolloverHour: number = preferences.dayRolloverHour ?? 4;
        
        const activeDateStr = getActiveDate(timezone, rolloverHour);
        const past9PM = isPastHour(timezone, 21.0);

        // 2. Execute Modules Sequentially
        const loopActions = await dailyLoop(userId, activeDateStr, past9PM, preferences, timezone);
        actions.push(...loopActions);

        const syncActions = await syncEngine(userId, activeDateStr);
        actions.push(...syncActions);

        const recoveryActions = await missedDayRecovery(userId, activeDateStr);
        actions.push(...recoveryActions);

        // Milestone B Step 2: Temporal Schedule Conflict Partition Reconciliation
        const scheduleActions = await reconcileStaleScheduleReports(userId, activeDateStr);
        actions.push(...scheduleActions);

        // Phase 5: Sweep expired check-in slots (PENDING/SNOOZED -> MISSED, keeping null)
        try {
            const sched = await DailyCheckinScheduleModel.findOne({ userId, date: activeDateStr });
            if (sched) {
                const swept = dailyCheckinScheduler.sweepExpiredSlots(sched.toObject(), Date.now());
                const changed = swept.slots.some((s, i) => s.status !== sched.slots[i]?.status);
                if (changed) {
                    sched.slots = swept.slots as any;
                    await sched.save();
                    actions.push(`Swept expired check-in slots for ${activeDateStr}`);
                }
            }
        } catch (err: any) {
            actions.push(`Check-in sweep error: ${err?.message}`);
        }

        // Milestone B Step 2: Mode 1 In-Band Outbox Dispatch Batch
        try {
            const dispatchReport = await runOutboxDispatchBatch(20);
            if (dispatchReport.leasedCount > 0) {
                actions.push(`Dispatched ${dispatchReport.succeededCount}/${dispatchReport.leasedCount} outbox events (${dispatchReport.failedCount} failed, ${dispatchReport.deadLetterCount} DLQ)`);
            }
        } catch (err: any) {
            actions.push(`Outbox dispatch batch error: ${err?.message}`);
        }

        // 3. Collect active unread notifications generated recently
        const recentNotifs = await NotificationLog.find({ 
            userId, 
            read: false,
            createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } 
        }).select("type title body createdAt").lean();

        const duration = Date.now() - startTime;
        console.log(`🤖 [AUTOMATION] Processed for user ${userId} in ${duration}ms. Actions: ${actions.length}`);

        return {
            success: true,
            durationMs: duration,
            actions,
            notifications: recentNotifs
        };
    } catch (e: any) {
        console.error("❌ [AUTOMATION FATAL ERROR]:", e);
        return {
            success: false,
            error: e.message,
            actions,
            notifications: []
        };
    }
}
