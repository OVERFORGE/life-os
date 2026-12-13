import { z } from "zod";

const MacrosSchema = z
  .object({
    calories: z.coerce.number().min(0).default(0),
    protein: z.coerce.number().min(0).default(0),
    carbs: z.coerce.number().min(0).default(0),
    fats: z.coerce.number().min(0).default(0),
  })
  .strict();

const MicrosSchema = z
  .object({
    zinc: z.coerce.number().min(0).default(0),
    magnesium: z.coerce.number().min(0).default(0),
    vitaminC: z.coerce.number().min(0).default(0),
    vitaminB: z.coerce.number().min(0).default(0),
    iron: z.coerce.number().min(0).default(0),
    calcium: z.coerce.number().min(0).default(0),
  })
  .partial();

const FoodComponentSchema = z.object({
  name: z.string().trim().min(1).max(200),
  amount: z.coerce.number().min(0),
});

export const FoodItemCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(1000).optional(),
  baseWeight: z.coerce.number().positive(),
  components: z.array(FoodComponentSchema).optional(),
  macros: MacrosSchema,
  micros: MicrosSchema.optional(),
  imageUrl: z.string().max(2000).optional(),
});

export const FoodItemUpdateSchema = FoodItemCreateSchema.partial();

const TemplateMealSchema = z.object({
  mealType: z.enum(["breakfast", "lunch", "dinner", "snack"]),
  foodItemId: z.union([
    z.string().trim().min(1),
    z.object({ _id: z.string().trim().min(1) }).transform((v) => v._id),
  ]),
  customAmount: z.coerce.number().min(0),
});

export const DayTemplateCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  meals: z.array(TemplateMealSchema).default([]),
});

export const DayTemplateUpdateSchema = DayTemplateCreateSchema.partial();

const SetDetailSchema = z.object({
  note: z.string().max(1000).optional(),
  imageUrl: z.string().max(2000).optional(),
});

const RoutineExerciseSchema = z.object({
  equipmentName: z.string().trim().min(1).max(200),
  targetSets: z.coerce.number().int().min(1),
  targetReps: z.coerce.number().int().min(1),
  restSeconds: z.coerce.number().min(0).default(90),
  setDetails: z.array(SetDetailSchema).optional(),
  exerciseNote: z.string().max(1000).optional(),
  exerciseImageUrl: z.string().max(2000).optional(),
});

const SplitDaySchema = z.object({
  dayName: z.string().trim().min(1).max(120),
  exercises: z.array(RoutineExerciseSchema).default([]),
});

export const WorkoutRoutineCreateSchema = z.object({
  gymId: z.string().trim().min(1),
  routineName: z.string().trim().min(1).max(200),
  isActive: z.boolean().optional(),
  splitDays: z.array(SplitDaySchema).default([]),
});
