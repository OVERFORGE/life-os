import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/server/db/connect";
import { requireAdminSession } from "@/lib/adminAuth";
import { OutboxEventModel } from "@/server/db/models/OutboxEventModel";
import { ConsumerProcessingLedgerModel } from "@/server/db/models/ConsumerProcessingLedgerModel";
import { MutationReceiptModel } from "@/server/db/models/MutationReceiptModel";
import { sanitizeTracePayload } from "@/features/admin/observability/traceSanitizer";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAdminSession();
  if (!auth.ok) return auth.response;

  try {
    await connectDB();
    const { searchParams } = new URL(req.url);
    const deliveryStatus = searchParams.get("status");
    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") || 40)));

    const outboxFilter: Record<string, any> = {};
    if (deliveryStatus && deliveryStatus !== "ALL") {
      outboxFilter.deliveryStatus = deliveryStatus;
    }

    const [outboxEvents, consumerLedger, mutationReceipts] = await Promise.all([
      OutboxEventModel.find(outboxFilter)
        .sort({ recordedAt: -1 })
        .limit(limit)
        .lean()
        .catch(() => []),
      ConsumerProcessingLedgerModel.find({})
        .sort({ processedAt: -1 })
        .limit(limit)
        .lean()
        .catch(() => []),
      MutationReceiptModel.find({})
        .sort({ appliedAt: -1 })
        .limit(limit)
        .lean()
        .catch(() => []),
    ]);

    return NextResponse.json(
      sanitizeTracePayload({
        outboxEvents,
        consumerLedger,
        mutationReceipts,
        summary: {
          outboxCount: outboxEvents.length,
          deadLetterCount: outboxEvents.filter((e: any) => e.deliveryStatus === "DEAD_LETTER").length,
          failedConsumers: consumerLedger.filter(
            (c: any) => c.status === "FAILED_RETRYABLE" || c.status === "FAILED_TERMINAL"
          ).length,
          receiptCount: mutationReceipts.length,
        },
      })
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to load event explorer data" },
      { status: 500 }
    );
  }
}
