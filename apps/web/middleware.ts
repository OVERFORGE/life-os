import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";

// Routes that should only be accessible to authenticated users
const PROTECTED_PREFIXES = [
  "/dashboard",
  "/settings",
  "/tasks",
  "/goals",
  "/trajectory",
  "/gym",
  "/nutrition",
  "/history",
  "/insights",
  "/reports",
  "/notifications",
  "/checkin",
  "/memory",
  "/admin",
];

export async function middleware(req: NextRequest) {
  const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const forwardedHost =
    req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    req.headers.get("host");
  const isSecure =
    forwardedProto === "https" ||
    req.nextUrl.protocol === "https:" ||
    req.cookies.has("__Secure-next-auth.session-token");
  const publicOrigin = forwardedHost
    ? `${isSecure ? "https" : "http"}://${forwardedHost}`
    : req.nextUrl.origin;

  const secret = process.env.NEXTAUTH_SECRET || "some-random-string";
  const primaryCookieName = isSecure
    ? "__Secure-next-auth.session-token"
    : "next-auth.session-token";
  const fallbackCookieName = isSecure
    ? "next-auth.session-token"
    : "__Secure-next-auth.session-token";

  let token = await getToken({
    req,
    secret,
    cookieName: primaryCookieName,
    secureCookie: isSecure,
  });
  if (!token && req.cookies.has(fallbackCookieName)) {
    token = await getToken({
      req,
      secret,
      cookieName: fallbackCookieName,
      secureCookie: !isSecure,
    });
  }

  const { pathname } = req.nextUrl;

  const userAgent = req.headers.get("user-agent") || "";
  const isDesktop = /lifeos-desktop/i.test(userAgent);

  // Desktop apps never see the marketing/landing page at `/`
  if (isDesktop && pathname === "/") {
    if (token) {
      return NextResponse.redirect(new URL("/dashboard", publicOrigin));
    }
    return NextResponse.redirect(new URL("/login", publicOrigin));
  }

  const isProtected = PROTECTED_PREFIXES.some((prefix) =>
    pathname.startsWith(prefix)
  );

  // If trying to access a protected route without a session → redirect to /login
  if (isProtected && !token) {
    const loginUrl = new URL("/login", publicOrigin);
    loginUrl.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/",
    "/dashboard/:path*",
    "/settings/:path*",
    "/tasks/:path*",
    "/goals/:path*",
    "/trajectory/:path*",
    "/gym/:path*",
    "/nutrition/:path*",
    "/history/:path*",
    "/insights/:path*",
    "/reports/:path*",
    "/notifications/:path*",
    "/checkin/:path*",
    "/memory/:path*",
    "/admin/:path*",
  ],
};
