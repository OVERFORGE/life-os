"use client";
import { useEffect } from "react";
import { signIn } from "next-auth/react";

export default function DesktopLoginInitiator() {
  useEffect(() => {
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `lifeos_desktop_handoff=1; path=/; max-age=600; SameSite=Lax${secure}`;

    const params = new URLSearchParams(window.location.search);
    const port = params.get("port");
    const scheme = params.get("scheme");
    const callbackParams = new URLSearchParams();
    if (port === "3457" || port === "3458") callbackParams.set("port", port);
    if (scheme === "lifeos" || scheme === "lifeos-dev") callbackParams.set("scheme", scheme);
    const qs = callbackParams.toString();
    const callbackUrl = qs ? `/desktop-callback?${qs}` : "/desktop-callback";
    signIn("google", { callbackUrl });
  }, []);

  return (
    <div className="flex h-screen w-full items-center justify-center bg-[#111113] text-[#F7F5F0]">
      <div className="flex flex-col items-center">
        <div className="w-10 h-10 border-4 border-white/15 border-t-[#D98B2B] rounded-full animate-spin mb-4" />
        <p className="text-[#85827A] text-xs font-mono tracking-widest uppercase">
          Opening secure portal...
        </p>
      </div>
    </div>
  );
}
