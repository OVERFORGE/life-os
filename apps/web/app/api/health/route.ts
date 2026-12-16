import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectDB } from "@/server/db/connect";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const deep = req.nextUrl.searchParams.get("deep") === "1";

  if (deep) {
    try {
      await connectDB();
      if (mongoose.connection.readyState !== 1) {
        return NextResponse.json(
          { ok: false, status: "db_not_ready", readyState: mongoose.connection.readyState },
          { status: 503 }
        );
      }
    } catch (err: any) {
      return NextResponse.json(
        { ok: false, status: "db_error", error: err?.message || "Database unavailable" },
        { status: 503 }
      );
    }
  }

  return NextResponse.json(
    {
      ok: true,
      status: "healthy",
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    },
    { status: 200 }
  );
}
