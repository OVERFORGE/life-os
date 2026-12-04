import React, { Suspense } from "react";
import MemorySpaceWorkspace from "@/features/memory/MemorySpaceWorkspace";

export const metadata = {
  title: "Memory — LifeOS",
  description: "Your personal memory space — searchable, transparent, and yours.",
};

export default function MemoryPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-full bg-[#111113] p-8">
          <div className="max-w-6xl mx-auto h-40 rounded-2xl bg-[#17171A] animate-pulse" />
        </div>
      }
    >
      <MemorySpaceWorkspace />
    </Suspense>
  );
}

