import { NextRequest } from "next/server";
import { connectDB } from "@/server/db/connect";
import { requireAdminSession } from "@/lib/adminAuth";
import { ExecutionTraceRecordModel } from "@/server/db/models/ExecutionTraceRecordModel";
import { traceLiveEventBus, type TraceLiveEvent } from "@life-os/execution-kernel";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession();
  if (!auth.ok) return auth.response;

  await connectDB();

  const { searchParams } = new URL(req.url);
  const lastEventIdHeader = req.headers.get("last-event-id");
  const sinceSeqParam = searchParams.get("sinceSeq") || lastEventIdHeader || "0";
  const initialSinceSeq = Number.parseInt(sinceSeqParam, 10) || 0;

  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | null = null;
  let unsubscribeLive: (() => void) | null = null;
  let lastSeenIso = new Date(Date.now() - 5000).toISOString();
  const seenSeqs = new Set<number>();

  const stream = new ReadableStream({
    async start(controller) {
      const sendEvent = (payload: any, id?: number) => {
        try {
          if (controller.desiredSize !== null && controller.desiredSize <= 0) {
            // Backpressure guard: drop oldest/live update rather than growing memory unbounded
            return;
          }
          const idLine = id !== undefined ? `id: ${id}\n` : "";
          controller.enqueue(encoder.encode(`${idLine}data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          // Stream closed
        }
      };

      const emitLiveEvent = (ev: TraceLiveEvent) => {
        if (seenSeqs.has(ev.seq)) return;
        seenSeqs.add(ev.seq);
        if (seenSeqs.size > 1000) {
          const oldest = seenSeqs.values().next().value;
          if (oldest !== undefined) seenSeqs.delete(oldest);
        }
        sendEvent({ type: "live_span", event: ev }, ev.seq);
      };

      // Replay missed incremental span events on reconnect
      for (const missed of traceLiveEventBus.getSince(initialSinceSeq)) {
        emitLiveEvent(missed);
      }

      // Subscribe to incremental span_started / span_completed / trace_finalized events
      unsubscribeLive = traceLiveEventBus.subscribe(emitLiveEvent);

      const pushBatch = async () => {
        try {
          const docs = await ExecutionTraceRecordModel.find({
            updatedAt: { $gt: new Date(lastSeenIso) },
          })
            .sort({ startedAt: -1 })
            .limit(20)
            .select(
              "traceId parentTraceId requestId executionId userId environment surface status routingStrategy terminationReason startedAt durationMs userMessagePreview langsmithUrl updatedAt"
            )
            .lean();

          if (docs.length > 0) {
            const newest = docs.reduce((max: Date, d: any) => {
              const dt = new Date(d.updatedAt || d.startedAt);
              return dt > max ? dt : max;
            }, new Date(lastSeenIso));
            lastSeenIso = newest.toISOString();
            sendEvent({ type: "traces_update", traces: docs });
          } else {
            try {
              controller.enqueue(encoder.encode(`: keepalive\n\n`));
            } catch { }
          }
        } catch { }
      };

      await pushBatch();
      timer = setInterval(pushBatch, 2000);

      req.signal.addEventListener("abort", () => {
        if (timer) clearInterval(timer);
        if (unsubscribeLive) unsubscribeLive();
        try {
          controller.close();
        } catch { }
      });
    },
    cancel() {
      if (timer) clearInterval(timer);
      if (unsubscribeLive) unsubscribeLive();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
