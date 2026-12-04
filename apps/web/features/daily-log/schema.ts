import { z } from "zod";

export const DailyLogSchema = z.object({
  mental: z
    .object({
      mood: z.number().min(1).max(10).optional(),
      energy: z.number().min(1).max(10).optional(),
      stress: z.number().min(1).max(10).optional(),
      anxiety: z.number().min(1).max(10).optional(),
      focus: z.number().min(1).max(10).optional(),
      scaleVersion: z.union([z.literal(5), z.literal(10)]).optional(),
      eodMood: z.number().min(1).max(5).optional(),
      eodStrain: z.number().min(1).max(5).optional(),
    })
    .optional(),

  sleep: z
    .object({
      hours: z.number().min(0).max(24).optional(),
      quality: z.number().min(1).max(10).optional(),
      morningQualityScale: z.union([z.literal(5), z.literal(10)]).optional(),
      sleepTime: z.string().optional(),
      wakeTime: z.string().optional(),
    })
    .optional(),

  work: z
    .object({
      deepWorkHours: z.number().optional(),
      coded: z.boolean().optional(),
      executioners: z.boolean().optional(),
      studied: z.boolean().optional(),
      mainWork: z.string().optional(),
    })
    .optional(),

  physical: z
    .object({
      gym: z.boolean().optional(),
      steps: z.number().optional(),
      calories: z.number().optional(),
      meals: z.number().optional(),
      dietNote: z.string().optional(),
      painNote: z.string().optional(),
    })
    .optional(),

  habits: z
    .object({
      junkFood: z
        .object({
          had: z.boolean().optional(),
          times: z.number().optional(),
          what: z.string().optional(),
        })
        .optional(),
    })
    .optional(),

  planning: z
    .object({
      plannedTasks: z.number().optional(),
      completedTasks: z.number().optional(),
      reasonNotCompleted: z.string().optional(),
    })
    .optional(),

  reflection: z
    .object({
      win: z.string().optional(),
      mistake: z.string().optional(),
      learned: z.string().optional(),
      bothering: z.string().optional(),
    })
    .optional(),
}).refine((d) => Object.keys(d).length > 0, {
  message: "At least one log section is required",
});
