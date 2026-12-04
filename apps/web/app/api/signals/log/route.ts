import crypto from "crypto";
import { connectDB } from "@/server/db/connect";
import { getAuthSession } from "@/lib/auth";
import { NextResponse } from "next/server";
import { upsertDailyLogWithOutbox } from "@/features/daily-log/services/dailyLogEngine";

/* ===================================================== */
/* Core Signal → Legacy Field Sync Map                   */
/* ===================================================== */

const CORE_SIGNAL_MAP: Record<string, { path: string }> = {
  mood: { path: "mental.mood" },
  energy: { path: "mental.energy" },
  stress: { path: "mental.stress" },
  anxiety: { path: "mental.anxiety" },
  focus: { path: "mental.focus" },

  sleepHours: { path: "sleep.hours" },
  sleepQuality: { path: "sleep.quality" },
  sleepTime: { path: "sleep.sleepTime" },
  wakeTime: { path: "sleep.wakeTime" },

  deepWorkHours: { path: "work.deepWorkHours" },

  coded: { path: "work.coded" },
  executioners: { path: "work.executioners" },
  studied: { path: "work.studied" },
  mainWork: { path: "work.mainWork" },

  reading: { path: "habits.reading" },
  meditationHabit: { path: "habits.meditation" },
  codingHabit: { path: "habits.coding" },
  content: { path: "habits.content" },
  learning: { path: "habits.learning" },
  noFap: { path: "habits.noFap" },

  junkFoodHad: { path: "habits.junkFood.had" },
  junkFoodTimes: { path: "habits.junkFood.times" },
  junkFoodWhat: { path: "habits.junkFood.what" },

  socialMediaOveruse: { path: "habits.socialMediaOveruse" },

  gym: { path: "physical.gym" },
  steps: { path: "physical.steps" },
  calories: { path: "physical.calories" },
  meals: { path: "physical.meals" },
  dietNote: { path: "physical.dietNote" },
  painNote: { path: "physical.painNote" },
};

const BOOLEAN_SIGNAL_KEYS = new Set([
  "coded",
  "executioners",
  "studied",
  "reading",
  "meditationHabit",
  "codingHabit",
  "content",
  "learning",
  "noFap",
  "junkFoodHad",
  "socialMediaOveruse",
  "gym",
]);

/* ===================================================== */
/* POST — Save Signal Value + Sync Legacy Fields         */
/* ===================================================== */

export async function POST(req: Request) {
  const session = await getAuthSession();

  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.id;

  const body: any = await req.json();
  const { date, key, value } = body;

  if (!date || !key) {
    return NextResponse.json(
      { error: "date and key are required" },
      { status: 400 }
    );
  }

  await connectDB();

  /* ===================================================== */
  /* Build Atomic Update Payload                           */
  /* ===================================================== */

  const setPayload: Record<string, any> = {
    [`signals.${key}`]: value,
  };

  /* ===================================================== */
  /* Sync Core Signal → Legacy DailyLog Fields             */
  /* ===================================================== */

  if (CORE_SIGNAL_MAP[key]) {
    const legacyPath = CORE_SIGNAL_MAP[key].path;

    if (BOOLEAN_SIGNAL_KEYS.has(key) && typeof value === "number" && (value === 0 || value === 1)) {
      setPayload[legacyPath] = value === 1;
    } else {
      setPayload[legacyPath] = value;
    }
  }

  /* ===================================================== */
  /* Save Document via Canonical Outboxed DailyLog Engine  */
  /* ===================================================== */

  const headerKey = req.headers.get("x-idempotency-key")?.trim();
  const payloadHash = crypto
    .createHash("sha256")
    .update(JSON.stringify({ userId: String(userId), date, key, value }))
    .digest("hex")
    .slice(0, 24);
  const clientMutationId =
    typeof body.clientMutationId === "string" && body.clientMutationId.trim()
      ? body.clientMutationId.trim()
      : headerKey || `mut_signal_${userId}_${date}_${key}_${payloadHash}`;

  const result = await upsertDailyLogWithOutbox({
    userId: String(userId),
    date,
    dotUpdates: setPayload,
    preserveSignals: true,
    options: {
      clientMutationId,
      expectedVersion: typeof body.expectedVersion === "number" ? body.expectedVersion : undefined,
      source: "web.signals.log",
    },
  });

  if (!result.success) {
    return NextResponse.json(
      { error: result.error || "Failed to log signal", code: result.code },
      { status: result.statusCode || 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    saved: { key, value },
    syncedLegacy: CORE_SIGNAL_MAP[key]?.path || null,
    deduplicated: result.deduplicated,
  });
}
