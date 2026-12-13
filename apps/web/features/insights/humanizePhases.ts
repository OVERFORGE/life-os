export interface PhaseDisplayMeta {
  label: string;
  color: string;
  bgClass: string;
  textClass: string;
  borderClass: string;
}

const PHASE_META_MAP: Record<string, PhaseDisplayMeta> = {
  focusedexecution: {
    label: "Deep Focus",
    color: "#D98B2B",
    bgClass: "bg-[#D98B2B]/12",
    textClass: "text-[#D98B2B]",
    borderClass: "border-[#D98B2B]/30",
  },
  grind: {
    label: "Deep Focus",
    color: "#D98B2B",
    bgClass: "bg-[#D98B2B]/12",
    textClass: "text-[#D98B2B]",
    borderClass: "border-[#D98B2B]/30",
  },
  highmomentum: {
    label: "High Flow",
    color: "#F5E6C8",
    bgClass: "bg-[#F5E6C8]/12",
    textClass: "text-[#F5E6C8]",
    borderClass: "border-[#F5E6C8]/30",
  },
  stable: {
    label: "Balanced",
    color: "#6B8E7B",
    bgClass: "bg-[#6B8E7B]/15",
    textClass: "text-[#8AB59D]",
    borderClass: "border-[#6B8E7B]/35",
  },
  balanced: {
    label: "Balanced",
    color: "#6B8E7B",
    bgClass: "bg-[#6B8E7B]/15",
    textClass: "text-[#8AB59D]",
    borderClass: "border-[#6B8E7B]/35",
  },
  recovery: {
    label: "Recharging",
    color: "#7AA2B8",
    bgClass: "bg-[#7AA2B8]/15",
    textClass: "text-[#90B8CE]",
    borderClass: "border-[#7AA2B8]/35",
  },
  stagnant: {
    label: "Low Drive",
    color: "#9A978F",
    bgClass: "bg-[#23242A]",
    textClass: "text-[#C5C2BA]",
    borderClass: "border-[#32343D]",
  },
  slump: {
    label: "Low Drive",
    color: "#9A978F",
    bgClass: "bg-[#23242A]",
    textClass: "text-[#C5C2BA]",
    borderClass: "border-[#32343D]",
  },
  drifting: {
    label: "Low Drive",
    color: "#9A978F",
    bgClass: "bg-[#23242A]",
    textClass: "text-[#C5C2BA]",
    borderClass: "border-[#32343D]",
  },
  burnout: {
    label: "Burnt Out",
    color: "#E07A5F",
    bgClass: "bg-[#E07A5F]/15",
    textClass: "text-[#EE947D]",
    borderClass: "border-[#E07A5F]/35",
  },
  insufficientdata: {
    label: "Starting Out",
    color: "#85827A",
    bgClass: "bg-[#23242A]/70",
    textClass: "text-[#85827A]",
    borderClass: "border-[#23242A]",
  },
};

export function getPhaseMeta(rawState?: string | null): PhaseDisplayMeta {
  const key = String(rawState || "").toLowerCase().replace(/[^a-z]/g, "");
  return (
    PHASE_META_MAP[key] || {
      label: rawState ? rawState.replace(/_/g, " ") : "Steady",
      color: "#85827A",
      bgClass: "bg-[#23242A]",
      textClass: "text-[#C5C2BA]",
      borderClass: "border-[#32343D]",
    }
  );
}

export function formatDirectionPlain(direction?: string | null): string {
  switch (direction) {
    case "up":
      return "Improving";
    case "down":
      return "Slowing down";
    case "chaotic":
      return "Up & down";
    case "flat":
    default:
      return "Steady";
  }
}

export function formatShortDateRange(
  fromDate?: string | null,
  toDate?: string | null,
  isCurrent?: boolean
): string {
  const fmt = (raw?: string | null) => {
    if (!raw) return null;
    try {
      const d = new Date(`${raw.slice(0, 10)}T12:00:00Z`);
      if (Number.isNaN(d.getTime())) return raw;
      return d.toLocaleDateString("en-US", {
        timeZone: "UTC",
        month: "short",
        day: "numeric",
      });
    } catch {
      return raw;
    }
  };
  const start = fmt(fromDate) || "Start";
  const end = isCurrent || !toDate ? "Now" : fmt(toDate) || "Now";
  return `${start} – ${end}`;
}

export function formatMonthSpan(
  fromDate?: string | null,
  toDate?: string | null,
  isCurrent?: boolean
): string {
  const fmt = (raw?: string | null) => {
    if (!raw) return null;
    try {
      const d = new Date(`${raw.slice(0, 10)}T12:00:00Z`);
      if (Number.isNaN(d.getTime())) return raw;
      return d.toLocaleDateString("en-US", {
        timeZone: "UTC",
        month: "short",
        year: "numeric",
      });
    } catch {
      return raw;
    }
  };
  const start = fmt(fromDate) || "—";
  const end = isCurrent || !toDate ? "Now" : fmt(toDate) || "Now";
  return `${start} – ${end}`;
}

function isInternalSystemText(text?: string | null): boolean {
  if (!text) return true;
  const trimmed = text.trim();
  if (!trimmed) return true;
  return (
    trimmed.startsWith("Canonical ") ||
    trimmed.startsWith("Replayed from DailyLog") ||
    trimmed.startsWith("Migrated legacy") ||
    trimmed.includes("StateHistoryModel") ||
    trimmed.includes("Outbox")
  );
}

export function getPlainPhaseSummary(phase: any): string {
  const rawReason = phase?.intelligence?.summary || phase?.reason;
  if (!isInternalSystemText(rawReason)) {
    return rawReason;
  }

  const days = phase?.durationDays || 1;
  const dayText = days === 1 ? "1 day" : `${days} days`;
  const stateKey = String(phase?.state || phase?.phase || "").toLowerCase();

  if (stateKey.includes("burnout")) {
    return `${dayText} where stress stayed high and energy ran low.`;
  }
  if (stateKey.includes("focused") || stateKey.includes("grind")) {
    return `${dayText} of strong focus and consistent follow-through.`;
  }
  if (stateKey.includes("momentum")) {
    return `${dayText} of steady energy and clear momentum.`;
  }
  if (stateKey.includes("recovery")) {
    return `${dayText} focused on slowing down and restoring energy.`;
  }
  if (stateKey.includes("stagnant") || stateKey.includes("slump") || stateKey.includes("drifting")) {
    return `${dayText} with lower energy and slower progress.`;
  }
  if (stateKey.includes("insufficient")) {
    return `${dayText} — check in a bit more to spot patterns.`;
  }
  return `${dayText} at a balanced, manageable pace.`;
}

export function formatActionHint(actions: string[] | undefined): string {
  if (!Array.isArray(actions) || actions.length === 0) return "";
  return actions
    .map((a) => {
      const cleaned = a.trim();
      if (!cleaned) return "";
      return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    })
    .filter(Boolean)
    .join(" + ");
}
