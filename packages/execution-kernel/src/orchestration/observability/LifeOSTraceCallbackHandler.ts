import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import type { Serialized } from "@langchain/core/load/serializable";
import type { LLMResult } from "@langchain/core/outputs";
import { recordTraceLlmCall, recordTraceStep } from "./TraceContext";
import { sanitizeTracePayload } from "./TracePrivacy";

interface PendingSpan {
  name: string;
  startedAtMs: number;
  inputs?: any;
  model?: string;
}

const NOISY_INTERNAL_CHAIN_NAMES = new Set([
  "LangGraph",
  "__start__",
  "__end__",
  "RunnableLambda",
  "RunnableSequence",
]);

function isNoisyInternalChain(name: string, metadata?: Record<string, unknown>): boolean {
  if (metadata?.langgraph_node) {
    return false;
  }
  if (NOISY_INTERNAL_CHAIN_NAMES.has(name)) return true;
  if (name.startsWith("ChannelWrite") || name.startsWith("Branch<") || name.startsWith("Runnable")) {
    return true;
  }
  return false;
}

function summarizeGraphPayload(payload: Record<string, unknown> | undefined): any {
  if (!payload || typeof payload !== "object") return payload;
  const out: Record<string, any> = {};
  for (const [key, val] of Object.entries(payload)) {
    if (key === "lifeContext" && val && typeof val === "object") {
      const lc = val as any;
      out.lifeContext = {
        hasSummary: Boolean(lc.systemPromptContextSummary),
        missingDomains: lc.missingDomains,
        activeTasksCount: Array.isArray(lc.tasks?.active) ? lc.tasks.active.length : undefined,
      };
    } else if (key === "loadedState" && val && typeof val === "object") {
      out.loadedState = {
        recentMessagesCount: Array.isArray((val as any).recentMessages)
          ? (val as any).recentMessages.length
          : 0,
        hasStm: Boolean((val as any).stm),
      };
    } else if (key === "tailoredContext" && val && typeof val === "object") {
      const tc = val as any;
      out.tailoredContext = {
        selectedDomains: tc.selectedDomains,
        charCount: typeof tc.serializedContext === "string" ? tc.serializedContext.length : 0,
      };
    } else if (key === "semanticTurn" && val && typeof val === "object") {
      const st = val as any;
      out.semanticTurn = {
        primaryClassification: st.primaryClassification,
        ambiguityStatus: st.ambiguityStatus,
        operationsCount: Array.isArray(st.operations) ? st.operations.length : 0,
        operations: st.operations,
        relevanceDomains: st.relevanceDomains,
      };
    } else if (key === "responsePayload" && val && typeof val === "object") {
      const rp = val as any;
      out.responsePayload = {
        routingDecision: rp.routingDecision,
        actionsExecuted: rp.actionsExecuted,
        workspaceStatus: rp.workspaceStatus,
        terminationReason: rp.terminationReason,
        response: rp.response,
      };
    } else {
      out[key] = val;
    }
  }
  return sanitizeTracePayload(out);
}

/**
 * LifeOSTraceCallbackHandler
 *
 * Bridges meaningful LangGraph node transitions, LangChain LLM calls, and Kernel tools
 * directly into the active TraceContext with bounded, sanitized payloads.
 */
export class LifeOSTraceCallbackHandler extends BaseCallbackHandler {
  name = "LifeOSTraceCallbackHandler";
  private spans = new Map<string, PendingSpan>();

  async handleChainStart(
    chain: Serialized,
    inputs: Record<string, unknown>,
    runId: string,
    _parentRunId?: string,
    _tags?: string[],
    metadata?: Record<string, unknown>,
    _runType?: string,
    name?: string
  ) {
    const rawName = String(
      metadata?.langgraph_node || name || chain?.id?.[chain.id.length - 1] || "chain"
    );
    if (isNoisyInternalChain(rawName, metadata)) {
      return;
    }
    this.spans.set(runId, {
      name: rawName,
      startedAtMs: Date.now(),
      inputs: summarizeGraphPayload(inputs),
    });
  }

