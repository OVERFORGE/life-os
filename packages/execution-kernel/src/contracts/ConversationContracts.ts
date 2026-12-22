/**
 * ConversationContracts.ts
 *
 * Canonical request input contract shared by ConversationService, API routes,
 * and simulation drivers. Extracted from legacy KernelEngine.ts.
 */

export interface HandleInput {
  userId: string;
  userName?: string;
  conversationId?: string;
  requestId?: string;
  message: string;
  model?: string;
  mode?: string;
  streamFormat?: "events" | "raw";
  timezone?: string;
  referenceTimeMs?: number;
  incognito?: boolean;
  interactionChannel?: "text" | "voice";
  voiceTurnContext?: {
    wasInterrupted?: boolean;
    spokenPrefix?: string;
    unspokenRemainder?: string;
    sessionState?: "active" | "interrupted" | "holding";
  };
  abortSignal?: AbortSignal;
  surfaceContext?: {
    activeExecutionTitle?: string;
    activeExecutionCategory?: string;
    currentInteractionMode?: string;
    sourceSurface?: string;
  };
}
