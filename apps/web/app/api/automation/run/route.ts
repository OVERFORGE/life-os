import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  runAutomation,
  createTraceContext,
  runWithTraceContext,
  withSpan,
  TracePersistenceService,
} from "@life-os/execution-kernel";
import { connectDB } from "@/server/db/connect";
import { getAuthSession } from "@/lib/auth";

/**
 * POST /api/automation/run
 * Triggered by Mobile App wake, Web Dashboard load, or external CRON.
 * Establishes a root TraceContext (surface: "automation") for full observability.
 */
export async function POST(req: Request) {
  let traceCtx: ReturnType<typeof createTraceContext> | null = null;
  let traceStatus: "COMPLETED" | "FAILED" = "FAILED";
  let terminationReason = "AUTOMATION_ERROR";

  try {
    await connectDB();

    // 1. Authenticate (optional fallback for CRON if secret is passed, but usually requires session)
    const session = await getAuthSession();
    let userId = (session?.user as any)?.id;

    // CRON Bypass
    const body = await req.clone().json().catch(() => ({}));
    if (
      !userId &&
      process.env.CRON_SECRET &&
      body?.cronSecret === process.env.CRON_SECRET &&
      body?.userId
    ) {
      userId = body.userId;
    }

    if (!userId) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    traceCtx = createTraceContext({
      requestId: req.headers.get("x-request-id")?.trim() || `req_auto_${crypto.randomUUID()}`,
      executionId: `exec_auto_${crypto.randomUUID()}`,
      userId: String(userId),
      surface: "automation",
    });

    const result = await runWithTraceContext(traceCtx, () =>
      withSpan(
        {
          layer: "kernel",
          component: "AutomationEngine",
          operation: "runAutomation",
          inputs: { userId: String(userId), trigger: body?.cronSecret ? "cron" : "session" },
        },
        async (span) => {
          const r = await runAutomation(String(userId));
          span.setOutput({ completed: true });
          return r;
        }
      )
    );

    traceStatus = "COMPLETED";
    terminationReason = "AUTOMATION_COMPLETED";
    return NextResponse.json({
      ...result,
      traceId: traceCtx.traceId,
      executionId: traceCtx.executionId,
    });
  } catch (error: any) {
    if (traceCtx) {
      traceCtx.errorCode = error?.code || error?.name || "AUTOMATION_ERROR";
      terminationReason = error?.message || "AUTOMATION_ERROR";
    }
    console.error("API Automation Error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  } finally {
    if (traceCtx) {
      await TracePersistenceService.getInstance()
        .persistTrace({
          ctx: traceCtx,
          status: traceStatus,
          routingStrategy: "SCHEDULED_AUTOMATION",
          terminationReason,
        })
        .catch(() => { });
    }
  }
}
