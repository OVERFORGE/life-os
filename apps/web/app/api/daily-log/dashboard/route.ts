import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { DailyLog } from "@/server/db/models/DailyLog";

export async function GET() {
  const session = await getAuthSession();

  if (!session?.user || !(session.user as any).id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = (session.user as any).id;

  await connectDB();

  const logsDesc = await DailyLog.find({ userId })
    .sort({ date: -1 }) // newest first so limit(60) gets the most recent 60 days
    .limit(60)
    .lean();

  const logs = logsDesc.reverse(); // oldest -> newest for charts

  return NextResponse.json(logs);
}
