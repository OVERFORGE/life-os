/**
 * UserSafeErrorTranslator.ts
 *
 * Universal zero-leak error boundary for all user-facing surfaces
 * (GroundedResponseGenerator, IterativeActionDispatcher, ObjectiveVerificationEngine, SSE routes).
 * Raw error details stay in server logs and ExecutionTraceRecord.
 */

const INTERNAL_TECHNICAL_PATTERNS: RegExp[] = [
  /^[A-Z][A-Z0-9_]{4,}$/,
  /AMBIGUOUS_EXTERNAL/i,
  /Workflow incomplete/i,
  /Workflow terminated/i,
  /Unterminated string in JSON/i,
  /Unexpected token .* JSON/i,
  /JSON at position/i,
  /Failed to apply changes:/i,
  /\[INVALID_CAPABILITY_PARAMETERS\]/i,
  /\[UNREGISTERED_ACTION_TYPE\]/i,
  /not registered in the LifeOS capability catalog/i,
  /\bcoverageStatus\b/i,
  /\bREAD_EMPTY\b/,
  /\bCAPABILITY_EXECUTION_FAILED\b/,
  /\bPARTIAL_RESULT\b/,
  /\bOBJECTIVE_UNMET\b/,
  /Cast to ObjectId/i,
  /\bCastError\b/i,
  /\bTypeError\b/,
  /\bReferenceError\b/,
  /Cannot read properties of/i,
  /Cannot read property/i,
  /undefined is not/i,
  /null is not/i,
  /\bMongoServerError\b/i,
  /\bMongoError\b/i,
  /\bE11000\b/,
  /\bKERNEL_[A-Z_]+/,
  /\bVALIDATION_ERROR\b/i,
  /\bPath\s+`/,
  /\bINVALID_PARAMETER\b/i,
  /\bUNKNOWN_CAPABILITY_URN\b/i,
  /\badditionalProperties\b/i,
  /Validation failed/i,
  /\bschema\b/i,
  /exceeds maximum/i,
  /below minimum/i,
  /exceeds maxLength/i,
  /less than minLength/i,
  /Invalid type for/i,
  /Missing required parameter/i,
  /Unknown parameter/i,
  /Invalid value for\b/i,
  /is not in allowed enum/i,
  /Invalid referenceTime/i,
  /\bat Object\./,
  /\bat async\s+/,
  /\b(lifeos|productivity|wellness|health|commerce|mobility|shopping|travel|context)\.[a-z_]+\.[a-z_]+/i,
];

export function isInternalTechnicalError(raw: string): boolean {
  if (!raw || typeof raw !== "string") return false;
  return INTERNAL_TECHNICAL_PATTERNS.some((re) => re.test(raw.trim()));
}

export interface UserSafeErrorContext {
  actionType?: string;
  providerName?: string;
}

export function translateErrorForUser(
  rawError?: string | null,
  context?: UserSafeErrorContext
): string {
  const err = String(rawError || "").trim();
  const actionType = String(context?.actionType || "").toLowerCase();

  if (!err) {
    return "I wasn't able to finish that right now. Try once more or share a bit more detail.";
  }

  // Known user-safe domain messages with explicit prefixes
  if (err.includes("CONFLICT_REQUIRES_CLARIFICATION:")) {
    return err.replace(/^.*CONFLICT_REQUIRES_CLARIFICATION:\s*/, "");
  }
  if (err.includes("DUPLICATE_DETECTED:")) {
    return err.replace(/^.*DUPLICATE_DETECTED:\s*/, "");
  }

  // Unregistered capability catalog rejection
  if (/not registered in the LifeOS capability catalog/i.test(err)) {
    return "I don't have a direct tool for that specific action yet — tell me what you're trying to do and I'll handle it another way.";
  }

  // Goal proposal / confirmation gaps
  if (
    (actionType === "confirm_goal" || actionType === "revise_goal_proposal") &&
    /no pending/i.test(err)
  ) {
    return "I couldn't find an active draft to confirm. Tell me what you'd like to build and I'll draft it fresh.";
  }

  // Truncated/corrupt draft revision JSON
  if (/Unterminated string in JSON|Unexpected token .* JSON|JSON at position|Failed to apply changes/i.test(err)) {
    return "I hit a brief snag updating that draft. Try sending that tweak once more.";
  }

  // Invalid / hallucinated ObjectId cast errors
  if (/Cast to ObjectId|\bCastError\b/i.test(err)) {
    return "I couldn't match that specific item. Could you name it or try once more?";
  }

  // Missing entity ID hints
  if (/taskId is required|Target entity/i.test(err)) {
    return "Which task would you like me to update?";
  }
  if (/goalId is required/i.test(err)) {
    return "Which goal are you referring to?";
  }
  if (/sessionId is required/i.test(err)) {
    return "Which workout session would you like to update?";
  }

  // Null/TypeError/workflow crashes
  if (
    /Cannot read properties|Cannot read property|\bTypeError\b|\bReferenceError\b|Workflow terminated|Workflow incomplete/i.test(
      err
    )
  ) {
    return "I hit a brief snag finishing that step. Try sending that again.";
  }

  // Transient network / timeout / rate limit / ambiguous state
  if (
    /timed? ?out|ETIMEDOUT|ECONNRESET|429|rate limit|ambiguous[_ ]external|AMBIGUOUS_EXTERNAL_STATE|AMBIGUOUS_EXTERNAL_MUTATION/i.test(
      err
    )
  ) {
    return "Things took a little longer than expected — please try again in a moment.";
  }

  // Any other internal/technical error string or standalone enum code: never leak
  if (isInternalTechnicalError(err)) {
    if (
      actionType.includes("occurrence") ||
      actionType.includes("series") ||
      actionType.includes("temporal")
    ) {
      return "I wasn't able to update that schedule block. Could you confirm the start time or dates?";
    }
    if (context?.providerName) {
      return `I couldn't complete that with ${context.providerName} right now. Please try again.`;
    }
    return "I couldn't complete that right now. Try once more or tell me a bit more detail.";
  }

  // If the string is concise and non-technical, return it cleanly
  if (err.length <= 180) {
    return err;
  }

  return "I couldn't complete that right now. Try once more or share a bit more detail.";
}

