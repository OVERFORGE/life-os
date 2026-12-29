import { NextRequest } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import { TemporalOccurrence } from "@/server/db/models/TemporalOccurrence";
import { ExecutionChronicle } from "@/server/db/models/ExecutionChronicle";
import { TemporalTimelineEngine, parseLocalToUTC } from "@life-os/execution-kernel";

function getDateOnlyInTz(ms: number, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().split("T")[0];
  }
}

function getWeekDays(referenceDate: string): string[] {
  const [y, m, d] = referenceDate.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const dayOfWeek = date.getDay(); // 0 is Sunday, 1 is Monday ... 6 is Saturday
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

  const monday = new Date(date);
  monday.setDate(date.getDate() + diffToMonday);

  const days: string[] = [];
  for (let i = 0; i < 7; i++) {
    const cur = new Date(monday);
    cur.setDate(monday.getDate() + i);
    const yr = cur.getFullYear();
    const mo = String(cur.getMonth() + 1).padStart(2, "0");
    const da = String(cur.getDate()).padStart(2, "0");
    days.push(`${yr}-${mo}-${da}`);
  }
  return days;
}

function getMonthDays(referenceDate: string): string[] {
  const [y, m] = referenceDate.split("-").map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  const days: string[] = [];
  for (let d = 1; d <= lastDay; d++) {
    const mo = String(m).padStart(2, "0");
    const da = String(d).padStart(2, "0");
    days.push(`${y}-${mo}-${da}`);
  }
  return days;
}

