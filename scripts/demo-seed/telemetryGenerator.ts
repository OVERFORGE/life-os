import {
  DEMO_ANCHOR_DATE,
  DEMO_ROLLOVER_HOUR,
  DEMO_TIMEZONE,
  FOOD_ITEMS,
  LIFE_CHAPTERS,
  TEMPORAL_SERIES_SPECS,
  WORKOUT_ROUTINES_SEED,
} from "./personaData";
import { FoodSeedSpec, LifeChapterSpec } from "./types";

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function addDaysIso(dateOnly: string, deltaDays: number): string {
  const d = new Date(`${dateOnly}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

/**
 * Converts local Asia/Kolkata date + minutes-since-midnight (can exceed 1440 for post-midnight!)
 * directly into exact UTC epoch milliseconds.
 */
export function istDateMinutesToUtcMs(dateOnly: string, minsSinceMidnight: number): number {
  const midnightUtc = Date.parse(`${dateOnly}T00:00:00Z`);
  const istOffsetMs = 5.5 * 3600_000;
  return Math.round(midnightUtc - istOffsetMs + minsSinceMidnight * 60_000);
}

export function formatHHMM(minsSinceMidnight: number): string {
  const m = ((Math.round(minsSinceMidnight) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export function clampInt(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

export function clampNum(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function getChapterForDay(dayIdx: number): LifeChapterSpec {
  return (
    LIFE_CHAPTERS.find((c) => dayIdx >= c.startDayIdx && dayIdx <= c.endDayIdx) ||
    LIFE_CHAPTERS[LIFE_CHAPTERS.length - 1]
  );
}

export interface GeneratedDayTelemetry {
  dayIdx: number;
  date: string;
  dayOfWeek: number;
  isWeekend: boolean;
  isToday: boolean;
  chapter: LifeChapterSpec;
  wakeMinute: number;
  sleepMinute: number;
  wakeTimestampUtc: number;
  sleepTimestampUtc: number;
  sleepHours: number;
  sleepQuality: number;
  eodMood: number;
  eodStrain: number;
  energyCheckins: Array<{
    timestampUtc: number;
    energy: number;
    mood: number;
    strain: number;
    source: string;
  }>;
  avgEnergy: number;
  avgStrain: number;
  avgMood: number;
  deepWorkHours: number;
  steps: number;
  waterGlasses: number;
  bodyFeeling: "weak" | "normal" | "strong";
  habits: {
    gym: boolean;
    reading: boolean;
    meditation: boolean;
    coding: boolean;
    content: boolean;
    learning: boolean;
    noFap: boolean;
    socialMediaOveruse: boolean;
    junkFood: boolean;
  };
  didGym: boolean;
  nutritionCalories: number;
  nutritionMealsCount: number;
  workoutBurnCalories: number;
  workoutSplitIndex: number;
}

export interface GeneratedNutritionRecord {
  date: string;
  meals: Array<{
    mealType: "breakfast" | "lunch" | "dinner" | "snack";
    foodSlug: string;
    amount: number;
    macros: { calories: number; protein: number; carbs: number; fats: number };
    micros: FoodSeedSpec["micros"];
  }>;
  dailyTotals: { calories: number; protein: number; carbs: number; fats: number };
}

export interface GeneratedWorkoutRecord {
  dateOnly: string;
  date: Date;
  routineSlug: string;
  splitDayName: string;
  workoutType: string;
  durationSeconds: number;
  calories: number;
  strainScore: number;
  exercises: Array<{
    equipmentName: string;
    sets: Array<{
      repsDone: number;
      weightUsed?: number;
      restSecondsTaken: number;
      assisted: boolean;
    }>;
  }>;
}

export interface GeneratedWeightRecord {
  date: string;
  weight: number;
}

const FORCE_GYM_DATES = new Set([
  "2026-12-07",
  "2026-12-09",
  "2026-12-10",
  "2026-12-12",
]);

function isBreakTravelDay(dateOnly: string): "goa" | "diwali" | null {
  if (dateOnly >= "2026-05-09" && dateOnly <= "2026-05-14") return "goa";
  if (dateOnly >= "2026-11-06" && dateOnly <= "2026-11-11") return "diwali";
  return null;
}

export function generate365DayHistory(): {
  days: GeneratedDayTelemetry[];
  nutritionLogs: GeneratedNutritionRecord[];
  workoutSessions: GeneratedWorkoutRecord[];
  weightLogs: GeneratedWeightRecord[];
} {
  const rng = mulberry32(20261214);
  const startDate = addDaysIso(DEMO_ANCHOR_DATE, -364); // 2025-12-14 -> 365 days inclusive ending 2026-12-13

  const days: GeneratedDayTelemetry[] = [];
  const nutritionLogs: GeneratedNutritionRecord[] = [];
  const workoutSessions: GeneratedWorkoutRecord[] = [];
  const weightLogs: GeneratedWeightRecord[] = [];

  let prevSleepMinute = 1545; // 01:45 AM baseline
  let workoutCounter = 0;

  const bySlot = {
    breakfast: FOOD_ITEMS.filter((f) => f.mealSlot === "breakfast"),
    lunch: FOOD_ITEMS.filter((f) => f.mealSlot === "lunch"),
    snack: FOOD_ITEMS.filter((f) => f.mealSlot === "snack"),
    dinner: FOOD_ITEMS.filter((f) => f.mealSlot === "dinner"),
  };

  for (let dayIdx = 0; dayIdx < 365; dayIdx++) {
    const date = addDaysIso(startDate, dayIdx);
    const isToday = date === DEMO_ANCHOR_DATE;
    const dObj = new Date(`${date}T12:00:00Z`);
    const dayOfWeek = dObj.getUTCDay(); // 0=Sun..6=Sat
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const chapter = getChapterForDay(dayIdx);
    const travelMode = isBreakTravelDay(date);

    // 1. Realistic wake time (weekdays 8:05–8:45 AM; weekends mostly late 10:30–12:15 PM, some early)
    let wakeMinute: number;
    if (isToday) {
      wakeMinute = 8 * 60 + 14; // 08:14 AM today Sunday Dec 13
    } else if (isWeekend || travelMode) {
      if (rng() < chapter.weekendLateWakeProb) {
        wakeMinute = clampInt(635 + rng() * 105, 625, 745); // 10:25 AM – 12:25 PM
      } else {
        wakeMinute = clampInt(492 + rng() * 48, 488, 550); // occasional early weekend 08:12–09:00 AM
      }
    } else {
      wakeMinute = clampInt(
        chapter.weekdayWakeMin + rng() * (chapter.weekdayWakeMax - chapter.weekdayWakeMin),
        465,
        610
      );
    }
    // Carryover: sleeping past 03:30 AM nudges wake slightly later on non-hard days
    if (!isToday && prevSleepMinute > 1650 && !isWeekend) {
      wakeMinute = Math.min(605, wakeMinute + Math.round((prevSleepMinute - 1640) * 0.28));
    }

    // 2. Late sleep time (01:00–03:30 AM typical, occasional 04:30–06:00 AM crunch all-nighter)
    let sleepMinute: number;
    const isAllNighter = !isToday && !travelMode && rng() < chapter.allNighterProb;
    if (isAllNighter) {
      sleepMinute = 1440 + clampInt(275 + rng() * 85, 270, 365); // 04:30 – 06:05 AM
    } else {
      const baseOff =
        chapter.sleepOffsetMinAfterMidnightMin +
        rng() * (chapter.sleepOffsetMinAfterMidnightMax - chapter.sleepOffsetMinAfterMidnightMin);
      const weekendLateBias = isWeekend ? 20 : 0;
      sleepMinute = 1440 + clampInt(baseOff + weekendLateBias, 55, 255); // ~00:55 AM – 04:15 AM
    }
    if (travelMode === "goa") {
      sleepMinute = 1440 + clampInt(45 + rng() * 65, 35, 115);
    }

    // Ensure waking window is sensible and sleepHours matches prevSleep -> todayWake
    const prevNightDurationMin = Math.max(240, 1440 - prevSleepMinute + wakeMinute);
    const sleepHours = Number(clampNum(prevNightDurationMin / 60, 4.1, 9.6).toFixed(2));
    prevSleepMinute = sleepMinute;

    const sleepDebtPenalty = sleepHours < 6.0 ? (6.0 - sleepHours) * 0.42 : 0;
    const sleepQuality = isToday
      ? 4
      : clampInt(
          (sleepHours >= 7.2 ? 4.2 : sleepHours >= 6.2 ? 3.4 : 2.1) -
            (chapter.id === "april_crunch_burnout" ? 0.65 : 0) +
            (rng() - 0.5) * 1.1,
          1,
          5
        );

    // 3. Gym decision & workout generation
    let didGym = false;
    if (FORCE_GYM_DATES.has(date)) {
      didGym = true;
    } else if (!isToday && !travelMode) {
      const targetDaysMatch = [1, 2, 4, 5, 6].includes(dayOfWeek);
      const prob = targetDaysMatch ? chapter.gymProbability : chapter.gymProbability * 0.25;
      didGym = rng() < prob;
    }

    let workoutBurnCalories = 0;
    let currentSplitIdx = workoutCounter;
    if (didGym) {
      const routine = WORKOUT_ROUTINES_SEED[0];
      const splitIdx = workoutCounter % routine.splitDays.length;
      currentSplitIdx = splitIdx;
      const split = routine.splitDays[splitIdx];
      const progression = dayIdx / 364; // 0 -> 1 progressive strength curve
      const crunchPenalty = chapter.id === "april_crunch_burnout" ? -0.06 : 0;

      const workoutStartMin = isWeekend
        ? 17 * 60 + 30 + Math.round(rng() * 60)
        : 18 * 60 + 45 + Math.round(rng() * 35);
      const durMin = clampInt(62 + rng() * 24, 55, 92);
      const burn = clampInt(410 + progression * 85 + rng() * 145, 380, 650);
      workoutBurnCalories = burn;

      const exercises = split.exercises.map((ex) => {
        const baseWeightMap: Record<string, [number, number]> = {
          "Barbell Bench Press": [67.5, 85],
          "Weighted Pull-Ups": [5, 17.5],
          "Seated Dumbbell Overhead Press": [17.5, 25],
          "Chest-Supported Cable Row": [50, 70],
          "Incline Dumbbell Curl": [12.5, 17.5],
          "Barbell Back Squat": [95, 122.5],
          "Romanian Deadlift": [85, 110],
          "45° Leg Press": [140, 200],
          "Standing Calf Raise": [45, 70],
          "Incline Dumbbell Press": [22.5, 32.5],
          "Lat Pulldown (Wide Grip)": [55, 72.5],
          "Cable Lateral Raise": [7.5, 12.5],
          "Overhead Cable Tricep Extension": [25, 37.5],
          "Conventional Barbell Deadlift": [120, 150],
          "Bulgarian Split Squat": [16, 26],
          "Hanging Leg Raise": [0, 5],
        };
        const pair = baseWeightMap[ex.equipmentName];
        const rawWeight = pair
          ? pair[0] + (pair[1] - pair[0]) * clampNum(progression + crunchPenalty, 0, 1)
          : 0;
        const roundedWeight =
          rawWeight > 0 ? Math.round(rawWeight / 2.5) * 2.5 : undefined;

        const sets = Array.from({ length: ex.targetSets }).map((_, setIdx) => ({
          repsDone: Math.max(
            4,
            ex.targetReps - (setIdx >= ex.targetSets - 1 && rng() < 0.35 ? 1 : 0)
          ),
          ...(roundedWeight !== undefined ? { weightUsed: roundedWeight } : {}),
          restSecondsTaken: ex.restSeconds + clampInt((rng() - 0.5) * 20, -10, 20),
          assisted: false,
        }));

        return {
          equipmentName: ex.equipmentName,
          sets,
        };
      });

      workoutSessions.push({
        dateOnly: date,
        date: new Date(istDateMinutesToUtcMs(date, workoutStartMin)),
        routineSlug: routine.slug,
        splitDayName: split.dayName,
        workoutType: "gym",
        durationSeconds: durMin * 60,
        calories: burn,
        strainScore: Number(clampNum(0.54 + rng() * 0.28, 0.45, 0.88).toFixed(2)),
        exercises,
      });
      workoutCounter++;
    }

    // 4. Every ~2h Energy Check-ins from wake to sleep
    const wakeTimestampUtc = istDateMinutesToUtcMs(date, wakeMinute);
    const sleepTimestampUtc = istDateMinutesToUtcMs(date, sleepMinute);
    const energyCheckins: GeneratedDayTelemetry["energyCheckins"] = [];

    if (isToday) {
      // Today (Dec 13, 08:45 AM IST): morning check-in already logged cleanly at 08:18 AM IST
      energyCheckins.push({
        timestampUtc: istDateMinutesToUtcMs(date, wakeMinute + 4),
        energy: 4,
        mood: 4,
        strain: 2,
        source: "morning_wake",
      });
    } else {
      const slotMinutes: number[] = [wakeMinute + 6];
      for (let m = wakeMinute + 120; m < sleepMinute - 45; m += 120) {
        // ~11% natural missed check-ins so timestamps aren't artificially 100% rigid
        if (rng() < 0.11) continue;
        const jitter = clampInt((rng() - 0.5) * 28, -14, 14);
        slotMinutes.push(m + jitter);
      }
      slotMinutes.push(sleepMinute - 12);

      let slotIndex = 0;
      for (const m of slotMinutes) {
        const elapsedHours = (m - wakeMinute) / 60;
        const totalAwakeHours = Math.max(8, (sleepMinute - wakeMinute) / 60);
        const phaseRatio = elapsedHours / totalAwakeHours;

        // Diurnal curve shape: warm-up -> mid-morning rise -> 2-3pm dip -> evening recovery/gym rebound -> night founder flow -> sleep taper
        let diurnalEnergy: number;
        if (phaseRatio < 0.12) {
          diurnalEnergy = chapter.baseEnergyMorning;
        } else if (phaseRatio < 0.36) {
          diurnalEnergy = chapter.baseEnergyMidday;
        } else if (phaseRatio < 0.5) {
          diurnalEnergy = chapter.baseEnergyMidday - 0.55; // post-lunch trough
        } else if (phaseRatio < 0.78) {
          diurnalEnergy = chapter.baseEnergyLate + (didGym ? 0.25 : 0);
        } else if (phaseRatio < 0.92) {
          diurnalEnergy = chapter.baseEnergyLate - 0.25; // late-night build window
        } else {
          diurnalEnergy = chapter.baseEnergyLate - 1.15; // winding down
        }

        const energyVal = clampInt(
          diurnalEnergy - sleepDebtPenalty + (rng() - 0.5) * 0.9,
          1,
          5
        );
        const strainVal = clampInt(
          chapter.baseStrain +
            (phaseRatio > 0.72 && isAllNighter ? 0.8 : 0) +
            (phaseRatio < 0.15 ? -0.35 : 0) +
            (rng() - 0.5) * 1.1,
          1,
          5
        );
        const moodVal = clampInt(
          chapter.baseMood +
            (didGym && phaseRatio > 0.65 ? 0.3 : 0) -
            sleepDebtPenalty * 0.5 +
            (rng() - 0.5) * 0.9,
          1,
          5
        );

        const isFirst = slotIndex === 0;
        const isLast = slotIndex === slotMinutes.length - 1;
        energyCheckins.push({
          timestampUtc: istDateMinutesToUtcMs(date, m),
          energy: energyVal,
          mood: moodVal,
          strain: strainVal,
          source: isFirst
            ? "morning_wake"
            : isLast
              ? "eod_wind_down"
              : `checkin_slot_${slotIndex}`,
        });
        slotIndex++;
      }
    }

    const avgEnergy =
      energyCheckins.length > 0
        ? clampInt(
            energyCheckins.reduce((s, c) => s + c.energy, 0) / energyCheckins.length,
            1,
            5
          )
        : 4;
    const avgStrain =
      energyCheckins.length > 0
        ? clampInt(
            energyCheckins.reduce((s, c) => s + c.strain, 0) / energyCheckins.length,
            1,
            5
          )
        : 2;
    const avgMood =
      energyCheckins.length > 0
        ? clampInt(
            energyCheckins.reduce((s, c) => s + c.mood, 0) / energyCheckins.length,
            1,
            5
          )
        : 4;

    const eodMood = energyCheckins[energyCheckins.length - 1]?.mood ?? avgMood;
    const eodStrain = energyCheckins[energyCheckins.length - 1]?.strain ?? avgStrain;

    // 5. Nutrition & Water
    let nutritionCalories = 0;
    let nutritionMealsCount = 0;

    if (isToday) {
      // Breakfast logged today Dec 13 so today's Nutrition isn't zero
      const bf = bySlot.breakfast[2];
      nutritionLogs.push({
        date,
        meals: [
          {
            mealType: "breakfast",
            foodSlug: bf.slug,
            amount: bf.baseWeight,
            macros: {
              calories: bf.calories,
              protein: bf.protein,
              carbs: bf.carbs,
              fats: bf.fats,
            },
            micros: bf.micros,
          },
        ],
        dailyTotals: {
          calories: bf.calories,
          protein: bf.protein,
          carbs: bf.carbs,
          fats: bf.fats,
        },
      });
      nutritionCalories = bf.calories;
      nutritionMealsCount = 1;
    } else if (rng() < chapter.nutritionAdherence || dayIdx >= 350) {
      const bf = bySlot.breakfast[Math.floor(rng() * bySlot.breakfast.length)];
      const ln = bySlot.lunch[Math.floor(rng() * bySlot.lunch.length)];
      const sn = bySlot.snack[Math.floor(rng() * bySlot.snack.length)];
      const cleanDinners = bySlot.dinner.filter((d) => d.slug !== "late_night_masala_dosa");
      const useDosa = chapter.id === "april_crunch_burnout" && rng() < 0.45;
      const dn = useDosa
        ? bySlot.dinner.find((d) => d.slug === "late_night_masala_dosa")!
        : cleanDinners[Math.floor(rng() * cleanDinners.length)];

      const mealPairs: Array<{ slot: "breakfast" | "lunch" | "snack" | "dinner"; food: FoodSeedSpec }> = [
        { slot: "breakfast", food: bf },
        { slot: "lunch", food: ln },
        { slot: "snack", food: sn },
        { slot: "dinner", food: dn },
      ];
      // Add extra post-gym shake on gym days
      if (didGym && sn.slug !== "whey_banana_creatine") {
        mealPairs.push({
          slot: "snack",
          food: FOOD_ITEMS.find((f) => f.slug === "whey_banana_creatine")!,
        });
      }

      const meals = mealPairs.map((mp) => {
        const mult = 0.92 + rng() * 0.16;
        return {
          mealType: mp.slot,
          foodSlug: mp.food.slug,
          amount: Math.round(mp.food.baseWeight * mult),
          macros: {
            calories: Math.round(mp.food.calories * mult),
            protein: Number((mp.food.protein * mult).toFixed(1)),
            carbs: Number((mp.food.carbs * mult).toFixed(1)),
            fats: Number((mp.food.fats * mult).toFixed(1)),
          },
          micros: mp.food.micros,
        };
      });

      const totals = {
        calories: Math.round(meals.reduce((s, m) => s + m.macros.calories, 0)),
        protein: Number(meals.reduce((s, m) => s + m.macros.protein, 0).toFixed(1)),
        carbs: Number(meals.reduce((s, m) => s + m.macros.carbs, 0).toFixed(1)),
        fats: Number(meals.reduce((s, m) => s + m.macros.fats, 0).toFixed(1)),
      };

      nutritionLogs.push({ date, meals, dailyTotals: totals });
      nutritionCalories = totals.calories;
      nutritionMealsCount = meals.length;
    }

    // 6. Weight log ~3x/week + recent Dec 12 & Dec 13
    if (dayIdx === 0 || dayIdx === 363 || isToday || dayIdx % 2 === 0 || rng() < 0.2) {
      let baseW = 71.4 + (dayIdx / 364) * 3.1; // 71.4 -> 74.5
      if (dayIdx >= 109 && dayIdx <= 155) {
        // April crunch dip (-1.3 kg appetite loss)
        const dip = Math.sin(((dayIdx - 109) / 46) * Math.PI);
        baseW -= dip * 1.35;
      }
      const w = Number((baseW + (rng() - 0.5) * 0.45).toFixed(1));
      weightLogs.push({ date, weight: w });
    }

    // 7. Habits & Lifestyle signals
    const junk = !isToday && rng() < chapter.habitProbabilities.junkFood;
    const habits = {
      gym: didGym,
      reading: !isToday && rng() < chapter.habitProbabilities.reading,
      meditation: !isToday && rng() < chapter.habitProbabilities.meditationHabit,
      coding: isToday ? true : rng() < chapter.habitProbabilities.codingHabit,
      content: !isToday && rng() < chapter.habitProbabilities.content,
      learning: isToday ? true : rng() < chapter.habitProbabilities.learning,
      noFap: rng() < chapter.habitProbabilities.noFap,
      socialMediaOveruse: !isToday && rng() < chapter.habitProbabilities.socialMediaOveruse,
      junkFood: junk,
    };

    const steps = isToday
      ? 1420
      : clampInt(
          (didGym ? 8900 : 6100) + (isWeekend ? 1800 : 400) + (rng() - 0.5) * 3400,
          2800,
          14800
        );

    const waterGlasses = isToday
      ? 2
      : clampInt(chapter.id === "april_crunch_burnout" ? 4 + rng() * 3 : 6 + rng() * 2.6, 3, 8);

    const bodyFeeling: "weak" | "normal" | "strong" =
      chapter.id === "april_crunch_burnout" || sleepHours < 5.6
        ? "weak"
        : didGym || avgEnergy >= 4
          ? "strong"
          : "normal";

    const deepWorkHours = isToday
      ? 1.0
      : travelMode
        ? Number((0.5 + rng() * 1.2).toFixed(1))
        : Number(
            clampNum(
              chapter.deepWorkHoursMean + (isWeekend ? -1.4 : 0.4) + (rng() - 0.5) * 2.2,
              1.0,
              9.5
            ).toFixed(1)
          );

    days.push({
      dayIdx,
      date,
      dayOfWeek,
      isWeekend,
      isToday,
      chapter,
      wakeMinute,
      sleepMinute,
      wakeTimestampUtc,
      sleepTimestampUtc,
      sleepHours,
      sleepQuality,
      eodMood,
      eodStrain,
      energyCheckins,
      avgEnergy,
      avgStrain,
      avgMood,
      deepWorkHours,
      steps,
      waterGlasses,
      bodyFeeling,
      habits,
      didGym,
      nutritionCalories,
      nutritionMealsCount,
      workoutBurnCalories,
      workoutSplitIndex: currentSplitIdx,
    });
  }

  return { days, nutritionLogs, workoutSessions, weightLogs };
}

export function getSeriesTemplateDefaults(
  seriesList: Array<{ slug: string; seriesId: string }>
): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of seriesList) m.set(s.slug, s.seriesId);
  return m;
}

export function buildCheckinSlotTimesForDay(day: GeneratedDayTelemetry) {
  const slots: Array<{
    slotIndex: number;
    kind: "MORNING_SLEEP_AND_ENERGY" | "ENERGY_PULSE" | "EOD_REFLECTION";
    scheduledAtUtc: number;
    expireAtUtc: number;
    status: "PENDING" | "COMPLETED" | "CANCELLED_BY_RESCHEDULE";
    snoozeCount: number;
    suppressedByEventId: null;
    completedAtUtc: number | null;
    energyValue: number | null;
    sleepQualityValue: number | null;
  }> = [];

  const first = day.energyCheckins[0];
  slots.push({
    slotIndex: 0,
    kind: "MORNING_SLEEP_AND_ENERGY",
    scheduledAtUtc: day.wakeTimestampUtc,
    expireAtUtc: day.wakeTimestampUtc + 3 * 3600_000,
    status: first ? "COMPLETED" : "PENDING",
    snoozeCount: 0,
    suppressedByEventId: null,
    completedAtUtc: first ? first.timestampUtc : null,
    energyValue: first ? first.energy : null,
    sleepQualityValue: day.sleepQuality,
  });

  if (day.isToday) {
    // Remaining 2h pulses scheduled across Sunday Dec 13 so interactive tray/banner looks authentic
    let idx = 1;
    for (let offsetMin = 120; offsetMin <= 16 * 60; offsetMin += 120) {
      const schedUtc = istDateMinutesToUtcMs(day.date, day.wakeMinute + offsetMin);
      slots.push({
        slotIndex: idx++,
        kind: "ENERGY_PULSE",
        scheduledAtUtc: schedUtc,
        expireAtUtc: schedUtc + 90 * 60_000,
        status: "PENDING",
        snoozeCount: 0,
        suppressedByEventId: null,
        completedAtUtc: null,
        energyValue: null,
        sleepQualityValue: null,
      });
    }
    const eodAt = istDateMinutesToUtcMs(day.date, 25 * 60 + 30); // 01:30 AM wind-down
    slots.push({
      slotIndex: idx,
      kind: "EOD_REFLECTION",
      scheduledAtUtc: eodAt,
      expireAtUtc: eodAt + 3 * 3600_000,
      status: "PENDING",
      snoozeCount: 0,
      suppressedByEventId: null,
      completedAtUtc: null,
      energyValue: null,
      sleepQualityValue: null,
    });
  } else {
    let idx = 1;
    for (let i = 1; i < day.energyCheckins.length - 1; i++) {
      const ck = day.energyCheckins[i];
      slots.push({
        slotIndex: idx++,
        kind: "ENERGY_PULSE",
        scheduledAtUtc: ck.timestampUtc,
        expireAtUtc: ck.timestampUtc + 90 * 60_000,
        status: "COMPLETED",
        snoozeCount: 0,
        suppressedByEventId: null,
        completedAtUtc: ck.timestampUtc,
        energyValue: ck.energy,
        sleepQualityValue: null,
      });
    }
    const last = day.energyCheckins[day.energyCheckins.length - 1];
    slots.push({
      slotIndex: idx,
      kind: "EOD_REFLECTION",
      scheduledAtUtc: last ? last.timestampUtc : day.sleepTimestampUtc - 15 * 60_000,
      expireAtUtc: day.sleepTimestampUtc + 3600_000,
      status: "COMPLETED",
      snoozeCount: 0,
      suppressedByEventId: null,
      completedAtUtc: last ? last.timestampUtc : null,
      energyValue: last ? last.energy : null,
      sleepQualityValue: null,
    });
  }

  return slots;
}

export { TEMPORAL_SERIES_SPECS, DEMO_TIMEZONE, DEMO_ROLLOVER_HOUR };
