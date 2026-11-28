import crypto from "node:crypto";
import { Client, RunTree } from "langsmith";
import { LangChainTracer } from "@langchain/core/tracers/tracer_langchain";
import { sanitizeTracePayload } from "./TracePrivacy";

let cachedClient: Client | null = null;
let cachedClientKey = "";
let cachedProjectBaseUrl: string | null = null;

export function isLangSmithEnabled(): boolean {
  const inNodeTest =
    process.env.NODE_ENV === "test" || Boolean(process.env.NODE_TEST_CONTEXT);
  if (inNodeTest && process.env.ENABLE_LANGSMITH_IN_TESTS !== "true") {
    return false;
  }
  const flag =
    process.env.LANGSMITH_TRACING === "true" ||
    process.env.LANGCHAIN_TRACING_V2 === "true";
  const key = (process.env.LANGSMITH_API_KEY || process.env.LANGCHAIN_API_KEY || "").trim();
  return flag && key.length > 0;
}

export function getLangSmithApiKey(): string {
  return (process.env.LANGSMITH_API_KEY || process.env.LANGCHAIN_API_KEY || "").trim();
}

export function getLangSmithEndpoint(): string {
  return (
    process.env.LANGSMITH_ENDPOINT ||
    process.env.LANGCHAIN_ENDPOINT ||
    "https://api.smith.langchain.com"
  ).trim();
}

export function getLangSmithProject(): string {
  return (
    process.env.LANGSMITH_PROJECT ||
    process.env.LANGCHAIN_PROJECT ||
    "life-os"
  ).trim();
}

export function generateLangSmithUuid(): string {
  return crypto.randomUUID();
}

export function syncLangSmithEnv(): void {
  if (process.env.LANGSMITH_TRACING === "true" && !process.env.LANGCHAIN_TRACING_V2) {
    process.env.LANGCHAIN_TRACING_V2 = "true";
  }
  if (process.env.LANGSMITH_API_KEY && !process.env.LANGCHAIN_API_KEY) {
    process.env.LANGCHAIN_API_KEY = process.env.LANGSMITH_API_KEY;
  }
  if (process.env.LANGSMITH_PROJECT && !process.env.LANGCHAIN_PROJECT) {
    process.env.LANGCHAIN_PROJECT = process.env.LANGSMITH_PROJECT;
  }
  if (process.env.LANGSMITH_ENDPOINT && !process.env.LANGCHAIN_ENDPOINT) {
    process.env.LANGCHAIN_ENDPOINT = process.env.LANGSMITH_ENDPOINT;
  }
}

export function getLangSmithClient(): Client | null {
  if (!isLangSmithEnabled()) return null;
  syncLangSmithEnv();
  const apiKey = getLangSmithApiKey();
  const apiUrl = getLangSmithEndpoint();
  const cacheSig = `${apiUrl}:${apiKey.slice(0, 8)}:${apiKey.length}`;
  if (!cachedClient || cachedClientKey !== cacheSig) {
    cachedClient = new Client({
      apiUrl,
      apiKey,
      timeout_ms: 5000,
      callerOptions: { maxRetries: 1 },
      anonymizer: (values) => sanitizeTracePayload(values),
    });
    cachedClientKey = cacheSig;
    cachedProjectBaseUrl = null;
  }
  return cachedClient;
}

export function createLangChainTracer(metadata?: Record<string, any>, tags?: string[]): LangChainTracer | null {
  const client = getLangSmithClient();
  if (!client) return null;
  return new LangChainTracer({
    projectName: getLangSmithProject(),
    client,
    metadata: metadata ? sanitizeTracePayload(metadata) : undefined,
    tags,
  });
}

export async function flushLangSmithTraces(timeoutMs = 2000): Promise<void> {
  const client = cachedClient;
  if (!client) return;
  try {
    await Promise.race([
      client.awaitPendingTraceBatches(),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch (_) {
    // Fail-open
  }
}

export async function resolveLangSmithProjectBaseUrl(): Promise<string | null> {
  if (cachedProjectBaseUrl) return cachedProjectBaseUrl;
  const client = getLangSmithClient();
  if (!client) return null;
  try {
    const url = await Promise.race([
      client.getProjectUrl({ projectName: getLangSmithProject() }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
    ]);
    if (url) {
      cachedProjectBaseUrl = url;
      return url;
    }
  } catch (_) { }
  return null;
}

export function buildLangSmithRunUrl(runId: string, projectBaseUrl?: string | null): string {
  if (projectBaseUrl) {
    return `${projectBaseUrl.replace(/\/$/, "")}/r/${encodeURIComponent(runId)}`;
  }
  const project = encodeURIComponent(getLangSmithProject());
  return `https://smith.langchain.com/o/default/projects/p/${project}/r/${encodeURIComponent(runId)}`;
}

/**
 * Starts a fail-open LangSmith RunTree for non-graph direct callers
 * (e.g. /api/kernel/dispatch, linked Outbox/Inngest worker runs).
 */
export async function startDirectLangSmithRun(params: {
  name: string;
  runType?: "chain" | "tool" | "llm";
  inputs?: Record<string, any>;
  metadata?: Record<string, any>;
  tags?: string[];
}): Promise<{ runId?: string; url?: string; finish: (outputs?: Record<string, any>, error?: string) => Promise<void> }> {
  const client = getLangSmithClient();
  if (!client) {
    return {
      finish: async () => { },
    };
  }

  try {
    const runId = generateLangSmithUuid();
    const run = new RunTree({
      id: runId,
      name: params.name,
      run_type: params.runType || "chain",
      project_name: getLangSmithProject(),
      client,
      inputs: sanitizeTracePayload(params.inputs || {}),
      extra: { metadata: sanitizeTracePayload(params.metadata || {}) },
      tags: params.tags,
    });
    await run.postRun();
    const baseUrl = await resolveLangSmithProjectBaseUrl();
    const url = buildLangSmithRunUrl(runId, baseUrl);

    return {
      runId,
      url,
      finish: async (outputs?: Record<string, any>, error?: string) => {
        try {
          await run.end({
            outputs: outputs ? sanitizeTracePayload(outputs) : undefined,
            error: error ? String(sanitizeTracePayload(error)) : undefined,
          });
          await run.patchRun();
          await flushLangSmithTraces();
        } catch (_) {
          // Fail-open
        }
      },
    };
  } catch (_) {
    return {
      finish: async () => { },
    };
  }
}
