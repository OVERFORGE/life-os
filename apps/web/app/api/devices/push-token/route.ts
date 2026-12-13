import { NextRequest } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { apiSuccess, apiError } from "@/lib/apiResponse";
import { DeviceRegistration, type DevicePlatformType } from "@/server/db/models/DeviceRegistrationModel";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as { id?: string } | undefined)?.id;
    if (!userId) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    await connectDB();
    const body = await req.json();

    const pushToken = typeof body?.pushToken === "string" ? body.pushToken.trim() : "";
    if (!pushToken) {
      return apiError("pushToken is required", "VALIDATION_ERROR", 400);
    }

    const platform: DevicePlatformType =
      body?.platform === "IOS" || body?.platform === "DESKTOP" || body?.platform === "WEB"
        ? body.platform
        : "ANDROID";
    const deviceId =
      typeof body?.deviceId === "string" && body.deviceId.trim().length > 0
        ? body.deviceId.trim()
        : `${platform.toLowerCase()}-${pushToken.slice(-16)}`;

    const doc = await DeviceRegistration.findOneAndUpdate(
      { userId, deviceId },
      {
        $set: {
          userId,
          deviceId,
          platform,
          pushToken,
          deviceName: typeof body?.deviceName === "string" ? body.deviceName : undefined,
          appVersion: typeof body?.appVersion === "string" ? body.appVersion : undefined,
          isActive: true,
          lastSeenAt: new Date(),
        },
      },
      { upsert: true, new: true }
    );

    return apiSuccess({
      registered: true,
      deviceId: doc.deviceId,
      platform: doc.platform,
      pushTokenStored: Boolean(doc.pushToken),
      fcmConfigured: Boolean(process.env.FCM_SERVER_KEY || process.env.FIREBASE_SERVICE_ACCOUNT_JSON),
    });
  } catch (err: any) {
    console.error("POST /api/devices/push-token Error:", err);
    return apiError(err?.message || "Failed to store push token", "INTERNAL_ERROR", 500);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as { id?: string } | undefined)?.id;
    if (!userId) {
      return apiError("Unauthorized", "UNAUTHORIZED", 401);
    }

    await connectDB();
    const body = await req.json().catch(() => ({}));
    const deviceId = typeof body?.deviceId === "string" ? body.deviceId.trim() : "";
    const pushToken = typeof body?.pushToken === "string" ? body.pushToken.trim() : "";

    const filter: Record<string, unknown> = { userId };
    if (deviceId) filter.deviceId = deviceId;
    else if (pushToken) filter.pushToken = pushToken;

    await DeviceRegistration.updateMany(filter, { $set: { isActive: false, pushToken: null } });
    return apiSuccess({ deregistered: true });
  } catch (err: any) {
    console.error("DELETE /api/devices/push-token Error:", err);
    return apiError(err?.message || "Failed to deregister push token", "INTERNAL_ERROR", 500);
  }
}
