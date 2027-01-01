import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_GOALS,
  LocalStorageNutritionService,
  STORAGE_KEYS,
  StorageQuotaError,
} from '@/services/storageService';

class MockStorage implements Storage {
  private store = new Map<string, string>();
  public throwQuotaOnSet = false;

  get length(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) ?? null) : null;
  }

  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  setItem(key: string, value: string): void {
    if (this.throwQuotaOnSet) {
      const err = new Error('Storage quota exceeded');
      err.name = 'QuotaExceededError';
      throw err;
    }
    this.store.set(key, value);
  }
}

describe('LocalStorageNutritionService', () => {
  let mockStorage: MockStorage;
  let service: LocalStorageNutritionService;

  beforeEach(() => {
    mockStorage = new MockStorage();
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: mockStorage },
      configurable: true,
    });
    service = new LocalStorageNutritionService();
  });

  it('seeds Proteinocean brands once and does not resurrect after deletion', async () => {
    const initialBrands = await service.getBrands();
    expect(initialBrands).toHaveLength(1);
    expect(initialBrands[0]?.name).toBe('Proteinocean');
    expect(initialBrands[0]?.products.map((p) => p.name)).toEqual([
      'Whey Protein',
      'Creatine Monohydrate',
      'Pirinç Unu',
      'Omega-3',
    ]);

    await service.deleteBrand('brand_proteinocean');
    const afterDelete = await service.getBrands();
    expect(afterDelete).toEqual([]);

    const restored = await service.resetSeedBrands();
    expect(restored).toHaveLength(1);
  });

  it('uses namespaced nutri_v1_* keys for async CRUD operations', async () => {
    await service.saveGoals({ kcal: 2800, protein: 180, carb: 320, fat: 80 });
    expect(mockStorage.getItem(STORAGE_KEYS.goals)).not.toBeNull();
    expect(await service.getGoals()).toEqual({
      kcal: 2800,
      protein: 180,
      carb: 320,
      fat: 80,
    });

    const entry = await service.addEntry({
      date: '2027-01-01',
      timestamp: '2027-01-01T12:00:00.000Z',
      category: 'ogle',
      title: 'Tavuk Pilav',
      items: [
        {
          id: 'i1',
          name: 'Tavuk',
          amountText: '200g',
          quantity: 1,
          macros: { kcal: 330, protein: 62, carb: 0, fat: 7 },
        },
      ],
      source: 'text',
    });
    expect(mockStorage.getItem(STORAGE_KEYS.entries)).not.toBeNull();
    expect(entry.totalMacros.kcal).toBe(330);
    expect(await service.getEntriesByDate('2027-01-01')).toHaveLength(1);
    expect(await service.getEntriesByDate('2027-01-02')).toHaveLength(0);

    const fav = await service.saveFavorite({
      name: 'Post-Workout',
      defaultCategory: 'antrenman_sonrasi',
      items: entry.items,
    });
    expect(mockStorage.getItem(STORAGE_KEYS.favorites)).not.toBeNull();
    const incremented = await service.incrementFavoriteUsage(fav.id);
    expect(incremented?.usageCount).toBe(1);

    await service.deleteEntry(entry.id);
    expect(await service.getEntries()).toHaveLength(0);
  });

  it('recovers safely from corrupted JSON and throws StorageQuotaError on full quota', async () => {
    mockStorage.setItem(STORAGE_KEYS.goals, '{invalid');
    mockStorage.setItem(STORAGE_KEYS.entries, 'not-json');
    mockStorage.setItem(STORAGE_KEYS.favorites, '{}');

    expect(await service.getGoals()).toEqual(DEFAULT_GOALS);
    expect(await service.getEntries()).toEqual([]);
    expect(await service.getFavorites()).toEqual([]);

    mockStorage.throwQuotaOnSet = true;
    await expect(service.saveGoals(DEFAULT_GOALS)).rejects.toBeInstanceOf(
      StorageQuotaError
    );
  });

  it('supports merge and replace backup imports', async () => {
    await service.addEntry({
      id: 'existing_1',
      date: '2027-01-01',
      timestamp: '2027-01-01T08:00:00.000Z',
      category: 'kahvalti',
      title: 'Mevcut',
      items: [
        {
          id: 'x1',
          name: 'Yumurta',
          amountText: '2 adet',
          quantity: 1,
          macros: { kcal: 150, protein: 12, carb: 1, fat: 10 },
        },
      ],
      source: 'manual',
    });

    const backup = await service.exportAllData();
    const modifiedBackup = {
      ...backup,
      entries: [
        {
          ...backup.entries[0]!,
          id: 'imported_2',
          title: 'Yedekten',
        },
      ],
    };

    await service.importAllData(modifiedBackup, 'merge');
    expect((await service.getEntries()).map((e) => e.id).sort()).toEqual([
      'existing_1',
      'imported_2',
    ]);

    await service.importAllData(modifiedBackup, 'replace');
    expect((await service.getEntries()).map((e) => e.id)).toEqual(['imported_2']);
  });

  it('adds Proteinocean Kolajen once via addBrandProduct and prevents duplicates on repeat', async () => {
    const initialBrands = await service.getBrands();
    expect(initialBrands[0]?.products).toHaveLength(4);

    const first = await service.addBrandProduct({
      brandName: 'Proteinocean',
      productName: 'Kolajen',
      servingLabel: '1 ölçek (10g)',
      macros: { kcal: 36, protein: 9, carb: 0, fat: 0 },
    });
    expect(first.created).toBe(true);
    expect(first.brand.id).toBe('brand_proteinocean');
    expect(first.product.name).toBe('Kolajen');

    const afterFirst = await service.getBrands();
    expect(afterFirst[0]?.products).toHaveLength(5);

    // Repeat with slightly different casing/spacing and TR/EN synonym
    const repeatExact = await service.addBrandProduct({
      brandName: 'protein ocean',
      productName: 'kolajen',
      servingLabel: '1 ölçek (10g)',
      macros: { kcal: 36, protein: 9, carb: 0, fat: 0 },
    });
    expect(repeatExact.created).toBe(false);
    expect(repeatExact.product.id).toBe(first.product.id);

    const repeatSynonym = await service.addBrandProduct({
      brandName: 'PROTEINOCEAN',
      productName: 'Collagen',
      servingLabel: '1 ölçek (10g)',
      macros: { kcal: 36, protein: 9, carb: 0, fat: 0 },
    });
    expect(repeatSynonym.created).toBe(false);

    const finalBrands = await service.getBrands();
    expect(finalBrands[0]?.products).toHaveLength(5);
    expect(
      finalBrands[0]?.products.filter((p) => p.name.toLowerCase().includes('kolajen'))
    ).toHaveLength(1);
  });

  it('creates and pins a new brand when addBrandProduct receives an unknown brand', async () => {
    const added = await service.addBrandProduct({
      brandName: 'HIQ',
      productName: 'Protein Fusion 80',
      servingLabel: '1 ölçek (30g)',
      macros: { kcal: 118, protein: 24, carb: 2.1, fat: 1.4 },
    });
    expect(added.created).toBe(true);
    expect(added.brand.isPinned).toBe(true);
    expect(added.brand.shortTag).toBe('HI');

    const duplicate = await service.addBrandProduct({
      brandName: 'hiq',
      productName: 'Protein Fusion 80',
      servingLabel: '1 ölçek (30g)',
      macros: { kcal: 118, protein: 24, carb: 2.1, fat: 1.4 },
    });
    expect(duplicate.created).toBe(false);

    const allBrands = await service.getBrands();
    expect(allBrands).toHaveLength(2);
    expect(allBrands.find((b) => b.name === 'HIQ')?.products).toHaveLength(1);
  });
});
