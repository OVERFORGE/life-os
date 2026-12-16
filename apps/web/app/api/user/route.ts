import { NextResponse } from "next/server";
import { connectDB } from "@/server/db/connect";
import { User } from "@/server/db/models/User";
import { getAuthSession } from "@/lib/auth";
import { upsertWeightLogWithOutbox } from "@/features/health/services/weightLogEngine";
import { updateUserProfileWithOutbox } from "@/features/user/services/userProfileEngine";
import bcrypt from "bcryptjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isValidHHMM(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== 5 || value[2] !== ":") {
    return false;
  }
  const h = Number(value.slice(0, 2));
  const m = Number(value.slice(3, 5));
  return Number.isInteger(h) && Number.isInteger(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

function addMinutesToHHMM(hhmm: string, deltaMinutes: number): string {
  const h = Number(hhmm.slice(0, 2));
  const m = Number(hhmm.slice(3, 5));
  const total = (((h * 60 + m + deltaMinutes) % 1440) + 1440) % 1440;
  const nh = String(Math.floor(total / 60)).padStart(2, "0");
  const nm = String(total % 60).padStart(2, "0");
  return `${nh}:${nm}`;
}

export async function GET() {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    await connectDB();
    const user = await User.findById(userId).select("+password");

    if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });

    const rawPrefs = (user as any).preferences?.toObject
      ? (user as any).preferences.toObject()
      : ((user as any).preferences || {});

    return NextResponse.json({
      name: user.name,
      email: user.email,
      avatar: user.avatar,
      gender: user.gender,
      age: user.age,
      weight: user.weight ?? null,
      height: user.height ?? null,
      heightUnit: user.heightUnit ?? null,
      hasPassword: !!user.password,
      targetCalories: (user as any).targetCalories ?? null,
      maintenanceCalories: (user as any).maintenanceCalories ?? null,
      dietMode: (user as any).dietMode ?? null,
      dietModeCalorieOffset: (user as any).dietModeCalorieOffset ?? null,
      preferences: {
        ...rawPrefs,
        windingDownTime: rawPrefs.windDownTime ?? null,
        checkinCadenceHours: rawPrefs.checkinIntervalHours ?? null,
        wakeWordEnabled: rawPrefs.wakeWordEnabled ?? true,
        hudEnabled: rawPrefs.hudEnabled ?? true,
      },
      settings: (user as any).settings || {},
    });
  } catch (error: any) {
    console.error("User fetch error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json();
    await connectDB();

    // We explicitly exclude email modification here natively for safety without complex verification flows
    const updatePayload: any = {};
    if (body.name !== undefined) updatePayload.name = body.name;
    if (body.avatar !== undefined) updatePayload.avatar = body.avatar;
    if (body.gender !== undefined) updatePayload.gender = body.gender;
    if (body.age !== undefined && body.age !== "" && body.age !== null) {
      const numericAge = Number(body.age);
      if (Number.isFinite(numericAge) && numericAge > 0) updatePayload.age = numericAge;
    }
    if (body.weight !== undefined && body.weight !== "" && body.weight !== null) {
      const numericWeight = Number(body.weight);
      if (Number.isFinite(numericWeight) && numericWeight > 0) {
        updatePayload.weight = numericWeight;
        const dateStr = new Date().toISOString().split("T")[0];
        const weightRes = await upsertWeightLogWithOutbox(userId, dateStr, numericWeight, {
          clientMutationId: typeof body.clientMutationId === "string" ? `${body.clientMutationId}:weight` : undefined,
          source: "web.user.patch",
        });
        if (!weightRes.success) {
          return NextResponse.json({ error: weightRes.error || "Failed to update weight log" }, { status: weightRes.statusCode || 500 });
        }
      }
    }
    if (body.height !== undefined && body.height !== "" && body.height !== null) {
      const numericHeight = Number(body.height);
      if (Number.isFinite(numericHeight) && numericHeight > 0) updatePayload.height = numericHeight;
    }
    if (body.heightUnit !== undefined) updatePayload.heightUnit = body.heightUnit;
    if (body.targetCalories !== undefined && body.targetCalories !== "" && body.targetCalories !== null) {
      const numericTarget = Number(body.targetCalories);
      if (Number.isFinite(numericTarget) && numericTarget > 0) updatePayload.targetCalories = numericTarget;
    }
    if (body.maintenanceCalories !== undefined && body.maintenanceCalories !== "" && body.maintenanceCalories !== null) {
      const numericMaint = Number(body.maintenanceCalories);
      if (Number.isFinite(numericMaint) && numericMaint > 0) updatePayload.maintenanceCalories = numericMaint;
    }
    if (body.dietMode !== undefined) updatePayload.dietMode = body.dietMode;
    if (body.dietModeCalorieOffset !== undefined) updatePayload.dietModeCalorieOffset = Number(body.dietModeCalorieOffset);
    // Preferences
    if (body.preferences !== undefined) {
      const p = body.preferences;
      if (p.weightReminderEnabled !== undefined) updatePayload['preferences.weightReminderEnabled'] = Boolean(p.weightReminderEnabled);
      if (p.weightReminderDay !== undefined) updatePayload['preferences.weightReminderDay'] = Number(p.weightReminderDay);
      if (p.weightReminderHour !== undefined) updatePayload['preferences.weightReminderHour'] = Number(p.weightReminderHour);
      if (p.dayRolloverHour !== undefined) updatePayload['preferences.dayRolloverHour'] = Number(p.dayRolloverHour);
      if (p.ambientFocusEnabled !== undefined) updatePayload['preferences.ambientFocusEnabled'] = Boolean(p.ambientFocusEnabled);
      if (typeof p.usualSleepTime === "string" && /^\d{2}:\d{2}$/.test(p.usualSleepTime)) {
        updatePayload['preferences.usualSleepTime'] = p.usualSleepTime;
      }
      if (typeof p.usualWakeTime === "string" && /^\d{2}:\d{2}$/.test(p.usualWakeTime)) {
        updatePayload['preferences.usualWakeTime'] = p.usualWakeTime;
      }
      const windDownInput = p.windDownTime !== undefined ? p.windDownTime : p.windingDownTime;
      if (windDownInput === null || windDownInput === "") {
        updatePayload['preferences.windDownTime'] = null;
      } else if (isValidHHMM(windDownInput)) {
        updatePayload['preferences.windDownTime'] = windDownInput;
        if (p.usualSleepTime === undefined) {
          updatePayload['preferences.usualSleepTime'] = addMinutesToHHMM(windDownInput, 30);
        }
      }
      if (p.energyCheckinCount !== undefined) {
        const count = Math.max(1, Math.min(8, Math.round(Number(p.energyCheckinCount))));
        if (Number.isFinite(count)) updatePayload['preferences.energyCheckinCount'] = count;
      }
      const cadenceInput = p.checkinIntervalHours !== undefined ? p.checkinIntervalHours : p.checkinCadenceHours;
      if (cadenceInput === null) {
        updatePayload['preferences.checkinIntervalHours'] = null;
      } else if (cadenceInput !== undefined) {
        const hrs = Math.round(Number(cadenceInput));
        if (Number.isInteger(hrs) && hrs >= 1 && hrs <= 4) {
          updatePayload['preferences.checkinIntervalHours'] = hrs;
        }
      }
      if (typeof p.phoneticName === "string") {
        updatePayload['preferences.phoneticName'] = p.phoneticName.trim().slice(0, 120);
      }
      if (typeof p.pronunciationPreference === "string") {
        if (["auto", "custom", "voice_sample"].includes(p.pronunciationPreference)) {
          updatePayload['preferences.pronunciationPreference.mode'] = p.pronunciationPreference;
          if (typeof p.phoneticName === "string") {
            updatePayload['preferences.pronunciationPreference.phoneticSpelling'] = p.phoneticName.trim().slice(0, 120);
          }
        }
      } else if (p.pronunciationPreference && typeof p.pronunciationPreference === "object") {
        if (["auto", "custom", "voice_sample"].includes(p.pronunciationPreference.mode)) {
          updatePayload['preferences.pronunciationPreference.mode'] = p.pronunciationPreference.mode;
        }
        if (typeof p.pronunciationPreference.phoneticSpelling === "string") {
          updatePayload['preferences.pronunciationPreference.phoneticSpelling'] = p.pronunciationPreference.phoneticSpelling.trim().slice(0, 120);
        }
      }
      if (Array.isArray(p.mobileShortcuts)) {
        const sanitizedShortcuts = Array.from(
          new Set(
            p.mobileShortcuts
              .filter((s: unknown): s is string => typeof s === "string" && s.trim().length > 0)
              .map((s: string) => s.trim().slice(0, 64))
          )
        ).slice(0, 12);
        updatePayload['preferences.mobileShortcuts'] = sanitizedShortcuts;
      }
      if (p.ambientSpontaneousVoice !== undefined) {
        updatePayload['preferences.ambientSpontaneousVoice'] = Boolean(p.ambientSpontaneousVoice);
      }
      if (p.wakeWordEnabled !== undefined) {
        updatePayload['preferences.wakeWordEnabled'] = Boolean(p.wakeWordEnabled);
      }
      if (p.hudEnabled !== undefined) {
        updatePayload['preferences.hudEnabled'] = Boolean(p.hudEnabled);
      }
      if (
        typeof p.localVoice === "string" &&
        ["bm_george", "bm_daniel", "bm_lewis", "af_heart", "af_bella"].includes(p.localVoice)
      ) {
        updatePayload['preferences.localVoice'] = p.localVoice;
      }
      if (p.preferLocalVoice !== undefined) {
        updatePayload['preferences.preferLocalVoice'] = Boolean(p.preferLocalVoice);
      }
      if (p.checkinMode === "auto_waking_window" || p.checkinMode === "manual") {
        updatePayload['preferences.checkinMode'] = p.checkinMode;
      }
      if (p.savedLocations !== undefined && Array.isArray(p.savedLocations)) {
        updatePayload['preferences.savedLocations'] = p.savedLocations.map((loc: any) => ({
          name: loc.name,
          lat: Number(loc.lat),
          lng: Number(loc.lng),
          radius: Number(loc.radius),
          voiceAssistantEnabled: Boolean(loc.voiceAssistantEnabled),
        }));
      }
    }
    
    // Settings
    if (body.settings !== undefined) {
      if (body.settings.timezone !== undefined) updatePayload['settings.timezone'] = body.settings.timezone;
    }

    if (body.wakeWordEnabled !== undefined && updatePayload['preferences.wakeWordEnabled'] === undefined) {
      updatePayload['preferences.wakeWordEnabled'] = Boolean(body.wakeWordEnabled);
    }
    if (body.hudEnabled !== undefined && updatePayload['preferences.hudEnabled'] === undefined) {
      updatePayload['preferences.hudEnabled'] = Boolean(body.hudEnabled);
    }
    
    let savedPreferences: any = undefined;

    if (Object.keys(updatePayload).length > 0) {
      const profileRes = await updateUserProfileWithOutbox(userId, updatePayload, {
        clientMutationId: typeof body.clientMutationId === "string" ? body.clientMutationId : undefined,
        source: "web.user.patch",
      });
      if (!profileRes.success) {
        return NextResponse.json(
          { error: profileRes.error || "User not found" },
          { status: profileRes.statusCode || 404 }
        );
      }
      const rawSavedPrefs = profileRes.user?.preferences?.toObject
        ? profileRes.user.preferences.toObject()
        : (profileRes.user?.preferences || {});
      savedPreferences = {
        ...rawSavedPrefs,
        windingDownTime: rawSavedPrefs.windDownTime ?? null,
        checkinCadenceHours: rawSavedPrefs.checkinIntervalHours ?? null,
        wakeWordEnabled: rawSavedPrefs.wakeWordEnabled ?? true,
        hudEnabled: rawSavedPrefs.hudEnabled ?? true,
      };

      if (
        updatePayload['preferences.usualSleepTime'] !== undefined ||
        updatePayload['preferences.windDownTime'] !== undefined ||
        updatePayload['preferences.energyCheckinCount'] !== undefined ||
        updatePayload['preferences.checkinIntervalHours'] !== undefined
      ) {
        try {
          const { DailyCheckinScheduleModel } = await import("@/server/db/models/DailyCheckinScheduleModel");
          const { dailyCheckinScheduler, getActiveDate } = await import("@life-os/execution-kernel");
          const updatedUser: any = await User.findById(userId).select("settings preferences").lean();
          const tz = updatedUser?.settings?.timezone || req.headers.get("x-timezone") || "UTC";
          const rollover = updatedUser?.preferences?.dayRolloverHour ?? 4;
          const todayDate = getActiveDate(tz, rollover, new Date());
          const scheduleDoc: any = await DailyCheckinScheduleModel.findOne({ userId, date: todayDate });
          if (scheduleDoc) {
            const existingDto = {
              userId: String(scheduleDoc.userId),
              date: scheduleDoc.date,
              wakeTimestampUtc: scheduleDoc.wakeTimestampUtc,
              targetSleepTimestampUtc: scheduleDoc.targetSleepTimestampUtc,
              wakingWindowMinutes: scheduleDoc.wakingWindowMinutes,
              intervalMinutes: scheduleDoc.intervalMinutes || 240,
              configuredCount: scheduleDoc.configuredCount,
              eodPromptAtUtc: scheduleDoc.eodPromptAtUtc,
              slots: (scheduleDoc.slots || []).map((s: any) => ({
                slotIndex: s.slotIndex,
                kind: s.kind,
                scheduledAtUtc: s.scheduledAtUtc,
                expireAtUtc: s.expireAtUtc,
                status: s.status,
                snoozeCount: s.snoozeCount ?? 0,
                suppressedByEventId: s.suppressedByEventId,
                completedAtUtc: s.completedAtUtc,
                energyValue: s.energyValue,
                sleepQualityValue: s.sleepQualityValue,
              })),
            };
            const res = dailyCheckinScheduler.rescheduleMidDay(
              existingDto,
              Date.now(),
              updatedUser?.preferences?.usualSleepTime || "23:30",
              updatedUser?.preferences?.energyCheckinCount ?? 4,
              tz,
              updatedUser?.preferences?.windDownTime ?? null,
              updatedUser?.preferences?.checkinIntervalHours ?? null
            );
            scheduleDoc.targetSleepTimestampUtc = res.targetSleepTimestampUtc;
            scheduleDoc.wakingWindowMinutes = res.wakingWindowMinutes;
            scheduleDoc.intervalMinutes = res.intervalMinutes;
            scheduleDoc.configuredCount = res.configuredCount;
            scheduleDoc.eodPromptAtUtc = res.eodPromptAtUtc;
            scheduleDoc.slots = res.slots;
            await scheduleDoc.save();
          }
        } catch {
          // Non-fatal mid-day reschedule
        }
      }
    }

    // Handle password updating separately (requires fetching with password)
    let passwordUpdated = false;
    if (body.password !== undefined) {
      if (typeof body.password !== "string" || body.password.length < 6) {
        return NextResponse.json(
          { error: "Password must be at least 6 characters." },
          { status: 400 }
        );
      }
      if (body.password.length > 128) {
        return NextResponse.json(
          { error: "Password must be 128 characters or fewer." },
          { status: 400 }
        );
      }
      if (body.confirmPassword !== undefined && body.confirmPassword !== body.password) {
        return NextResponse.json(
          { error: "New passwords do not match." },
          { status: 400 }
        );
      }

      const userWithPw = await User.findById(userId).select("+password");
      if (!userWithPw) return NextResponse.json({ error: "User not found" }, { status: 404 });
      if (userWithPw.password) {
        if (typeof body.oldPassword !== "string" || body.oldPassword.length === 0) {
          return NextResponse.json(
            { error: "Enter your current password first." },
            { status: 400 }
          );
        }
        const isMatch = await bcrypt.compare(body.oldPassword, userWithPw.password);
        if (!isMatch) {
          return NextResponse.json(
            { error: "Current password is incorrect." },
            { status: 401 }
          );
        }
      }
      userWithPw.password = body.password;
      await userWithPw.save();
      passwordUpdated = true;

      // Revoke all other active sessions upon password change (MOB-SEC-006)
      try {
        const { Session } = await import("@/server/db/models/Session");
        const currentSessionId = (session as any)?.sessionId;
        await Session.updateMany(
          {
            userId,
            ...(currentSessionId ? { sessionToken: { $ne: currentSessionId } } : {}),
            isRevoked: false,
          },
          { $set: { isRevoked: true, lastActive: new Date() } }
        );
        const { invalidateSessionCacheForUser } = await import("@/server/services/sessionManager");
        invalidateSessionCacheForUser(userId);
      } catch (revErr) {
        console.warn("Failed to revoke sessions on password change:", revErr);
      }
    }

    return NextResponse.json({
      success: true,
      ...(passwordUpdated ? { hasPassword: true } : {}),
      ...(savedPreferences !== undefined ? { preferences: savedPreferences } : {}),
    });
  } catch (error: any) {
    console.error("User update error:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}

// PATCH is an alias for PUT so mobile PATCH /user works identically
export { PUT as PATCH };