  async handleChainEnd(outputs: Record<string, unknown>, runId: string) {
    const span = this.spans.get(runId);
    if (!span) return;
    this.spans.delete(runId);
    recordTraceStep({
      layer: "langgraph",
      component: "LifeOSOrchestrationGraph",
      operation: span.name,
      status: "COMPLETED",
      startedAtMs: span.startedAtMs,
      durationMs: Date.now() - span.startedAtMs,
      inputs: span.inputs,
      decision: (outputs as any)?.routeTarget
        ? {
            routeTarget: (outputs as any).routeTarget,
            routingDecision: (outputs as any).routingDecision,
            routingCategory: (outputs as any).routingEval?.category,
          }
        : undefined,
      outputs: summarizeGraphPayload(outputs),
    });
  }

  async handleChainError(err: any, runId: string) {
    const span = this.spans.get(runId);
    if (!span) return;
    this.spans.delete(runId);
    recordTraceStep({
      layer: "langgraph",
      component: "LifeOSOrchestrationGraph",
      operation: span.name,
      status: "FAILED",
      startedAtMs: span.startedAtMs,
      durationMs: Date.now() - span.startedAtMs,
      inputs: span.inputs,
      error: err?.message || String(err),
    });
  }

  async handleLLMStart(
    llm: Serialized,
    prompts: string[],
    runId: string,
    _parentRunId?: string,
    extraParams?: Record<string, unknown>
  ) {
    const model = String(
      (extraParams as any)?.invocation_params?.model ||
        llm?.id?.[llm.id.length - 1] ||
        "lifeos_llm"
    );
    this.spans.set(runId, {
      name: model,
      model,
      startedAtMs: Date.now(),
      inputs: prompts?.[0] || "",
    });
  }

  async handleLLMEnd(output: LLMResult, runId: string) {
    const span = this.spans.get(runId);
    if (!span) return;
    this.spans.delete(runId);
    const text = output?.generations?.[0]?.[0]?.text || "";
    recordTraceLlmCall({
      model: span.model || span.name,
      provider: "lifeos_groq_gemini",
      promptPreview: span.inputs,
      responsePreview: text,
      startedAtMs: span.startedAtMs,
      durationMs: Date.now() - span.startedAtMs,
    });
  }

  async handleLLMError(err: any, runId: string) {
    const span = this.spans.get(runId);
    if (!span) return;
    this.spans.delete(runId);
    recordTraceLlmCall({
      model: span.model || span.name,
      provider: "lifeos_groq_gemini",
      promptPreview: span.inputs,
      startedAtMs: span.startedAtMs,
      durationMs: Date.now() - span.startedAtMs,
      error: err?.message || String(err),
    });
  }

  async handleToolStart(tool: Serialized, input: string, runId: string) {
    const toolName = tool?.id?.[tool.id.length - 1] || "kernel_tool";
    this.spans.set(runId, {
      name: String(toolName),
      startedAtMs: Date.now(),
      inputs: input,
    });
  }

  async handleToolEnd(output: string, runId: string) {
    const span = this.spans.get(runId);
    if (!span) return;
    this.spans.delete(runId);
    recordTraceStep({
      layer: "kernel",
      component: "LangChainToolBridge",
      operation: span.name,
      status: "COMPLETED",
      startedAtMs: span.startedAtMs,
      durationMs: Date.now() - span.startedAtMs,
      inputs: span.inputs,
      outputs: output,
    });
  }

  async handleToolError(err: any, runId: string) {
    const span = this.spans.get(runId);
    if (!span) return;
    this.spans.delete(runId);
    recordTraceStep({
      layer: "kernel",
      component: "LangChainToolBridge",
      operation: span.name,
      status: "FAILED",
      startedAtMs: span.startedAtMs,
      durationMs: Date.now() - span.startedAtMs,
      inputs: span.inputs,
      error: err?.message || String(err),
    });
  }
}