export async function GET(req: NextRequest) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;

    if (!userId) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    await connectDB();

    const { searchParams } = new URL(req.url);
    const dateOnly = searchParams.get("date") || new Date().toISOString().split("T")[0];
    const timezone = searchParams.get("timezone") || "UTC";
    const view = searchParams.get("view") || "day";

    const engine = TemporalTimelineEngine.getInstance();
    const { Task } = await import("@/server/db/models/Task");

    const { TemporalSeriesTemplate } = await import("@/server/db/models/TemporalSeriesTemplate");

    // ─── WEEK, AGENDA, OR MONTH VIEW ───
    if (view === "week" || view === "agenda" || view === "month") {
      const targetDays = view === "month" ? getMonthDays(dateOnly) : getWeekDays(dateOnly);
      const startDate = targetDays[0];
      const endDate = targetDays[targetDays.length - 1];

      const rangeStartMs = new Date(`${startDate}T00:00:00Z`).getTime() - 6 * 3600 * 1000;
      const rangeEndMs = new Date(`${endDate}T23:59:59Z`).getTime() + 6 * 3600 * 1000;

      const [allOccurrencesRaw, allChronicles, allTasks, activeSeries] = await Promise.all([
        TemporalOccurrence.find({
          userId,
          dateOnly: { $in: targetDays },
        }).lean(),
        ExecutionChronicle.find({
          userId,
          startedAtMs: { $gte: rangeStartMs, $lte: rangeEndMs },
        }).lean(),
        Task.find({
          userId,
          dueDate: { $in: targetDays },
          status: { $nin: ["skipped", "deleted", "archived"] },
          deletedAt: null,
        }).lean(),
        TemporalSeriesTemplate.find({
          userId,
          status: "ACTIVE",
        }).lean(),
      ]);

      const suppressedSeriesDayKeys = new Set<string>();
      const suppressedTitleDayKeys = new Set<string>();
      for (const o of allOccurrencesRaw as any[]) {
        if (o.status === "CANCELLED" || o.status === "SKIPPED") {
          if (o.seriesId) {
            suppressedSeriesDayKeys.add(`${o.seriesId}|${o.dateOnly}`);
          }
          if (o.title) {
            suppressedTitleDayKeys.add(`${String(o.title).toLowerCase()}|${o.dateOnly}`);
          }
        }
      }
      const allOccurrences = (allOccurrencesRaw as any[]).filter(
        (o) => o.status !== "CANCELLED" && o.status !== "SKIPPED"
      );

      const unscheduledTasks: Array<{
        id: string;
        title: string;
        priority: string;
        status: string;
        dueDate: string;
        dueTime?: string | null;
        estimatedMinutes?: number;
        isRecurring?: boolean;
      }> = [];

      const taskById = new Map<string, any>();
      for (const t of allTasks as any[]) {
        taskById.set(String(t._id), t);
      }

      const daysProjections = targetDays.map((day) => {
        const dayOccurrences = allOccurrences
          .filter((o: any) => o.dateOnly === day)
          .map((o: any) => {
            if (o.linkedEntity?.entityType === "task" && o.linkedEntity?.entityId) {
              const linkedTask = taskById.get(String(o.linkedEntity.entityId));
              if (linkedTask) {
                return {
                  ...o,
                  status: linkedTask.status === "completed" ? "COMPLETED" : o.status,
                  metadata: {
                    ...(o.metadata || {}),
                    priority: linkedTask.priority || "medium",
                    isRecurring: Boolean(linkedTask.recurring || linkedTask.recurringParentId),
                  },
                };
              }
            }
            return o;
          });
        const dayChronicles = allChronicles.filter(
          (c: any) => getDateOnlyInTz(c.startedAtMs, timezone) === day
        );
        const dayTasks = allTasks.filter((t: any) => t.dueDate === day);

        const effectiveOccurrences: any[] = [...dayOccurrences];

        // Dynamically project active recurring series templates if not already instantiated
        for (const series of activeSeries) {
          const [y, m, d] = day.split("-").map(Number);
          const dayOfWeek = new Date(y, m - 1, d).getDay();
          const rec = series.recurrence;
          const matchesRecurrence =
            rec &&
            (!rec.effectiveStartDate || day >= rec.effectiveStartDate) &&
            (!rec.effectiveEndDate || day <= rec.effectiveEndDate) &&
            (rec.frequency === "DAILY" || (Array.isArray(rec.daysOfWeek) && rec.daysOfWeek.includes(dayOfWeek)));

          if (matchesRecurrence) {
            const isSuppressed =
              suppressedSeriesDayKeys.has(`${series.seriesId}|${day}`) ||
              (series.title && suppressedTitleDayKeys.has(`${String(series.title).toLowerCase()}|${day}`));
            if (isSuppressed) continue;
            const alreadyExists = effectiveOccurrences.some(
              (o: any) =>
                o.seriesId === series.seriesId ||
                o.title?.toLowerCase() === series.title?.toLowerCase()
            );
            if (!alreadyExists) {
              const [sh, sm] = (series.baseStartTime || "09:00").split(":").map(Number);
              const startMinute = (sh || 0) * 60 + (sm || 0);
              const durationMinutes = series.baseDurationMinutes || 60;
              const endMinute = Math.min(1439, startMinute + durationMinutes);
              const eh = Math.floor(endMinute / 60);
              const em = endMinute % 60;

              const startIsoUtc = parseLocalToUTC(
                day,
                `${String(sh).padStart(2, "0")}:${String(sm).padStart(2, "0")}`,
                timezone
              ).toISOString();
              const endIsoUtc = new Date(new Date(startIsoUtc).getTime() + durationMinutes * 60_000).toISOString();

              effectiveOccurrences.push({
                occurrenceId: `proj_${series.seriesId}_${day}`,
                userId,
                seriesId: series.seriesId,
                title: series.title,
                kind: series.kind || "ROUTINE_BLOCK",
                dateOnly: day,
                plannedInterval: {
                  dateOnly: day,
                  startMinute,
                  endMinute,
                  durationMinutes,
                  startIsoUtc,
                  endIsoUtc,
                  timezone,
                  isMidnightCrossing: false,
                },
                locationContext: series.locationContext || { category: "HOME", requiresPhysicalTransit: false },
                rigidity: "ELASTIC",
                status: "SCHEDULED",
                linkedEntity: series.linkedEntity || { entityType: "none" },
                version: 1,
                overrideType: "NONE",
              });
            }
          }
        }

        for (const t of dayTasks) {
          const isAlreadyRepresented = dayOccurrences.some(
            (o: any) =>
              o.linkedEntity?.entityId === String(t._id) ||
              o.title?.toLowerCase() === t.title?.toLowerCase()
          );

          if (!isAlreadyRepresented) {
            const estMinutes = Math.max(15, Number(t.metadata?.estimatedDuration) || 45);
            const isRecurring = Boolean(t.recurring || t.recurringParentId);
            if (t.dueTime && typeof t.dueTime === "string" && t.dueTime.includes(":")) {
              const [h, m] = t.dueTime.split(":").map(Number);
              const startMinute = (h || 0) * 60 + (m || 0);
              const endMinute = Math.min(1439, startMinute + estMinutes);
              const startIsoUtc = parseLocalToUTC(
                day,
                `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`,
                timezone
              ).toISOString();
              const endIsoUtc = new Date(new Date(startIsoUtc).getTime() + estMinutes * 60_000).toISOString();
              effectiveOccurrences.push({
                occurrenceId: `task_${t._id}`,
                userId,
                title: t.title,
                kind: "WORK_SESSION",
                dateOnly: day,
                plannedInterval: {
                  dateOnly: day,
                  startMinute,
                  endMinute,
                  durationMinutes: estMinutes,
                  startIsoUtc,
                  endIsoUtc,
                  timezone,
                  isMidnightCrossing: false,
                },
                locationContext: { category: "HOME", requiresPhysicalTransit: false },
                rigidity: "ELASTIC",
                status: t.status === "completed" ? "COMPLETED" : "SCHEDULED",
                linkedEntity: { entityType: "task", entityId: String(t._id), taskTitle: t.title },
                metadata: {
                  priority: t.priority || "medium",
                  isRecurring,
                  goalId: t.goalId ? String(t.goalId) : undefined,
                  milestoneId: t.milestoneId || undefined,
                  goalTitle: t.metadata?.goalTitle || undefined,
                  milestoneTitle: t.metadata?.milestoneTitle || undefined,
                },
                version: 1,
                overrideType: "NONE",
              });
            } else {
              unscheduledTasks.push({
                id: String(t._id),
                title: t.title,
                priority: t.priority || "medium",
                status: t.status,
                dueDate: t.dueDate,
                dueTime: t.dueTime || null,
                estimatedMinutes: estMinutes,
                isRecurring,
              });
            }
          }
        }

        const seenKeys = new Set<string>();
        const dedupedOccurrences = effectiveOccurrences.filter((occ: any) => {
          if (occ.status === "CANCELLED") return false;
          const key = `${(occ.title || "").trim().toLowerCase()}_${occ.dateOnly}_${occ.plannedInterval?.startMinute}`;
          if (seenKeys.has(key)) return false;
          seenKeys.add(key);
          return true;
        });

        return engine.projectDayTimeline(
          userId,
          day,
          dedupedOccurrences as any,
          dayChronicles as any,
          timezone
        );
      });

      return apiSuccess({
        view,
        startDate,
        endDate,
        days: daysProjections,
        unscheduledTasks,
      });
    }

    // ─── SINGLE DAY VIEW ───
    const occurrencesRaw = await TemporalOccurrence.find({
      userId,
      dateOnly,
    }).lean();

    const suppressedSingleDaySeries = new Set<string>();
    const suppressedSingleDayTitles = new Set<string>();
    for (const o of occurrencesRaw as any[]) {
      if (o.status === "CANCELLED" || o.status === "SKIPPED") {
        if (o.seriesId) suppressedSingleDaySeries.add(o.seriesId);
        if (o.title) suppressedSingleDayTitles.add(String(o.title).toLowerCase());
      }
    }
    const occurrences = (occurrencesRaw as any[]).filter(
      (o) => o.status !== "CANCELLED" && o.status !== "SKIPPED"
    );

    const dayStartMs = new Date(`${dateOnly}T00:00:00Z`).getTime() - 14 * 3600 * 1000;
    const dayEndMs = new Date(`${dateOnly}T23:59:59Z`).getTime() + 14 * 3600 * 1000;

    const [chroniclesRaw, tasks, activeDaySeries] = await Promise.all([
      ExecutionChronicle.find({
        userId,
        startedAtMs: { $gte: dayStartMs, $lte: dayEndMs },
      }).lean(),
      Task.find({
        userId,
        dueDate: dateOnly,
        status: { $nin: ["skipped", "deleted", "archived"] },
        deletedAt: null,
      }).lean(),
      TemporalSeriesTemplate.find({
        userId,
        status: "ACTIVE",
      }).lean(),
    ]);
    // Strictly anchor each chronicle to its local start date so midnight-crossing sessions never leak onto the next day
    const chronicles = (chroniclesRaw as any[]).filter(
      (c) => getDateOnlyInTz(c.startedAtMs, timezone) === dateOnly
    );

    const unscheduledTasks: Array<{
      id: string;
      title: string;
      priority: string;
      status: string;
      dueDate: string;
      dueTime?: string | null;
      estimatedMinutes?: number;
      isRecurring?: boolean;
    }> = [];

    const dayTaskById = new Map<string, any>();
    for (const t of tasks as any[]) {
      dayTaskById.set(String(t._id), t);
    }

    const enrichedOccurrences = occurrences.map((o: any) => {
      if (o.linkedEntity?.entityType === "task" && o.linkedEntity?.entityId) {
        const linkedTask = dayTaskById.get(String(o.linkedEntity.entityId));
        if (linkedTask) {
          return {
            ...o,
            status: linkedTask.status === "completed" ? "COMPLETED" : o.status,
            metadata: {
              ...(o.metadata || {}),
              priority: linkedTask.priority || "medium",
              isRecurring: Boolean(linkedTask.recurring || linkedTask.recurringParentId),
            },
          };
        }
      }
      return o;
    });

    const effectiveOccurrences: any[] = [...enrichedOccurrences];

    // Project recurring series for this single day
    for (const series of activeDaySeries) {
      const [y, m, d] = dateOnly.split("-").map(Number);
      const dayOfWeek = new Date(y, m - 1, d).getDay();
      const rec = series.recurrence;
      const matchesRecurrence =
        rec &&
        (!rec.effectiveStartDate || dateOnly >= rec.effectiveStartDate) &&
        (!rec.effectiveEndDate || dateOnly <= rec.effectiveEndDate) &&
        (rec.frequency === "DAILY" || (Array.isArray(rec.daysOfWeek) && rec.daysOfWeek.includes(dayOfWeek)));

      if (matchesRecurrence) {
        const isSuppressed =
          suppressedSingleDaySeries.has(series.seriesId) ||
          (series.title && suppressedSingleDayTitles.has(String(series.title).toLowerCase()));
        if (isSuppressed) continue;
        const alreadyExists = effectiveOccurrences.some(
          (o: any) =>
            o.seriesId === series.seriesId ||
            o.title?.toLowerCase() === series.title?.toLowerCase()
        );
        if (!alreadyExists) {
          const [sh, sm] = (series.baseStartTime || "09:00").split(":").map(Number);
          const startMinute = (sh || 0) * 60 + (sm || 0);
          const durationMinutes = series.baseDurationMinutes || 60;
          const endMinute = Math.min(1439, startMinute + durationMinutes);
          const eh = Math.floor(endMinute / 60);
          const em = endMinute % 60;

          const startIsoUtc = parseLocalToUTC(
            dateOnly,
            `${String(sh).padStart(2, "0")}:${String(sm).padStart(2, "0")}`,
            timezone
          ).toISOString();
          const endIsoUtc = new Date(new Date(startIsoUtc).getTime() + durationMinutes * 60_000).toISOString();

          effectiveOccurrences.push({
            occurrenceId: `proj_${series.seriesId}_${dateOnly}`,
            userId,
            seriesId: series.seriesId,
            title: series.title,
            kind: series.kind || "ROUTINE_BLOCK",
            dateOnly,
            plannedInterval: {
              dateOnly,
              startMinute,
              endMinute,
              durationMinutes,
              startIsoUtc,
              endIsoUtc,
              timezone,
              isMidnightCrossing: false,
            },
            locationContext: series.locationContext || { category: "HOME", requiresPhysicalTransit: false },
            rigidity: "ELASTIC",
            status: "SCHEDULED",
            linkedEntity: series.linkedEntity || { entityType: "none" },
            version: 1,
            overrideType: "NONE",
          });
        }
      }
    }



    for (const t of tasks) {
      const isAlreadyRepresented = occurrences.some(
        (o: any) =>
          o.linkedEntity?.entityId === String(t._id) ||
          o.title?.toLowerCase() === t.title?.toLowerCase()
      );

      if (!isAlreadyRepresented) {
        const estMinutes = Math.max(15, Number(t.metadata?.estimatedDuration) || 45);
        const isRecurring = Boolean(t.recurring || t.recurringParentId);
        if (t.dueTime && typeof t.dueTime === "string" && t.dueTime.includes(":")) {
          const [h, m] = t.dueTime.split(":").map(Number);
          const startMinute = (h || 0) * 60 + (m || 0);
          const endMinute = Math.min(1439, startMinute + estMinutes);
          const startIsoUtc = parseLocalToUTC(
            dateOnly,
            `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`,
            timezone
          ).toISOString();
          const endIsoUtc = new Date(new Date(startIsoUtc).getTime() + estMinutes * 60_000).toISOString();
          effectiveOccurrences.push({
            occurrenceId: `task_${t._id}`,
            userId,
            title: t.title,
            kind: "WORK_SESSION",
            dateOnly,
            plannedInterval: {
              dateOnly,
              startMinute,
              endMinute,
              durationMinutes: estMinutes,
              startIsoUtc,
              endIsoUtc,
              timezone,
              isMidnightCrossing: false,
            },
            locationContext: { category: "HOME", requiresPhysicalTransit: false },
            rigidity: "ELASTIC",
            status: t.status === "completed" ? "COMPLETED" : "SCHEDULED",
            linkedEntity: { entityType: "task", entityId: String(t._id), taskTitle: t.title },
            metadata: {
              priority: t.priority || "medium",
              isRecurring,
              goalId: t.goalId ? String(t.goalId) : undefined,
              milestoneId: t.milestoneId || undefined,
              goalTitle: t.metadata?.goalTitle || undefined,
              milestoneTitle: t.metadata?.milestoneTitle || undefined,
            },
            version: 1,
            overrideType: "NONE",
          });
        } else {
          unscheduledTasks.push({
            id: String(t._id),
            title: t.title,
            priority: t.priority || "medium",
            status: t.status,
            dueDate: t.dueDate,
            dueTime: t.dueTime || null,
            estimatedMinutes: estMinutes,
            isRecurring,
          });
        }
      }
    }

    const seenKeys = new Set<string>();
    const dedupedOccurrences = effectiveOccurrences.filter((occ: any) => {
      if (occ.status === "CANCELLED") return false;
      const key = `${(occ.title || "").trim().toLowerCase()}_${occ.dateOnly}_${occ.plannedInterval?.startMinute}`;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });

    const projection = engine.projectDayTimeline(
      userId,
      dateOnly,
      dedupedOccurrences as any,
      chronicles as any,
      timezone
    );

    return apiSuccess({
      ...projection,
      unscheduledTasks,
    });
  } catch (err: any) {
    console.error("GET /api/calendar/timeline Error:", err);
    return apiError(err.message || "Failed to project timeline", "INTERNAL_ERROR", 500);
  }
}
