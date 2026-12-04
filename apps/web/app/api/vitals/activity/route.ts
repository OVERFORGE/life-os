import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { WorkoutSession } from "@/server/db/models/WorkoutSession";
import { UserProviderConnection } from "@/server/db/models/UserProviderConnection";
import { CredentialVault } from "@life-os/execution-kernel";

export const dynamic = "force-dynamic";

const MIN_WALK_MINUTES = 10;
const MIN_WALK_MS = MIN_WALK_MINUTES * 60_000;
const WALK_GAP_MERGE_MS = 90_000; // Merge consecutive walking segments across brief stops (< 90s)

export interface PhysicalActivityItem {
  id: string;
  source: "gym" | "google_fit" | "offline";
  kind: "gym" | "walk";
  title: string;
  startTimeIso: string;
  dateOnly: string;
  durationMinutes: number;
  exercisesCount?: number;
  calories?: number;
  steps?: number;
  pendingSync?: boolean;
}

function readPrefs(conn: any): Record<string, string> {
  if (!conn?.preferences) return {};
  if (conn.preferences instanceof Map) {
    return Object.fromEntries(conn.preferences.entries());
  }
  return typeof conn.preferences === "object" ? { ...conn.preferences } : {};
}

function decryptSafe(val?: string): string | null {
  if (!val) return null;
  try {
    return CredentialVault.decrypt(val);
  } catch {
    return val;
  }
}

async function refreshGoogleFitToken(conn: any): Promise<string | null> {
  const prefs = readPrefs(conn);
  const refreshToken = decryptSafe(prefs.refreshToken);
  const clientId = process.env.GOOGLE_CLIENT_ID || prefs.clientId;
  const clientSecret =
    process.env.GOOGLE_CLIENT_SECRET || decryptSafe(prefs.clientSecret);

  if (!refreshToken || !clientId || !clientSecret) return null;

  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }).toString(),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const newAccessToken = data.access_token as string | undefined;
    if (!newAccessToken) return null;

    const expiresAt = data.expires_in
      ? new Date(Date.now() + Number(data.expires_in) * 1000)
      : undefined;

    await UserProviderConnection.updateOne(
      { _id: conn._id },
      {
        $set: {
          encryptedTokenPayload: CredentialVault.encrypt(newAccessToken),
          ...(expiresAt ? { expiresAt } : {}),
          "preferences.token": newAccessToken,
          lastSuccessfulSync: new Date(),
          consecutiveFailures: 0,
        },
      }
    );

    return newAccessToken;
  } catch {
    return null;
  }
}

async function getValidGoogleFitToken(conn: any): Promise<string | null> {
  if (!conn) return null;
  const prefs = readPrefs(conn);
  const current = decryptSafe(conn.encryptedTokenPayload) || prefs.token || null;
  const expiresAtMs = conn.expiresAt ? new Date(conn.expiresAt).getTime() : 0;

  if (!current || (expiresAtMs > 0 && expiresAtMs - Date.now() < 60_000)) {
    const refreshed = await refreshGoogleFitToken(conn);
    return refreshed || current;
  }
  return current;
}

function overlapRatio(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  const overlap = Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
  const minDur = Math.max(1, Math.min(aEnd - aStart, bEnd - bStart));
  return overlap / minDur;
}

