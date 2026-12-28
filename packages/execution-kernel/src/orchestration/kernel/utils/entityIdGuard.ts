import mongoose from "mongoose";

const HEX_OBJECT_ID_RE = /^[a-fA-F0-9]{24}$/;

/**
 * Strict ObjectId check that rejects synthetic LLM placeholder IDs
 * such as "habit_001" or "task_1" before they ever reach Mongoose queries.
 */
export function isValidObjectId(val: unknown): val is string {
  if (typeof val !== "string") return false;
  const trimmed = val.trim();
  if (!HEX_OBJECT_ID_RE.test(trimmed)) return false;
  return typeof mongoose.Types?.ObjectId?.isValid === "function"
    ? mongoose.Types.ObjectId.isValid(trimmed)
    : true;
}

/**
 * Returns the trimmed 24-hex ObjectId string if valid, or null otherwise.
 */
export function toSafeObjectIdString(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (typeof val === "object" && typeof (val as any).toHexString === "function") {
    const hex = String((val as any).toHexString());
    return isValidObjectId(hex) ? hex : null;
  }
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  return isValidObjectId(trimmed) ? trimmed : null;
}
