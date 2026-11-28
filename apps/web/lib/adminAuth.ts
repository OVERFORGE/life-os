import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { connectDB } from "@/server/db/connect";
import { User } from "@/server/db/models/User";

export interface AdminSessionResult {
  authorized: true;
  userId: string;
  email: string;
  name?: string;
}

export function getAllowedAdminEmails(): string[] {
  const raw = process.env.ADMIN_EMAILS || "";
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isAdminEmailAllowed(email?: string | null): boolean {
  if (!email) return false;
  const allowlist = getAllowedAdminEmails();
  if (allowlist.length === 0) return false;
  return allowlist.includes(email.trim().toLowerCase());
}

/**
 * Fail-closed admin session guard for all /admin/** and /api/admin/** routes.
 * Enforces an authenticated session AND ADMIN_EMAILS allowlist check.
 * Any dev override requires explicit ALLOW_DEV_ADMIN_BYPASS=true AND NODE_ENV !== "production".
 */
export async function requireAdminSession(): Promise<
  { ok: true; session: AdminSessionResult } | { ok: false; response: NextResponse; status: 401 | 403; reason: string }
> {
  const session = await getAuthSession();
  const userId = (session?.user as any)?.id;
  let email = ((session?.user as any)?.email as string | undefined)?.trim();

  if (!userId) {
    return {
      ok: false,
      status: 401,
      reason: "Unauthorized: Please log in to access Admin Observability.",
      response: NextResponse.json(
        { error: "Unauthorized: Admin authentication required." },
        { status: 401 }
      ),
    };
  }

  // Fallback to authoritative User document email if session JWT omitted email
  if (!email && userId) {
    try {
      await connectDB();
      const dbUser = (await User.findById(userId).select("email").lean()) as any;
      if (dbUser?.email) {
        email = String(dbUser.email).trim();
      }
    } catch (_) {}
  }

  const devBypass =
    process.env.NODE_ENV !== "production" &&
    process.env.ALLOW_DEV_ADMIN_BYPASS === "true";

  if (!devBypass && !isAdminEmailAllowed(email)) {
    const allowlistEmpty = getAllowedAdminEmails().length === 0;
    const reason = allowlistEmpty
      ? "Forbidden: ADMIN_EMAILS is not configured for this server."
      : "Forbidden: Your account email is not listed in ADMIN_EMAILS.";
    return {
      ok: false,
      status: 403,
      reason,
      response: NextResponse.json({ error: reason }, { status: 403 }),
    };
  }

  return {
    ok: true,
    session: {
      authorized: true,
      userId: String(userId),
      email: email || "",
      name: (session?.user as any)?.name,
    },
  };
}
