/**
 * Server-side Surface Idempotency Key Generator
 * Extracted from InteractionSurfaceContracts so Hermes/mobile contracts remain zero-Node-dependency.
 */

import { createHash } from "node:crypto";
import type { SurfaceActionType } from "../contracts/InteractionSurfaceContracts";

/**
 * Computes the pure logical idempotency key for surface action attempts.
 *
 * LAW: Logical action identity must NOT include `observedProjectionVersion`.
 * If two devices (phone at version 4, desktop at version 5) both tap [Done]
 * on the same task, this function yields the identical hash, preventing double-commit.
 */
export function computeSurfaceActionIdempotencyKey(
  userId: string,
  actionType: SurfaceActionType,
  entityId: string,
  occurrenceOrSeed: string
): string {
  const rawIdentifier = `${userId}:${actionType}:${entityId}:${occurrenceOrSeed}`;
  return createHash("sha256").update(rawIdentifier).digest("hex");
}