async function fetchGoogleFitWalks(
  conn: any,
  startMs: number,
  endMs: number
): Promise<PhysicalActivityItem[]> {
  let token = await getValidGoogleFitToken(conn);
  if (!token) return [];

  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(endMs).toISOString();

  const doSessionsFetch = (t: string) =>
    fetch(
      `https://www.googleapis.com/fitness/v1/users/me/sessions?startTime=${encodeURIComponent(
        startIso
      )}&endTime=${encodeURIComponent(endIso)}`,
      {
        headers: { Authorization: `Bearer ${t}` },
        signal: AbortSignal.timeout(6000),
      }
    );

  const doAggregateFetch = (t: string) =>
    fetch("https://www.googleapis.com/fitness/v1/users/me/dataset:aggregate", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${t}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        aggregateBy: [
          { dataTypeName: "com.google.activity.segment" },
          { dataTypeName: "com.google.step_count.delta" },
        ],
        startTimeMillis: startMs,
        endTimeMillis: endMs,
      }),
      signal: AbortSignal.timeout(6000),
    });

  let [sessRes, aggRes] = await Promise.all([
    doSessionsFetch(token).catch(() => null),
    doAggregateFetch(token).catch(() => null),
  ]);

  if ((sessRes?.status === 401 || aggRes?.status === 401)) {
    const refreshed = await refreshGoogleFitToken(conn);
    if (refreshed) {
      token = refreshed;
      [sessRes, aggRes] = await Promise.all([
        doSessionsFetch(token).catch(() => null),
        doAggregateFetch(token).catch(() => null),
      ]);
    }
  }

  const walkWindows: Array<{
    id: string;
    title: string;
    startMs: number;
    endMs: number;
    steps?: number;
  }> = [];

  // 1. Explicit walking sessions from Google Fit
  if (sessRes && sessRes.ok) {
    try {
      const sJson = await sessRes.json();
      const list = Array.isArray(sJson?.session) ? sJson.session : [];
      for (const s of list) {
        const actType = Number(s.activityType);
        const nameLower = String(s.name || "").toLowerCase();
        const isWalk =
          actType === 7 ||
          actType === 93 ||
          actType === 94 ||
          nameLower.includes("walk");
        if (!isWalk) continue;

        const sStart = Number(s.startTimeMillis);
        const sEnd = Number(s.endTimeMillis);
        if (!Number.isFinite(sStart) || !Number.isFinite(sEnd)) continue;
        if (sEnd - sStart < MIN_WALK_MS) continue;

        walkWindows.push({
          id: `gfit_sess_${s.id || sStart}`,
          title: s.name && String(s.name).trim() ? String(s.name).trim() : "Walk",
          startMs: sStart,
          endMs: sEnd,
        });
      }
    } catch {
      // Ignore malformed sessions payload
    }
  }

  // 2. Continuous walking bouts from activity segments (>= 10 min) + step count overlap
  if (aggRes && aggRes.ok) {
    try {
      const aJson = await aggRes.json();
      const buckets = Array.isArray(aJson?.bucket) ? aJson.bucket : [];
      const rawWalkSegments: Array<{ startMs: number; endMs: number }> = [];
      const stepDeltas: Array<{ startMs: number; endMs: number; steps: number }> = [];

      for (const bucket of buckets) {
        const datasets = Array.isArray(bucket?.dataset) ? bucket.dataset : [];
        for (const ds of datasets) {
          const sourceId = String(ds?.dataSourceId || "");
          const points = Array.isArray(ds?.point) ? ds.point : [];
          for (const pt of points) {
            const pStart = Math.floor(Number(pt.startTimeNanos) / 1_000_000);
            const pEnd = Math.floor(Number(pt.endTimeNanos) / 1_000_000);
            if (!Number.isFinite(pStart) || !Number.isFinite(pEnd) || pEnd <= pStart) {
              continue;
            }
            const val = Array.isArray(pt.value) ? pt.value[0] : undefined;
            if (!val) continue;

            if (sourceId.includes("activity.segment")) {
              // Google Fit activityType 7 = Walking
              if (Number(val.intVal) === 7) {
                rawWalkSegments.push({ startMs: pStart, endMs: pEnd });
              }
            } else if (sourceId.includes("step_count")) {
              const steps = Number(val.intVal ?? 0);
              if (steps > 0) {
                stepDeltas.push({ startMs: pStart, endMs: pEnd, steps });
              }
            }
          }
        }
      }

      rawWalkSegments.sort((a, b) => a.startMs - b.startMs);
      const mergedBouts: Array<{ startMs: number; endMs: number }> = [];
      for (const seg of rawWalkSegments) {
        const last = mergedBouts[mergedBouts.length - 1];
        if (last && seg.startMs - last.endMs <= WALK_GAP_MERGE_MS) {
          last.endMs = Math.max(last.endMs, seg.endMs);
        } else {
          mergedBouts.push({ ...seg });
        }
      }

      for (const bout of mergedBouts) {
        if (bout.endMs - bout.startMs < MIN_WALK_MS) continue;

        // Estimate steps during this walk bout
        let boutSteps = 0;
        for (const sd of stepDeltas) {
          const inter = Math.max(
            0,
            Math.min(bout.endMs, sd.endMs) - Math.max(bout.startMs, sd.startMs)
          );
          if (inter > 0) {
            const sdDur = Math.max(1, sd.endMs - sd.startMs);
            boutSteps += Math.round(sd.steps * (inter / sdDur));
          }
        }

        const existingOverlap = walkWindows.find(
          (w) => overlapRatio(w.startMs, w.endMs, bout.startMs, bout.endMs) > 0.5
        );
        if (existingOverlap) {
          if (!existingOverlap.steps && boutSteps > 0) {
            existingOverlap.steps = boutSteps;
          }
          continue;
        }

        walkWindows.push({
          id: `gfit_bout_${bout.startMs}`,
          title: "Walk",
          startMs: bout.startMs,
          endMs: bout.endMs,
          ...(boutSteps > 0 ? { steps: boutSteps } : {}),
        });
      }
    } catch {
      // Ignore malformed aggregate payload
    }
  }

  return walkWindows.map((w) => {
    const iso = new Date(w.startMs).toISOString();
    return {
      id: w.id,
      source: "google_fit",
      kind: "walk",
      title: w.title,
      startTimeIso: iso,
      dateOnly: iso.slice(0, 10),
      durationMinutes: Math.max(MIN_WALK_MINUTES, Math.round((w.endMs - w.startMs) / 60_000)),
      ...(w.steps ? { steps: w.steps } : {}),
    };
  });
}

