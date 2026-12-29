import mongoose, { Schema, model, models } from "mongoose";

export interface ITaskBatchProposalItem {
  title: string;
  description?: string;
  dueDate: string; // YYYY-MM-DD
  dueTime?: string; // HH:MM
  estimatedMinutes: number;
  priority?: "low" | "medium" | "high";
}

const TaskBatchProposalItemSchema = new Schema(
  {
    title: { type: String, required: true },
    description: { type: String, default: undefined },
    dueDate: { type: String, required: true },
    dueTime: { type: String, default: undefined },
    estimatedMinutes: { type: Number, default: 60 },
    priority: { type: String, enum: ["low", "medium", "high"], default: "medium" },
  },
  { _id: false }
);

const TaskBatchProposalSchema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    status: {
      type: String,
      enum: ["pending", "confirmed", "discarded"],
      default: "pending",
      index: true,
    },
    title: { type: String, required: true },
    goalId: { type: String, default: undefined },
    goalTitle: { type: String, default: undefined },
    milestoneId: { type: String, default: undefined },
    milestoneTitle: { type: String, default: undefined },
    parentTaskId: { type: String, default: undefined },
    parentTaskTitle: { type: String, default: undefined },
    tasks: { type: [TaskBatchProposalItemSchema], default: [] },
  },
  { timestamps: true }
);

export const TaskBatchProposal =
  models.TaskBatchProposal || model("TaskBatchProposal", TaskBatchProposalSchema);

