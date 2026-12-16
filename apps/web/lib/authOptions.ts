import { type NextAuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import CredentialsProvider from "next-auth/providers/credentials";
import { connectDB } from "@/server/db/connect";
import { User } from "@/server/db/models/User";
import { Session } from "@/server/db/models/Session";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import { cookies, headers } from "next/headers";
import { cleanClientIp, parseUserAgent } from "@/server/utils/deviceDetect";
import {
  admitOrEnforceDeviceSession,
  normalizeDeviceId,
} from "@/server/services/sessionManager";

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      authorization: {
        params: {
          prompt: "consent",
          access_type: "offline",
          response_type: "code",
          scope: [
            "openid",
            "email",
            "profile",
            "https://www.googleapis.com/auth/calendar",
            "https://www.googleapis.com/auth/tasks",
            "https://www.googleapis.com/auth/gmail.modify",
            "https://www.googleapis.com/auth/drive",
            "https://www.googleapis.com/auth/contacts",
            "https://www.googleapis.com/auth/fitness.activity.read",
            "https://www.googleapis.com/auth/fitness.body.read",
            "https://www.googleapis.com/auth/fitness.sleep.read",
          ].join(" "),
        },
      },
    }),
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        token: { label: "Deep Link Token", type: "text" },
      },
      async authorize(credentials) {
        // Deep Link OAuth Handshake
        if (credentials?.token) {
          const secrets = [
            process.env.NEXTAUTH_SECRET?.trim(),
            process.env.NEXTAUTH_SECRET_PREVIOUS?.trim(),
          ].filter((s): s is string => Boolean(s));
          if (secrets.length === 0) {
            throw new Error("Server authentication secret not configured");
          }
          let decoded: any = null;
          for (const secret of secrets) {
            try {
              decoded = jwt.verify(credentials.token, secret);
              break;
            } catch {
              // Try next key in rolling window
            }
          }
          if (!decoded) {
            throw new Error("Invalid token");
          }
          if (decoded && decoded.email) {
            await connectDB();
            const user = await User.findOne({ email: decoded.email });
            if (user) {
              return {
                id: user._id.toString(),
                email: user.email,
                name: user.name,
                image: user.avatar,
              };
            }
          }
          throw new Error("Invalid deep link token");
        }

        // Standard Email/Password
        if (!credentials?.email || !credentials?.password) {
          throw new Error("Missing credentials");
        }
        await connectDB();
        const normalizedEmail = credentials.email.toLowerCase().trim();
        let user = await User.findOne({ email: normalizedEmail }).select("+password");
        if (!user && normalizedEmail !== credentials.email.trim()) {
          user = await User.findOne({ email: credentials.email.trim() }).select("+password");
        }

        if (!user) {
          throw new Error("No account found with this email");
        }
        if (!user.password) {
          throw new Error(
            "No password set for this account yet. Sign in with Google, then create one in Settings."
          );
        }

        const isMatch = await bcrypt.compare(credentials.password, user.password);
        if (!isMatch) {
          throw new Error("Invalid password");
        }

        return {
          id: user._id.toString(),
          email: user.email,
          name: user.name,
          image: user.avatar,
        };
      },
    }),
  ],

  callbacks: {
    async signIn({ user }) {
      await connectDB();

      const existing = await User.findOne({ email: user.email });

      if (!existing) {
        await User.create({
          name: user.name,
          email: user.email,
          avatar: user.image,
        });
      } else if (user.image && existing.avatar !== user.image) {
        await User.updateOne(
          { _id: existing._id },
          { $set: { avatar: user.image } }
        );
      }

      return true;
    },

    async jwt({ token, user, trigger, account }) {
      // On initial sign-in, assign a unique session ID
      if (trigger === "signIn" || !token.sessionId) {
        token.sessionId = crypto.randomUUID();
      }

      if ((user as any)?.id) {
        token.userId = String((user as any).id);
      }

      if (!token.userId && token.email) {
        try {
          await connectDB();
          const dbUser: any = await User.findOne({ email: token.email })
            .select("_id name avatar")
            .lean();
          if (dbUser?._id) {
            token.userId = dbUser._id.toString();
            if (dbUser.name && !token.name) token.name = dbUser.name;
            if (dbUser.avatar && !token.picture) token.picture = dbUser.avatar;
          }
        } catch {
          // Non-fatal fallback: session callback will resolve if needed
        }
      }

      if (account && account.provider === "google" && account.access_token) {
        try {
          const { UserProviderConnection } = await import("@/server/db/models/UserProviderConnection");
          const { CredentialVault } = await import("@life-os/execution-kernel");
          await connectDB();
          const dbUser = await User.findOne({ email: token.email });
          if (dbUser) {
            const userId = dbUser._id.toString();
            const GOOGLE_SERVICES = [
              { providerId: "google_calendar", displayName: "Google Calendar" },
              { providerId: "google_tasks", displayName: "Google Tasks" },
              { providerId: "gmail", displayName: "Gmail" },
              { providerId: "google_drive", displayName: "Google Drive" },
              { providerId: "google_contacts", displayName: "Google Contacts" },
              { providerId: "google_fit", displayName: "Google Fit" },
            ];

            const updates = GOOGLE_SERVICES.map(async ({ providerId, displayName }) => {
              const existingConn = await UserProviderConnection.findOne({ userId, providerId }).lean();
              const existingPrefs = existingConn?.preferences instanceof Map
                ? Object.fromEntries(existingConn.preferences)
                : (existingConn?.preferences as any) || {};

              const updatedPrefs: Record<string, string> = {
                ...existingPrefs,
              };
              delete updatedPrefs.token;
              delete updatedPrefs.accessToken;
              if (account.refresh_token) {
                updatedPrefs.refreshToken = CredentialVault.encrypt(account.refresh_token as string);
              }
              if (process.env.GOOGLE_CLIENT_ID) {
                updatedPrefs.clientId = process.env.GOOGLE_CLIENT_ID;
              }
              if (process.env.GOOGLE_CLIENT_SECRET) {
                updatedPrefs.clientSecret = CredentialVault.encrypt(process.env.GOOGLE_CLIENT_SECRET);
              }

              return UserProviderConnection.findOneAndUpdate(
                { userId, providerId },
                {
                  $set: {
                    providerDisplayName: displayName,
                    status: "ACTIVE",
                    authType: "OAUTH2",
                    connectedAccount: token.email || "google_account",
                    encryptedTokenPayload: CredentialVault.encrypt(account.access_token as string),
                    grantedScopes: account.scope ? (account.scope as string).split(" ") : [],
                    expiresAt: account.expires_at ? new Date((account.expires_at as number) * 1000) : undefined,
                    lastSuccessfulSync: new Date(),
                    consecutiveFailures: 0,
                    preferences: updatedPrefs,
                    updatedAt: new Date(),
                  },
                  $setOnInsert: {
                    createdAt: new Date(),
                  },
                },
                { upsert: true }
              );
            });

            await Promise.all(updates);
          }
        } catch (e) {
          console.error("Failed to sync NextAuth Google tokens to connections:", e);
        }
      }

      return token;
    },

    async session({ session, token }) {
      await connectDB();

      let resolvedUserId = typeof token?.userId === "string" ? token.userId : "";

      if (resolvedUserId && session.user) {
        (session.user as any).id = resolvedUserId;
        if (typeof token?.name === "string" && !session.user.name) {
          session.user.name = token.name;
        }
        if (typeof token?.picture === "string" && !session.user.image) {
          session.user.image = token.picture;
        }
      } else if (session.user?.email) {
        const dbUser: any = await User.findOne({ email: session.user.email })
          .select("_id name avatar")
          .lean();

        if (dbUser && session.user) {
          resolvedUserId = dbUser._id.toString();
          (session.user as any).id = resolvedUserId;
          if (dbUser.name && !session.user.name) {
            session.user.name = dbUser.name;
          }
          if (dbUser.avatar) {
            session.user.image = dbUser.avatar;
          } else if (session.user.image) {
            User.updateOne(
              { _id: dbUser._id },
              { $set: { avatar: session.user.image } }
            ).catch(() => {});
          }
        }
      }

      // Propagate sessionId so the client can detect "this device"
      if (token?.sessionId) {
        (session as any).sessionId = token.sessionId;
      }

      if (token?.sessionId) {
        let ua = "";
        let rawIp = "";
        let headerDeviceId: string | null = null;
        let cookieDeviceId: string | null = null;
        let isDesktopHandoff = false;

        try {
          const headersList = await headers();
          ua = headersList.get("user-agent") || "";
          rawIp =
            headersList.get("x-forwarded-for")?.split(",")[0].trim() ||
            headersList.get("x-real-ip") ||
            "";
          headerDeviceId = headersList.get("x-lifeos-device-id");
        } catch {
          // Ignore when invoked outside Next.js request scope
        }

        try {
          const cookieStore = await cookies();
          cookieDeviceId = cookieStore.get("lifeos_device_id")?.value ?? null;
          isDesktopHandoff = cookieStore.get("lifeos_desktop_handoff")?.value === "1";
        } catch {
          // Ignore when invoked outside Next.js request scope
        }

        if (isDesktopHandoff) {
          (session as any).isDesktopHandoff = true;
          return session;
        }

        if (resolvedUserId) {
          const deviceId = normalizeDeviceId(headerDeviceId || cookieDeviceId);
          const deviceInfo = parseUserAgent(ua);
          const admit = await admitOrEnforceDeviceSession({
            userId: resolvedUserId,
            sessionToken: token.sessionId as string,
            deviceId,
            deviceInfo,
            ipAddress: cleanClientIp(rawIp),
          });
          if (admit.status === "REVOKED") {
            return { ...session, user: undefined, expires: new Date(0).toISOString() };
          }
          if (admit.status === "LIMIT_REACHED") {
            (session as any).deviceLimitReached = true;
            (session as any).deviceLimitInfo = {
              maxDevices: admit.maxDevices,
              activeCount: admit.activeCount,
            };
          }
        } else {
          const sessionRecord = await Session.findOne({
            sessionToken: token.sessionId as string,
            isRevoked: true,
          });
          if (sessionRecord) {
            return { ...session, user: undefined, expires: new Date(0).toISOString() };
          }
        }
      }

      return session;
    },
  },
};
