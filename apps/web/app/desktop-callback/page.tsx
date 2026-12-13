import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/authOptions";
import jwt from "jsonwebtoken";

interface DesktopCallbackProps {
  searchParams: Promise<{ port?: string; scheme?: string }>;
}

export default async function DesktopCallbackPage({ searchParams }: DesktopCallbackProps) {
  const session = await getServerSession(authOptions);
  const resolvedParams = await searchParams;
  const targetPort = resolvedParams?.port === "3458" ? "3458" : "3457";
  const targetScheme = resolvedParams?.scheme === "lifeos-dev" ? "lifeos-dev" : "lifeos";

  if (!session || !session.user) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-[#111113] text-[#F7F5F0]">
        <p>Authentication failed. Please try again.</p>
      </div>
    );
  }

  const secret = process.env.NEXTAUTH_SECRET?.trim();
  if (!secret) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-[#111113] text-[#F7F5F0]">
        <p>Server configuration error. NEXTAUTH_SECRET is not configured.</p>
      </div>
    );
  }
  const token = jwt.sign(
    { id: (session.user as any).id, email: session.user.email },
    secret,
    { expiresIn: "5m" }
  );

  const deepLinkHref = `${targetScheme}://auth?token=${encodeURIComponent(token)}`;

  return (
    <div className="flex h-screen w-full flex-col items-center justify-center bg-[#111113] text-[#F7F5F0] font-sans text-center px-4">
      <div className="w-14 h-14 rounded-2xl bg-[#D98B2B]/15 border border-[#D98B2B]/30 flex items-center justify-center mb-6">
        <div className="w-5 h-5 rounded-full bg-[#D98B2B]" />
      </div>
      <h1 className="text-xl font-semibold mb-3 tracking-tight">Authentication Successful</h1>
      <p id="auth-status" className="text-[#85827A] mb-8 max-w-md text-sm">
        Handing off session to LifeOS Desktop...
      </p>

      {/* Execute dual-channel loopback + deep link callback to pass token back to the originating app */}
      <script
        dangerouslySetInnerHTML={{
          __html: `
            (function() {
              var token = ${JSON.stringify(token)};
              var port = ${JSON.stringify(targetPort)};
              var deepLink = ${JSON.stringify(deepLinkHref)};
              var statusEl = document.getElementById("auth-status");

              function clearHandoff() {
                try {
                  fetch("/api/desktop-handoff/clear", {
                    method: "POST",
                    keepalive: true,
                    credentials: "same-origin",
                  }).catch(function() {});
                } catch (e) {}
              }

              fetch("http://127.0.0.1:" + port + "/auth-callback?token=" + encodeURIComponent(token), { mode: "cors" })
                .then(function(res) { return res.json(); })
                .then(function() {
                  clearHandoff();
                  if (statusEl) {
                    statusEl.textContent = "Authenticated. Switched back to LifeOS Desktop. You can close this tab.";
                  }
                })
                .catch(function() {
                  clearHandoff();
                  if (statusEl) {
                    statusEl.textContent = "Redirecting to LifeOS Desktop...";
                  }
                  setTimeout(function() {
                    window.location.href = deepLink;
                  }, 300);
                });
            })();
          `,
        }}
      />

      <a
        href={deepLinkHref}
        className="px-5 py-2.5 bg-[#17171A] border border-[#23242A] rounded-xl text-[#F7F5F0] font-medium text-sm hover:bg-[#1E1F24] transition-colors"
      >
        Open LifeOS Desktop
      </a>
    </div>
  );
}
