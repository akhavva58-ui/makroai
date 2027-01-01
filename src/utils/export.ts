import { z } from 'zod';
import {
  ENTRY_SOURCE_LABELS,
  MEAL_CATEGORIES,
  MEAL_CATEGORY_LABELS,
  type MealEntry,
  type NutritionBackupV1,
} from '@/types/nutrition';
import { formatTurkishTime, isValidDateString } from '@/utils/date';

export const UTF8_BOM = '\uFEFF';
export const SUPPORTED_BACKUP_VERSION = 1 as const;

export type BackupParseErrorCode =
  | 'EMPTY_FILE'
  | 'INVALID_JSON'
  | 'INVALID_ROOT'
  | 'MISSING_VERSION'
  | 'UNSUPPORTED_VERSION'
  | 'SCHEMA_INVALID';

export interface BackupValidationMetadata {
  version: typeof SUPPORTED_BACKUP_VERSION;
  exportedAt: string;
  entryCount: number;
  favoriteCount: number;
  brandCount: number;
  productCount: number;
}

export type BackupParseResult =
  | {
      ok: true;
      data: NutritionBackupV1;
      summary: BackupValidationMetadata;
    }
  | {
      ok: false;
      code: BackupParseErrorCode;
      error: string;
      details?: string[];
    };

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
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-AA-GG formatında tarih bekleniyor.')
    .refine(isValidDateString, 'Geçersiz takvim tarihi.'),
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
  version: z.literal(SUPPORTED_BACKUP_VERSION),
  exportedAt: z
    .string()
    .min(1)
    .refine((value) => !Number.isNaN(Date.parse(value)), 'Geçersiz tarih damgası.'),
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

function formatIssuePath(pathSegments: ReadonlyArray<PropertyKey>): string {
  if (pathSegments.length === 0) return 'kök';
  let result = '';
  for (const segment of pathSegments) {
    if (typeof segment === 'number') {
      result += `[${segment}]`;
    } else {
      const part = String(segment);
      result += result ? `.${part}` : part;
    }
  }
  return result;
}

export function parseBackupJson(rawText: string): BackupParseResult {
  const cleaned = rawText.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    return {
      ok: false,
      code: 'EMPTY_FILE',
      error: 'Seçilen dosya boş. Lütfen geçerli bir JSON yedek dosyası seçin.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return {
      ok: false,
      code: 'INVALID_JSON',
      error: 'Dosya geçerli bir JSON formatında değil. Lütfen dışa aktarılan yedeği seçin.',
    };
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      code: 'INVALID_ROOT',
      error: 'Yedek dosyası geçerli bir JSON nesnesi olmalıdır.',
    };
  }

  const root = parsed as Record<string, unknown>;
  if (!('version' in root) || root.version === null || root.version === undefined) {
    return {
      ok: false,
      code: 'MISSING_VERSION',
      error:
        'Yedek dosyasında sürüm ("version") bilgisi eksik. Desteklenen sürüm: 1.',
    };
  }

  if (root.version !== SUPPORTED_BACKUP_VERSION) {
    return {
      ok: false,
      code: 'UNSUPPORTED_VERSION',
      error: `Desteklenmeyen yedek sürümü (${String(root.version)}). Bu uygulama yalnızca sürüm ${SUPPORTED_BACKUP_VERSION} JSON yedeklerini kabul eder.`,
    };
  }

  const result = backupV1Schema.safeParse(parsed);
  if (!result.success) {
    const details = result.error.issues.slice(0, 3).map((issue) => {
      const pathText = formatIssuePath(issue.path);
      return `${pathText}: ${issue.message}`;
    });
    const firstPath = result.error.issues[0]
      ? formatIssuePath(result.error.issues[0].path)
      : 'şema';
    return {
      ok: false,
      code: 'SCHEMA_INVALID',
      error: `Yedek dosya şeması doğrulanamadı (${firstPath}). Sürüm ${SUPPORTED_BACKUP_VERSION} JSON yedeği kullanın.`,
      details,
    };
  }

  const data = result.data;
  const productCount = data.brands.reduce((sum, b) => sum + b.products.length, 0);

  return {
    ok: true,
    data,
    summary: {
      version: data.version,
      exportedAt: data.exportedAt,
      entryCount: data.entries.length,
      favoriteCount: data.favorites.length,
      brandCount: data.brands.length,
      productCount,
    },
  };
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
