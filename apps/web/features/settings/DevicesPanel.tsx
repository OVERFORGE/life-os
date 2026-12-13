"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Globe,
  Laptop,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Tablet,
} from "lucide-react";
import {
  formatCleanNetwork,
  formatCleanOs,
  formatRelativeActiveTime,
} from "@/lib/deviceDisplay";

export interface SettingsDeviceItem {
  id: string;
  deviceId?: string | null;
  deviceType: "mobile" | "desktop" | "tablet" | "web";
  platform: string;
  browser: string;
  os: string;
  deviceName?: string;
  title?: string;
  subtitle?: string;
  networkLabel?: string;
  ipAddress: string;
  lastActive: string;
  createdAt?: string;
  isCurrent: boolean;
}

interface DevicesPanelProps {
  onNotify?: (n: { type: "success" | "error"; message: string }) => void;
  onSessionsChange?: (sessions: SettingsDeviceItem[]) => void;
}

function DeviceGlyph({
  deviceType,
  isCurrent,
}: {
  deviceType: SettingsDeviceItem["deviceType"];
  isCurrent?: boolean;
}) {
  const cls = isCurrent ? "text-[#D98B2B]" : "text-[#C7C2B8]";
  if (deviceType === "desktop") return <Laptop size={18} className={cls} />;
  if (deviceType === "mobile") return <Smartphone size={18} className={cls} />;
  if (deviceType === "tablet") return <Tablet size={18} className={cls} />;
  return <Globe size={18} className={cls} />;
}

