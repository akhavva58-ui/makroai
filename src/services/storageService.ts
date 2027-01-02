import type {
  BrandProduct,
  DailyGoals,
  FavoriteMeal,
  FoodItem,
  ImportMode,
  MacroValues,
  MealEntry,
  MealRecord,
  MealUpdatePatch,
  NutritionBackupV1,
  SupplementBrand,
} from '@/types/nutrition';

import type {
  BackupUndoSnapshot,
  BodyMeasurement,
  BodyProfile,
  DayModeMap,
  DayModePreference,
  GoalShiftConfig,
  HevyImportMeta,
  ManualMeasurementInput,
  ManualMeasurementPatch,
  UpsertSummary,
  WorkoutSession,
} from '@/types/phase2';
import {
  mergeBodyMeasurements,
  mergeWorkoutSessions,
} from '@/services/hevyImportService';
import { isValidDateString } from '@/utils/date';
import {
  DEFAULT_GOAL_SHIFT_CONFIG,
  sanitizeGoalShiftConfig,
} from '@/utils/goalShift';
import { calculateItemsTotal, createId, roundMacro, sanitizeMacros } from '@/utils/macros';
import {
  buildBrandShortTag,
  isStrictProductMatch,
  normalizeBrandKey,
  normalizeProductKey,
} from '@/utils/supplementMatch';

export type { BackupUndoSnapshot, MealRecord, MealUpdatePatch };

export const STORAGE_KEYS = {
  entries: 'nutri_v1_entries',
  favorites: 'nutri_v1_favorites',
  brands: 'nutri_v1_brands',
  goals: 'nutri_v1_goals',
  workouts: 'nutri_v2_workouts',
  measurements: 'nutri_v2_measurements',
  manualMeasurements: 'nutri_v2_manual_measurements',
  bodyProfile: 'nutri_v2_body_profile',
  dayModes: 'nutri_v2_day_modes',
  goalShiftConfig: 'nutri_v2_goal_shift',
  importMeta: 'nutri_v2_import_meta',
  offlineMealQueue: 'nutri_v2_offline_meal_queue',
  backupUndoSnapshot: 'nutri_v2_backup_undo',
} as const;

export const DEFAULT_BODY_PROFILE: BodyProfile = {
  heightCm: 170,
  sex: 'male',
};

export const DEFAULT_GOALS: DailyGoals = {
  kcal: 2400,
  protein: 160,
  carb: 260,
  fat: 70,
};

export const SEED_BRANDS: SupplementBrand[] = [
  {
    id: 'brand_proteinocean',
    name: 'Proteinocean',
    shortTag: 'PO',
    isPinned: true,
    products: [
      {
        id: 'prod_po_whey',
        brandId: 'brand_proteinocean',
        name: 'Whey Protein',
        servingLabel: '1 ölçek (25g)',
        defaultAmount: 1,
        macros: { kcal: 97, protein: 18.8, carb: 1.8, fat: 1.5 },
        isFavorite: true,
      },
      {
        id: 'prod_po_creatine',
        brandId: 'brand_proteinocean',
        name: 'Creatine Monohydrate',
        servingLabel: '1 ölçek (5g)',
        defaultAmount: 1,
        macros: { kcal: 0, protein: 0, carb: 0, fat: 0 },
        isFavorite: true,
      },
      {
        id: 'prod_po_rice_flour',
        brandId: 'brand_proteinocean',
        name: 'Pirinç Unu',
        servingLabel: '1 porsiyon (50g)',
        defaultAmount: 1,
        macros: { kcal: 183, protein: 3.5, carb: 40, fat: 0.7 },
      },
      {
        id: 'prod_po_omega3',
        brandId: 'brand_proteinocean',
        name: 'Omega-3',
        servingLabel: '1 kapsül',
        defaultAmount: 1,
        macros: { kcal: 10, protein: 0, carb: 0, fat: 1 },
      },
    ],
  },
];

export class StorageQuotaError extends Error {
  constructor(
    message = 'Cihaz depolama alanı dolu. Ayarlar bölümünden JSON yedeği indirip eski kayıtları temizleyin.'
  ) {
    super(message);
    this.name = 'StorageQuotaError';
  }
}

export interface UpdateBrandProductInput {
  sourceBrandId: string;
  productId: string;
  brandName: string;
  productName: string;
  servingLabel: string;
  defaultAmount?: number;
  macros: MacroValues;
}

export interface NutritionStorageAdapter {
  getGoals(): Promise<DailyGoals>;
  saveGoals(goals: DailyGoals): Promise<DailyGoals>;

  getEntries(): Promise<MealEntry[]>;
  getEntriesByDate(date: string): Promise<MealEntry[]>;
  addEntry(entry: Omit<MealEntry, 'id' | 'totalMacros'> & { id?: string }): Promise<MealEntry>;
  updateEntry(entry: MealEntry): Promise<MealEntry>;
  updateMeal(id: string, patch: MealUpdatePatch): Promise<MealEntry | null>;
  deleteEntry(id: string): Promise<void>;
  deleteMeal(id: string): Promise<void>;

  getFavorites(): Promise<FavoriteMeal[]>;
  saveFavorite(
    favorite: Omit<FavoriteMeal, 'id' | 'totalMacros' | 'usageCount'> & {
      id?: string;
      usageCount?: number;
    }
  ): Promise<FavoriteMeal>;
  deleteFavorite(id: string): Promise<void>;
  incrementFavoriteUsage(id: string): Promise<FavoriteMeal | null>;

  getBrands(): Promise<SupplementBrand[]>;
  saveBrands(brands: SupplementBrand[]): Promise<SupplementBrand[]>;
  upsertBrand(brand: {
    id?: string;
    name: string;
    shortTag?: string;
    isPinned?: boolean;
  }): Promise<SupplementBrand>;
  deleteBrand(brandId: string): Promise<void>;
  toggleBrandPinned(brandId: string, isPinned?: boolean): Promise<SupplementBrand | null>;
  upsertProduct(
    brandId: string,
    product: Omit<BrandProduct, 'id' | 'brandId'> & { id?: string }
  ): Promise<BrandProduct>;
  addBrandProduct(input: {
    brandName: string;
    productName: string;
    servingLabel: string;
    macros: MacroValues;
    defaultAmount?: number;
    pinBrand?: boolean;
  }): Promise<{ brand: SupplementBrand; product: BrandProduct; created: boolean }>;
  updateBrandProduct(
    input: UpdateBrandProductInput
  ): Promise<{ brand: SupplementBrand; product: BrandProduct }>;
  deleteProduct(brandId: string, productId: string): Promise<void>;
  resetSeedBrands(): Promise<SupplementBrand[]>;

