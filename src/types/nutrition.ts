export type MealCategory =
  | 'kahvalti'
  | 'ogle'
  | 'aksam'
  | 'ara_ogun'
  | 'antrenman_oncesi'
  | 'antrenman_sonrasi';

export type EntrySource = 'voice' | 'text' | 'favorite' | 'supplement' | 'manual';

export interface MacroValues {
  kcal: number;
  protein: number; // g
  carb: number; // g
  fat: number; // g
}

export interface SupplementCatalogCandidate {
  brandName: string;
  productName: string;
  servingLabel: string; // Örn: "1 ölçek (30g)"
  macros: MacroValues; // 1 servis başına değerler
}

export interface FoodItem {
  id: string;
  name: string;
  amountText: string; // Örn: "200g", "1 ölçek (25g)"
  quantity: number; // Çarpan (varsayılan 1)
  macros: MacroValues; // quantity uygulanmış net değer
  isEstimated?: boolean;
  confidence?: 'high' | 'medium' | 'low';
  notes?: string; // Örn: "Çiğ ağırlık varsayıldı"
  matchedProductId?: string;
  autoCatalogCandidate?: SupplementCatalogCandidate;
}

export interface MealEntry {
  id: string;
  date: string; // YYYY-MM-DD (yerel saat)
  timestamp: string; // ISO-8601
  category: MealCategory;
  title?: string;
  rawInput?: string;
  items: FoodItem[];
  totalMacros: MacroValues;
  source: EntrySource;
}

export type MealRecord = MealEntry;

export type MealUpdatePatch = Partial<
  Pick<
    MealEntry,
    'title' | 'category' | 'items' | 'rawInput' | 'date' | 'timestamp' | 'source'
  >
>;

export interface FavoriteMeal {
  id: string;
  name: string;
  emoji?: string;
  defaultCategory: MealCategory;
  items: FoodItem[];
  totalMacros: MacroValues;
  usageCount: number;
  lastUsedAt?: string;
}

export interface BrandProduct {
  id: string;
  brandId: string;
  name: string;
  servingLabel: string; // Örn: "1 ölçek (25g)", "5g"
  defaultAmount: number; // Varsayılan 1
  macros: MacroValues; // 1 servis başına değerler
  isFavorite?: boolean;
}

export interface SupplementBrand {
  id: string;
  name: string;
  shortTag?: string;
  isPinned: boolean;
  products: BrandProduct[];
}

export interface DailyGoals {
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
}

export interface NutritionBackupV1 {
  version: 1;
  exportedAt: string;
  goals: DailyGoals;
  entries: MealEntry[];
  favorites: FavoriteMeal[];
  brands: SupplementBrand[];
}

export interface ParseMealDraft {
  title: string;
  suggestedCategory: MealCategory;
  items: FoodItem[];
  total: MacroValues;
  rawInput?: string;
  source: EntrySource;
}

export type ImportMode = 'replace' | 'merge';

export const MEAL_CATEGORIES: readonly MealCategory[] = [
  'kahvalti',
  'ogle',
  'aksam',
  'ara_ogun',
  'antrenman_oncesi',
  'antrenman_sonrasi',
] as const;

export const MEAL_CATEGORY_LABELS: Record<MealCategory, string> = {
  kahvalti: 'Kahvaltı',
  ogle: 'Öğle',
  aksam: 'Akşam',
  ara_ogun: 'Ara Öğün',
  antrenman_oncesi: 'Pre-Workout',
  antrenman_sonrasi: 'Post-Workout',
};

export const ENTRY_SOURCE_LABELS: Record<EntrySource, string> = {
  voice: 'Sesli Giriş',
  text: 'Yazılı Giriş (AI)',
  favorite: 'Favori',
  supplement: 'Supplement',
  manual: 'Manuel',
};