export async function GET(req: Request) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const daysRaw = Number(searchParams.get("days") || 7);
    const days = Number.isFinite(daysRaw)
      ? Math.max(1, Math.min(30, Math.round(daysRaw)))
      : 7;

    const endMs = Date.now();
    const startMs = endMs - days * 86_400_000;
    const sinceDate = new Date(startMs);

    await connectDB();

    const [gymDocs, fitConn] = await Promise.all([
      WorkoutSession.find({
        userId,
        status: { $ne: "archived" },
        date: { $gte: sinceDate },
      })
        .sort({ date: -1 })
        .lean(),
      UserProviderConnection.findOne({
        userId,
        providerId: "google_fit",
        status: "ACTIVE",
      }).lean(),
    ]);

    const gymActivities: PhysicalActivityItem[] = (gymDocs as any[]).map((s) => {
      const startIso = new Date(s.date || s.createdAt || Date.now()).toISOString();
      return {
        id: String(s._id),
        source: "gym",
        kind: "gym",
        title: s.splitDayName || s.workoutType || "Gym Session",
        startTimeIso: startIso,
        dateOnly: s.dateOnly || startIso.slice(0, 10),
        durationMinutes: Math.max(1, Math.round((s.durationSeconds || 0) / 60)),
        exercisesCount: Array.isArray(s.exercises) ? s.exercises.length : 0,
        ...(typeof s.calories === "number" ? { calories: s.calories } : {}),
      };
    });

    const walkActivities = fitConn
      ? await fetchGoogleFitWalks(fitConn, startMs, endMs).catch(() => [])
      : [];

    const activities = [...gymActivities, ...walkActivities].sort(
      (a, b) => new Date(b.startTimeIso).getTime() - new Date(a.startTimeIso).getTime()
    );

    const totalMinutes = activities.reduce((acc, a) => acc + a.durationMinutes, 0);

    return NextResponse.json({
      ok: true,
      googleFitConnected: Boolean(fitConn),
      minWalkMinutes: MIN_WALK_MINUTES,
      activities,
      summary: {
        totalCount: activities.length,
        gymCount: gymActivities.length,
        walkCount: walkActivities.length,
        totalMinutes,
      },
    });
  } catch (error: any) {
    console.error("[/api/vitals/activity] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to load activity" },
      { status: 500 }
    );
  }
}
