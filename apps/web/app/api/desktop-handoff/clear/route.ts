import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * Clears transient desktop OAuth broker cookies from the user's external browser
 * after the deep-link token has been handed off to LifeOS Desktop.
 */
export async function POST() {
  const res = NextResponse.json({ ok: true });
  const cookieNames = [
    "lifeos_desktop_handoff",
    "next-auth.session-token",
    "__Secure-next-auth.session-token",
    "next-auth.callback-url",
    "next-auth.csrf-token",
    "__Host-next-auth.csrf-token",
  ];

  for (const name of cookieNames) {
    res.cookies.set(name, "", {
      path: "/",
      maxAge: 0,
    });
  }
  return res;
}
