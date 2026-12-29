import { GoogleAuth } from "google-auth-library";
import { DeviceRegistration } from "@/server/db/models/DeviceRegistrationModel";

let cachedAuthClient: GoogleAuth | null = null;
let cachedProjectId: string | null = null;

function getServiceAccountCreds(): { client_email: string; private_key: string; project_id: string } | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.client_email && parsed?.private_key && parsed?.project_id) {
      return parsed;
    }
  } catch {
    // Ignore malformed JSON
  }
  return null;
}

async function getFcmAccessToken(): Promise<{ token: string; projectId: string } | null> {
  const creds = getServiceAccountCreds();
  if (!creds) return null;

  if (!cachedAuthClient) {
    cachedAuthClient = new GoogleAuth({
      credentials: {
        client_email: creds.client_email,
        private_key: creds.private_key,
      },
      scopes: ["https://www.googleapis.com/auth/firebase.messaging"],
    });
    cachedProjectId = creds.project_id;
  }

  const client = await cachedAuthClient.getClient();
  const tokenRes = await client.getAccessToken();
  const accessToken = typeof tokenRes === "string" ? tokenRes : tokenRes?.token;
  if (!accessToken || !cachedProjectId) return null;
  return { token: accessToken, projectId: cachedProjectId };
}

export async function sendDataPushToUser(
  userId: string,
  dataPayload: Record<string, string>,
  notification?: { title: string; body: string }
): Promise<{ sent: number; configured: boolean }> {
  try {
    const configured = Boolean(
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() || process.env.FCM_SERVER_KEY?.trim()
    );
    const devices = await DeviceRegistration.find({
      userId,
      platform: "ANDROID",
      isActive: true,
      pushToken: { $nin: [null, ""] },
    })
      .select("pushToken")
      .lean();

    const tokens = devices
      .map((d: any) => String(d.pushToken || "").trim())
      .filter(Boolean);

    if (tokens.length === 0) {
      return { sent: 0, configured };
    }

    const v1Auth = await getFcmAccessToken();
    if (v1Auth) {
      let sent = 0;
      await Promise.all(
        tokens.map(async (token) => {
          try {
            const message: Record<string, any> = {
              token,
              data: dataPayload,
              android: { priority: "HIGH" },
            };
            if (notification) {
              message.notification = notification;
            }
            const res = await fetch(
              `https://fcm.googleapis.com/v1/projects/${v1Auth.projectId}/messages:send`,
              {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${v1Auth.token}`,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({ message }),
              }
            );
            if (res.ok) sent++;
          } catch {
            // Non-fatal single-device push error
          }
        })
      );
      return { sent, configured: true };
    }

    const legacyKey = process.env.FCM_SERVER_KEY?.trim();
    if (legacyKey) {
      const res = await fetch("https://fcm.googleapis.com/fcm/send", {
        method: "POST",
        headers: {
          Authorization: `key=${legacyKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          registration_ids: tokens,
          priority: "high",
          data: dataPayload,
          ...(notification ? { notification } : {}),
        }),
      });
      return { sent: res.ok ? tokens.length : 0, configured: true };
    }

    return { sent: 0, configured: false };
  } catch {
    return { sent: 0, configured: false };
  }
}

export async function sendAlarmSyncPushToUser(
  userId: string,
  syncVersion = Date.now()
): Promise<{ sent: number; configured: boolean }> {
  return sendDataPushToUser(userId, {
    type: "ALARM_SYNC",
    syncVersion: String(syncVersion),
    timestamp: String(Date.now()),
  });
}

export async function sendSurfaceSyncPushToUser(
  userId: string
): Promise<{ sent: number; configured: boolean }> {
  return sendDataPushToUser(userId, {
    type: "SURFACE_SYNC",
    timestamp: String(Date.now()),
  });
}
