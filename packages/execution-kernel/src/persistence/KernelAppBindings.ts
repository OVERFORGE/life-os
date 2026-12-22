/**
 * KernelAppBindings.ts
 *
 * Inverted dependency registry allowing the execution kernel to invoke
 * application-layer domain engines (tasks, goals, gym, nutrition, daily-log,
 * weight, catalog, user profile, alarms) without importing `apps/web/*`.
 *
 * Production (`apps/web/server/db/connect.ts`) registers real engines once
 * via `registerKernelAppBindings(...)`. Standalone unit tests can inject fakes.
 */

export interface KernelAppBindings {
  taskEngine?: {
    createTask: (...args: any[]) => Promise<any>;
    updateTask: (...args: any[]) => Promise<any>;
    completeTask: (...args: any[]) => Promise<any>;
    skipTask: (...args: any[]) => Promise<any>;
    skipAllForToday: (...args: any[]) => Promise<any>;
    rescheduleOverdue: (...args: any[]) => Promise<any>;
    deleteTask: (...args: any[]) => Promise<any>;
    findTaskByTitle: (...args: any[]) => Promise<any>;
    findTaskByTitleSafe: (...args: any[]) => Promise<any>;
  };
  goalEngine?: {
    createGoal: (...args: any[]) => Promise<any>;
    updateGoal: (...args: any[]) => Promise<any>;
    completeGoal: (...args: any[]) => Promise<any>;
    deleteGoal: (...args: any[]) => Promise<any>;
    evaluateGoal: (...args: any[]) => Promise<any>;
    updateGoalStats: (...args: any[]) => Promise<any>;
  };
  gymEngine?: {
    logWorkout?: (...args: any[]) => Promise<any>;
    createSession?: (...args: any[]) => Promise<any>;
    updateSession?: (...args: any[]) => Promise<any>;
    [key: string]: any;
  };
  dailyLogEngine?: {
    upsertDailyLogWithOutbox: (...args: any[]) => Promise<any>;
    [key: string]: any;
  };
  nutritionLogEngine?: {
    saveNutritionLogWithOutbox: (...args: any[]) => Promise<any>;
  };
  catalogMutationEngine?: {
    createCatalogDocWithOutbox: (...args: any[]) => Promise<any>;
    upsertCatalogDocWithOutbox: (...args: any[]) => Promise<any>;
  };
  weightLogEngine?: {
    upsertWeightLogWithOutbox: (...args: any[]) => Promise<any>;
  };
  userProfileEngine?: {
    updateUserProfileWithOutbox: (...args: any[]) => Promise<any>;
  };
  alarmService?: Record<string, any>;
}

const g = globalThis as unknown as { __lifeosKernelAppBindings?: KernelAppBindings };

export function registerKernelAppBindings(bindings: Partial<KernelAppBindings>): void {
  g.__lifeosKernelAppBindings = {
    ...(g.__lifeosKernelAppBindings || {}),
    ...bindings,
  };
}

export function getKernelAppBindings(): KernelAppBindings {
  return g.__lifeosKernelAppBindings || {};
}

export function requireKernelBinding<K extends keyof KernelAppBindings>(
  key: K
): NonNullable<KernelAppBindings[K]> {
  const binding = g.__lifeosKernelAppBindings?.[key];
  if (!binding) {
    throw new Error(
      `[KERNEL_APP_BINDING_MISSING]: '${String(key)}' has not been registered. Call bootstrapKernelBindings() at server startup.`
    );
  }
  return binding as NonNullable<KernelAppBindings[K]>;
}
