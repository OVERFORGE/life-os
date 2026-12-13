import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/authOptions";
import { headers } from "next/headers";
import jwt from "jsonwebtoken";

export function verifyAppJwt(token: string): any | null {
  const secrets = [
    process.env.NEXTAUTH_SECRET?.trim(),
    process.env.NEXTAUTH_SECRET_PREVIOUS?.trim(),
  ].filter((s): s is string => Boolean(s));

  if (secrets.length === 0) {
    return null;
  }

  for (const secret of secrets) {
    try {
      return jwt.verify(token, secret);
    } catch {
      // Try next verification key in rolling rotation window
    }
  }
  return null;
}

export async function getOverLimitSessionForResolution() {
  let session: any = null;
  try {
    session = await getServerSession(authOptions);
  } catch {
    return null;
  }
  if (!session?.user || !(session.user as any).id || (session as any).isDesktopHandoff) {
    return null;
  }
  return session;
}

export async function getAuthSession() {
  let session: any = null;
  try {
    session = await getServerSession(authOptions);
  } catch {
    // Allow fallback when invoked outside Next.js request AsyncLocalStorage (e.g., direct route unit tests)
  }

  if (session?.user && (session.user as any).id) {
    if ((session as any).deviceLimitReached || (session as any).isDesktopHandoff) {
      return null;
    }
    return session;
  }

  // Fallback to Mobile JWT Token
  try {
    const headerList = await headers();
    const authHeader = headerList.get("authorization");
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];
      const decoded = verifyAppJwt(token);

      if (decoded && decoded.id && typeof decoded.sessionId === "string" && decoded.sessionId.trim()) {
        const { connectDB } = await import("@/server/db/connect");
        const { Session } = await import("@/server/db/models/Session");
        await connectDB();

        const sessionRecord = await Session.findOne({
          sessionToken: decoded.sessionId,
          userId: decoded.id,
        })
          .select("isRevoked")
          .lean();

        // Fail closed if Session record is missing or revoked
        if (!sessionRecord || (sessionRecord as any).isRevoked) {
          return null;
        }

        // Optionally update lastActive
        Session.updateOne(
          { sessionToken: decoded.sessionId },
          { $set: { lastActive: new Date() } }
        ).catch(() => {});

        // Resolve user name from token or database, rejecting generic device names
        let userName = decoded.name;
        const isGenericName = !userName || /^(mobile|mobile user|user|client|guest)$/i.test(userName.trim());
        if (isGenericName && decoded.id) {
          try {
            const { User } = await import("@/server/db/models/User");
            const dbUser = await User.findById(decoded.id).select("name").lean();
            if (dbUser && (dbUser as any).name) {
              userName = (dbUser as any).name;
            }
          } catch (_) { }
        }

        const finalName = (!userName || /^(mobile|mobile user|user|client|guest)$/i.test(userName.trim()))
          ? (decoded.email?.split("@")[0] || "User")
          : userName;

        return {
          user: {
            id: decoded.id,
            email: decoded.email,
            name: finalName,
          },
          sessionId: decoded.sessionId,
        };
      }
    }
  } catch (err) {
    // Suppress header errors or JWT errors
    console.warn("Mobile auth token check failed:", err);
  }

  return null;
}
