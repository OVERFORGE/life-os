"use client";

import { useParams, useRouter } from "next/navigation";
import { PhasesAndErasPanel } from "@/features/insights/PhasesAndErasPanel";

export default function PhaseDetailPage() {
  const { id } = useParams() as { id: string };
  const router = useRouter();

  return (
    <div className="min-h-screen bg-[#111113] text-[#F7F5F0]">
      <div className="max-w-[1280px] mx-auto px-6 py-6 md:py-8">
        <PhasesAndErasPanel
          initialMode="phases"
          initialSelectedPhaseId={decodeURIComponent(id || "")}
          backLabel="Back to Vitals"
          onBack={() => router.push("/vitals")}
        />
      </div>
    </div>
  );
}
