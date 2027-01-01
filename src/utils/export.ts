import { z } from 'zod';
import {
  ENTRY_SOURCE_LABELS,
  MEAL_CATEGORIES,
  MEAL_CATEGORY_LABELS,
  type MealEntry,
  type NutritionBackupV1,
} from '@/types/nutrition';
import { formatTurkishTime } from '@/utils/date';

export const UTF8_BOM = '\uFEFF';

const mealCategorySchema = z.enum(MEAL_CATEGORIES);
const entrySourceSchema = z.enum(['voice', 'text', 'favorite', 'supplement', 'manual']);

const macroValuesSchema = z.object({
  kcal: z.number().finite().min(0),
  protein: z.number().finite().min(0),
  carb: z.number().finite().min(0),
  fat: z.number().finite().min(0),
});

const foodItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  amountText: z.string(),
  quantity: z.number().finite().positive(),
  macros: macroValuesSchema,
  isEstimated: z.boolean().optional(),
  confidence: z.enum(['high', 'medium', 'low']).optional(),
  notes: z.string().optional(),
});

const mealEntrySchema = z.object({
  id: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timestamp: z.string().min(1),
  category: mealCategorySchema,
  title: z.string().optional(),
  rawInput: z.string().optional(),
  items: z.array(foodItemSchema),
  totalMacros: macroValuesSchema,
  source: entrySourceSchema,
});

const favoriteMealSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  emoji: z.string().optional(),
  defaultCategory: mealCategorySchema,
  items: z.array(foodItemSchema),
  totalMacros: macroValuesSchema,
  usageCount: z.number().finite().min(0),
  lastUsedAt: z.string().optional(),
});

const brandProductSchema = z.object({
  id: z.string().min(1),
  brandId: z.string().min(1),
  name: z.string().min(1),
  servingLabel: z.string().min(1),
  defaultAmount: z.number().finite().positive(),
  macros: macroValuesSchema,
  isFavorite: z.boolean().optional(),
});

const supplementBrandSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  shortTag: z.string().optional(),
  isPinned: z.boolean(),
  products: z.array(brandProductSchema),
});

const backupV1Schema = z.object({
  version: z.literal(1),
  exportedAt: z.string().min(1),
  goals: macroValuesSchema,
  entries: z.array(mealEntrySchema),
  favorites: z.array(favoriteMealSchema),
  brands: z.array(supplementBrandSchema),
});

function sanitizeCsvText(value: string): string {
  // Prevent CSV formula injection in Excel/Sheets
  if (/^[=+@-]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

function escapeCsvCell(raw: string | number): string {
  const str = typeof raw === 'number' ? String(raw) : sanitizeCsvText(raw);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function entriesToCsv(entries: readonly MealEntry[]): string {
  const headers = [
    'Tarih',
    'Saat',
    'Kategori',
    'Başlık',
    'Kaynak',
    'Kalemler',
    'Kalori (kcal)',
    'Protein (g)',
    'Karbonhidrat (g)',
    'Yağ (g)',
    'Ham Giriş',
  ];

  const sorted = [...entries].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.timestamp.localeCompare(a.timestamp);
  });

  const rows = sorted.map((entry) => {
    const itemsSummary = entry.items
      .map((item) => `${item.name}${item.amountText ? ` (${item.amountText})` : ''}`)
      .join(' | ');

    return [
      entry.date,
      formatTurkishTime(entry.timestamp),
      MEAL_CATEGORY_LABELS[entry.category] ?? entry.category,
      entry.title ?? '',
      ENTRY_SOURCE_LABELS[entry.source] ?? entry.source,
      itemsSummary,
      entry.totalMacros.kcal,
      entry.totalMacros.protein,
      entry.totalMacros.carb,
      entry.totalMacros.fat,
      entry.rawInput ?? '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return `${UTF8_BOM}${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
}

export function createBackupJson(backup: NutritionBackupV1): string {
  return JSON.stringify(backup, null, 2);
}

export function parseBackupJson(
  rawText: string
): { ok: true; data: NutritionBackupV1 } | { ok: false; error: string } {
  const cleaned = rawText.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    return { ok: false, error: 'Seçilen dosya boş. Lütfen geçerli bir JSON yedek dosyası seçin.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return {
      ok: false,
      error: 'Dosya geçerli bir JSON formatında değil. Lütfen dışa aktarılan yedeği seçin.',
    };
  }

  const result = backupV1Schema.safeParse(parsed);
  if (!result.success) {
    return {
      ok: false,
      error: 'Yedek dosya şeması uyumsuz veya bozuk. Sürüm 1 JSON yedeği kullanın.',
    };
  }

  return { ok: true, data: result.data };
}

export function triggerBrowserDownload(
  content: string,
  filename: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
