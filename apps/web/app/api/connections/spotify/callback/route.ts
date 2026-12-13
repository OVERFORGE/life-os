import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/server/db/connect";
import { getAuthSession } from "@/lib/auth";
import { UserProviderConnection } from "@/server/db/models/UserProviderConnection";
import { CredentialVault } from "@life-os/execution-kernel";
import { decodeOAuthState, renderConnectionCallbackHtml } from "@/server/auth/oauthState";

export async function GET(req: NextRequest) {
  const rawHost = req.headers.get("host") || "127.0.0.1:3000";
  // Spotify requires explicit 127.0.0.1 loopback address instead of localhost
  const host = rawHost.replace(/localhost/g, "127.0.0.1");
  const protocol = host.includes("127.0.0.1") ? "http" : "https";
  const baseUrl = `${protocol}://${host}`;

  try {
    const { searchParams } = new URL(req.url);
    const code = searchParams.get("code");
    const error = searchParams.get("error");
    const state = searchParams.get("state");

    if (error || !code) {
      return NextResponse.redirect(`${baseUrl}/settings/connections?error=${encodeURIComponent(error || "Access denied")}`);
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

    let clientId = process.env.SPOTIFY_CLIENT_ID;
    let clientSecret = process.env.SPOTIFY_CLIENT_SECRET;

    const existingConn = await UserProviderConnection.findOne({ userId, providerId: "spotify" }).lean();
    if (!clientId || !clientSecret) {
      if (existingConn?.preferences) {
        const prefs = existingConn.preferences instanceof Map ? Object.fromEntries(existingConn.preferences) : existingConn.preferences;
        if (!clientId && prefs.clientId) clientId = prefs.clientId;
        if (!clientSecret && prefs.clientSecret) clientSecret = CredentialVault.decrypt(prefs.clientSecret);
      }
    }

    if (!clientId || !clientSecret) {
      return NextResponse.redirect(`${baseUrl}/settings/connections?error=missing_spotify_credentials`);
    }

    const redirectUri = `${baseUrl}/api/connections/spotify/callback`;

    // Exchange auth code for Spotify Access Token & Refresh Token
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
    });

    const tokenRes = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      },
      body: body.toString(),
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      console.error("Spotify token exchange failed:", errText);
      return NextResponse.redirect(`${baseUrl}/settings/connections?error=token_exchange_failed`);
    }

    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;
    const refreshToken = tokenData.refresh_token;
    const expiresIn = tokenData.expires_in;

    // Fetch user profile from Spotify
    let userEmail = "spotify_user@lifeos.internal";
    try {
      const profileRes = await fetch("https://api.spotify.com/v1/me", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (profileRes.ok) {
        const profile = await profileRes.json();
        userEmail = profile.email || profile.display_name || userEmail;
      }
    } catch (_) {}

    const expiresAt = expiresIn ? new Date(Date.now() + expiresIn * 1000) : undefined;

    const setObj: any = {
      providerDisplayName: "Spotify",
      status: "ACTIVE",
      authType: "OAUTH2",
      connectedAccount: userEmail,
      encryptedTokenPayload: CredentialVault.encrypt(accessToken),
      grantedScopes: [
        "user-read-playback-state",
        "user-modify-playback-state",
        "user-read-currently-playing",
        "playlist-read-private",
        "playlist-read-collaborative",
        "user-library-read",
      ],
      expiresAt,
      lastSuccessfulSync: new Date(),
      consecutiveFailures: 0,
      updatedAt: new Date(),
    };

    const existingPrefs = existingConn?.preferences instanceof Map
      ? Object.fromEntries(existingConn.preferences)
      : (existingConn?.preferences as any) || {};

    const updatedPrefs: Record<string, string> = { ...existingPrefs };
    if (refreshToken) {
      updatedPrefs.refreshToken = CredentialVault.encrypt(refreshToken);
    }
    if (clientId) {
      updatedPrefs.clientId = clientId;
    }
    if (clientSecret) {
      updatedPrefs.clientSecret = CredentialVault.encrypt(clientSecret);
    }
    setObj.preferences = updatedPrefs;

    await UserProviderConnection.findOneAndUpdate(
      { userId, providerId: "spotify" },
      {
        $set: setObj,
        $setOnInsert: {
          createdAt: new Date(),
        },
      },
      { upsert: true, returnDocument: "after" }
    );

    const html = renderConnectionCallbackHtml({
      title: "Spotify Connected",
      subtitle: "Your Spotify account is now linked with LifeOS.",
      account: userEmail,
      provider: "spotify",
      source,
      webRedirectUrl: "/settings?tab=connections&spotify_success=true",
    });

    return new Response(html, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  } catch (err: any) {
    console.error("Spotify callback error:", err);
    return NextResponse.redirect(`${baseUrl}/settings/connections?error=internal_error`);
  }
}
