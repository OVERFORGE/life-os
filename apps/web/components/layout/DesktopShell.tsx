"use client";

import { ReactNode, useEffect, useState } from "react";
import { Sidebar } from "./Sidebar";
import { TopNavigation } from "./TopNavigation";
import { OfflineBanner } from "./OfflineBanner";
import { CommandPalette } from "../ui/CommandPalette";
import { AmbientActiveExecutionBanner } from "@/components/surface/AmbientActiveExecutionBanner";
import {
  isElectronDesktop,
  resolveAndSyncDesktopAmbientPrefs,
  setDesktopAuthState,
  setHudSuppressed,
} from "@/lib/desktopBridge";
import { ensureClientDeviceId } from "@/lib/clientDeviceId";
import { usePathname, useRouter } from "next/navigation";
import { useSession } from "next-auth/react";

const PUBLIC_PATHS = ["/", "/login", "/device-limit", "/desktop-login", "/desktop-callback", "/hud", "/tray"];

export function DesktopShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session, status } = useSession();
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  // Restore sidebar collapsed preference & ensure stable client device ID cookie
  useEffect(() => {
    ensureClientDeviceId(isElectronDesktop() ? "desktop" : "web");
    try {
      const saved = localStorage.getItem("lifeos_sidebar_collapsed");
      if (saved !== null) {
        setIsSidebarCollapsed(saved === "true");
      }
    } catch {}
  }, []);

  const toggleSidebar = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("lifeos_sidebar_collapsed", String(next));
      } catch {}
      return next;
    });
  };

  // Keyboard shortcut Ctrl+B or Cmd+B to toggle sidebar
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        if (
          document.activeElement?.tagName === "INPUT" ||
          document.activeElement?.tagName === "TEXTAREA"
        ) {
          return;
        }
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const isPublic = PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith("/desktop-")
  );
  const isOverlayRoute = pathname === "/hud" || pathname === "/tray";
  const isLimitReached = Boolean((session as any)?.deviceLimitReached);
  const isAuthenticated =
    status === "authenticated" &&
    Boolean(session?.user) &&
    !isLimitReached &&
    pathname !== "/login" &&
    pathname !== "/device-limit";
  const sessionUserKey =
    (session?.user as { id?: string; email?: string } | undefined)?.id ||
    session?.user?.email ||
    "";

  // Sync auth state and persisted ambient preferences with Electron desktop main process
  useEffect(() => {
    if (status === "loading" || isOverlayRoute) return;
    if (!isAuthenticated) {
      void setDesktopAuthState(false);
      return;
    }

    if (!isElectronDesktop()) {
      return;
    }

    let cancelled = false;

    const syncDesktopSession = async () => {
      await resolveAndSyncDesktopAmbientPrefs();
      if (!cancelled) {
        await setDesktopAuthState(true);
      }
    };

    void syncDesktopSession();
    return () => {
      cancelled = true;
    };
  }, [status, isAuthenticated, isOverlayRoute, sessionUserKey]);

  useEffect(() => {
    const isAvenFullRoute =
      pathname === "/aven" || pathname.startsWith("/dashboard/assistant");
    void setHudSuppressed("aven-route", isAvenFullRoute);
    return () => {
      void setHudSuppressed("aven-route", false);
    };
  }, [pathname]);

  // Client-side auth guard — redirect over-limit or unauthenticated users on protected pages
  useEffect(() => {
    if (status === "loading") return;
    const isLimitReached = Boolean((session as any)?.deviceLimitReached);
    if (isLimitReached && pathname !== "/device-limit" && pathname !== "/login") {
      router.replace("/device-limit");
      return;
    }
    if (!isPublic && (status === "unauthenticated" || (status === "authenticated" && !session?.user))) {
      router.replace("/login");
    }
  }, [status, session, isPublic, pathname, router]);

  // For Desktop HUD and Right-Edge Tray overlays, ensure 100% transparent background
  if (pathname === "/hud" || pathname === "/tray") {
    return (
      <div className="w-screen h-screen bg-transparent overflow-hidden select-none">
        {children}
      </div>
    );
  }

  // On the landing page, login page, or internal admin console, bypass consumer shell
  if (isPublic || pathname.startsWith("/admin")) {
    return (
      <div className="flex flex-col min-h-screen bg-[#111113] text-[#F7F5F0]">
        {children}
      </div>
    );
  }

  // While session is loading on a protected route, show dark canvas to avoid flicker
  if (status === "loading" || status === "unauthenticated") {
    return <div className="h-screen w-full bg-[#111113]" />;
  }

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-[#111113] text-[#F7F5F0] selection:bg-[#D98B2B]/30 selection:text-[#F7F5F0] font-sans">
      
      {/* 1. Full-Width Top Horizon Bar (Acts as the Native Electron Window Top Bar) */}
      <TopNavigation
        isSidebarCollapsed={isSidebarCollapsed}
        onToggleSidebar={toggleSidebar}
      />

      <OfflineBanner />

      {/* 2. Master Viewport Body (Floating Left Rail + Main Content Canvas) */}
      <div className="flex flex-1 min-h-0 px-3 pb-3 gap-3 overflow-hidden pt-2">
        {/* Floating Left Dock */}
        <Sidebar
          isCollapsed={isSidebarCollapsed}
          onToggleCollapse={toggleSidebar}
        />

        {/* Floating Main Content Workspace Canvas */}
        <div className="flex flex-col flex-1 min-w-0 bg-[#111113] relative rounded-2xl overflow-hidden border border-[#23242A] shadow-2xl">
          <main className="flex-1 overflow-y-auto overflow-x-hidden relative scroll-smooth bg-[#111113]">
            <div className="h-full">
              {children}
            </div>
          </main>
        </div>
      </div>
      
      {/* Global Modals & Ambient Interaction Layer (Browser fallback only; Desktop uses native Right-Edge Tray) */}
      <CommandPalette />
      {!isElectronDesktop() && <AmbientActiveExecutionBanner />}
      
    </div>
  );
}
