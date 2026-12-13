"use client";

import React, { useEffect, useState } from "react";
import Image from "next/image";
import { signOut, useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { DeviceLimitItem, DeviceLimitPicker } from "@/features/auth/DeviceLimitPicker";
import { ensureClientDeviceId } from "@/lib/clientDeviceId";
import { isElectronDesktop } from "@/lib/desktopBridge";

export default function DeviceLimitPage() {
  const router = useRouter();
  const { status, update } = useSession();
  const [devices, setDevices] = useState<DeviceLimitItem[]>([]);
  const [maxDevices, setMaxDevices] = useState<number>(5);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/login");
      return;
    }
    if (status !== "authenticated") return;

    let cancelled = false;
    void (async () => {
      try {
        const deviceId = ensureClientDeviceId(isElectronDesktop() ? "desktop" : "web");
        const res = await fetch("/api/sessions/limit", {
          cache: "no-store",
          headers: deviceId ? { "x-lifeos-device-id": deviceId } : undefined,
        });

        if (cancelled) return;
        if (res.status === 401) {
          router.replace("/login");
          return;
        }

        const data = await res.json();
        if (cancelled) return;
        if (!data.deviceLimitReached) {
          window.location.href = "/dashboard";
          return;
        }

        setDevices(Array.isArray(data.devices) ? data.devices : []);
        if (typeof data.maxDevices === "number") {
          setMaxDevices(data.maxDevices);
        }
      } catch {
        if (!cancelled) {
          setErrorMsg("Unable to load active devices. Please try again.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [status, router]);

  const handleResolve = async (opts: { revokeSessionIds?: string[]; revokeAllOthers?: boolean }) => {
    const key = opts.revokeAllOthers ? "__ALL__" : opts.revokeSessionIds?.[0] || "__ONE__";
    setBusyKey(key);
    setErrorMsg(null);

    try {
      const deviceId = ensureClientDeviceId(isElectronDesktop() ? "desktop" : "web");
      const res = await fetch("/api/sessions/limit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(deviceId ? { "x-lifeos-device-id": deviceId } : {}),
        },
        body: JSON.stringify(opts),
      });

      const data = await res.json();
      if (res.status === 401) {
        await signOut({ callbackUrl: "/login" });
        return;
      }

      if (data.resolved) {
        await update();
        window.location.href = "/dashboard";
        return;
      }

      setDevices(Array.isArray(data.devices) ? data.devices : devices);
      if (typeof data.maxDevices === "number") {
        setMaxDevices(data.maxDevices);
      }
      setErrorMsg("Still at the device limit. Remove another device to continue.");
    } catch {
      setErrorMsg("Could not update sessions. Please try again.");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#111113] flex items-center justify-center p-6 relative overflow-hidden">
      <div className="absolute -top-40 left-1/2 -translate-x-1/2 w-[520px] h-[520px] rounded-full bg-[#D98B2B]/8 blur-3xl pointer-events-none" />

      <div className="w-full max-w-[440px] bg-[#17171A] border border-[#23242A] rounded-2xl p-8 shadow-2xl relative z-10 flex flex-col items-center">
        <div className="w-14 h-14 rounded-2xl bg-[#D98B2B]/10 border border-[#D98B2B]/25 flex items-center justify-center mb-4">
          <div className="relative w-8 h-8">
            <Image src="/icon.png" alt="LifeOS Logo" fill className="object-contain" />
          </div>
        </div>

        <h1 className="text-xl font-bold tracking-tight text-[#F7F5F0] mb-1">LifeOS</h1>
        <p className="text-[11px] text-[#85827A] mb-6 uppercase tracking-[0.14em] font-mono">
          Manage Active Devices
        </p>

        {loading ? (
          <div className="py-10 text-xs text-[#85827A]">Checking active sessions...</div>
        ) : (
          <DeviceLimitPicker
            devices={devices}
            maxDevices={maxDevices}
            activeCount={devices.length}
            busyKey={busyKey}
            errorMessage={errorMsg}
            onRemoveDevice={(id) => void handleResolve({ revokeSessionIds: [id] })}
            onSignOutAllOthers={() => void handleResolve({ revokeAllOthers: true })}
            onCancel={() => void signOut({ callbackUrl: "/login" })}
            cancelLabel="Sign out instead"
          />
        )}
      </div>
    </div>
  );
}
