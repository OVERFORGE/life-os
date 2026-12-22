import { registerKernelAppBindings } from "@life-os/execution-kernel";
import * as taskEngine from "@/features/tasks/engine/taskEngine";
import { goalEngine, updateGoal } from "@/features/goals/engine/goalEngine";
import { evaluateGoal } from "@/features/goals/engine/evaluateGoal";
import { updateGoalStats } from "@/features/goals/engine/updateGoalStats";
import { gymEngine, updateSession } from "@/features/gym/engine/gymEngine";
import * as dailyLogEngine from "@/features/daily-log/services/dailyLogEngine";
import { saveNutritionLogWithOutbox } from "@/features/nutrition/services/nutritionLogEngine";
import {
  createCatalogDocWithOutbox,
  upsertCatalogDocWithOutbox,
} from "@/features/catalog/services/catalogMutationEngine";
import { upsertWeightLogWithOutbox } from "@/features/health/services/weightLogEngine";
import { updateUserProfileWithOutbox } from "@/features/user/services/userProfileEngine";
import * as alarmService from "@/server/services/alarmService";

let bootstrapped = false;

export function bootstrapKernelBindings(): void {
  if (bootstrapped) return;
  bootstrapped = true;

  registerKernelAppBindings({
    taskEngine: {
      createTask: taskEngine.createTask,
      updateTask: taskEngine.updateTask,
      completeTask: taskEngine.completeTask,
      skipTask: taskEngine.skipTask,
      skipAllForToday: taskEngine.skipAllForToday,
      rescheduleOverdue: taskEngine.rescheduleOverdue,
      deleteTask: taskEngine.deleteTask,
      findTaskByTitle: taskEngine.findTaskByTitle,
      findTaskByTitleSafe: taskEngine.findTaskByTitleSafe,
    },
    goalEngine: {
      createGoal: goalEngine.createGoal,
      updateGoal,
      completeGoal: goalEngine.completeGoal,
      deleteGoal: goalEngine.deleteGoal,
      evaluateGoal,
      updateGoalStats,
    },
    gymEngine: {
      ...gymEngine,
      updateSession,
    },
    dailyLogEngine,
    nutritionLogEngine: {
      saveNutritionLogWithOutbox,
    },
    catalogMutationEngine: {
      createCatalogDocWithOutbox,
      upsertCatalogDocWithOutbox,
    },
    weightLogEngine: {
      upsertWeightLogWithOutbox,
    },
    userProfileEngine: {
      updateUserProfileWithOutbox,
    },
    alarmService,
  });
}
