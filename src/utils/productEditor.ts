import type { BrandProduct, MacroValues, SupplementBrand } from '@/types/nutrition';
import { roundMacro, sanitizeMacros } from '@/utils/macros';

export type ServingUnitPreset = 'g' | 'ml' | 'ölçek' | 'porsiyon' | 'kapsül';

export const SERVING_UNIT_PRESETS: readonly ServingUnitPreset[] = [
  'g',
  'ml',
  'ölçek',
  'porsiyon',
  'kapsül',
] as const;

export interface ProductEditDraft {
  productName: string;
  brandName: string;
  servingLabel: string;
  defaultAmount: string;
  kcal: string;
  protein: string;
  carb: string;
  fat: string;
}

export interface ValidatedProductEdit {
  productName: string;
  brandName: string;
  servingLabel: string;
  defaultAmount: number;
  macros: MacroValues;
}

const NON_NEGATIVE_DECIMAL_RE = /^\d+(?:[.,]\d+)?$/;

export function parseDecimalInput(
  raw: string,
  options?: { allowEmpty?: boolean; emptyValue?: number }
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (options?.allowEmpty) {
      return { ok: true, value: options.emptyValue ?? 0 };
    }
    return { ok: false, error: 'Bu alan boş bırakılamaz.' };
  }

  if (!NON_NEGATIVE_DECIMAL_RE.test(trimmed)) {
    return {
      ok: false,
      error: 'Geçerli, negatif olmayan bir sayı girin (virgül veya nokta kullanabilirsiniz).',
    };
  }

  const parsed = Number(trimmed.replace(',', '.'));
  if (!Number.isFinite(parsed) || parsed < 0) {
    return {
      ok: false,
      error: 'Geçerli, negatif olmayan bir sayı girin.',
    };
  }

  return { ok: true, value: parsed };
}

export function formatDecimalForInput(value: number): string {
  return Number.isFinite(value) ? String(value) : '0';
}

const DEFAULT_LABEL_BY_UNIT: Record<ServingUnitPreset, string> = {
  g: '30g',
  ml: '250ml',
  ölçek: '1 ölçek',
  porsiyon: '1 porsiyon',
  kapsül: '1 kapsül',
};

const TRAILING_UNIT_RE =
  /^(.*?)\s*(?:g|gr|gram|ml|ölçek|olcek|porsiyon|kapsül|kapsul|servis|adet|tablet)$/i;
const PAREN_MEASURE_RE = /\((\d+(?:[.,]\d+)?)\s*(?:g|gr|gram|ml)\)/i;
const LEADING_SERVING_UNIT_RE =
  /^(\d+(?:[.,]\d+)?)\s*(?:ölçek|olcek|porsiyon|kapsül|kapsul|servis|adet|tablet)\b/i;

function formatUnitSuffix(base: string, unit: ServingUnitPreset): string {
  const trimmedBase = base.trim();
  if (!trimmedBase) {
    return DEFAULT_LABEL_BY_UNIT[unit];
  }
  if (unit === 'g' || unit === 'ml') {
    if (/\d$/.test(trimmedBase)) {
      return `${trimmedBase}${unit}`;
    }
    return `${trimmedBase} ${unit}`;
  }
  return `${trimmedBase} ${unit}`;
}

export function applyServingUnitPreset(
  currentLabel: string,
  unit: ServingUnitPreset
): string {
  const trimmed = currentLabel.trim();
  if (!trimmed) {
    return DEFAULT_LABEL_BY_UNIT[unit];
  }

  if (NON_NEGATIVE_DECIMAL_RE.test(trimmed)) {
    return formatUnitSuffix(trimmed, unit);
  }

  if (PAREN_MEASURE_RE.test(trimmed)) {
    if (unit === 'g' || unit === 'ml') {
      return trimmed.replace(PAREN_MEASURE_RE, `($1${unit})`);
    }
    if (LEADING_SERVING_UNIT_RE.test(trimmed)) {
      return trimmed.replace(LEADING_SERVING_UNIT_RE, `$1 ${unit}`);
    }
    return `${trimmed} ${unit}`;
  }

  const trailingMatch = trimmed.match(TRAILING_UNIT_RE);
  if (trailingMatch && trailingMatch[1] !== undefined) {
    const base = trailingMatch[1].trim();
    if (base) {
      return formatUnitSuffix(base, unit);
    }
  }

  return `${trimmed} ${unit}`;
}

export function buildProductEditDraft(
  brand: SupplementBrand,
  product: BrandProduct
): ProductEditDraft {
  return {
    productName: product.name,
    brandName: brand.name,
    servingLabel: product.servingLabel,
    defaultAmount: formatDecimalForInput(product.defaultAmount > 0 ? product.defaultAmount : 1),
    kcal: formatDecimalForInput(product.macros.kcal),
    protein: formatDecimalForInput(product.macros.protein),
    carb: formatDecimalForInput(product.macros.carb),
    fat: formatDecimalForInput(product.macros.fat),
  };
}

export function validateProductEditDraft(
  draft: ProductEditDraft
): { ok: true; data: ValidatedProductEdit } | { ok: false; error: string } {
  const productName = draft.productName.trim();
  if (!productName) {
    return { ok: false, error: 'Ürün adı boş bırakılamaz.' };
  }

  const brandName = draft.brandName.trim();
  if (!brandName) {
    return { ok: false, error: 'Marka adı boş bırakılamaz.' };
  }

  const servingLabel = draft.servingLabel.trim();
  if (!servingLabel) {
    return { ok: false, error: 'Varsayılan porsiyon/ölçek etiketi boş bırakılamaz.' };
  }

  const amountParsed = parseDecimalInput(draft.defaultAmount, { allowEmpty: false });
  if (!amountParsed.ok || amountParsed.value <= 0) {
    return {
      ok: false,
      error: 'Varsayılan servis adedi 0’dan büyük geçerli bir sayı olmalıdır.',
    };
  }

  const macroFields: Array<{ key: keyof MacroValues; label: string }> = [
    { key: 'kcal', label: 'Kalori' },
    { key: 'protein', label: 'Protein' },
    { key: 'carb', label: 'Karbonhidrat' },
    { key: 'fat', label: 'Yağ' },
  ];

  const parsedMacros: MacroValues = { kcal: 0, protein: 0, carb: 0, fat: 0 };
  for (const field of macroFields) {
    const res = parseDecimalInput(draft[field.key], {
      allowEmpty: true,
      emptyValue: 0,
    });
    if (!res.ok) {
      return {
        ok: false,
        error: `${field.label} için geçerli bir sayı girin (virgül veya nokta kullanabilirsiniz).`,
      };
    }
    parsedMacros[field.key] = res.value;
  }

  return {
    ok: true,
    data: {
      productName,
      brandName,
      servingLabel,
      defaultAmount: roundMacro(amountParsed.value, 2),
      macros: sanitizeMacros(parsedMacros),
    },
  };
}
