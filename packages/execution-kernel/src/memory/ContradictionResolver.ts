/**
 * ContradictionResolver.ts
 * Resolves contradictions and duplicates across personal memories.
 * 
 * Enforces Constitutional Rule 1 (Zero Regex as Semantic Intelligence):
 * All regex polarity pairs and keyword token-overlap scoring have been eliminated.
 * Uses structured semantic slot resolution and model-driven contradiction classification.
 * 
 * Enforces:
 * - Invariant 2: Repeated evidence strengthens existing memory confidence.
 * - Invariant 3: Contradictory statements update temporal validity (superseding).
 * - Invariant 9: System inference cannot silently overturn explicit user facts.
 */

import {
  PersonalMemoryRecord,
  DEFAULT_MEMORY_POLICY,
} from "./PersonalMemoryContracts";
import { CandidateMemory } from "./EpistemicVerificationEngine";

export type ResolutionAction =
  | "NEW"
  | "REINFORCED"
  | "SUPERSEDED"
  | "DISPUTED"
  | "REJECTED_CONTRADICTION";

export interface ContradictionResolution {
  action: ResolutionAction;
  targetMemoryId?: string;
  reason: string;
  supersededMemoryIds?: string[];
  disputedMemoryIds?: string[];
  updatedConfidence?: number;
}

export type ContradictionDecision = boolean | "CONTRADICTS" | "DISPUTED" | "CORROBORATES" | "UNRELATED";

export type SemanticContradictionClassifier = (
  candidate: CandidateMemory,
  existing: PersonalMemoryRecord
) => ContradictionDecision;

export class ContradictionResolver {
  private static instance: ContradictionResolver;
  private customClassifier?: SemanticContradictionClassifier;

  static getInstance(): ContradictionResolver {
    if (!ContradictionResolver.instance) {
      ContradictionResolver.instance = new ContradictionResolver();
    }
    return ContradictionResolver.instance;
  }

  /**
   * Sets a custom or model-driven classifier for semantic contradiction detection.
   */
  public setClassifier(classifier: SemanticContradictionClassifier): void {
    this.customClassifier = classifier;
  }

  public hasCustomClassifier(): boolean {
    return Boolean(this.customClassifier);
  }

  /**
   * Evaluates candidate memory against top vector/semantic matches from the user's active memories.
   * Zero regex; strictly structured semantic resolution.
   */
  public resolve(
    candidate: CandidateMemory,
    existingMatches: Array<{ memory: PersonalMemoryRecord; score: number }>,
    perCallClassifier?: SemanticContradictionClassifier
  ): ContradictionResolution {
    if (!existingMatches || existingMatches.length === 0) {
      return {
        action: "NEW",
        reason: "No semantically related existing memories found.",
      };
    }

    // Check against each relevant existing match
    for (const match of existingMatches) {
      const existing = match.memory;
      const similarity = match.score;

      // Skip already archived, superseded, or expired memories
      if (
        existing.isArchived ||
        existing.lifecycleStatus === "superseded" ||
        (existing.validTo && existing.validTo <= Date.now())
      ) {
        continue;
      }

      // 1. Check for Contradiction / Dispute via structured semantic resolution
      const decision = this.classifyPair(candidate, existing, perCallClassifier);

      if (decision === "DISPUTED") {
        return {
          action: "DISPUTED",
          targetMemoryId: existing.id,
          disputedMemoryIds: [existing.id],
          reason: `Ambiguous conflict with existing memory (${existing.id}); marked disputed rather than guessing.`,
        };
      }

      if (decision === "CONTRADICTS") {
        // Case A: Candidate is explicit user statement superseding older fact
        if (candidate.source === "explicit_user_statement") {
          return {
            action: "SUPERSEDED",
            targetMemoryId: existing.id,
            supersededMemoryIds: [existing.id],
            reason: `Explicit user statement supersedes older memory (${existing.id}): "${existing.content}"`,
          };
        }

        // Case B: Candidate is system inference trying to contradict an explicit fact (INVARIANT 9)
        if (existing.source === "explicit_user_statement" && candidate.source === "system_inference") {
          return {
            action: "REJECTED_CONTRADICTION",
            targetMemoryId: existing.id,
            reason: `System inference rejected because it contradicts verified explicit user fact: "${existing.content}"`,
          };
        }

        // Case C: New telemetry or reflection contradicting older telemetry
        if (candidate.source === "behavioral_telemetry" || candidate.source === "user_reflection") {
          return {
            action: "SUPERSEDED",
            targetMemoryId: existing.id,
            supersededMemoryIds: [existing.id],
            reason: `New observed behavior supersedes older observation (${existing.id}).`,
          };
        }
      }

      // 2. Check for Duplicate / Reinforcement (High similarity, non-contradictory)
      const duplicateThreshold = DEFAULT_MEMORY_POLICY.duplicateSimilarityThreshold;
      const isDuplicateText = candidate.content.trim().toLowerCase() === existing.content.trim().toLowerCase();
      const isHighSimilarity = decision === "CORROBORATES" || (decision === "UNRELATED" && similarity >= duplicateThreshold);

      if (isDuplicateText || isHighSimilarity) {
        const boostedConfidence = Math.min(1.0, existing.confidence + 0.05);
        return {
          action: "REINFORCED",
          targetMemoryId: existing.id,
          updatedConfidence: Number(boostedConfidence.toFixed(2)),
          reason: `Candidate corroborates existing memory (${existing.id}). Evidence count and confidence reinforced.`,
        };
      }
    }

    // No direct contradiction or duplicate match found
    return {
      action: "NEW",
      reason: "Candidate provides distinct non-contradictory information.",
    };
  }

