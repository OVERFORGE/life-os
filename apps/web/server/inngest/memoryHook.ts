import { DurableMemoryJobQueue } from "@life-os/execution-kernel";
import { inngest } from "@/lib/inngest/client";

let registered = false;
let localSweepInFlight = false;
let lastLocalSweepAt = 0;
const LOCAL_SWEEP_COOLDOWN_MS = 30_000;

export function shouldRunLocalMemoryFallback(
  env: Record<string, string | undefined> = process.env
): boolean {
  if (env.NODE_ENV === "production") return false;
  if (env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME || env.K_SERVICE) return false;
  if (env.INNGEST_EVENT_KEY || env.INNGEST_DEV) return false;
  return true;
}

/**
 * Throttled, non-blocking local-dev sweeper for due PENDING/FAILED memory jobs
 * so transient extraction failures recover automatically without Inngest cron.
 */
export function triggerLocalMemorySweepIfDue(options: { delayMs?: number } = {}): void {
  if (
    !shouldRunLocalMemoryFallback() ||
    process.env.NODE_ENV === "test" ||
    Boolean(process.env.LIFEOS_DISABLE_LOCAL_SWEEPER)
  ) {
    return;
  }
  if (localSweepInFlight || Date.now() - lastLocalSweepAt < LOCAL_SWEEP_COOLDOWN_MS) {
    return;
  }

  const runSweep = async () => {
    if (localSweepInFlight || Date.now() - lastLocalSweepAt < LOCAL_SWEEP_COOLDOWN_MS) {
      return;
    }
    localSweepInFlight = true;
    lastLocalSweepAt = Date.now();
    try {
      await DurableMemoryJobQueue.getInstance().sweepAndProcessDueJobs({
        maxJobs: 3,
        maxAgeMs: 30 * 60 * 1000,
        backfillEmbeddings: false,
      });
    } catch {
      // Non-blocking local maintenance sweep
    } finally {
      localSweepInFlight = false;
    }
  };

  if (options.delayMs && options.delayMs > 0) {
    const timer = setTimeout(() => {
      void runSweep();
    }, options.delayMs);
    if (typeof (timer as any).unref === "function") {
      (timer as any).unref();
    }
  } else {
    void runSweep();
  }
}

export function registerMemoryInngestHook(): void {
  if (registered) return;
  registered = true;

  triggerLocalMemorySweepIfDue({ delayMs: 1500 });

  DurableMemoryJobQueue.getInstance().setEventDispatcher(async (job) => {
    if (shouldRunLocalMemoryFallback()) {
      const processed = await DurableMemoryJobQueue.getInstance().processJob(job.jobId);
      if (
        processed.status === "FAILED" &&
        processed.attempts < processed.maxAttempts &&
        process.env.NODE_ENV !== "test"
      ) {
        const delayMs = Math.max(
          1500,
          Math.min(15_000, (processed.nextRetryTimestamp || Date.now() + 2500) - Date.now())
        );
        const timer = setTimeout(() => {
          void DurableMemoryJobQueue.getInstance()
            .processJob(job.jobId)
            .catch(() => {});
        }, delayMs);
        if (typeof (timer as any).unref === "function") {
          (timer as any).unref();
        }
      }
      triggerLocalMemorySweepIfDue();
      return;
    }

    try {
      await inngest.send({
        name: "lifeos/memory.turn_committed",
        data: {
          jobId: job.jobId,
          userId: job.userId,
          conversationId: job.conversationId,
          requestId: (job as any).requestId,
          executionId: (job as any).executionId,
          traceId: (job as any).traceId,
          parentTraceId: (job as any).parentTraceId,
        },
      });
    } catch (err) {
      if (process.env.NODE_ENV !== "production" && !process.env.VERCEL) {
        await DurableMemoryJobQueue.getInstance().processJob(job.jobId);
        return;
      }
      throw err;
    }
  });
}
