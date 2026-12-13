import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/server/db/connect";
import { getAuthSession } from "@/lib/auth";
import { UserProviderConnection } from "@/server/db/models/UserProviderConnection";
import { CredentialVault } from "@life-os/execution-kernel";
import { decodeOAuthState, renderConnectionCallbackHtml } from "@/server/auth/oauthState";

const GOOGLE_PROVIDER_IDS = [
  { providerId: "google_calendar", displayName: "Google Calendar" },
  { providerId: "google_tasks", displayName: "Google Tasks" },
  { providerId: "gmail", displayName: "Gmail" },
  { providerId: "google_drive", displayName: "Google Drive" },
  { providerId: "google_contacts", displayName: "Google Contacts" },
  { providerId: "google_fit", displayName: "Google Fit" },
];

export async function GET(req: NextRequest) {
  const rawHost = req.headers.get("host") || "localhost:3000";
  const protocol = rawHost.includes("localhost") || rawHost.includes("127.0.0.1") ? "http" : "https";
  const baseUrl = `${protocol}://${rawHost}`;

  try {
    const { searchParams } = new URL(req.url);
    const code = searchParams.get("code");
    const error = searchParams.get("error");
    const state = searchParams.get("state");

    if (error || !code) {
      return NextResponse.redirect(`${baseUrl}/settings/connections?error=${encodeURIComponent(error || "Google access was not granted")}`);
    }

    await connectDB();

    const session = await getAuthSession();
    const decodedState = decodeOAuthState(state);
    if (!decodedState.valid || !decodedState.userId) {
      return NextResponse.json({ error: "Invalid or expired OAuth state" }, { status: 403 });
    }
    const sessionUserId = (session?.user as any)?.id;
    if (sessionUserId && sessionUserId !== decodedState.userId) {
      return NextResponse.json({ error: "OAuth session user mismatch" }, { status: 403 });
    }
    const userId = decodedState.userId;
    const source = decodedState.source;

    let clientId = process.env.GOOGLE_CLIENT_ID;
    let clientSecret = process.env.GOOGLE_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      const existingConn = await UserProviderConnection.findOne({
        userId,
        providerId: { $in: GOOGLE_PROVIDER_IDS.map((p) => p.providerId) },
      }).lean();

      if (existingConn?.preferences) {
        const prefs = existingConn.preferences instanceof Map ? Object.fromEntries(existingConn.preferences) : existingConn.preferences;
        if (!clientId && prefs.clientId) clientId = prefs.clientId;
        if (!clientSecret && prefs.clientSecret) clientSecret = CredentialVault.decrypt(prefs.clientSecret);
      }
    }

    if (!clientId || !clientSecret) {
      return NextResponse.redirect(`${baseUrl}/settings/connections?error=missing_google_credentials`);
    }

    const redirectUri = process.env.GOOGLE_REDIRECT_URI || `${baseUrl}/api/connections/google/callback`;

    // Exchange auth code for Google Access Token & Refresh Token
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }).toString(),
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      console.error("Google token exchange failed:", errText);
      return NextResponse.redirect(`${baseUrl}/settings/connections?error=token_exchange_failed`);
    }

    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;
    const refreshToken = tokenData.refresh_token;
    const expiresIn = tokenData.expires_in;
    const grantedScopes = (tokenData.scope || "").split(" ").filter(Boolean);

    // Fetch user profile from Google
    let userEmail = "google_user@gmail.com";
    try {
      const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (profileRes.ok) {
        const profile = await profileRes.json();
        userEmail = profile.email || profile.name || userEmail;
      }
    } catch (_) {}

    const expiresAt = expiresIn ? new Date(Date.now() + expiresIn * 1000) : undefined;

    // Synchronize across ALL 6 Google services in LifeOS simultaneously
    const updates = GOOGLE_PROVIDER_IDS.map(async ({ providerId, displayName }) => {
      const existingConn = await UserProviderConnection.findOne({ userId, providerId }).lean();
      const existingPrefs = existingConn?.preferences instanceof Map
        ? Object.fromEntries(existingConn.preferences)
        : (existingConn?.preferences as any) || {};

      const updatedPrefs: Record<string, string> = {
        ...existingPrefs,
      };
      delete updatedPrefs.token;
      delete updatedPrefs.accessToken;
      if (refreshToken) {
        updatedPrefs.refreshToken = CredentialVault.encrypt(refreshToken);
      }
      if (clientId) {
        updatedPrefs.clientId = clientId;
      }
      if (clientSecret) {
        updatedPrefs.clientSecret = CredentialVault.encrypt(clientSecret);
      }

      return UserProviderConnection.findOneAndUpdate(
        { userId, providerId },
        {
          $set: {
            providerDisplayName: displayName,
            status: "ACTIVE",
            authType: "OAUTH2",
            connectedAccount: userEmail,
            encryptedTokenPayload: CredentialVault.encrypt(accessToken),
            grantedScopes,
            expiresAt,
            lastSuccessfulSync: new Date(),
            consecutiveFailures: 0,
            preferences: updatedPrefs,
            updatedAt: new Date(),
          },
          $setOnInsert: {
            createdAt: new Date(),
          },
        },
        { upsert: true, returnDocument: "after" }
      );
    });

    await Promise.all(updates);

    const html = renderConnectionCallbackHtml({
      title: "Google Workspace Connected",
      subtitle: "Calendar, Drive, Contacts, Gmail, Tasks, and Fit are now linked with LifeOS.",
      account: userEmail,
      provider: "google",
      source,
      webRedirectUrl: "/settings?tab=connections&google_success=true",
    });

    return new NextResponse(html, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  } catch (err: any) {
    console.error("Google callback error:", err);
    return NextResponse.redirect(`${baseUrl}/settings/connections?error=${encodeURIComponent(err.message || "Unknown error")}`);
  }
}
