"use client";

import React from "react";
import { Globe, Laptop, LogOut, ShieldAlert, Smartphone, Tablet } from "lucide-react";
import { formatCleanNetwork, formatRelativeActiveTime } from "@/lib/deviceDisplay";

export interface DeviceLimitItem {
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
  lastActive: string | Date;
  createdAt?: string | Date;
  isCurrent?: boolean;
}

interface DeviceLimitPickerProps {
  devices: DeviceLimitItem[];
  maxDevices?: number;
  activeCount?: number;
  busyKey?: string | null;
  errorMessage?: string | null;
  onRemoveDevice: (sessionId: string) => void;
  onSignOutAllOthers: () => void;
  onCancel?: () => void;
  cancelLabel?: string;
}

function renderDeviceIcon(deviceType: DeviceLimitItem["deviceType"]) {
  if (deviceType === "desktop") return <Laptop size={17} />;
  if (deviceType === "mobile") return <Smartphone size={17} />;
  if (deviceType === "tablet") return <Tablet size={17} />;
  return <Globe size={17} />;
}

export function DeviceLimitPicker({
  devices,
  maxDevices = 5,
  activeCount,
  busyKey = null,
  errorMessage = null,
  onRemoveDevice,
  onSignOutAllOthers,
  onCancel,
  cancelLabel = "Back to sign in",
}: DeviceLimitPickerProps) {
  const count = activeCount ?? devices.length;
  const isBusy = Boolean(busyKey);

  return (
    <div className="w-full space-y-4">
      <div className="rounded-xl bg-[#D98B2B]/10 border border-[#D98B2B]/30 p-3.5 space-y-1.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-[#F5E6C8] text-xs font-semibold">
            <ShieldAlert size={15} className="text-[#D98B2B] shrink-0" />
            <span>Device limit reached</span>
          </div>
          <span className="text-[11px] font-mono text-[#D98B2B]">
            {count} of {maxDevices} active
          </span>
        </div>
        <p className="text-xs text-[#C7C2B8] leading-relaxed">
          Your account is active on {maxDevices} devices. Sign out one below to continue here.
        </p>
      </div>

      {errorMessage && (
        <div className="rounded-xl bg-[#DE4343]/10 border border-[#DE4343]/30 px-3 py-2 text-xs text-[#E85656]">
          {errorMessage}
        </div>
      )}

      <div className="space-y-2 max-h-[290px] overflow-y-auto pr-0.5">
        {devices.map((device) => {
          const title =
            device.title ||
            device.deviceName ||
            device.browser ||
            device.platform ||
            "Signed-in device";
          const network = device.networkLabel || formatCleanNetwork(device.ipAddress);
          const metaParts = [
            device.subtitle || device.os,
            formatRelativeActiveTime(device.lastActive),
            network,
          ].filter(Boolean);
          const removing = busyKey === device.id;

          return (
            <div
              key={device.id}
              className="flex items-center justify-between gap-3 rounded-xl bg-[#111113] border border-[#23242A] px-3.5 py-2.5"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#1B1C21] border border-[#272830] flex items-center justify-center text-[#D98B2B] shrink-0">
                  {renderDeviceIcon(device.deviceType)}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#F7F5F0] truncate">
                    {title}
                  </div>
                  <div className="text-[11px] text-[#85827A] truncate mt-0.5">
                    {metaParts.join(" · ")}
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => onRemoveDevice(device.id)}
                className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1D1E23] hover:bg-[#2A2018] border border-[#2C2D35] hover:border-[#D98B2B]/40 text-[11px] font-medium text-[#F5E6C8] transition-colors disabled:opacity-50 cursor-pointer"
              >
                <LogOut size={12} className="text-[#D98B2B]" />
                <span>{removing ? "Removing..." : "Remove"}</span>
              </button>
            </div>
          );
        })}
      </div>

      <div className="space-y-2 pt-1">
        <button
          type="button"
          disabled={isBusy}
          onClick={onSignOutAllOthers}
          className="w-full py-2.5 px-4 rounded-xl bg-[#D98B2B] hover:bg-[#e59838] text-[#111113] text-xs font-semibold transition-all disabled:opacity-50 cursor-pointer"
        >
          {busyKey === "__ALL__"
            ? "Signing out other devices..."
            : "Sign out all other devices & continue"}
        </button>

        {onCancel && (
          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            className="w-full py-2 rounded-xl text-xs text-[#85827A] hover:text-[#F7F5F0] transition-colors disabled:opacity-50 cursor-pointer"
          >
            {cancelLabel}
          </button>
        )}
      </div>
    </div>
  );
}
