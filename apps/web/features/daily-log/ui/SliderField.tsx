export function SliderField({
  label,
  description,
  leftLabel,
  rightLabel,
  value,
  max = 5,
  onChange,
}: {
  label: string;
  description?: string;
  leftLabel: string;
  rightLabel: string;
  value: number;
  max?: number;
  onChange: (v: number) => void;
}) {
  const steps = Array.from({ length: max }, (_, idx) => idx + 1);

  return (
    <div className="space-y-3 mb-6">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold text-gray-400 capitalize">{label}</div>
          {description && <div className="text-[10px] text-gray-500">{description}</div>}
        </div>
        {value > 0 && (
          <div className="text-[11px] font-mono text-[#D98B2B]">
            {value}/{max}
          </div>
        )}
      </div>

      <div className="bg-[#1F2023] border border-[#2A2B2F] rounded-2xl p-4">
        <div className="flex justify-between items-center gap-1.5 mb-3">
          {steps.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => onChange(v)}
              className={`flex-1 h-9 rounded-lg flex items-center justify-center text-xs font-semibold transition-colors ${
                value >= v
                  ? "bg-[#D98B2B]/20 text-[#FFB86C] border border-[#D98B2B]/40"
                  : "bg-[#2A2B2F] text-gray-500 hover:bg-[#3A3C42]"
              }`}
            >
              {v}
            </button>
          ))}
        </div>

        <div className="flex justify-between items-center text-[10px] font-bold text-gray-600 uppercase tracking-widest">
          <span>{leftLabel}</span>
          <span>{rightLabel}</span>
        </div>
      </div>
    </div>
  );
}
