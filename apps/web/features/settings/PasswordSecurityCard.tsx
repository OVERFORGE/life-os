"use client";

import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
} from "lucide-react";
import {
  evaluatePasswordStrength,
  validatePasswordForm,
} from "./passwordSecurityUtils";

interface PasswordSecurityCardProps {
  email?: string;
  hasPassword: boolean;
  loadingUser?: boolean;
  onPasswordSaved: () => void;
  onNotify?: (notice: { type: "success" | "error"; message: string }) => void;
}

export function PasswordSecurityCard({
  email,
  hasPassword,
  loadingUser = false,
  onPasswordSaved,
  onNotify,
}: PasswordSecurityCardProps) {
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [showOld, setShowOld] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const strength = useMemo(() => evaluatePasswordStrength(newPassword), [newPassword]);
  const hasTypedNew = newPassword.length > 0;
  const hasTypedConfirm = confirmPassword.length > 0;
  const passwordsMatch = hasTypedConfirm && newPassword === confirmPassword;
  const isDirty = Boolean(oldPassword || newPassword || confirmPassword);

  const handleCapsLockCheck = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === "function") {
      setCapsLockOn(e.getModifierState("CapsLock"));
    }
  };

  const resetForm = () => {
    setOldPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setShowOld(false);
    setShowNew(false);
    setShowConfirm(false);
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const validation = validatePasswordForm({
      hasPassword,
      oldPassword,
      newPassword,
      confirmPassword,
    });

    if (!validation.ok) {
      setErrorMsg(validation.error || "Please check your inputs.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/user", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password: newPassword,
          confirmPassword,
          ...(hasPassword ? { oldPassword } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        const msg = data?.error || "Could not save password.";
        setErrorMsg(msg);
        onNotify?.({ type: "error", message: msg });
        return;
      }

      resetForm();
      const doneText = hasPassword
        ? "Password updated. Other devices were signed out for safety."
        : "Password created. You can now sign in with email and password or Google.";
      setSuccessMsg(doneText);
      onNotify?.({ type: "success", message: hasPassword ? "Password updated" : "Password created" });
      onPasswordSaved();
    } catch {
      const msg = "Network error while saving password.";
      setErrorMsg(msg);
      onNotify?.({ type: "error", message: msg });
    } finally {
      setSaving(false);
    }
  };

  const strengthBarColors: Record<0 | 1 | 2 | 3 | 4, string> = {
    0: "bg-[#23242A]",
    1: "bg-rose-400",
    2: "bg-[#D98B2B]",
    3: "bg-amber-300",
    4: "bg-emerald-400",
  };

  return (
    <div className="space-y-5">
      {/* Sign-in methods summary */}
      <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#23242A]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-[#23242A]/70 text-[#D98B2B]">
              <ShieldCheck size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#F7F5F0]">Sign-In Methods</h2>
              <p className="text-xs text-[#85827A] mt-0.5">
                Ways you can sign in to LifeOS across desktop, web, and mobile.
              </p>
            </div>
          </div>

          {!loadingUser && (
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full border shrink-0 ${
                hasPassword
                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/25"
                  : "bg-[#D98B2B]/12 text-[#ffb86c] border-[#D98B2B]/30"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  hasPassword ? "bg-emerald-400" : "bg-[#D98B2B]"
                }`}
              />
              {hasPassword ? "Password active" : "Google only"}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-3.5 rounded-xl bg-[#111113] border border-[#23242A] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#F7F5F0]">Google Account</div>
              <div className="text-[11px] text-[#85827A] truncate mt-0.5">
                {email || "Connected account"}
              </div>
            </div>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 shrink-0">
              Connected
            </span>
          </div>

          <div className="p-3.5 rounded-xl bg-[#111113] border border-[#23242A] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#F7F5F0]">Email &amp; Password</div>
              <div className="text-[11px] text-[#85827A] mt-0.5">
                {hasPassword
                  ? "Sign in with password enabled"
                  : "No password set yet"}
              </div>
            </div>
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded-md border shrink-0 ${
                hasPassword
                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                  : "bg-[#1E1F24] text-[#85827A] border-[#2C2D36]"
              }`}
            >
              {hasPassword ? "Active" : "Not set"}
            </span>
          </div>
        </div>
      </div>

      {/* Interactive Create / Change Password Card */}
      <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-5">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#23242A]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-[#D98B2B]/15 text-[#D98B2B]">
              {hasPassword ? <KeyRound size={16} /> : <Lock size={16} />}
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#F7F5F0]">
                {hasPassword ? "Change Password" : "Set Account Password"}
              </h2>
              <p className="text-xs text-[#85827A] mt-0.5">
                {hasPassword
                  ? "Enter your current password and type your new password twice."
                  : "You currently sign in with Google. Add a password to sign in directly on desktop or web."}
              </p>
            </div>
          </div>

          {capsLockOn && (
            <span className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-[#D98B2B]/15 border border-[#D98B2B]/30 text-[#ffb86c] shrink-0">
              Caps Lock is on
            </span>
          )}
        </div>

        {errorMsg && (
          <div className="flex items-center gap-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            <AlertCircle size={15} className="shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div className="flex items-center gap-2.5 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
            <CheckCircle2 size={15} className="shrink-0 text-emerald-400" />
            <span>{successMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {hasPassword && (
            <div>
              <label
                htmlFor="lifeos-old-password"
                className="block text-xs text-[#C5C2BA] font-medium mb-1.5"
              >
                Current Password
              </label>
              <div className="relative">
                <input
                  id="lifeos-old-password"
                  type={showOld ? "text" : "password"}
                  autoComplete="current-password"
                  value={oldPassword}
                  onKeyUp={handleCapsLockCheck}
                  onChange={(e) => {
                    setOldPassword(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder="Enter your current password"
                  className="w-full bg-[#111113] border border-[#23242A] focus:border-[#D98B2B] rounded-xl pl-3.5 pr-10 py-2.5 text-xs text-[#F7F5F0] outline-none transition-colors placeholder-[#85827A]/60"
                />
                <button
                  type="button"
                  onClick={() => setShowOld((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-[#85827A] hover:text-[#F7F5F0] transition-colors cursor-pointer"
                  aria-label={showOld ? "Hide current password" : "Show current password"}
                >
                  {showOld ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="lifeos-new-password"
                className="block text-xs text-[#C5C2BA] font-medium mb-1.5"
              >
                {hasPassword ? "New Password" : "Create Password"}
              </label>
              <div className="relative">
                <input
                  id="lifeos-new-password"
                  type={showNew ? "text" : "password"}
                  autoComplete="new-password"
                  value={newPassword}
                  onKeyUp={handleCapsLockCheck}
                  onChange={(e) => {
                    setNewPassword(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                    if (successMsg) setSuccessMsg(null);
                  }}
                  placeholder="At least 6 characters"
                  className="w-full bg-[#111113] border border-[#23242A] focus:border-[#D98B2B] rounded-xl pl-3.5 pr-10 py-2.5 text-xs text-[#F7F5F0] outline-none transition-colors placeholder-[#85827A]/60"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-[#85827A] hover:text-[#F7F5F0] transition-colors cursor-pointer"
                  aria-label={showNew ? "Hide new password" : "Show new password"}
                >
                  {showNew ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="lifeos-confirm-password"
                  className="block text-xs text-[#C5C2BA] font-medium"
                >
                  Confirm New Password
                </label>
                {hasTypedConfirm && (
                  <span
                    className={`text-[11px] font-medium ${
                      passwordsMatch ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    {passwordsMatch ? "Matches" : "Doesn't match"}
                  </span>
                )}
              </div>
              <div className="relative">
                <input
                  id="lifeos-confirm-password"
                  type={showConfirm ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onKeyUp={handleCapsLockCheck}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                    if (successMsg) setSuccessMsg(null);
                  }}
                  placeholder="Re-enter new password"
                  className={`w-full bg-[#111113] border rounded-xl pl-3.5 pr-10 py-2.5 text-xs text-[#F7F5F0] outline-none transition-colors placeholder-[#85827A]/60 ${
                    hasTypedConfirm && !passwordsMatch
                      ? "border-rose-500/50 focus:border-rose-400"
                      : passwordsMatch
                        ? "border-emerald-500/40 focus:border-emerald-400"
                        : "border-[#23242A] focus:border-[#D98B2B]"
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-[#85827A] hover:text-[#F7F5F0] transition-colors cursor-pointer"
                  aria-label={showConfirm ? "Hide confirmation password" : "Show confirmation password"}
                >
                  {showConfirm ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>
          </div>

          {/* Live strength indicator while typing */}
          {hasTypedNew && (
            <div className="p-3.5 rounded-xl bg-[#111113]/80 border border-[#23242A] space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#85827A]">Password strength</span>
                <span className="font-mono font-semibold text-[#F7F5F0]">
                  {strength.label}
                </span>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {[1, 2, 3, 4].map((seg) => {
                  const active = strength.score >= seg;
                  return (
                    <div
                      key={seg}
                      className={`h-1.5 rounded-full transition-colors ${
                        active ? strengthBarColors[strength.score] : "bg-[#23242A]"
                      }`}
                    />
                  );
                })}
              </div>

              <div className="flex flex-wrap gap-3 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1.5 ${
                    strength.hasMinLength ? "text-emerald-400" : "text-[#85827A]"
                  }`}
                >
                  <Check size={12} />
                  At least 6 characters
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 ${
                    strength.hasMixedChars ? "text-emerald-400" : "text-[#85827A]"
                  }`}
                >
                  <Check size={12} />
                  Letters &amp; numbers
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 ${
                    strength.hasExtraStrength ? "text-emerald-400" : "text-[#85827A]"
                  }`}
                >
                  <Check size={12} />
                  10+ chars with mix or symbol
                </span>
              </div>
            </div>
          )}

          <div className="pt-2 flex items-center justify-between gap-3">
            <div>
              {isDirty && (
                <button
                  type="button"
                  onClick={resetForm}
                  disabled={saving}
                  className="px-3 py-2 rounded-xl text-xs text-[#85827A] hover:text-[#F7F5F0] hover:bg-[#1E1F24] transition-colors cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={saving || loadingUser}
              className="px-5 py-2.5 rounded-xl bg-[#D98B2B] hover:bg-[#EAA13F] text-[#111113] text-xs font-semibold flex items-center gap-2 transition-all shadow-md active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              {saving ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <KeyRound size={14} />
                  <span>{hasPassword ? "Update Password" : "Set Password"}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
