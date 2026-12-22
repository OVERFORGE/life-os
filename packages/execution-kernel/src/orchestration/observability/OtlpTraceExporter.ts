/**
 * OtlpTraceExporter.ts
 *
 * Optional, environment-gated OpenTelemetry OTLP/HTTP JSON exporter.
 * Disabled by default — requires both:
 *   LIFEOS_OTLP_EXPORT_ENABLED="true"
 *   OTEL_EXPORTER_OTLP_ENDPOINT="https://..."
 *
 * Uses standard fetch with a short timeout and fails open so telemetry
 * export can never impact authoritative execution outcomes.
 */

import type { TraceStepRecord } from "./TraceContext";

export interface OtlpExportInput {
  traceId: string;
  executionId: string;
  environment: string;
  surface: string;
  status: string;
  startedAtMs: number;
  endedAtMs: number;
  steps: TraceStepRecord[];
}

export function isOtlpExportEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return (
    env.LIFEOS_OTLP_EXPORT_ENABLED === "true" &&
    Boolean(env.OTEL_EXPORTER_OTLP_ENDPOINT && env.OTEL_EXPORTER_OTLP_ENDPOINT.trim())
  );
}

export function buildOtlpPayload(input: OtlpExportInput): Record<string, any> {
  const toNano = (ms: number) => `${Math.round(ms)}000000`;
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: "service.name", value: { stringValue: "lifeos-execution-kernel" } },
            { key: "deployment.environment", value: { stringValue: input.environment } },
          ],
        },
        scopeSpans: [
          {
            scope: { name: "lifeos.observability", version: "2.0.0" },
            spans: input.steps.map((s) => ({
              traceId: input.traceId,
              spanId: s.stepId,
              parentSpanId: s.parentSpanId || undefined,
              name: `${s.component}.${s.operation}`,
              kind: 1,
              startTimeUnixNano: toNano(s.startedAtMs),
              endTimeUnixNano: toNano(s.startedAtMs + s.durationMs),
              status: { code: s.status === "FAILED" ? 2 : 1, message: s.error || undefined },
              attributes: [
                { key: "lifeos.layer", value: { stringValue: s.layer } },
                { key: "lifeos.execution_id", value: { stringValue: input.executionId } },
                { key: "lifeos.surface", value: { stringValue: input.surface } },
                ...(s.errorCode
                  ? [{ key: "lifeos.error_code", value: { stringValue: s.errorCode } }]
                  : []),
              ],
            })),
          },
        ],
      },
    ],
  };
}

export async function exportTraceToOtlp(
  input: OtlpExportInput,
  options?: { timeoutMs?: number }
): Promise<{ exported: boolean; reason?: string }> {
  if (!isOtlpExportEnabled()) {
    return { exported: false, reason: "OTLP_DISABLED" };
  }
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT!.trim();
  const url = endpoint.endsWith("/v1/traces")
    ? endpoint
    : `${endpoint.replace(/\/+$/, "")}/v1/traces`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 2000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildOtlpPayload(input)),
      signal: controller.signal,
    });
    return { exported: res.ok, reason: res.ok ? undefined : `HTTP_${res.status}` };
  } catch (err: any) {
    return { exported: false, reason: err?.message || "OTLP_EXPORT_ERROR" };
  } finally {
    clearTimeout(timer);
  }
}
