"use client";

import React, { useState, useEffect } from "react";
import { signIn } from "next-auth/react";
import Image from "next/image";
import { AlertCircle, Eye, EyeOff } from "lucide-react";
import { ensureClientDeviceId } from "@/lib/clientDeviceId";
import { isElectronDesktop } from "@/lib/desktopBridge";
import { DeviceLimitItem, DeviceLimitPicker } from "@/features/auth/DeviceLimitPicker";

interface DeviceLimitChallengeState {
  challengeToken: string;
  maxDevices: number;
  activeCount: number;
  devices: DeviceLimitItem[];
}

export function LoginForm() {
  const [loading, setLoading] = useState(false);
  const [waitingGoogle, setWaitingGoogle] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [deviceLimitChallenge, setDeviceLimitChallenge] =
    useState<DeviceLimitChallengeState | null>(null);
  const [resolvingDeviceKey, setResolvingDeviceKey] = useState<string | null>(null);

  useEffect(() => {
    ensureClientDeviceId(isElectronDesktop() ? "desktop" : "web");
    // If running in desktop, listen for deep links
    if (typeof window !== "undefined" && window.lifeosDesktop?.onDeepLink) {
      const unsubscribe = window.lifeosDesktop.onDeepLink(async (rawUrl: string) => {
        try {
          const url = new URL(rawUrl);
          if (url.protocol === "lifeos:" || url.protocol === "lifeos-dev:") {
            const token = url.searchParams.get("token");
            if (token) {
              setLoading(true);
              setWaitingGoogle(false);
              const res = await signIn("credentials", {
                redirect: false,
                token: token,
              });

              if (res?.error) {
                setErrorMsg(res.error);
                setLoading(false);
              } else {
                window.location.href = "/dashboard";
              }
            }
          }
        } catch (e) {
          console.error("Failed to parse deep link", e);
        }
      });
      return () => {
        if (typeof unsubscribe === "function") unsubscribe();
      };
    }
  }, []);

  const handleCredentialsLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");

    if (!email || !password) {
      setErrorMsg("Please enter both email and password.");
      return;
    }

    const normalizedEmail = email.toLowerCase().trim();
    const deviceId = ensureClientDeviceId(isElectronDesktop() ? "desktop" : "web");
    setLoading(true);
    try {
      const gateRes = await fetch("/api/auth/device-gate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(deviceId ? { "x-lifeos-device-id": deviceId } : {}),
        },
        body: JSON.stringify({
          email: normalizedEmail,
          password,
          deviceId,
        }),
      });
      const gateData = await gateRes.json().catch(() => ({}));

      if (!gateRes.ok) {
        setErrorMsg(gateData?.error || "Invalid credentials.");
        setLoading(false);
        return;
      }

      if (gateData.allowed === false && gateData.code === "DEVICE_LIMIT_REACHED") {
        setDeviceLimitChallenge({
          challengeToken: gateData.challengeToken,
          maxDevices: typeof gateData.maxDevices === "number" ? gateData.maxDevices : 5,
          activeCount: typeof gateData.activeCount === "number" ? gateData.activeCount : 5,
          devices: Array.isArray(gateData.devices) ? gateData.devices : [],
        });
        setLoading(false);
        return;
      }

      const res = await signIn("credentials", {
        redirect: false,
        email: normalizedEmail,
        password,
      });

      if (res?.error) {
        setErrorMsg(res.error);
        setLoading(false);
      } else {
        window.location.href = "/dashboard";
      }
    } catch {
      setErrorMsg("An unexpected error occurred.");
      setLoading(false);
    }
  };

  const handleResolveDeviceChallenge = async (opts: {
    revokeSessionIds?: string[];
    revokeAllOthers?: boolean;
  }) => {
    if (!deviceLimitChallenge?.challengeToken) return;
    const key = opts.revokeAllOthers ? "__ALL__" : opts.revokeSessionIds?.[0] || "__ONE__";
    setResolvingDeviceKey(key);
    setErrorMsg("");

    try {
      const normalizedEmail = email.toLowerCase().trim();
      const deviceId = ensureClientDeviceId(isElectronDesktop() ? "desktop" : "web");
      const gateRes = await fetch("/api/auth/device-gate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(deviceId ? { "x-lifeos-device-id": deviceId } : {}),
        },
        body: JSON.stringify({
          challengeToken: deviceLimitChallenge.challengeToken,
          revokeSessionIds: opts.revokeSessionIds,
          revokeAllOthers: Boolean(opts.revokeAllOthers),
          deviceId,
        }),
      });

      const gateData = await gateRes.json().catch(() => ({}));
      if (!gateRes.ok) {
        setDeviceLimitChallenge(null);
        setErrorMsg(gateData?.error || "Verification expired. Please sign in again.");
        setResolvingDeviceKey(null);
        return;
      }

      if (gateData.allowed === false && gateData.code === "DEVICE_LIMIT_REACHED") {
        setDeviceLimitChallenge({
          challengeToken: gateData.challengeToken || deviceLimitChallenge.challengeToken,
          maxDevices: typeof gateData.maxDevices === "number" ? gateData.maxDevices : 5,
          activeCount: typeof gateData.activeCount === "number" ? gateData.activeCount : 5,
          devices: Array.isArray(gateData.devices) ? gateData.devices : [],
        });
        setResolvingDeviceKey(null);
        return;
      }

      const res = await signIn("credentials", {
        redirect: false,
        email: normalizedEmail,
        password,
      });

      if (res?.error) {
        setDeviceLimitChallenge(null);
        setErrorMsg(res.error);
        setResolvingDeviceKey(null);
      } else {
        window.location.href = "/dashboard";
      }
    } catch {
      setErrorMsg("Unable to update active devices. Please try again.");
      setResolvingDeviceKey(null);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg("");
    ensureClientDeviceId(isElectronDesktop() ? "desktop" : "web");
    setLoading(true);

    if (typeof window !== "undefined" && window.lifeosDesktop?.openExternal) {
      setWaitingGoogle(true);
      try {
        const { getDesktopRuntimeInfo, openExternalUrl } = await import("@/lib/desktopBridge");
        const runtimeInfo = await getDesktopRuntimeInfo();
        const appUrl =
          typeof window !== "undefined" && window.location.origin
            ? window.location.origin
            : "http://localhost:3456";
        const isLocalOrigin = runtimeInfo
          ? !runtimeInfo.isPackaged
          : typeof window !== "undefined" &&
            (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
        const loginTarget = isLocalOrigin
          ? `${appUrl}/desktop-login?port=3458&scheme=lifeos-dev`
          : `${appUrl}/desktop-login?port=3457&scheme=lifeos`;
        await openExternalUrl(loginTarget);
      } catch (e: any) {
        console.error("Failed to open browser", e);
        setErrorMsg("Failed to open external browser: " + (e?.message || String(e)));
        setWaitingGoogle(false);
        setLoading(false);
      }
    } else {
      await signIn("google", { callbackUrl: "/dashboard" });
    }
  };

  const showGoogleHint = /google/i.test(errorMsg);

  return (
    <div className="w-full max-w-[420px] bg-[#17171A] border border-[#23242A] rounded-2xl p-8 shadow-2xl flex flex-col items-center animate-in fade-in slide-in-from-bottom-4 duration-500 relative z-10">
      {/* Brand Emblem */}
      <div className="w-16 h-16 rounded-2xl bg-[#D98B2B]/10 border border-[#D98B2B]/25 flex items-center justify-center mb-5 shadow-lg shadow-[#D98B2B]/5">
        <div className="relative w-10 h-10">
          <Image
            src="/icon.png"
            alt="LifeOS Logo"
            fill
            className="object-contain drop-shadow-[0_0_12px_rgba(217,139,43,0.35)]"
          />
        </div>
      </div>

      <div className="flex flex-row items-baseline justify-center mb-1">
        <h1 className="text-2xl font-bold tracking-tight text-[#F7F5F0]">LifeOS</h1>
      </div>

      <p className="text-[11px] text-[#85827A] text-center mb-7 tracking-[0.16em] uppercase font-mono font-medium">
        Personal Execution Operating System
      </p>

      {errorMsg && (
        <div className="w-full bg-[#DE4343]/10 border border-[#DE4343]/30 text-[#E85656] text-xs p-3 rounded-xl mb-5 space-y-2">
          <div className="flex items-start gap-2">
            <AlertCircle size={14} className="shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
          {showGoogleHint && (
            <button
              type="button"
              onClick={handleGoogleLogin}
              className="w-full py-1.5 rounded-lg bg-[#1E1F24] hover:bg-[#282930] border border-[#2E3039] text-[#F7F5F0] text-xs font-medium transition-colors cursor-pointer"
            >
              Sign in with Google instead
            </button>
          )}
        </div>
      )}

      {waitingGoogle && (
        <div className="w-full bg-[#D98B2B]/10 border border-[#D98B2B]/30 text-[#F5E6C8] text-xs p-3 rounded-xl mb-5 flex items-center justify-between gap-2">
          <span>Complete Google sign-in in your browser...</span>
          <button
            type="button"
            onClick={() => {
              setWaitingGoogle(false);
              setLoading(false);
            }}
            className="text-[11px] font-semibold text-[#D98B2B] hover:text-[#ffb86c] shrink-0 cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}

      {deviceLimitChallenge ? (
        <DeviceLimitPicker
          devices={deviceLimitChallenge.devices}
          maxDevices={deviceLimitChallenge.maxDevices}
          activeCount={deviceLimitChallenge.activeCount}
          busyKey={resolvingDeviceKey}
          errorMessage={errorMsg || null}
          onRemoveDevice={(id) => void handleResolveDeviceChallenge({ revokeSessionIds: [id] })}
          onSignOutAllOthers={() => void handleResolveDeviceChallenge({ revokeAllOthers: true })}
          onCancel={() => {
            setDeviceLimitChallenge(null);
            setErrorMsg("");
          }}
        />
      ) : (
        <>
          <form onSubmit={handleCredentialsLogin} className="w-full mb-5 space-y-3">
        <div>
          <label className="block text-[11px] font-mono uppercase tracking-wider text-[#85827A] mb-1.5 ml-1">
            Account Email
          </label>
          <input
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (errorMsg) setErrorMsg("");
            }}
            className="w-full bg-[#111113] border border-[#23242A] rounded-xl px-4 py-3 text-[#F7F5F0] text-sm focus:outline-none focus:border-[#D98B2B] focus:ring-1 focus:ring-[#D98B2B]/40 transition-all placeholder-[#85827A]/60"
            autoCapitalize="none"
            required
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5 mx-1">
            <label className="block text-[11px] font-mono uppercase tracking-wider text-[#85827A]">
              Password
            </label>
            {capsLockOn && (
              <span className="text-[10px] font-mono text-[#ffb86c]">
                Caps Lock on
              </span>
            )}
          </div>
          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              placeholder="••••••••••••"
              value={password}
              onKeyUp={(e) => {
                if (typeof e.getModifierState === "function") {
                  setCapsLockOn(e.getModifierState("CapsLock"));
                }
              }}
              onChange={(e) => {
                setPassword(e.target.value);
                if (errorMsg) setErrorMsg("");
              }}
              className="w-full bg-[#111113] border border-[#23242A] rounded-xl pl-4 pr-11 py-3 text-[#F7F5F0] text-sm focus:outline-none focus:border-[#D98B2B] focus:ring-1 focus:ring-[#D98B2B]/40 transition-all placeholder-[#85827A]/60"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-lg text-[#85827A] hover:text-[#F7F5F0] transition-colors cursor-pointer"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full h-11 mt-2 flex items-center justify-center rounded-xl bg-[#D98B2B] hover:bg-[#E59B3C] active:bg-[#C47B22] text-[#111113] font-semibold text-sm transition-all shadow-md shadow-[#D98B2B]/20 disabled:opacity-60 cursor-pointer"
        >
          {loading && !waitingGoogle ? (
            <div className="w-5 h-5 border-2 border-[#111113]/30 border-t-[#111113] rounded-full animate-spin" />
          ) : (
            <span>Sign In</span>
          )}
        </button>
      </form>

      <div className="flex flex-row items-center w-full mb-5">
        <div className="flex-1 h-[1px] bg-[#23242A]" />
        <span className="text-[#85827A] text-[11px] px-3 font-mono font-medium">OR</span>
        <div className="flex-1 h-[1px] bg-[#23242A]" />
      </div>

      <button
        type="button"
        disabled={loading}
        onClick={handleGoogleLogin}
        className="w-full h-11 flex items-center justify-center gap-2.5 rounded-xl bg-[#1E1F24] hover:bg-[#282930] border border-[#23242A] hover:border-[#32343D] text-[#F7F5F0] text-sm font-medium transition-all disabled:opacity-60 cursor-pointer mb-5"
      >
        <svg className="w-4 h-4" viewBox="0 0 24 24">
          <path
            fill="#4285F4"
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
          />
          <path
            fill="#34A853"
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
          />
          <path
            fill="#FBBC05"
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
          />
          <path
            fill="#EA4335"
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
          />
        </svg>
        <span>Continue with Google</span>
      </button>

      <div className="text-[11px] text-[#85827A] font-mono flex items-center gap-1.5">
        <span className="w-1.5 h-1.5 rounded-full bg-[#6B8E7B]" />
        <span>Google OAuth &amp; Password Sign-In supported</span>
      </div>
        </>
      )}
    </div>
  );
}
