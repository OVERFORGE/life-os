import mongoose from "mongoose";

const RecurringSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ["daily", "weekly", "custom"],
      required: true,
    },
    interval: { type: Number, default: 1 }, // every N days or weeks
    unit: { type: String, enum: ["day", "week"], default: "day" },
    daysOfWeek: [Number],                   // 0=Sun … 6=Sat (for "weekly")
    timesPerDay: { type: Number, default: 1 },
    timesOfDay: [String],
  },
  { _id: false }
);

const TaskSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.Mixed,
      ref: "User",
      required: true,
      index: true,
    },

    title: { type: String, required: true },
    description: { type: String, default: "" },

    dueDate: { type: String, required: true }, // "YYYY-MM-DD"
    dueTime: { type: String, default: null },  // "HH:MM" 24-h, optional

    priority: {
      type: String,
      enum: ["low", "medium", "high"],
      default: "medium",
    },

    status: {
      type: String,
      enum: ["pending", "completed", "skipped", "in_progress", "waiting", "blocked", "deleted", "archived"],
      default: "pending",
    },

    completedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
    archivedAt: { type: Date, default: null },

    // Recurring rule — null means one-off task
    recurring: { type: RecurringSchema, default: null },

    // Optional: link to a Goal (and specific Milestone) for progress & signal contribution
    goalId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Goal",
      default: null,
    },
    milestoneId: {
      type: String,
      default: null,
      index: true,
    },

    // Subtask support — references parent Task
    parentTaskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Task",
      default: null,
    },

    // For recurring instances: points back to the "template" task
    recurringParentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Task",
      default: null,
    },

    // Task-to-task blocking dependencies (IDs of prerequisite tasks that must finish first)
    dependencies: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Task",
      },
    ],

    // ISO Date strings for when to fire push reminders
    reminders: [{ type: Date }],

    metadata: {
      energyCost: { type: Number, default: null },        // 1-5: how draining
      estimatedDuration: { type: Number, default: null }, // minutes
      energyCostSource: {
        type: String,
        enum: ["USER_EXPLICIT", "LEARNED_PERSONAL", "RESEARCH_HEURISTIC", "LLM_PREDICTED"],
        default: null,
      },
      actualEnergyCost: { type: Number, min: 1, max: 5, default: null },
      actualDurationMinutes: { type: Number, min: 1, default: null },
      categoryKey: { type: String, default: null },
      archetypeKey: { type: String, default: null },
      goalTitle: { type: String, default: null },
      milestoneTitle: { type: String, default: null },
    },

    // Inline subtasks (lightweight checklist items, not full Task documents)
    subtasks: [
      {
        title: { type: String, required: true },
        done: { type: Boolean, default: false },
      }
    ],

    // Optimistic Concurrency & Outbox Fencing
    version: { type: Number, default: 0 },
    mutationEpoch: { type: Number, default: 0 },
    recentMutationReceipts: { type: [Object], default: [] },
  },
  { timestamps: true }
);

// Fast date-range queries
TaskSchema.index({ userId: 1, dueDate: 1 });
TaskSchema.index({ userId: 1, status: 1, dueDate: 1 });
TaskSchema.index({ userId: 1, goalId: 1, milestoneId: 1 });

// Unique recurrence successor constraint (Issue B)
// Enforces database-level uniqueness across (userId, recurringParentId, dueDate).
// Excludes one-off tasks (where recurringParentId is null) via partialFilterExpression.
TaskSchema.index(
  { userId: 1, recurringParentId: 1, dueDate: 1 },
  {
    unique: true,
    partialFilterExpression: {
      recurringParentId: { $type: "objectId" },
    },
  }
);

export const Task =
  mongoose.models.Task || mongoose.model("Task", TaskSchema);