  exportAllData(): Promise<NutritionBackupV1>;
  importAllData(backup: NutritionBackupV1, mode: ImportMode): Promise<void>;
  importAllDataWithUndo(
    backup: NutritionBackupV1,
    mode: ImportMode
  ): Promise<BackupUndoSnapshot>;
  getBackupUndoSnapshot(): Promise<BackupUndoSnapshot | null>;
  undoLastBackupImport(): Promise<{
    restored: boolean;
    snapshot: BackupUndoSnapshot | null;
  }>;
  clearBackupUndoSnapshot(): Promise<void>;

  getGoalShiftConfig(): Promise<GoalShiftConfig>;
  saveGoalShiftConfig(config: GoalShiftConfig): Promise<GoalShiftConfig>;
  getDayModes(): Promise<DayModeMap>;
  setDayMode(date: string, mode: DayModePreference): Promise<DayModeMap>;
  getWorkouts(): Promise<WorkoutSession[]>;
  upsertWorkouts(
    sessions: readonly WorkoutSession[],
    fileName?: string
  ): Promise<UpsertSummary<WorkoutSession>>;
  clearWorkouts(): Promise<void>;
  getMeasurements(): Promise<BodyMeasurement[]>;
  upsertMeasurements(
    records: readonly BodyMeasurement[],
    fileName?: string
  ): Promise<UpsertSummary<BodyMeasurement>>;
  clearMeasurements(): Promise<void>;
  getBodyProfile(): Promise<BodyProfile>;
  saveBodyProfile(profile: Partial<BodyProfile>): Promise<BodyProfile>;
  getManualMeasurements(): Promise<BodyMeasurement[]>;
  getAllMeasurements(): Promise<BodyMeasurement[]>;
  addManualMeasurement(input: ManualMeasurementInput): Promise<BodyMeasurement>;
  updateManualMeasurement(
    id: string,
    patch: ManualMeasurementPatch
  ): Promise<BodyMeasurement | null>;
  deleteManualMeasurement(id: string): Promise<boolean>;
  clearManualMeasurements(): Promise<void>;
  getImportMeta(): Promise<HevyImportMeta>;
}

function cloneSeedBrands(): SupplementBrand[] {
  return SEED_BRANDS.map((brand) => ({
    ...brand,
    products: brand.products.map((product) => ({
      ...product,
      macros: { ...product.macros },
    })),
  }));
}

function isQuotaError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    /quota/i.test(err.message)
  );
}

function mergeById<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of existing) {
    map.set(item.id, item);
  }
  for (const item of incoming) {
    map.set(item.id, item);
  }
  return Array.from(map.values());
}

function sanitizeMealItems(items: readonly FoodItem[]): FoodItem[] {
  return items.map((item) => {
    const sanitized: FoodItem = {
      ...item,
      id: item.id || createId('item'),
      name: item.name.trim(),
      amountText: item.amountText.trim() || '1 porsiyon',
      quantity: Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 1,
      macros: sanitizeMacros(item.macros),
    };
    delete sanitized.autoCatalogCandidate;
    return sanitized;
  });
}

/**
 * Phase 1 localStorage-backed adapter. Every method returns a Promise so
 * Supabase/Firebase or React Native storage can replace this class seamlessly.
 */
export class LocalStorageNutritionService implements NutritionStorageAdapter {
  private getStorage(): Storage | null {
    if (typeof window === 'undefined') return null;
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }

  private readJson<T>(key: string, fallback: T): T {
    const storage = this.getStorage();
    if (!storage) return fallback;
    try {
      const raw = storage.getItem(key);
      if (raw === null) return fallback;
      const parsed = JSON.parse(raw) as unknown;
      return (parsed as T) ?? fallback;
    } catch {
      return fallback;
    }
  }

  private readArray<T>(key: string): T[] {
    const value = this.readJson<unknown>(key, []);
    return Array.isArray(value) ? (value as T[]) : [];
  }

  private writeJson<T>(key: string, value: T): void {
    const storage = this.getStorage();
    if (!storage) return;
    try {
      storage.setItem(key, JSON.stringify(value));
    } catch (err) {
      if (isQuotaError(err)) {
        throw new StorageQuotaError();
      }
      throw new Error('Veriler kaydedilirken beklenmedik bir depolama hatası oluştu.');
    }
  }

