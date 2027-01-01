import type { FoodItem, MacroValues } from '@/types/nutrition';

export const EMPTY_MACROS: MacroValues = {
  kcal: 0,
  protein: 0,
  carb: 0,
  fat: 0,
};

export function createId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function roundMacro(value: number, decimals = 1): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(Math.max(0, value) * factor) / factor;
}

export function sanitizeMacros(macros: Partial<MacroValues> | null | undefined): MacroValues {
  return {
    kcal: Math.round(Math.max(0, Number.isFinite(Number(macros?.kcal)) ? Number(macros?.kcal) : 0)),
    protein: roundMacro(Number.isFinite(Number(macros?.protein)) ? Number(macros?.protein) : 0, 1),
    carb: roundMacro(Number.isFinite(Number(macros?.carb)) ? Number(macros?.carb) : 0, 1),
    fat: roundMacro(Number.isFinite(Number(macros?.fat)) ? Number(macros?.fat) : 0, 1),
  };
}

export function scaleMacros(base: MacroValues, multiplier: number): MacroValues {
  const safeFactor = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 0;
  return {
    kcal: Math.round(base.kcal * safeFactor),
    protein: roundMacro(base.protein * safeFactor, 1),
    carb: roundMacro(base.carb * safeFactor, 1),
    fat: roundMacro(base.fat * safeFactor, 1),
  };
}

export function sumMacros(list: readonly MacroValues[]): MacroValues {
  let kcal = 0;
  let protein = 0;
  let carb = 0;
  let fat = 0;

  for (const m of list) {
    kcal += Number.isFinite(m.kcal) ? m.kcal : 0;
    protein += Number.isFinite(m.protein) ? m.protein : 0;
    carb += Number.isFinite(m.carb) ? m.carb : 0;
    fat += Number.isFinite(m.fat) ? m.fat : 0;
  }

  return {
    kcal: Math.round(Math.max(0, kcal)),
    protein: roundMacro(protein, 1),
    carb: roundMacro(carb, 1),
    fat: roundMacro(fat, 1),
  };
}

/**
 * FoodItem.macros stores net macros for that line item (quantity already applied),
 * so summing items never double-multiplies.
 */
export function calculateItemsTotal(items: readonly FoodItem[]): MacroValues {
  return sumMacros(items.map((item) => item.macros));
}

export function computeProgress(current: number, target: number): {
  ratio: number;
  percent: number;
  isOver: boolean;
  delta: number;
} {
  const safeCurrent = Number.isFinite(current) ? Math.max(0, current) : 0;
  const safeTarget = Number.isFinite(target) && target > 0 ? target : 0;

  if (safeTarget === 0) {
    return {
      ratio: safeCurrent > 0 ? 1 : 0,
      percent: safeCurrent > 0 ? 100 : 0,
      isOver: safeCurrent > 0,
      delta: Math.round(safeCurrent * 10) / 10,
    };
  }

  const ratio = Math.min(safeCurrent / safeTarget, 1);
  const percent = Math.round((safeCurrent / safeTarget) * 100);
  const rawDelta = safeCurrent - safeTarget;
  return {
    ratio,
    percent,
    isOver: safeCurrent > safeTarget,
    delta: Math.round(rawDelta * 10) / 10,
  };
}

export function formatMacroNumber(value: number, decimals = 1): string {
  const safe = Number.isFinite(value) ? value : 0;
  const rounded = decimals === 0 ? Math.round(safe) : roundMacro(safe, decimals);
  return new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(rounded);
}

export function formatServingAmount(servingLabel: string, servings: number): string {
  const cleanLabel = servingLabel.trim() || '1 servis';
  if (Math.abs(servings - 1) < 1e-6) return cleanLabel;
  const formattedServings = formatMacroNumber(servings, 1);
  return `${formattedServings}× (${cleanLabel})`;
}
