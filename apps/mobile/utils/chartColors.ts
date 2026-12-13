/**
 * Converts #RGB, #RRGGBB, rgb(...), or rgba(...) into valid rgba(r, g, b, alpha)
 * without fragile string suffix concatenation like `${color}20`.
 */
export function withAlpha(color: string, alpha: number): string {
  const safeAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
  const trimmed = String(color || '').trim();

  if (trimmed.startsWith('#')) {
    let hex = trimmed.slice(1);
    if (hex.length === 3) {
      hex = hex
        .split('')
        .map((c) => c + c)
        .join('');
    }
    if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if ([r, g, b].every((n) => Number.isFinite(n))) {
        return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
      }
    }
  }

  const rgbMatch = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    return `rgba(${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}, ${safeAlpha})`;
  }

  return `rgba(217, 139, 43, ${safeAlpha})`;
}

/**
 * Keeps label array length identical to the plotted dataset points so chart-kit
 * renders ticks centered on their corresponding data points instead of shrinking
 * or shifting the x-axis.
 */
export function alignChartLabels(labels: string[], maxVisibleTicks = 5): string[] {
  if (labels.length <= maxVisibleTicks) return labels;
  const stride = Math.ceil(labels.length / maxVisibleTicks);
  return labels.map((label, idx) =>
    idx === 0 || idx === labels.length - 1 || idx % stride === 0 ? label : ''
  );
}
