import { z } from "zod";
import { PersonalMemoryRecord } from "@life-os/execution-kernel";

export const PostMemorySchema = z
  .object({
    content: z.string().trim().min(1, "Memory content is required").max(2000),
    summary: z.string().trim().min(1).max(300).optional(),
    domain: z.enum(["productivity", "health", "wellness", "identity", "general"]).optional(),
    memoryType: z
      .enum([
        "semantic_fact",
        "episodic_event",
        "behavioral_pattern",
        "goal_intelligence",
        "incident",
        "intervention",
      ])
      .optional(),
    slotKey: z.string().trim().min(2).max(80).optional(),
  })
  .strict();

export const PatchMemorySchema = z
  .object({
    content: z.string().trim().min(5).max(2000).optional(),
    summary: z.string().trim().min(3).max(300).optional(),
    domain: z.enum(["productivity", "health", "wellness", "identity", "general"]).optional(),
    memoryType: z
      .enum([
        "semantic_fact",
        "episodic_event",
        "behavioral_pattern",
        "goal_intelligence",
        "incident",
        "intervention",
      ])
      .optional(),
    validFrom: z.union([z.number(), z.string().datetime()]).optional(),
    validTo: z.union([z.number(), z.string().datetime(), z.null()]).optional(),
    isArchived: z.boolean().optional(),
  })
  .strict()
  .refine((obj) => Object.keys(obj).length > 0, {
    message: "At least one updatable field must be provided",
  });

export function sanitizeMemoryForApi(
  record: PersonalMemoryRecord
): Omit<PersonalMemoryRecord, "embedding" | "embedding384"> {
  const { embedding: _e, embedding384: _e384, ...safe } = record;
  return safe;
}

export function sanitizeLeanMemoryForApi(doc: any): Record<string, any> {
  if (!doc) return doc;
  const { embedding: _e, embedding384: _e384, _id, __v, ...rest } = doc;
  return {
    ...rest,
    memoryId: doc.memoryId || (_id ? String(_id) : undefined),
    userId: doc.userId ? String(doc.userId) : undefined,
  };
}

export const EntityResolveSchema = z
  .object({
    decision: z.enum(["confirm_distinct", "merge_into"]),
    targetEntityId: z.string().trim().min(1).max(120).optional(),
  })
  .strict()
  .refine(
    (data) => data.decision !== "merge_into" || Boolean(data.targetEntityId),
    { message: "targetEntityId is required when decision is merge_into" }
  );

export const ReviewDecisionSchema = z
  .object({
    decision: z.enum(["approve", "edit_and_approve", "dismiss"]),
    content: z.string().trim().min(1).max(2000).optional(),
    summary: z.string().trim().min(1).max(300).optional(),
  })
  .strict();