/**
 * Final outbound sanitizer gate for assistant text.
 * Blocks standalone ALL_CAPS enums and scrubs accidental internal label leaks
 * from synthesized prose without harming normal Markdown content.
 */
export function sanitizeAssistantOutputText(text: string): string {
  const trimmed = String(text || "").trim();
  if (!trimmed) return "";

  if (isInternalTechnicalError(trimmed) && !trimmed.includes("\n")) {
    return translateErrorForUser(trimmed);
  }

  return trimmed
    .replace(/\s*[【\[]\s*step_[a-zA-Z0-9_-]+\s*[】\]]/g, "")
    .replace(/<br\s*\/?>/gi, "; ")
    .replace(/<\/?(b|strong|i|em|ul|li|p)>/gi, "")
    .replace(/\s*\(`?coverageStatus:\s*[A-Z_]+`?\)/gi, "")
    .replace(/`?coverageStatus:\s*[A-Z_]+`?/gi, "")
    .replace(/\bREAD_EMPTY\b/g, "no matching records")
    .replace(/\bCAPABILITY_EXECUTION_FAILED\b/g, "temporarily unavailable")
    .replace(/\bAMBIGUOUS_EXTERNAL_STATE\b/g, "a brief timeout")
    .replace(/\bExecution Evidence Package\b/gi, "your data")
    .replace(/\s*\(based on the evidence you provided\)/gi, "")
    .replace(/based on the evidence you provided/gi, "from what I found")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Rewrites internal 3rd-person reasoner diagnostics (e.g. REPORT_UNREALIZABLE)
 * into Aven's natural, warm first-person voice.
 */
export function translateUnrealizableForAven(
  rawReason?: string | null,
  _userRequest?: string | null
): string {
  const reason = String(rawReason || "").trim();
  const isThirdPersonOrInternal =
    !reason ||
    /\bthe user('?s)?\b/i.test(reason) ||
    /\bno completed steps\b/i.test(reason) ||
    /\bcurrent iteration\b/i.test(reason) ||
    /\bavailable capabilities\b/i.test(reason) ||
    /\bcannot be executed without clarification\b/i.test(reason) ||
    /\bcontext-dependent\b/i.test(reason) ||
    isInternalTechnicalError(reason);

  if (isThirdPersonOrInternal) {
    return "I want to make sure I grab the right items — which specific steps or tasks should I add or update for you?";
  }

  return sanitizeAssistantOutputText(reason);
}