export function DevicesPanel({ onNotify, onSessionsChange }: DevicesPanelProps) {
  const [sessions, setSessions] = useState<SettingsDeviceItem[]>([]);
  const [maxDevices, setMaxDevices] = useState<number>(5);
  const [loading, setLoading] = useState<boolean>(true);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingAll, setRevokingAll] = useState<boolean>(false);

  const onNotifyRef = React.useRef(onNotify);
  const onSessionsChangeRef = React.useRef(onSessionsChange);

  useEffect(() => {
    onNotifyRef.current = onNotify;
    onSessionsChangeRef.current = onSessionsChange;
  }, [onNotify, onSessionsChange]);

  const loadDevices = useCallback(async (showSpinner = true) => {
    if (showSpinner) {
      setLoading(true);
    }
    try {
      const res = await fetch("/api/sessions", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data.sessions) ? data.sessions : [];
        setSessions(list);
        if (typeof data.maxDevices === "number") {
          setMaxDevices(data.maxDevices);
        }
        onSessionsChangeRef.current?.(list);
      }
    } catch {
      onNotifyRef.current?.({ type: "error", message: "Could not refresh connected devices." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/sessions", { cache: "no-store" });
        if (cancelled) return;
        if (res.ok) {
          const data = await res.json();
          if (cancelled) return;
          const list = Array.isArray(data.sessions) ? data.sessions : [];
          setSessions(list);
          if (typeof data.maxDevices === "number") {
            setMaxDevices(data.maxDevices);
          }
          onSessionsChangeRef.current?.(list);
        }
      } catch {
        if (!cancelled) {
          onNotifyRef.current?.({ type: "error", message: "Could not refresh connected devices." });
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
  }, []);

  const handleRevoke = async (sessionId: string) => {
    setRevokingId(sessionId);
    try {
      const res = await fetch(`/api/sessions/${sessionId}`, { method: "DELETE" });
      if (res.ok) {
        const next = sessions.filter((s) => s.id !== sessionId);
        setSessions(next);
        onSessionsChange?.(next);
        onNotify?.({ type: "success", message: "Device signed out." });
      } else {
        onNotify?.({ type: "error", message: "Failed to remove device." });
      }
    } catch {
      onNotify?.({ type: "error", message: "Failed to remove device." });
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeAllOthers = async () => {
    setRevokingAll(true);
    try {
      const res = await fetch("/api/sessions/all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revokeAll: true }),
      });
      if (res.ok) {
        const next = sessions.filter((s) => s.isCurrent);
        setSessions(next);
        onSessionsChange?.(next);
        onNotify?.({ type: "success", message: "Signed out all other devices." });
      } else {
        onNotify?.({ type: "error", message: "Failed to sign out other devices." });
      }
    } catch {
      onNotify?.({ type: "error", message: "Failed to sign out other devices." });
    } finally {
      setRevokingAll(false);
    }
  };

  const currentDevice = useMemo(() => sessions.find((s) => s.isCurrent) || null, [sessions]);
  const otherDevices = useMemo(() => sessions.filter((s) => !s.isCurrent), [sessions]);
  const usedSlots = Math.min(sessions.length, maxDevices);

  const renderTitle = (s: SettingsDeviceItem) =>
    s.title ||
    s.deviceName ||
    (s.platform === "Desktop App"
      ? "LifeOS Desktop"
      : s.platform === "Mobile App"
        ? s.os === "iOS"
          ? "iPhone"
          : "Android Phone"
        : `${s.browser || "Browser"} on ${formatCleanOs(s.os, s.platform)}`);

  const renderMeta = (s: SettingsDeviceItem, activeNowText?: string) => {
    const sub = s.subtitle || formatCleanOs(s.os, s.platform);
    const when = activeNowText || formatRelativeActiveTime(s.lastActive);
    const net = s.networkLabel || formatCleanNetwork(s.ipAddress);
    return [sub, when, net].filter(Boolean).join(" · ");
  };

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* Quota & Status Summary Card */}
      <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <h2 className="text-sm font-semibold text-[#F7F5F0]">Connected Devices</h2>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-mono border ${
                  sessions.length >= maxDevices
                    ? "bg-[#D98B2B]/15 text-[#F5E6C8] border-[#D98B2B]/35"
                    : "bg-[#111113] text-[#C7C2B8] border-[#26272E]"
                }`}
              >
                {sessions.length} of {maxDevices}
              </span>
            </div>
            <p className="text-xs text-[#85827A]">
              Signing back in on an existing device automatically replaces its previous session.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadDevices()}
            disabled={loading}
            aria-label="Refresh devices"
            className="w-8 h-8 rounded-xl bg-[#111113] hover:bg-[#1E1F24] border border-[#23242A] flex items-center justify-center text-[#85827A] hover:text-[#F7F5F0] transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          </button>
        </div>

        {/* 5-Slot Capacity Pips */}
        <div className="grid grid-cols-5 gap-1.5 mt-4">
          {Array.from({ length: maxDevices }).map((_, i) => {
            const filled = i < usedSlots;
            return (
              <div
                key={i}
                className={`h-1.5 rounded-full transition-colors ${
                  filled ? "bg-[#D98B2B]" : "bg-[#23242A]"
                }`}
              />
            );
          })}
        </div>
      </div>

      {/* This Device */}
      {currentDevice && (
        <div className="space-y-2">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#85827A] px-1">
            This device
          </div>
          <div className="bg-[#17171A] border border-[#D98B2B]/30 rounded-2xl p-4 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#D98B2B]/10 border border-[#D98B2B]/25 flex items-center justify-center shrink-0">
                <DeviceGlyph deviceType={currentDevice.deviceType} isCurrent />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-[#F7F5F0] truncate">
                    {renderTitle(currentDevice)}
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#6B8E7B]/15 border border-[#6B8E7B]/30 text-[10px] font-medium text-[#A9CEB8]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#6B8E7B]" />
                    This device
                  </span>
                </div>
                <div className="text-xs text-[#85827A] mt-0.5 truncate">
                  {renderMeta(currentDevice, "Active now")}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Other Devices */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-medium uppercase tracking-wider text-[#85827A]">
            Other devices ({otherDevices.length})
          </span>
          {otherDevices.length > 0 && (
            <button
              type="button"
              disabled={revokingAll}
              onClick={() => void handleRevokeAllOthers()}
              className="text-xs font-medium text-[#D98B2B] hover:text-[#F5E6C8] transition-colors disabled:opacity-50 cursor-pointer"
            >
              {revokingAll ? "Signing out..." : "Sign out all other devices"}
            </button>
          )}
        </div>

        {loading && sessions.length === 0 ? (
          <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-8 text-center text-xs text-[#85827A]">
            Loading connected devices...
          </div>
        ) : otherDevices.length === 0 ? (
          <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-6 flex items-center gap-3.5">
            <div className="w-9 h-9 rounded-xl bg-[#6B8E7B]/15 border border-[#6B8E7B]/25 flex items-center justify-center text-[#A9CEB8] shrink-0">
              <ShieldCheck size={17} />
            </div>
            <div>
              <div className="text-xs font-medium text-[#F7F5F0]">Only this device is active</div>
              <div className="text-xs text-[#85827A] mt-0.5">
                No other browsers, desktops, or phones are signed into your account.
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-[#17171A] border border-[#23242A] rounded-2xl divide-y divide-[#23242A] overflow-hidden">
            {otherDevices.map((s) => (
              <div
                key={s.id}
                className="px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-[#1A1B1F] transition-colors"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#111113] border border-[#23242A] flex items-center justify-center shrink-0">
                    <DeviceGlyph deviceType={s.deviceType} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[#F7F5F0] truncate">
                      {renderTitle(s)}
                    </div>
                    <div className="text-[11px] text-[#85827A] mt-0.5 truncate">
                      {renderMeta(s)}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleRevoke(s.id)}
                  disabled={revokingId === s.id || revokingAll}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111113] hover:bg-[#231B1B] border border-[#26272E] hover:border-rose-500/35 text-xs text-[#C7C2B8] hover:text-rose-300 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <LogOut size={13} />
                  <span>{revokingId === s.id ? "Signing out..." : "Sign out"}</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
