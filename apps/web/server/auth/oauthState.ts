import crypto from "crypto";

export type OAuthClientSource = "desktop_prod" | "desktop_dev" | "mobile" | "web";

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export function normalizeOAuthSource(raw?: string | null): OAuthClientSource {
  if (raw === "desktop_prod" || raw === "desktop_dev" || raw === "mobile") return raw;
  return "web";
}

function getOAuthStateSecret(): string {
  const secret = process.env.NEXTAUTH_SECRET?.trim();
  if (!secret) {
    throw new Error("NEXTAUTH_SECRET is required for OAuth state signing");
  }
  return secret;
}

export function encodeOAuthState(userId: string, source: OAuthClientSource): string {
  const secret = getOAuthStateSecret();
  const payload = {
    userId,
    source: normalizeOAuthSource(source),
    nonce: crypto.randomBytes(16).toString("hex"),
    exp: Date.now() + STATE_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(encodedPayload, "utf8")
    .digest("base64url");
  return `${encodedPayload}.${sig}`;
}

export function decodeOAuthState(rawState: string | null): {
  userId: string | null;
  source: OAuthClientSource;
  valid: boolean;
} {
  if (!rawState || typeof rawState !== "string" || !rawState.includes(".")) {
    return { userId: null, source: "web", valid: false };
  }

  try {
    const secret = getOAuthStateSecret();
    const parts = rawState.split(".");
    if (parts.length !== 2) {
      return { userId: null, source: "web", valid: false };
    }
    const [encodedPayload, receivedSig] = parts;
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(encodedPayload, "utf8")
      .digest("base64url");

    const receivedBuf = Buffer.from(receivedSig, "utf8");
    const expectedBuf = Buffer.from(expectedSig, "utf8");
    if (
      receivedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(receivedBuf, expectedBuf)
    ) {
      return { userId: null, source: "web", valid: false };
    }

    const parsed = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.userId !== "string" ||
      !parsed.userId ||
      typeof parsed.exp !== "number" ||
      parsed.exp < Date.now()
    ) {
      return { userId: null, source: "web", valid: false };
    }

    return {
      userId: parsed.userId,
      source: normalizeOAuthSource(parsed.source),
      valid: true,
    };
  } catch {
    return { userId: null, source: "web", valid: false };
  }
}

export function escapeHtml(input: string): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderConnectionCallbackHtml(opts: {
  title: string;
  subtitle: string;
  account: string;
  provider: string;
  source: OAuthClientSource;
  webRedirectUrl: string;
}): string {
  const isDesktop = opts.source === "desktop_prod" || opts.source === "desktop_dev";
  const isMobile = opts.source === "mobile";
  const port = opts.source === "desktop_dev" ? "3458" : "3457";
  const scheme = isMobile
    ? "mobile"
    : opts.source === "desktop_dev"
      ? "lifeos-dev"
      : "lifeos";
  const deepLinkUrl = `${scheme}://oauth-complete?provider=${encodeURIComponent(
    opts.provider
  )}&status=success`;
  const buttonHref = isDesktop || isMobile ? deepLinkUrl : opts.webRedirectUrl;
  const buttonLabel = isDesktop
    ? "Open LifeOS Desktop"
    : isMobile
      ? "Return to LifeOS Mobile"
      : "Return to Connections";

  const safeTitle = escapeHtml(opts.title);
  const safeSubtitle = escapeHtml(opts.subtitle);
  const safeAccount = escapeHtml(opts.account);
  const safeHref = escapeHtml(buttonHref);
  const safeButtonLabel = escapeHtml(buttonLabel);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${safeTitle} — LifeOS</title>
  <style>
    * { box-sizing: border-box; }
    body {
      background: #111113;
      color: #F7F5F0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      margin: 0;
      padding: 24px;
    }
    .card {
      background: #17171A;
      border: 1px solid #23242A;
      border-radius: 16px;
      padding: 36px 32px;
      max-width: 440px;
      width: 100%;
      text-align: center;
      box-shadow: 0 20px 40px rgba(0,0,0,0.5);
    }
    .badge {
      width: 52px;
      height: 52px;
      border-radius: 50%;
      background: rgba(217, 139, 43, 0.14);
      border: 1px solid rgba(217, 139, 43, 0.35);
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 20px;
      color: #D98B2B;
    }
    h1 { font-size: 20px; font-weight: 600; margin: 0 0 8px; color: #F7F5F0; }
    p { font-size: 13.5px; color: #85827A; margin: 0 0 16px; line-height: 1.5; }
    .email {
      display: inline-block;
      background: #111113;
      border: 1px solid #23242A;
      padding: 6px 14px;
      border-radius: 20px;
      font-size: 12.5px;
      color: #F7F5F0;
      font-family: monospace;
      margin-bottom: 24px;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .btn {
      display: block;
      width: 100%;
      padding: 12px;
      background: #D98B2B;
      color: #111113;
      border: none;
      border-radius: 10px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
      transition: background 0.2s;
    }
    .btn:hover { background: #eaa13f; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="20 6 9 17 4 12"></polyline>
      </svg>
    </div>
    <h1>${safeTitle}</h1>
    <p id="oauth-status">${safeSubtitle}</p>
    <div class="email">${safeAccount}</div>
    <a href="${safeHref}" class="btn">${safeButtonLabel}</a>
  </div>

  <script>
    (function() {
      var isDesktop = ${JSON.stringify(isDesktop)};
      var isMobile = ${JSON.stringify(isMobile)};
      var statusEl = document.getElementById("oauth-status");
      if (isDesktop) {
        var port = ${JSON.stringify(port)};
        var provider = ${JSON.stringify(opts.provider)};
        var deepLink = ${JSON.stringify(deepLinkUrl)};
        fetch("http://127.0.0.1:" + port + "/oauth-complete?provider=" + encodeURIComponent(provider) + "&status=success", { mode: "cors" })
          .then(function(r) { return r.json(); })
          .then(function() {
            if (statusEl) {
              statusEl.textContent = "Connected. Switched back to LifeOS Desktop. You can close this tab.";
            }
          })
          .catch(function() {
            setTimeout(function() { window.location.href = deepLink; }, 300);
          });
      } else if (isMobile) {
        setTimeout(function() { window.location.href = ${JSON.stringify(deepLinkUrl)}; }, 400);
      } else if (window.opener) {
        window.opener.postMessage({ type: "LIFEOS_OAUTH_SUCCESS", provider: ${JSON.stringify(opts.provider)} }, window.location.origin);
        setTimeout(function() { window.close(); }, 1000);
      } else {
        setTimeout(function() { window.location.href = ${JSON.stringify(opts.webRedirectUrl)}; }, 1200);
      }
    })();
  </script>
</body>
</html>`;
}
