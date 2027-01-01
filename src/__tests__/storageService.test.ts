import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_GOALS,
  deleteMeal,
  LocalStorageNutritionService,
  STORAGE_KEYS,
  StorageQuotaError,
  updateBrandProduct,
  updateMeal,
} from '@/services/storageService';
import { calculateItemsTotal, sumMacros } from '@/utils/macros';
import {
  findExistingCatalogProduct,
  isStrictProductMatch,
} from '@/utils/supplementMatch';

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

  it('revises an existing meal via updateMeal without duplicating and refreshes daily totals', async () => {
    const mealA = await service.addEntry({
      date: '2027-01-01',
      timestamp: '2027-01-01T12:00:00.000Z',
      category: 'ogle',
      title: 'İlk Öğle',
      rawInput: '200g tavuk, 100g pilav',
      source: 'voice',
      items: [
        {
          id: 'i_tavuk',
          name: 'Tavuk Göğsü',
          amountText: '200g',
          quantity: 1,
          macros: { kcal: 330, protein: 62, carb: 0, fat: 7 },
        },
        {
          id: 'i_pilav',
          name: 'Basmati Pilav',
          amountText: '100g',
          quantity: 1,
          macros: { kcal: 130, protein: 2.7, carb: 28, fat: 0.3 },
        },
      ],
    });
    const mealB = await service.addEntry({
      date: '2027-01-01',
      timestamp: '2027-01-01T08:00:00.000Z',
      category: 'kahvalti',
      title: 'Kahvaltı',
      source: 'manual',
      items: [
        {
          id: 'i_egg',
          name: 'Yumurta',
          amountText: '2 adet',
          quantity: 1,
          macros: { kcal: 150, protein: 12, carb: 1, fat: 10 },
        },
      ],
    });

    const revisedItems = [
      {
        id: 'i_tavuk',
        name: 'Izgara Tavuk Göğsü',
        amountText: '250g',
        quantity: 1,
        macros: { kcal: 410, protein: 77, carb: 0, fat: 8.5 },
      },
      {
        id: 'i_ayran',
        name: 'Ayran',
        amountText: '1 bardak',
        quantity: 1,
        macros: { kcal: 70, protein: 3.5, carb: 5, fat: 3.5 },
      },
    ];

    const updated = await service.updateMeal(mealA.id, {
      title: 'Revize Akşam',
      category: 'aksam',
      items: revisedItems,
    });

    expect(updated).not.toBeNull();
    expect(updated?.id).toBe(mealA.id);
    expect(updated?.date).toBe('2027-01-01');
    expect(updated?.timestamp).toBe('2027-01-01T12:00:00.000Z');
    expect(updated?.source).toBe('voice');
    expect(updated?.rawInput).toBe('200g tavuk, 100g pilav');
    expect(updated?.title).toBe('Revize Akşam');
    expect(updated?.category).toBe('aksam');
    expect(updated?.items).toEqual(revisedItems);
    expect(updated?.totalMacros).toEqual(calculateItemsTotal(revisedItems));

    const entries = await service.getEntriesByDate('2027-01-01');
    expect(entries).toHaveLength(2);
    expect(entries.find((e) => e.id === mealB.id)).toEqual(mealB);

    const dailyTotal = sumMacros(entries.map((e) => e.totalMacros));
    expect(dailyTotal).toEqual({
      kcal: 630,
      protein: 92.5,
      carb: 6,
      fat: 22,
    });
  });

  it('returns null without inserting when updateMeal id does not exist', async () => {
    const result = await service.updateMeal('non_existent_id', {
      title: 'Hayalet Öğün',
      category: 'aksam',
    });
    expect(result).toBeNull();
    expect(await service.getEntries()).toHaveLength(0);
  });

  it('rejects updateMeal with empty or blank-only items and leaves stored meal unchanged', async () => {
    const existing = await service.addEntry({
      date: '2027-01-01',
      timestamp: '2027-01-01T12:00:00.000Z',
      category: 'ogle',
      title: 'Korunacak Öğün',
      source: 'manual',
      items: [
        {
          id: 'i1',
          name: 'Yulaf',
          amountText: '80g',
          quantity: 1,
          macros: { kcal: 300, protein: 10, carb: 54, fat: 5 },
        },
      ],
    });

    await expect(service.updateMeal(existing.id, { items: [] })).rejects.toThrow();
    await expect(
      service.updateMeal(existing.id, {
        items: [
          {
            id: 'i_blank',
            name: '   ',
            amountText: '100g',
            quantity: 1,
            macros: { kcal: 50, protein: 5, carb: 5, fat: 1 },
          },
        ],
      })
    ).rejects.toThrow();

    const stored = await service.getEntries();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toEqual(existing);
  });

  it('strips autoCatalogCandidate and sanitizes negative/NaN values in updateMeal', async () => {
    const existing = await service.addEntry({
      date: '2027-01-01',
      timestamp: '2027-01-01T12:00:00.000Z',
      category: 'ogle',
      title: 'Test Öğün',
      source: 'text',
      items: [
        {
          id: 'i1',
          name: 'Eski',
          amountText: '100g',
          quantity: 1,
          macros: { kcal: 100, protein: 10, carb: 10, fat: 2 },
        },
      ],
    });

    const updated = await service.updateMeal(existing.id, {
      items: [
        {
          id: 'i1',
          name: '  Yeni Ürün  ',
          amountText: '  ',
          quantity: -3,
          macros: { kcal: -50, protein: Number.NaN, carb: 12.34, fat: 4.56 },
          autoCatalogCandidate: {
            brandName: 'Brand',
            productName: 'Prod',
            servingLabel: '1 ölçek',
            macros: { kcal: 100, protein: 20, carb: 1, fat: 1 },
          },
        },
      ],
    });

    expect(updated?.items[0]?.name).toBe('Yeni Ürün');
    expect(updated?.items[0]?.amountText).toBe('1 porsiyon');
    expect(updated?.items[0]?.quantity).toBe(1);
    expect(updated?.items[0]?.macros).toEqual({
      kcal: 0,
      protein: 0,
      carb: 12.3,
      fat: 4.6,
    });
    expect(updated?.items[0]?.autoCatalogCandidate).toBeUndefined();
    expect(updated?.totalMacros).toEqual({
      kcal: 0,
      protein: 0,
      carb: 12.3,
      fat: 4.6,
    });
  });

  it('deletes existing meal via deleteMeal consistently with deleteEntry and ignores unknown ids', async () => {
    const meal = await service.addEntry({
      date: '2027-01-01',
      timestamp: '2027-01-01T14:00:00.000Z',
      category: 'ara_ogun',
      title: 'Ara Öğün',
      source: 'manual',
      items: [
        {
          id: 'i1',
          name: 'Muz',
          amountText: '1 adet',
          quantity: 1,
          macros: { kcal: 105, protein: 1.3, carb: 27, fat: 0.4 },
        },
      ],
    });

    await service.deleteMeal('missing_id');
    expect(await service.getEntries()).toHaveLength(1);

    await service.deleteMeal(meal.id);
    expect(await service.getEntries()).toHaveLength(0);
  });

  it('exports top-level updateMeal and deleteMeal helpers matching storageService', async () => {
    const meal = await service.addEntry({
      date: '2027-01-01',
      timestamp: '2027-01-01T18:00:00.000Z',
      category: 'aksam',
      title: 'Başlangıç',
      source: 'manual',
      items: [
        {
          id: 'i1',
          name: 'Somon',
          amountText: '150g',
          quantity: 1,
          macros: { kcal: 310, protein: 30, carb: 0, fat: 20 },
        },
      ],
    });

    const revised = await updateMeal(meal.id, { title: 'Fırın Somon' });
    expect(revised?.title).toBe('Fırın Somon');
    expect(await service.getEntries()).toHaveLength(1);

    await deleteMeal(meal.id);
    expect(await service.getEntries()).toHaveLength(0);
  });

  it('updates a catalog product in-place preserving id/isFavorite and keeping supplementMatch and addBrandProduct intact', async () => {
    const initial = await service.getBrands();
    const po = initial[0]!;
    const whey = po.products.find((p) => p.id === 'prod_po_whey')!;
    expect(whey.isFavorite).toBe(true);

    const updated = await updateBrandProduct({
      sourceBrandId: po.id,
      productId: whey.id,
      brandName: 'Proteinocean',
      productName: 'Whey Protein+',
      servingLabel: '1 ölçek (30g)',
      defaultAmount: 1.5,
      macros: { kcal: 120.4, protein: 23.64, carb: 2.15, fat: 1.75 },
    });

    expect(updated.brand.id).toBe(po.id);
    expect(updated.product.id).toBe(whey.id);
    expect(updated.product.isFavorite).toBe(true);
    expect(updated.product.name).toBe('Whey Protein+');
    expect(updated.product.servingLabel).toBe('1 ölçek (30g)');
    expect(updated.product.defaultAmount).toBe(1.5);
    expect(updated.product.macros).toEqual({
      kcal: 120,
      protein: 23.6,
      carb: 2.2,
      fat: 1.8,
    });

    const brands = await service.getBrands();
    expect(findExistingCatalogProduct(brands, 'Proteinocean', 'Whey Protein+')?.product.id).toBe(
      whey.id
    );
    expect(isStrictProductMatch('Protein Fusion 80', 'Whey Protein+', 'Proteinocean')).toBe(
      false
    );

    // addBrandProduct duplicate protection remains intact on the edited product
    const dup = await service.addBrandProduct({
      brandName: 'protein ocean',
      productName: 'whey protein+',
      servingLabel: '1 ölçek (30g)',
      macros: { kcal: 120, protein: 23.6, carb: 2.2, fat: 1.8 },
    });
    expect(dup.created).toBe(false);
    expect(dup.product.id).toBe(whey.id);
  });

  it('moves a product to another existing brand and to a brand-new pinned brand', async () => {
    const hiq = await service.addBrandProduct({
      brandName: 'HIQ',
      productName: 'Smash Pro',
      servingLabel: '1 ölçek (15g)',
      macros: { kcal: 40, protein: 0, carb: 10, fat: 0 },
    });

    // Move Omega-3 from Proteinocean to existing HIQ (case/spacing insensitive)
    const movedExisting = await service.updateBrandProduct({
      sourceBrandId: 'brand_proteinocean',
      productId: 'prod_po_omega3',
      brandName: '  hiq  ',
      productName: 'Omega-3 Ultra',
      servingLabel: '2 kapsül',
      defaultAmount: 1,
      macros: { kcal: 20, protein: 0, carb: 0, fat: 2 },
    });
    expect(movedExisting.brand.id).toBe(hiq.brand.id);
    expect(movedExisting.product.id).toBe('prod_po_omega3');
    expect(movedExisting.product.brandId).toBe(hiq.brand.id);

    let allBrands = await service.getBrands();
    expect(
      allBrands.find((b) => b.id === 'brand_proteinocean')?.products.some((p) => p.id === 'prod_po_omega3')
    ).toBe(false);
    expect(
      allBrands.find((b) => b.id === hiq.brand.id)?.products.some((p) => p.id === 'prod_po_omega3')
    ).toBe(true);

    // Move Pirinç Unu to a brand-new brand (created & pinned)
    const movedNew = await service.updateBrandProduct({
      sourceBrandId: 'brand_proteinocean',
      productId: 'prod_po_rice_flour',
      brandName: 'Bigjoy',
      productName: 'Pirinç Unu',
      servingLabel: '50g',
      defaultAmount: 1,
      macros: { kcal: 185, protein: 3.8, carb: 41, fat: 0.6 },
    });
    expect(movedNew.brand.name).toBe('Bigjoy');
    expect(movedNew.brand.isPinned).toBe(true);
    expect(movedNew.brand.shortTag).toBe('BI');
    expect(movedNew.product.id).toBe('prod_po_rice_flour');
    expect(movedNew.product.brandId).toBe(movedNew.brand.id);

    allBrands = await service.getBrands();
    expect(
      allBrands.find((b) => b.id === 'brand_proteinocean')?.products.some((p) => p.id === 'prod_po_rice_flour')
    ).toBe(false);
    expect(allBrands.find((b) => b.name === 'Bigjoy')?.products).toHaveLength(1);
  });

  it('rejects duplicate or synonym collisions in same or target brand without mutating storage', async () => {
    await service.addBrandProduct({
      brandName: 'Proteinocean',
      productName: 'Kolajen',
      servingLabel: '1 ölçek (10g)',
      macros: { kcal: 36, protein: 9, carb: 0, fat: 0 },
    });
    const bigjoy = await service.addBrandProduct({
      brandName: 'Bigjoy',
      productName: 'Collagen',
      servingLabel: '1 ölçek (10g)',
      macros: { kcal: 35, protein: 9, carb: 0, fat: 0 },
    });

    const beforeSnapshot = await service.getBrands();

    // Same-brand collision: renaming Creatine to "Whey" collides with "Whey Protein"
    await expect(
      service.updateBrandProduct({
        sourceBrandId: 'brand_proteinocean',
        productId: 'prod_po_creatine',
        brandName: 'Proteinocean',
        productName: 'Whey',
        servingLabel: '1 ölçek (5g)',
        macros: { kcal: 0, protein: 0, carb: 0, fat: 0 },
      })
    ).rejects.toThrow();

    // Cross-brand synonym collision: moving Creatine as "Kolajen" into Bigjoy ("Collagen")
    await expect(
      service.updateBrandProduct({
        sourceBrandId: 'brand_proteinocean',
        productId: 'prod_po_creatine',
        brandName: bigjoy.brand.name,
        productName: 'Kolajen',
        servingLabel: '1 ölçek (10g)',
        macros: { kcal: 36, protein: 9, carb: 0, fat: 0 },
      })
    ).rejects.toThrow();

    // Invalid defaultAmount or blank serving label
    await expect(
      service.updateBrandProduct({
        sourceBrandId: 'brand_proteinocean',
        productId: 'prod_po_creatine',
        brandName: 'Proteinocean',
        productName: 'Creatine Monohydrate',
        servingLabel: '1 ölçek (5g)',
        defaultAmount: 0,
        macros: { kcal: 0, protein: 0, carb: 0, fat: 0 },
      })
    ).rejects.toThrow();

    expect(await service.getBrands()).toEqual(beforeSnapshot);
  });
});
