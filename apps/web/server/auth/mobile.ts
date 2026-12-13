import { verifyAppJwt } from "@/lib/auth";
import { User } from "@/server/db/models/User";
import { Session } from "@/server/db/models/Session";
import { connectDB } from "@/server/db/connect";

export async function getMobileSession(req: Request) {
  const authHeader = req.headers.get("authorization");

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }

  const token = authHeader.split(" ")[1];
  try {
    const decoded = verifyAppJwt(token) as { id?: string; email?: string; sessionId?: string } | null;
    if (!decoded?.id || typeof decoded.sessionId !== "string" || !decoded.sessionId.trim()) {
      return null;
    }

    await connectDB();
    const sessionRecord = await Session.findOne({
      sessionToken: decoded.sessionId,
      userId: decoded.id,
    })
      .select("isRevoked")
      .lean();

    if (!sessionRecord || (sessionRecord as any).isRevoked) {
      return null;
    }

    const dbUser = await User.findById(decoded.id).lean();
    if (!dbUser) return null;

    return {
      user: {
        id: dbUser._id.toString(),
        email: dbUser.email,
        name: dbUser.name,
        sessionId: decoded.sessionId,
      },
    };
  } catch {
    return null;
  }
}