  async getGoals(): Promise<DailyGoals> {
    const parsed = this.readJson<Partial<DailyGoals> | null>(STORAGE_KEYS.goals, null);
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_GOALS };
    }
    const sanitized = sanitizeMacros(parsed);
    return {
      kcal: sanitized.kcal > 0 ? sanitized.kcal : DEFAULT_GOALS.kcal,
      protein: sanitized.protein > 0 ? sanitized.protein : DEFAULT_GOALS.protein,
      carb: sanitized.carb >= 0 ? sanitized.carb : DEFAULT_GOALS.carb,
      fat: sanitized.fat >= 0 ? sanitized.fat : DEFAULT_GOALS.fat,
    };
  }

  async saveGoals(goals: DailyGoals): Promise<DailyGoals> {
    const normalized = sanitizeMacros(goals);
    const finalGoals: DailyGoals = {
      kcal: normalized.kcal > 0 ? normalized.kcal : DEFAULT_GOALS.kcal,
      protein: normalized.protein,
      carb: normalized.carb,
      fat: normalized.fat,
    };
    this.writeJson(STORAGE_KEYS.goals, finalGoals);
    return finalGoals;
  }

  async getEntries(): Promise<MealEntry[]> {
    const items = this.readArray<MealEntry>(STORAGE_KEYS.entries);
    return items
      .filter((entry) => entry && typeof entry.id === 'string' && Array.isArray(entry.items))
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  async getEntriesByDate(date: string): Promise<MealEntry[]> {
    const all = await this.getEntries();
    return all
      .filter((entry) => entry.date === date)
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  async addEntry(
    entry: Omit<MealEntry, 'id' | 'totalMacros'> & { id?: string }
  ): Promise<MealEntry> {
    const all = await this.getEntries();
    const sanitizedItems = entry.items.map((item) => ({
      ...item,
      id: item.id || createId('item'),
      quantity: Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 1,
      macros: sanitizeMacros(item.macros),
    }));
    const saved: MealEntry = {
      ...entry,
      id: entry.id || createId('meal'),
      items: sanitizedItems,
      totalMacros: calculateItemsTotal(sanitizedItems),
    };
    this.writeJson(STORAGE_KEYS.entries, [saved, ...all]);
    return saved;
  }

  async updateEntry(entry: MealEntry): Promise<MealEntry> {
    const updated = await this.updateMeal(entry.id, {
      date: entry.date,
      timestamp: entry.timestamp,
      category: entry.category,
      title: entry.title,
      rawInput: entry.rawInput,
      items: entry.items,
      source: entry.source,
    });
    if (!updated) {
      throw new Error('Güncellenecek öğün kaydı bulunamadı.');
    }
    return updated;
  }

  async updateMeal(id: string, patch: MealUpdatePatch): Promise<MealEntry | null> {
    const all = await this.getEntries();
    const existing = all.find((entry) => entry.id === id);
    if (!existing) {
      return null;
    }

    const nextItems =
      patch.items !== undefined
        ? sanitizeMealItems(patch.items).filter((item) => item.name.length > 0)
        : sanitizeMealItems(existing.items);

    if (nextItems.length === 0) {
      throw new Error('Öğünde en az bir besin kalemi bulunmalıdır.');
    }

    const nextTitle =
      patch.title !== undefined ? patch.title.trim() || undefined : existing.title;

    const updated: MealEntry = {
      ...existing,
      ...patch,
      id: existing.id,
      title: nextTitle,
      items: nextItems,
      totalMacros: calculateItemsTotal(nextItems),
    };

    const next = all.map((entry) => (entry.id === id ? updated : entry));
    this.writeJson(STORAGE_KEYS.entries, next);
    return updated;
  }

  async deleteEntry(id: string): Promise<void> {
    const all = await this.getEntries();
    this.writeJson(
      STORAGE_KEYS.entries,
      all.filter((entry) => entry.id !== id)
    );
  }

  async deleteMeal(id: string): Promise<void> {
    await this.deleteEntry(id);
  }

  async getFavorites(): Promise<FavoriteMeal[]> {
    const items = this.readArray<FavoriteMeal>(STORAGE_KEYS.favorites);
    return items
      .filter((fav) => fav && typeof fav.id === 'string' && Array.isArray(fav.items))
      .sort((a, b) => {
        if (b.usageCount !== a.usageCount) return b.usageCount - a.usageCount;
        return (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? '');
      });
  }

  async saveFavorite(
    favorite: Omit<FavoriteMeal, 'id' | 'totalMacros' | 'usageCount'> & {
      id?: string;
      usageCount?: number;
    }
  ): Promise<FavoriteMeal> {
    const all = await this.getFavorites();
    const sanitizedItems = favorite.items.map((item) => ({
      ...item,
      id: item.id || createId('item'),
      quantity: Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 1,
      macros: sanitizeMacros(item.macros),
    }));
    const id = favorite.id || createId('fav');
    const existing = all.find((item) => item.id === id);
    const saved: FavoriteMeal = {
      ...favorite,
      id,
      items: sanitizedItems,
      totalMacros: calculateItemsTotal(sanitizedItems),
      usageCount: favorite.usageCount ?? existing?.usageCount ?? 0,
      lastUsedAt: favorite.lastUsedAt ?? existing?.lastUsedAt,
    };
    const next = existing
      ? all.map((item) => (item.id === id ? saved : item))
      : [saved, ...all];
    this.writeJson(STORAGE_KEYS.favorites, next);
    return saved;
  }

  async deleteFavorite(id: string): Promise<void> {
    const all = await this.getFavorites();
    this.writeJson(
      STORAGE_KEYS.favorites,
      all.filter((fav) => fav.id !== id)
    );
  }

  async incrementFavoriteUsage(id: string): Promise<FavoriteMeal | null> {
    const all = await this.getFavorites();
    let updated: FavoriteMeal | null = null;
    const next = all.map((fav) => {
      if (fav.id !== id) return fav;
      updated = {
        ...fav,
        usageCount: fav.usageCount + 1,
        lastUsedAt: new Date().toISOString(),
      };
      return updated;
    });
    if (updated) {
      this.writeJson(STORAGE_KEYS.favorites, next);
    }
    return updated;
  }

  async getBrands(): Promise<SupplementBrand[]> {
    const storage = this.getStorage();
    if (!storage) {
      return cloneSeedBrands();
    }
    let raw: string | null = null;
    try {
      raw = storage.getItem(STORAGE_KEYS.brands);
    } catch {
      return cloneSeedBrands();
    }

    // Seed Proteinocean ONLY when key does not exist yet
    if (raw === null) {
      const seeded = cloneSeedBrands();
      try {
        this.writeJson(STORAGE_KEYS.brands, seeded);
      } catch {
        // Return seeded in-memory copy if write fails on read
      }
      return seeded;
    }

    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (b): b is SupplementBrand =>
          Boolean(b) &&
          typeof b === 'object' &&
          typeof (b as SupplementBrand).id === 'string' &&
          typeof (b as SupplementBrand).name === 'string' &&
          Array.isArray((b as SupplementBrand).products)
      );
    } catch {
      return [];
    }
  }

  async saveBrands(brands: SupplementBrand[]): Promise<SupplementBrand[]> {
    this.writeJson(STORAGE_KEYS.brands, brands);
    return brands;
  }

  async upsertBrand(brand: {
    id?: string;
    name: string;
    shortTag?: string;
    isPinned?: boolean;
  }): Promise<SupplementBrand> {
    const all = await this.getBrands();
    const trimmedName = brand.name.trim();
    const computedTag =
      brand.shortTag?.trim() ||
      trimmedName
        .split(/\s+/)
        .map((w) => w[0] ?? '')
        .join('')
        .slice(0, 2)
        .toUpperCase();

    if (brand.id) {
      const existing = all.find((item) => item.id === brand.id);
      if (existing) {
        const updated: SupplementBrand = {
          ...existing,
          name: trimmedName,
          shortTag: computedTag || undefined,
          isPinned: brand.isPinned ?? existing.isPinned,
        };
        this.writeJson(
          STORAGE_KEYS.brands,
          all.map((item) => (item.id === brand.id ? updated : item))
        );
        return updated;
      }
    }

    const created: SupplementBrand = {
      id: brand.id || createId('brand'),
      name: trimmedName,
      shortTag: computedTag || undefined,
      isPinned: brand.isPinned ?? true,
      products: [],
    };
    this.writeJson(STORAGE_KEYS.brands, [...all, created]);
    return created;
  }

  async deleteBrand(brandId: string): Promise<void> {
    const all = await this.getBrands();
    this.writeJson(
      STORAGE_KEYS.brands,
      all.filter((brand) => brand.id !== brandId)
    );
  }

  async toggleBrandPinned(
    brandId: string,
    isPinned?: boolean
  ): Promise<SupplementBrand | null> {
    const all = await this.getBrands();
    let updated: SupplementBrand | null = null;
    const next = all.map((brand) => {
      if (brand.id !== brandId) return brand;
      updated = {
        ...brand,
        isPinned: isPinned ?? !brand.isPinned,
      };
      return updated;
    });
    if (updated) {
      this.writeJson(STORAGE_KEYS.brands, next);
    }
    return updated;
  }

  async upsertProduct(
    brandId: string,
    product: Omit<BrandProduct, 'id' | 'brandId'> & { id?: string }
  ): Promise<BrandProduct> {
    const all = await this.getBrands();
    const saved: BrandProduct = {
      id: product.id || createId('prod'),
      brandId,
      name: product.name.trim(),
      servingLabel: product.servingLabel.trim() || '1 servis',
      defaultAmount:
        Number.isFinite(product.defaultAmount) && product.defaultAmount > 0
          ? product.defaultAmount
          : 1,
      macros: sanitizeMacros(product.macros),
      isFavorite: product.isFavorite,
    };

    const next = all.map((brand) => {
      if (brand.id !== brandId) return brand;
      const exists = brand.products.some((p) => p.id === saved.id);
      return {
        ...brand,
        products: exists
          ? brand.products.map((p) => (p.id === saved.id ? saved : p))
          : [...brand.products, saved],
      };
    });

    this.writeJson(STORAGE_KEYS.brands, next);
    return saved;
  }

  async addBrandProduct(input: {
    brandName: string;
    productName: string;
    servingLabel: string;
    macros: MacroValues;
    defaultAmount?: number;
    pinBrand?: boolean;
  }): Promise<{ brand: SupplementBrand; product: BrandProduct; created: boolean }> {
    const trimmedBrand = input.brandName.trim();
    const trimmedProduct = input.productName.trim();
    if (!trimmedBrand || !trimmedProduct) {
      throw new Error('Marka ve ürün adı boş olamaz.');
    }

    const all = await this.getBrands();
    const targetBrandKey = normalizeBrandKey(trimmedBrand);
    const existingBrand = all.find(
      (b) => normalizeBrandKey(b.name) === targetBrandKey
    );

    if (existingBrand) {
      const targetProdKey = normalizeProductKey(trimmedProduct, existingBrand.name);
      const existingProduct = existingBrand.products.find(
        (p) => normalizeProductKey(p.name, existingBrand.name) === targetProdKey
      );
      if (existingProduct) {
        return { brand: existingBrand, product: existingProduct, created: false };
      }

      const createdProduct: BrandProduct = {
        id: createId('prod'),
        brandId: existingBrand.id,
        name: trimmedProduct,
        servingLabel: input.servingLabel.trim() || '1 servis',
        defaultAmount:
          Number.isFinite(input.defaultAmount) && (input.defaultAmount ?? 0) > 0
            ? (input.defaultAmount as number)
            : 1,
        macros: sanitizeMacros(input.macros),
      };

      const updatedBrand: SupplementBrand = {
        ...existingBrand,
        products: [...existingBrand.products, createdProduct],
      };

      const nextBrands = all.map((b) =>
        b.id === existingBrand.id ? updatedBrand : b
      );
      this.writeJson(STORAGE_KEYS.brands, nextBrands);
      return { brand: updatedBrand, product: createdProduct, created: true };
    }

    const brandId = createId('brand');
    const createdProduct: BrandProduct = {
      id: createId('prod'),
      brandId,
      name: trimmedProduct,
      servingLabel: input.servingLabel.trim() || '1 servis',
      defaultAmount:
        Number.isFinite(input.defaultAmount) && (input.defaultAmount ?? 0) > 0
          ? (input.defaultAmount as number)
          : 1,
      macros: sanitizeMacros(input.macros),
    };

    const createdBrand: SupplementBrand = {
      id: brandId,
      name: trimmedBrand,
      shortTag: buildBrandShortTag(trimmedBrand) || undefined,
      isPinned: input.pinBrand ?? true,
      products: [createdProduct],
    };

    this.writeJson(STORAGE_KEYS.brands, [...all, createdBrand]);
    return { brand: createdBrand, product: createdProduct, created: true };
  }

  async deleteProduct(brandId: string, productId: string): Promise<void> {
    const all = await this.getBrands();
    const next = all.map((brand) => {
      if (brand.id !== brandId) return brand;
      return {
        ...brand,
        products: brand.products.filter((p) => p.id !== productId),
      };
    });
    this.writeJson(STORAGE_KEYS.brands, next);
  }

  async updateBrandProduct(
    input: UpdateBrandProductInput
  ): Promise<{ brand: SupplementBrand; product: BrandProduct }> {
    const trimmedBrand = input.brandName.trim();
    const trimmedProduct = input.productName.trim();
    const trimmedServing = input.servingLabel.trim();

    if (!trimmedBrand || !trimmedProduct || !trimmedServing) {
      throw new Error('Marka, ürün adı ve porsiyon/ölçek etiketi boş olamaz.');
    }

    if (
      input.defaultAmount !== undefined &&
      (!Number.isFinite(input.defaultAmount) || input.defaultAmount <= 0)
    ) {
      throw new Error('Varsayılan servis adedi 0’dan büyük geçerli bir sayı olmalıdır.');
    }

    const all = await this.getBrands();
    const sourceBrand = all.find((b) => b.id === input.sourceBrandId);
    if (!sourceBrand) {
      throw new Error('Güncellenecek ürünün markası bulunamadı.');
    }

    const existingProduct = sourceBrand.products.find((p) => p.id === input.productId);
    if (!existingProduct) {
      throw new Error('Güncellenecek ürün bulunamadı.');
    }

    const targetBrandKey = normalizeBrandKey(trimmedBrand);
    if (!targetBrandKey) {
      throw new Error('Geçerli bir marka adı girin.');
    }

    const hasProductConflict = (
      products: readonly BrandProduct[],
      brandNameForCompare: string,
      candidateName: string,
      ignoreProductId?: string
    ): BrandProduct | undefined => {
      const candidateKey = normalizeProductKey(candidateName, brandNameForCompare);
      return products.find((p) => {
        if (ignoreProductId && p.id === ignoreProductId) return false;
        const existingKey = normalizeProductKey(p.name, brandNameForCompare);
        return (
          (Boolean(candidateKey) && existingKey === candidateKey) ||
          isStrictProductMatch(candidateName, p.name, brandNameForCompare) ||
          isStrictProductMatch(p.name, candidateName, brandNameForCompare)
        );
      });
    };

    const nextDefaultAmount =
      input.defaultAmount !== undefined
        ? input.defaultAmount
        : Number.isFinite(existingProduct.defaultAmount) && existingProduct.defaultAmount > 0
          ? existingProduct.defaultAmount
          : 1;

    const sanitizedMacros = sanitizeMacros(input.macros);

    // Same brand: update product in-place
    if (normalizeBrandKey(sourceBrand.name) === targetBrandKey) {
      const nextProdKey = normalizeProductKey(trimmedProduct, sourceBrand.name);
      if (!nextProdKey) {
        throw new Error('Ürün adı marka adından farklı ve geçerli olmalıdır.');
      }

      const duplicate = hasProductConflict(
        sourceBrand.products,
        sourceBrand.name,
        trimmedProduct,
        existingProduct.id
      );
      if (duplicate) {
        throw new Error(
          `"${sourceBrand.name}" markasında "${duplicate.name}" zaten kayıtlı.`
        );
      }

      const updatedProduct: BrandProduct = {
        ...existingProduct,
        brandId: sourceBrand.id,
        name: trimmedProduct,
        servingLabel: trimmedServing,
        defaultAmount: nextDefaultAmount,
        macros: sanitizedMacros,
      };

      const updatedBrand: SupplementBrand = {
        ...sourceBrand,
        products: sourceBrand.products.map((p) =>
          p.id === existingProduct.id ? updatedProduct : p
        ),
      };

      const nextBrands = all.map((b) => (b.id === sourceBrand.id ? updatedBrand : b));
      this.writeJson(STORAGE_KEYS.brands, nextBrands);
      return { brand: updatedBrand, product: updatedProduct };
    }

    // Move to another existing brand
    const existingTargetBrand = all.find(
      (b) => normalizeBrandKey(b.name) === targetBrandKey
    );
    if (existingTargetBrand) {
      const nextProdKey = normalizeProductKey(trimmedProduct, existingTargetBrand.name);
      if (!nextProdKey) {
        throw new Error('Ürün adı marka adından farklı ve geçerli olmalıdır.');
      }

      const duplicate = hasProductConflict(
        existingTargetBrand.products,
        existingTargetBrand.name,
        trimmedProduct
      );
      if (duplicate) {
        throw new Error(
          `"${existingTargetBrand.name}" markasında "${duplicate.name}" zaten kayıtlı.`
        );
      }

      const updatedProduct: BrandProduct = {
        ...existingProduct,
        brandId: existingTargetBrand.id,
        name: trimmedProduct,
        servingLabel: trimmedServing,
        defaultAmount: nextDefaultAmount,
        macros: sanitizedMacros,
      };

      const updatedSourceBrand: SupplementBrand = {
        ...sourceBrand,
        products: sourceBrand.products.filter((p) => p.id !== existingProduct.id),
      };

      const updatedTargetBrand: SupplementBrand = {
        ...existingTargetBrand,
        products: [...existingTargetBrand.products, updatedProduct],
      };

      const nextBrands = all.map((b) => {
        if (b.id === sourceBrand.id) return updatedSourceBrand;
        if (b.id === existingTargetBrand.id) return updatedTargetBrand;
        return b;
      });
      this.writeJson(STORAGE_KEYS.brands, nextBrands);
      return { brand: updatedTargetBrand, product: updatedProduct };
    }

    // Move to a brand-new brand (created & pinned)
    const nextProdKey = normalizeProductKey(trimmedProduct, trimmedBrand);
    if (!nextProdKey) {
      throw new Error('Ürün adı marka adından farklı ve geçerli olmalıdır.');
    }

    const newBrandId = createId('brand');
    const updatedProduct: BrandProduct = {
      ...existingProduct,
      brandId: newBrandId,
      name: trimmedProduct,
      servingLabel: trimmedServing,
      defaultAmount: nextDefaultAmount,
      macros: sanitizedMacros,
    };

    const newBrand: SupplementBrand = {
      id: newBrandId,
      name: trimmedBrand,
      shortTag: buildBrandShortTag(trimmedBrand) || undefined,
      isPinned: true,
      products: [updatedProduct],
    };

    const nextBrands = all
      .map((b) =>
        b.id === sourceBrand.id
          ? { ...b, products: b.products.filter((p) => p.id !== existingProduct.id) }
          : b
      )
      .concat(newBrand);

    this.writeJson(STORAGE_KEYS.brands, nextBrands);
    return { brand: newBrand, product: updatedProduct };
  }

  async resetSeedBrands(): Promise<SupplementBrand[]> {
    const all = await this.getBrands();
    const seeded = cloneSeedBrands();
    const next = mergeById(all, seeded);
    this.writeJson(STORAGE_KEYS.brands, next);
    return next;
  }

  async exportAllData(): Promise<NutritionBackupV1> {
    const [goals, entries, favorites, brands] = await Promise.all([
      this.getGoals(),
      this.getEntries(),
      this.getFavorites(),
      this.getBrands(),
    ]);

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      goals,
      entries,
      favorites,
      brands,
    };
  }

  async importAllData(backup: NutritionBackupV1, mode: ImportMode): Promise<void> {
    if (mode === 'replace') {
      this.writeJson(STORAGE_KEYS.goals, sanitizeMacros(backup.goals));
      this.writeJson(STORAGE_KEYS.entries, backup.entries);
      this.writeJson(STORAGE_KEYS.favorites, backup.favorites);
      this.writeJson(STORAGE_KEYS.brands, backup.brands);
      return;
    }

    const [currentEntries, currentFavorites, currentBrands] = await Promise.all([
      this.getEntries(),
      this.getFavorites(),
      this.getBrands(),
    ]);

    this.writeJson(STORAGE_KEYS.goals, sanitizeMacros(backup.goals));
    this.writeJson(STORAGE_KEYS.entries, mergeById(currentEntries, backup.entries));
    this.writeJson(STORAGE_KEYS.favorites, mergeById(currentFavorites, backup.favorites));
    this.writeJson(STORAGE_KEYS.brands, mergeById(currentBrands, backup.brands));
  }

  async getBackupUndoSnapshot(): Promise<BackupUndoSnapshot | null> {
    const raw = this.readJson<unknown>(STORAGE_KEYS.backupUndoSnapshot, null);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    const candidate = raw as Partial<BackupUndoSnapshot>;
    const prev = candidate.previousData;
    if (
      typeof candidate.createdAt !== 'string' ||
      (candidate.importMode !== 'merge' && candidate.importMode !== 'replace') ||
      !prev ||
      typeof prev !== 'object' ||
      prev.version !== 1 ||
      !Array.isArray(prev.entries) ||
      !Array.isArray(prev.favorites) ||
      !Array.isArray(prev.brands) ||
      !prev.goals ||
      typeof prev.goals !== 'object'
    ) {
      return null;
    }
    return candidate as BackupUndoSnapshot;
  }

  async clearBackupUndoSnapshot(): Promise<void> {
    const storage = this.getStorage();
    if (!storage) return;
    try {
      storage.removeItem(STORAGE_KEYS.backupUndoSnapshot);
    } catch {
      // Ignore removal error in restricted storage environments
    }
  }

  async importAllDataWithUndo(
    backup: NutritionBackupV1,
    mode: ImportMode
  ): Promise<BackupUndoSnapshot> {
    const previousData = await this.exportAllData();
    const snapshot: BackupUndoSnapshot = {
      createdAt: new Date().toISOString(),
      importMode: mode,
      importedSummary: {
        entries: backup.entries.length,
        favorites: backup.favorites.length,
        brands: backup.brands.length,
      },
      previousData,
    };

    this.writeJson(STORAGE_KEYS.backupUndoSnapshot, snapshot);

    try {
      await this.importAllData(backup, mode);
    } catch (err) {
      // Best-effort rollback if writing new backup fails (e.g. quota exceeded)
      try {
        await this.importAllData(previousData, 'replace');
      } catch {
        // Leave original error to propagate
      }
      throw err;
    }

    return snapshot;
  }

  async undoLastBackupImport(): Promise<{
    restored: boolean;
    snapshot: BackupUndoSnapshot | null;
  }> {
    const snapshot = await this.getBackupUndoSnapshot();
    if (!snapshot) {
      return { restored: false, snapshot: null };
    }

    await this.importAllData(snapshot.previousData, 'replace');
    await this.clearBackupUndoSnapshot();
    return { restored: true, snapshot };
  }

  async getGoalShiftConfig(): Promise<GoalShiftConfig> {
    const parsed = this.readJson<Partial<GoalShiftConfig> | null>(
      STORAGE_KEYS.goalShiftConfig,
      null
    );
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_GOAL_SHIFT_CONFIG };
    }
    return sanitizeGoalShiftConfig(parsed);
  }

  async saveGoalShiftConfig(config: GoalShiftConfig): Promise<GoalShiftConfig> {
    const sanitized = sanitizeGoalShiftConfig(config);
    this.writeJson(STORAGE_KEYS.goalShiftConfig, sanitized);
    return sanitized;
  }

  async getDayModes(): Promise<DayModeMap> {
    const parsed = this.readJson<unknown>(STORAGE_KEYS.dayModes, null);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const clean: DayModeMap = {};
    for (const [date, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (isValidDateString(date) && (value === 'training' || value === 'rest')) {
        clean[date] = value;
      }
    }
    return clean;
  }

  async setDayMode(date: string, mode: DayModePreference): Promise<DayModeMap> {
    if (!isValidDateString(date)) {
      return this.getDayModes();
    }
    const current = await this.getDayModes();
    const next: DayModeMap = { ...current };
    if (mode === 'auto') {
      delete next[date];
    } else {
      next[date] = mode;
    }
    this.writeJson(STORAGE_KEYS.dayModes, next);
    return next;
  }

  async getWorkouts(): Promise<WorkoutSession[]> {
    const items = this.readArray<WorkoutSession>(STORAGE_KEYS.workouts);
    return items
      .filter(
        (w): w is WorkoutSession =>
          Boolean(w) &&
          typeof w.id === 'string' &&
          typeof w.date === 'string' &&
          isValidDateString(w.date) &&
          Array.isArray(w.sets)
      )
      .sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return (b.startTime ?? '').localeCompare(a.startTime ?? '');
      });
  }

  async upsertWorkouts(
    sessions: readonly WorkoutSession[],
    fileName?: string
  ): Promise<UpsertSummary<WorkoutSession>> {
    const existing = await this.getWorkouts();
    const summary = mergeWorkoutSessions(existing, sessions);
    this.writeJson(STORAGE_KEYS.workouts, summary.items);

    const meta = await this.getImportMeta();
    const totalSets = summary.items.reduce((sum, s) => sum + s.totalSets, 0);
    const nextMeta: HevyImportMeta = {
      ...meta,
      workouts: {
        lastImportedAt: new Date().toISOString(),
        lastFileName: fileName ?? meta.workouts.lastFileName,
        recordCount: summary.items.length,
        setCount: totalSets,
      },
    };
    this.writeJson(STORAGE_KEYS.importMeta, nextMeta);

    return summary;
  }

  async clearWorkouts(): Promise<void> {
    this.writeJson(STORAGE_KEYS.workouts, []);
    const meta = await this.getImportMeta();
    this.writeJson(STORAGE_KEYS.importMeta, {
      ...meta,
      workouts: { recordCount: 0, setCount: 0 },
    });
  }

  async getMeasurements(): Promise<BodyMeasurement[]> {
    const items = this.readArray<BodyMeasurement>(STORAGE_KEYS.measurements);
    return items
      .filter(
        (m): m is BodyMeasurement =>
          Boolean(m) &&
          typeof m.id === 'string' &&
          typeof m.date === 'string' &&
          isValidDateString(m.date)
      )
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  async upsertMeasurements(
    records: readonly BodyMeasurement[],
    fileName?: string
  ): Promise<UpsertSummary<BodyMeasurement>> {
    const existing = await this.getMeasurements();
    const summary = mergeBodyMeasurements(existing, records);
    this.writeJson(STORAGE_KEYS.measurements, summary.items);

    const meta = await this.getImportMeta();
    const nextMeta: HevyImportMeta = {
      ...meta,
      measurements: {
        lastImportedAt: new Date().toISOString(),
        lastFileName: fileName ?? meta.measurements.lastFileName,
        recordCount: summary.items.length,
      },
    };
    this.writeJson(STORAGE_KEYS.importMeta, nextMeta);

    return summary;
  }

  async clearMeasurements(): Promise<void> {
    this.writeJson(STORAGE_KEYS.measurements, []);
    const meta = await this.getImportMeta();
    this.writeJson(STORAGE_KEYS.importMeta, {
      ...meta,
      measurements: { recordCount: 0 },
    });
  }

  private sanitizePositiveMetric(
    raw: number | undefined,
    decimals: number,
    bounds?: { min?: number; max?: number }
  ): number | undefined {
    if (raw === undefined || !Number.isFinite(raw) || raw <= 0) return undefined;
    if (bounds?.min !== undefined && raw < bounds.min) return undefined;
    if (bounds?.max !== undefined && raw > bounds.max) return undefined;
    return roundMacro(raw, decimals);
  }

  private averageSides(left?: number, right?: number): number | undefined {
    const sides: number[] = [];
    if (left !== undefined && Number.isFinite(left) && left > 0) sides.push(left);
    if (right !== undefined && Number.isFinite(right) && right > 0) sides.push(right);
    if (sides.length === 0) return undefined;
    return roundMacro(sides.reduce((s, v) => s + v, 0) / sides.length, 1);
  }

  private sanitizeManualMeasurementFields(
    input: ManualMeasurementInput
  ): ManualMeasurementInput {
    if (!input.date || !isValidDateString(input.date)) {
      throw new Error('Geçerli bir tarih seçin (YYYY-AA-GG).');
    }

    const heightCm = this.sanitizePositiveMetric(input.heightCm, 1, { min: 100, max: 250 });
    const weightKg = this.sanitizePositiveMetric(input.weightKg, 2);
    const bodyFatPercent = this.sanitizePositiveMetric(input.bodyFatPercent, 2, {
      min: 0.1,
      max: 75,
    });
    const neckCm = this.sanitizePositiveMetric(input.neckCm, 1);
    const shoulderCm = this.sanitizePositiveMetric(input.shoulderCm, 1);
    const chestCm = this.sanitizePositiveMetric(input.chestCm, 1);
    const waistCm = this.sanitizePositiveMetric(input.waistCm, 1);
    const abdomenCm = this.sanitizePositiveMetric(input.abdomenCm, 1);
    const hipCm = this.sanitizePositiveMetric(input.hipCm, 1);
    const leftArmCm = this.sanitizePositiveMetric(input.leftArmCm, 1);
    const rightArmCm = this.sanitizePositiveMetric(input.rightArmCm, 1);
    const explicitArmCm = this.sanitizePositiveMetric(input.armCm, 1);
    const armCm =
      leftArmCm !== undefined || rightArmCm !== undefined
        ? this.averageSides(leftArmCm, rightArmCm)
        : explicitArmCm;
    const leftThighCm = this.sanitizePositiveMetric(input.leftThighCm, 1);
    const rightThighCm = this.sanitizePositiveMetric(input.rightThighCm, 1);
    const explicitThighCm = this.sanitizePositiveMetric(input.thighCm, 1);
    const thighCm =
      leftThighCm !== undefined || rightThighCm !== undefined
        ? this.averageSides(leftThighCm, rightThighCm)
        : explicitThighCm;
    const notes = typeof input.notes === 'string' && input.notes.trim() ? input.notes.trim() : undefined;

    const hasMetric = [
      weightKg,
      bodyFatPercent,
      neckCm,
      shoulderCm,
      chestCm,
      waistCm,
      abdomenCm,
      hipCm,
      armCm,
      leftArmCm,
      rightArmCm,
      thighCm,
      leftThighCm,
      rightThighCm,
    ].some((value) => value !== undefined);

    if (!hasMetric) {
      throw new Error('Kaydetmek için en az bir ölçüm değeri girin.');
    }

    return {
      date: input.date,
      ...(heightCm !== undefined ? { heightCm } : {}),
      ...(weightKg !== undefined ? { weightKg } : {}),
      ...(bodyFatPercent !== undefined ? { bodyFatPercent } : {}),
      ...(neckCm !== undefined ? { neckCm } : {}),
      ...(shoulderCm !== undefined ? { shoulderCm } : {}),
      ...(chestCm !== undefined ? { chestCm } : {}),
      ...(waistCm !== undefined ? { waistCm } : {}),
      ...(abdomenCm !== undefined ? { abdomenCm } : {}),
      ...(hipCm !== undefined ? { hipCm } : {}),
      ...(armCm !== undefined ? { armCm } : {}),
      ...(leftArmCm !== undefined ? { leftArmCm } : {}),
      ...(rightArmCm !== undefined ? { rightArmCm } : {}),
      ...(thighCm !== undefined ? { thighCm } : {}),
      ...(leftThighCm !== undefined ? { leftThighCm } : {}),
      ...(rightThighCm !== undefined ? { rightThighCm } : {}),
      ...(notes !== undefined ? { notes } : {}),
    };
  }

  async getBodyProfile(): Promise<BodyProfile> {
    const raw = this.readJson<Partial<BodyProfile> | null>(STORAGE_KEYS.bodyProfile, null);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ...DEFAULT_BODY_PROFILE };
    }
    const heightCm =
      typeof raw.heightCm === 'number' &&
      Number.isFinite(raw.heightCm) &&
      raw.heightCm >= 100 &&
      raw.heightCm <= 250
        ? roundMacro(raw.heightCm, 1)
        : DEFAULT_BODY_PROFILE.heightCm;
    const sex =
      raw.sex === 'female' || raw.sex === 'male' ? raw.sex : DEFAULT_BODY_PROFILE.sex;
    return { heightCm, sex };
  }

  async saveBodyProfile(profile: Partial<BodyProfile>): Promise<BodyProfile> {
    const current = await this.getBodyProfile();
    const nextHeight =
      profile.heightCm !== undefined &&
      Number.isFinite(profile.heightCm) &&
      profile.heightCm >= 100 &&
      profile.heightCm <= 250
        ? roundMacro(profile.heightCm, 1)
        : current.heightCm;
    const nextSex =
      profile.sex === 'female' || profile.sex === 'male' ? profile.sex : current.sex;
    const saved: BodyProfile = { heightCm: nextHeight, sex: nextSex };
    this.writeJson(STORAGE_KEYS.bodyProfile, saved);
    return saved;
  }

  async getManualMeasurements(): Promise<BodyMeasurement[]> {
    const items = this.readArray<BodyMeasurement>(STORAGE_KEYS.manualMeasurements);
    return items
      .filter(
        (m): m is BodyMeasurement =>
          Boolean(m) &&
          typeof m.id === 'string' &&
          typeof m.date === 'string' &&
          isValidDateString(m.date)
      )
      .map((m) => ({ ...m, source: 'manual' as const }))
      .sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        const tsA = a.updatedAt ?? a.createdAt ?? '';
        const tsB = b.updatedAt ?? b.createdAt ?? '';
        if (tsA !== tsB) return tsB.localeCompare(tsA);
        return b.id.localeCompare(a.id);
      });
  }

  async getAllMeasurements(): Promise<BodyMeasurement[]> {
    const [imported, manual] = await Promise.all([
      this.getMeasurements(),
      this.getManualMeasurements(),
    ]);
    const normalizedImported: BodyMeasurement[] = imported.map((m) => ({
      ...m,
      source: m.source ?? 'import',
    }));
    return [...manual, ...normalizedImported].sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      if (a.source !== b.source) {
        return a.source === 'manual' ? -1 : 1;
      }
      const tsA = a.updatedAt ?? a.createdAt ?? '';
      const tsB = b.updatedAt ?? b.createdAt ?? '';
      if (tsA !== tsB) return tsB.localeCompare(tsA);
      return b.id.localeCompare(a.id);
    });
  }

  async addManualMeasurement(input: ManualMeasurementInput): Promise<BodyMeasurement> {
    const sanitized = this.sanitizeManualMeasurementFields(input);
    const existing = await this.getManualMeasurements();
    const now = new Date().toISOString();
    const created: BodyMeasurement = {
      ...sanitized,
      id: createId('manual_meas'),
      source: 'manual',
      createdAt: now,
      updatedAt: now,
    };
    this.writeJson(STORAGE_KEYS.manualMeasurements, [created, ...existing]);
    return created;
  }

  async updateManualMeasurement(
    id: string,
    patch: ManualMeasurementPatch
  ): Promise<BodyMeasurement | null> {
    const existing = await this.getManualMeasurements();
    const target = existing.find((item) => item.id === id);
    if (!target) {
      return null;
    }

    const hasKey = <K extends keyof ManualMeasurementPatch>(key: K): boolean =>
      Object.prototype.hasOwnProperty.call(patch, key);

    const nextLeftArm = hasKey('leftArmCm') ? patch.leftArmCm : target.leftArmCm;
    const nextRightArm = hasKey('rightArmCm') ? patch.rightArmCm : target.rightArmCm;
    const nextArm = hasKey('armCm')
      ? patch.armCm
      : hasKey('leftArmCm') || hasKey('rightArmCm')
        ? this.averageSides(nextLeftArm, nextRightArm)
        : target.armCm;

    const nextLeftThigh = hasKey('leftThighCm') ? patch.leftThighCm : target.leftThighCm;
    const nextRightThigh = hasKey('rightThighCm') ? patch.rightThighCm : target.rightThighCm;
    const nextThigh = hasKey('thighCm')
      ? patch.thighCm
      : hasKey('leftThighCm') || hasKey('rightThighCm')
        ? this.averageSides(nextLeftThigh, nextRightThigh)
        : target.thighCm;

    const mergedInput: ManualMeasurementInput = {
      date: hasKey('date') && patch.date !== undefined ? patch.date : target.date,
      heightCm: hasKey('heightCm') ? patch.heightCm : target.heightCm,
      weightKg: hasKey('weightKg') ? patch.weightKg : target.weightKg,
      bodyFatPercent: hasKey('bodyFatPercent')
        ? patch.bodyFatPercent
        : target.bodyFatPercent,
      neckCm: hasKey('neckCm') ? patch.neckCm : target.neckCm,
      shoulderCm: hasKey('shoulderCm') ? patch.shoulderCm : target.shoulderCm,
      chestCm: hasKey('chestCm') ? patch.chestCm : target.chestCm,
      waistCm: hasKey('waistCm') ? patch.waistCm : target.waistCm,
      abdomenCm: hasKey('abdomenCm') ? patch.abdomenCm : target.abdomenCm,
      hipCm: hasKey('hipCm') ? patch.hipCm : target.hipCm,
      leftArmCm: nextLeftArm,
      rightArmCm: nextRightArm,
      armCm: nextArm,
      leftThighCm: nextLeftThigh,
      rightThighCm: nextRightThigh,
      thighCm: nextThigh,
      notes: hasKey('notes') ? patch.notes : target.notes,
    };

    const sanitized = this.sanitizeManualMeasurementFields(mergedInput);
    const updated: BodyMeasurement = {
      ...sanitized,
      id: target.id,
      source: 'manual',
      createdAt: target.createdAt,
      updatedAt: new Date().toISOString(),
    };

    const nextList = existing.map((item) => (item.id === id ? updated : item));
    this.writeJson(STORAGE_KEYS.manualMeasurements, nextList);
    return updated;
  }

  async deleteManualMeasurement(id: string): Promise<boolean> {
    const existing = await this.getManualMeasurements();
    const filtered = existing.filter((item) => item.id !== id);
    if (filtered.length === existing.length) {
      return false;
    }
    this.writeJson(STORAGE_KEYS.manualMeasurements, filtered);
    return true;
  }

  async clearManualMeasurements(): Promise<void> {
    this.writeJson(STORAGE_KEYS.manualMeasurements, []);
  }

  async getImportMeta(): Promise<HevyImportMeta> {
    const raw = this.readJson<Partial<HevyImportMeta> | null>(
      STORAGE_KEYS.importMeta,
      null
    );
    const workouts = await this.getWorkouts();
    const measurements = await this.getMeasurements();
    const computedSetCount = workouts.reduce((sum, s) => sum + s.totalSets, 0);

    return {
      workouts: {
        lastImportedAt: raw?.workouts?.lastImportedAt,
        lastFileName: raw?.workouts?.lastFileName,
        recordCount: workouts.length,
        setCount: computedSetCount,
      },
      measurements: {
        lastImportedAt: raw?.measurements?.lastImportedAt,
        lastFileName: raw?.measurements?.lastFileName,
        recordCount: measurements.length,
      },
    };
  }
}

export const storageService: NutritionStorageAdapter = new LocalStorageNutritionService();

export function updateMeal(
  id: string,
  patch: MealUpdatePatch
): Promise<MealEntry | null> {
  return storageService.updateMeal(id, patch);
}

export function deleteMeal(id: string): Promise<void> {
  return storageService.deleteMeal(id);
}

export function updateBrandProduct(
  input: UpdateBrandProductInput
): Promise<{ brand: SupplementBrand; product: BrandProduct }> {
  return storageService.updateBrandProduct(input);
}
