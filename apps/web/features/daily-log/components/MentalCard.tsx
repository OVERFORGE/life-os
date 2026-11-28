import { useState } from "react";
import { Card } from "../ui/Card";
import { SliderField } from "../ui/SliderField";
import { DailyLogForm } from "../types";

export function MentalCard({ form, setForm }: { form: DailyLogForm; setForm: (f: DailyLogForm) => void }) {
  const [showOptional, setShowOptional] = useState(false);

  const updateMental = (patch: Record<string, any>) => {
    setForm({
      ...form,
      mental: {
        ...form.mental,
        scaleVersion: 5,
        ...patch,
      },
    });
  };

  return (
    <Card title="Mental State" subtitle="How did your mind feel today? (1–5 scale)">
      <SliderField
        label="Mood"
        leftLabel="Terrible"
        rightLabel="Amazing"
        value={form?.mental?.mood ?? 0}
        onChange={(v) => updateMental({ mood: v })}
      />
      <SliderField
        label="Energy"
        leftLabel="Exhausted"
        rightLabel="Powerful"
        value={form?.mental?.energy ?? 0}
        onChange={(v) => updateMental({ energy: v })}
      />
      <SliderField
        label="Stress / Strain"
        leftLabel="Calm"
        rightLabel="Overwhelmed"
        value={form?.mental?.stress ?? 0}
        onChange={(v) => updateMental({ stress: v })}
      />

      <button
        type="button"
        onClick={() => setShowOptional((prev) => !prev)}
        className="text-xs font-medium text-gray-400 hover:text-gray-200 transition-colors mb-4"
      >
        {showOptional ? "Hide optional Anxiety & Focus" : "+ Optional: Anxiety & Focus"}
      </button>

      {showOptional && (
        <div className="pt-2 border-t border-[#2A2B2F]/60">
          <SliderField
            label="Anxiety"
            leftLabel="Relaxed"
            rightLabel="Anxious"
            value={form?.mental?.anxiety ?? 0}
            onChange={(v) => updateMental({ anxiety: v })}
          />
          <SliderField
            label="Focus"
            leftLabel="Distracted"
            rightLabel="Laser Focused"
            value={form?.mental?.focus ?? 0}
            onChange={(v) => updateMental({ focus: v })}
          />
        </div>
      )}
    </Card>
  );
}
