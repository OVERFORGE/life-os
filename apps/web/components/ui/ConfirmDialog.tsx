"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

export type ConfirmTone = "danger" | "amber" | "default";
export type NoticeTone = "error" | "success" | "info";

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
}

export interface NoticeOptions {
  title: string;
  message?: string;
  tone?: NoticeTone;
  durationMs?: number;
}

interface ConfirmContextValue {
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  notify: (opts: NoticeOptions) => void;
}

interface NoticeItem extends NoticeOptions {
  id: number;
  tone: NoticeTone;
}

const ConfirmContext = createContext<ConfirmContextValue | null>(null);

let noticeSeq = 0;
let bridgeConfirm: ((opts: ConfirmOptions) => Promise<boolean>) | null = null;
let bridgeNotify: ((opts: NoticeOptions) => void) | null = null;

export function appConfirm(opts: ConfirmOptions): Promise<boolean> {
  if (bridgeConfirm) {
    return bridgeConfirm(opts);
  }
  return Promise.resolve(false);
}

export function appNotify(opts: NoticeOptions): void {
  if (bridgeNotify) {
    bridgeNotify(opts);
    return;
  }
  if (opts.tone === "error") {
    console.error(`[LifeOS] ${opts.title}${opts.message ? `: ${opts.message}` : ""}`);
  } else {
    console.info(`[LifeOS] ${opts.title}${opts.message ? `: ${opts.message}` : ""}`);
  }
}

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);
  const [active, setActive] = useState<ConfirmOptions | null>(null);
  const [notices, setNotices] = useState<NoticeItem[]>([]);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    setMounted(true);
    const timers = timersRef.current;
    return () => {
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);

  const closeDialog = useCallback((result: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setActive(null);
    if (resolve) resolve(result);
  }, []);

  const confirm = useCallback((opts: ConfirmOptions): Promise<boolean> => {
    // If another dialog was somehow open, cancel it cleanly first.
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setActive(opts);
    });
  }, []);

  const dismissNotice = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setNotices((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback(
    (opts: NoticeOptions) => {
      const id = ++noticeSeq;
      const item: NoticeItem = { ...opts, id, tone: opts.tone ?? "info" };
      setNotices((prev) => [item, ...prev].slice(0, 3));
      const duration = opts.durationMs ?? (item.tone === "error" ? 4500 : 3500);
      const timer = setTimeout(() => {
        dismissNotice(id);
      }, duration);
      timersRef.current.set(id, timer);
    },
    [dismissNotice]
  );

  useEffect(() => {
    bridgeConfirm = confirm;
    bridgeNotify = notify;
    return () => {
      if (bridgeConfirm === confirm) bridgeConfirm = null;
      if (bridgeNotify === notify) bridgeNotify = null;
    };
  }, [confirm, notify]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeDialog(false);
      } else if (e.key === "Enter") {
        e.preventDefault();
        closeDialog(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, closeDialog]);

  const value = useMemo(() => ({ confirm, notify }), [confirm, notify]);

  const confirmBtnClass =
    active?.tone === "danger"
      ? "px-4 py-2 rounded-xl bg-rose-500/15 border border-rose-500/35 hover:bg-rose-500/25 text-xs font-semibold text-rose-300 transition cursor-pointer"
      : active?.tone === "amber"
        ? "px-4 py-2 rounded-xl bg-[#D98B2B] hover:bg-[#E59D3E] text-xs font-semibold text-[#111113] transition cursor-pointer"
        : "px-4 py-2 rounded-xl bg-[#24252D] hover:bg-[#2E303B] text-xs font-semibold text-[#F5E6C8] transition cursor-pointer";

  return (
    <ConfirmContext.Provider value={value}>
      {children}
      {mounted && active
        ? createPortal(
            <div
              className="fixed inset-0 z-[120] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) closeDialog(false);
              }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="lifeos-confirm-title"
            >
              <div className="w-full max-w-sm rounded-2xl bg-[#17171A] border border-white/[0.08] p-6 shadow-2xl">
                <h2 id="lifeos-confirm-title" className="text-base font-semibold text-[#F5E6C8]">
                  {active.title}
                </h2>
                {active.description ? (
                  <p className="text-sm text-[#9A9AA4] leading-relaxed mt-1.5">
                    {active.description}
                  </p>
                ) : null}
                <div className="mt-6 flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => closeDialog(false)}
                    className="px-4 py-2 rounded-xl bg-[#111113] border border-white/[0.08] hover:border-white/[0.16] text-xs font-medium text-[#C5C2BA] transition cursor-pointer"
                  >
                    {active.cancelLabel || "Cancel"}
                  </button>
                  <button
                    type="button"
                    onClick={() => closeDialog(true)}
                    className={confirmBtnClass}
                  >
                    {active.confirmLabel || "Confirm"}
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}

      {mounted && notices.length > 0
        ? createPortal(
            <div className="fixed top-4 right-4 z-[130] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none">
              {notices.map((n) => {
                const borderAccent =
                  n.tone === "error"
                    ? "border-l-[#E05A5A]"
                    : n.tone === "success"
                      ? "border-l-[#6B8E7B]"
                      : "border-l-[#D98B2B]";
                const Icon =
                  n.tone === "error"
                    ? AlertCircle
                    : n.tone === "success"
                      ? CheckCircle2
                      : Info;
                const iconColor =
                  n.tone === "error"
                    ? "text-[#E05A5A]"
                    : n.tone === "success"
                      ? "text-[#6B8E7B]"
                      : "text-[#D98B2B]";
                return (
                  <div
                    key={n.id}
                    className={`pointer-events-auto rounded-2xl bg-[#17171A] border border-white/[0.08] border-l-[3px] ${borderAccent} px-4 py-3 shadow-2xl flex items-start gap-3 animate-in fade-in slide-in-from-top-2 duration-150`}
                  >
                    <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold text-[#F5E6C8]">{n.title}</p>
                      {n.message ? (
                        <p className="text-xs text-[#9A9AA4] mt-0.5 leading-relaxed">{n.message}</p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => dismissNotice(n.id)}
                      className="text-[#6E6E78] hover:text-[#F5E6C8] transition cursor-pointer shrink-0"
                      aria-label="Dismiss"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>,
            document.body
          )
        : null}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmContextValue {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    return { confirm: appConfirm, notify: appNotify };
  }
  return ctx;
}
