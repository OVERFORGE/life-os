export interface MacroBreakdown {
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
}

export function getFoodId(food: any): string {
  if (!food) return '';
  if (typeof food === 'string') return food;
  return String(food.id || food._id || '');
}

export function parseSafeInt(raw: string | number | null | undefined, fallback = 0): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw) : fallback;
  }
  const parsed = parseInt(String(raw ?? '').trim(), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function sanitizeGramInput(raw: string): string {
  return raw.replace(/[^0-9]/g, '');
}

export function stepGrams(currentRaw: string, delta: number, minGrams = 10): string {
  const current = parseSafeInt(currentRaw, 0);
  const next = Math.max(minGrams, current + delta);
  return String(next);
}

export function scaledMacros(
  macros: Partial<MacroBreakdown> | null | undefined,
  baseWeight: number | null | undefined,
  amount: number
): MacroBreakdown {
  const safeBase = Number(baseWeight);
  const safeAmount = Number(amount);
  if (!macros || !Number.isFinite(safeBase) || safeBase <= 0 || !Number.isFinite(safeAmount) || safeAmount <= 0) {
    return { calories: 0, protein: 0, carbs: 0, fats: 0 };
  }
  const ratio = safeAmount / safeBase;
  return {
    calories: Math.round((macros.calories || 0) * ratio),
    protein: Math.round((macros.protein || 0) * ratio * 10) / 10,
    carbs: Math.round((macros.carbs || 0) * ratio * 10) / 10,
    fats: Math.round((macros.fats || 0) * ratio * 10) / 10,
  };
}

export function sumMealTotals(meals: Array<{ macros?: Partial<MacroBreakdown> }>): MacroBreakdown {
  return meals.reduce<MacroBreakdown>(
    (acc, ml) => ({
      calories: acc.calories + (Number(ml.macros?.calories) || 0),
      protein: Math.round((acc.protein + (Number(ml.macros?.protein) || 0)) * 10) / 10,
      carbs: Math.round((acc.carbs + (Number(ml.macros?.carbs) || 0)) * 10) / 10,
      fats: Math.round((acc.fats + (Number(ml.macros?.fats) || 0)) * 10) / 10,
    }),
    { calories: 0, protein: 0, carbs: 0, fats: 0 }
  );
}
