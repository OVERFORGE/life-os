import React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AdminLayout } from "@/components/admin";
import { requireAdminSession } from "@/lib/adminAuth";

export const metadata = {
  title: "LifeOS Admin Console",
  description: "Internal engineering platform for LifeOS Observability & Kernel validation",
};

export default async function AdminRootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const auth = await requireAdminSession();
  if (!auth.ok) {
    if (auth.status === 401) {
      redirect("/login?callbackUrl=/admin/observability");
    }
    return (
      <div className="min-h-screen bg-[#0c0c0e] text-stone-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-stone-950 border border-rose-500/30 rounded-2xl p-6 space-y-4">
          <div className="text-xs font-mono uppercase tracking-wider text-rose-400">
            Admin Access Denied (403)
          </div>
          <h1 className="text-xl font-bold">Not Authorized</h1>
          <p className="text-sm text-stone-300">{auth.reason}</p>
          <p className="text-xs font-mono text-stone-500">
            Verify ADMIN_EMAILS in apps/web/.env matches your signed-in account email, then restart the server.
          </p>
          <div className="pt-2">
            <Link
              href="/dashboard"
              className="inline-flex px-4 py-2 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-700 text-xs font-mono"
            >
              Return to Dashboard
            </Link>
          </div>
        </div>
      </div>
    );
  }
  return <AdminLayout>{children}</AdminLayout>;
}