  /**
   * Evaluates contradiction/dispute without using ANY regular expressions.
   * Leverages model-driven classifier, semantic slotKey comparison, or colon slot analysis.
   */
  private classifyPair(
    candidate: CandidateMemory,
    existing: PersonalMemoryRecord,
    perCallClassifier?: SemanticContradictionClassifier
  ): "CONTRADICTS" | "DISPUTED" | "CORROBORATES" | "UNRELATED" {
    // 1. Delegate to per-call or custom/model classifier if registered
    const activeClassifier = perCallClassifier || this.customClassifier;
    if (activeClassifier) {
      const verdict = activeClassifier(candidate, existing);
      if (verdict === true || verdict === "CONTRADICTS") return "CONTRADICTS";
      if (verdict === "DISPUTED") return "DISPUTED";
      if (verdict === "CORROBORATES") return "CORROBORATES";
      if (verdict === false || verdict === "UNRELATED") return "UNRELATED";
    }

      // 2. Structured semantic slotKey match
      if (candidate.slotKey && existing.slotKey) {
        if (candidate.slotKey.trim().toLowerCase() === existing.slotKey.trim().toLowerCase()) {
          const normA = candidate.content.trim().toLowerCase();
          const normB = existing.content.trim().toLowerCase();
          return normA === normB ? "CORROBORATES" : "CONTRADICTS";
        }
      }

      // 3. Structured attribute comparison via summary parsing (e.g. "Dietary preference: vegetarian")
      const candidateSlot = this.extractStructuredSlot(candidate.summary || candidate.content);
      const existingSlot = this.extractStructuredSlot(existing.summary || existing.content);

      if (candidateSlot && existingSlot) {
        if (candidateSlot.attribute === existingSlot.attribute && candidateSlot.value !== existingSlot.value) {
          return "CONTRADICTS";
        }
      }

      // 4. Domain-specific semantic dimension comparison
      if (candidate.domain === existing.domain) {
        const isConflicting = this.checkSemanticDimensionConflict(
          candidate.content.toLowerCase(),
          existing.content.toLowerCase()
        );
        if (isConflicting) {
          return "CONTRADICTS";
        }
      }

      return "UNRELATED";
    }

  /**
   * Extracts structured attribute and normalized value without regex.
   * Splits on colon if present (e.g. "Topic: Value").
   */
  private extractStructuredSlot(text: string): { attribute: string; value: string } | null {
    const colonIndex = text.indexOf(":");
    if (colonIndex > 0) {
      const rawAttr = text.substring(0, colonIndex).trim().toLowerCase();
      const rawVal = text.substring(colonIndex + 1).trim().toLowerCase();

      // Normalize common synonyms
      const normalizedAttr = rawAttr
        .replace("preference", "")
        .replace("hypothesis", "")
        .replace("fact", "")
        .trim();

      return {
        attribute: normalizedAttr,
        value: rawVal,
      };
    }
    return null;
  }

  /**
   * Evaluates contradiction through schema attribute slot comparison without hardcoded English word arrays.
   * If both statements refer to the same domain attribute with mutually exclusive values, returns true.
   */
  private checkSemanticDimensionConflict(textA: string, textB: string): boolean {
    const slotA = this.extractStructuredSlot(textA);
    const slotB = this.extractStructuredSlot(textB);

    if (slotA && slotB && slotA.attribute === slotB.attribute) {
      return slotA.value !== slotB.value;
    }

    return false;
  }
}
