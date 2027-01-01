import { describe, expect, it } from 'vitest';
import type { MealEntry, ParseMealDraft } from '@/types/nutrition';
import { sumMacros } from '@/utils/macros';
import {
  applyMealUpdateInList,
  buildCreateStateFromDraft,
  buildRevisionStateFromMeal,
  parseMacroInput,
  prepareConfirmationPayload,
  removeItemFromMealItems,
  restoreItemIntoMealItems,
} from '@/utils/mealEditor';

const sampleMeal: MealEntry = {
  id: 'meal_rev_1',
  date: '2027-01-01',
  timestamp: '2027-01-01T12:30:00.000Z',
  category: 'ogle',
  title: 'Tavuk ve Pilav',
  rawInput: '200g tavuk, 150g pilav',
  source: 'voice',
  items: [
    {
      id: 'item_1',
      name: 'Tavuk Göğsü',
      amountText: '200g',
      quantity: 1,
      macros: { kcal: 330, protein: 62, carb: 0, fat: 7 },
      autoCatalogCandidate: {
        brandName: 'TestBrand',
        productName: 'ShouldStrip',
        servingLabel: '1 servis',
        macros: { kcal: 100, protein: 20, carb: 2, fat: 1 },
      },
    },
    {
      id: 'item_2',
      name: 'Basmati Pilav',
      amountText: '150g',
      quantity: 1,
      macros: { kcal: 195, protein: 4, carb: 42, fat: 0.5 },
    },
  ],
  totalMacros: { kcal: 525, protein: 66, carb: 42, fat: 7.5 },
};

describe('mealEditor helpers', () => {
  it('buildRevisionStateFromMeal deep-clones items/macros, strips autoCatalogCandidate, and keeps title/category', () => {
    const state = buildRevisionStateFromMeal(sampleMeal);

    expect(state.title).toBe('Tavuk ve Pilav');
    expect(state.category).toBe('ogle');
    expect(state.catalogEnabledByItemId).toEqual({});
    expect(state.items).toHaveLength(2);
    expect(state.items[0]?.autoCatalogCandidate).toBeUndefined();

    // Mutate returned state and verify original meal is untouched
    state.items[0]!.name = 'Hindi Göğsü';
    state.items[0]!.macros.kcal = 999;
    expect(sampleMeal.items[0]?.name).toBe('Tavuk Göğsü');
    expect(sampleMeal.items[0]?.macros.kcal).toBe(330);

    // Falls back to empty string when title is undefined
    const untitledState = buildRevisionStateFromMeal({ ...sampleMeal, title: undefined });
    expect(untitledState.title).toBe('');
  });

  it('buildCreateStateFromDraft preserves autoCatalogCandidate and enables catalog save by default', () => {
    const draft: ParseMealDraft = {
      title: 'Protein Fusion 80',
      suggestedCategory: 'antrenman_sonrasi',
      source: 'text',
      rawInput: '1 ölçek Proteinocean Protein Fusion 80',
      total: { kcal: 118, protein: 24, carb: 2.1, fat: 1.4 },
      items: [
        {
          id: 'item_pf80',
          name: 'Proteinocean Protein Fusion 80',
          amountText: '1 ölçek (30g)',
          quantity: 1,
          macros: { kcal: 118, protein: 24, carb: 2.1, fat: 1.4 },
          isEstimated: true,
          autoCatalogCandidate: {
            brandName: 'Proteinocean',
            productName: 'Protein Fusion 80',
            servingLabel: '1 ölçek (30g)',
            macros: { kcal: 118, protein: 24, carb: 2.1, fat: 1.4 },
          },
        },
        {
          id: 'item_banana',
          name: 'Muz',
          amountText: '1 adet',
          quantity: 1,
          macros: { kcal: 105, protein: 1.3, carb: 27, fat: 0.4 },
        },
      ],
    };

    const state = buildCreateStateFromDraft(draft);
    expect(state.title).toBe('Protein Fusion 80');
    expect(state.category).toBe('antrenman_sonrasi');
    expect(state.items[0]?.autoCatalogCandidate).toEqual({
      brandName: 'Proteinocean',
      productName: 'Protein Fusion 80',
      servingLabel: '1 ölçek (30g)',
      macros: { kcal: 118, protein: 24, carb: 2.1, fat: 1.4 },
    });
    expect(state.catalogEnabledByItemId).toEqual({ item_pf80: true });

    // Mutate cloned candidate and ensure draft is unchanged
    state.items[0]!.autoCatalogCandidate!.macros.kcal = 500;
    expect(draft.items[0]?.autoCatalogCandidate?.macros.kcal).toBe(118);
  });

  it('parseMacroInput parses integers, dot/comma decimals, blanks, and invalid values safely', () => {
    expect(parseMacroInput('250')).toBe(250);
    expect(parseMacroInput('18.5')).toBe(18.5);
    expect(parseMacroInput('18,5')).toBe(18.5);
    expect(parseMacroInput(' 42,75 ')).toBe(42.75);
    expect(parseMacroInput('')).toBe(0);
    expect(parseMacroInput('   ')).toBe(0);
    expect(parseMacroInput('-12')).toBe(0);
    expect(parseMacroInput('abc')).toBe(0);
    expect(parseMacroInput('NaN')).toBe(0);
  });

  it('prepareConfirmationPayload handles edit mode without catalog saves and validates blank items', () => {
    const emptyResult = prepareConfirmationPayload({
      mode: 'edit',
      editingMealId: sampleMeal.id,
      title: 'Yeni Başlık',
      category: 'aksam',
      items: [
        {
          id: 'blank_1',
          name: '   ',
          amountText: '100g',
          quantity: 1,
          macros: { kcal: 10, protein: 1, carb: 1, fat: 0 },
        },
      ],
      rawInput: sampleMeal.rawInput,
      alsoSaveFavorite: false,
      catalogEnabledByItemId: { blank_1: true },
    });
    expect(emptyResult.ok).toBe(false);

    const okResult = prepareConfirmationPayload({
      mode: 'edit',
      editingMealId: sampleMeal.id,
      title: '  Akşam Revizesi  ',
      category: 'aksam',
      items: [
        {
          id: 'item_1',
          name: '  Izgara Tavuk  ',
          amountText: '  ',
          quantity: 1,
          macros: { kcal: 280, protein: 52, carb: 0, fat: 6 },
          autoCatalogCandidate: {
            brandName: 'Proteinocean',
            productName: 'Kolajen',
            servingLabel: '1 ölçek (10g)',
            macros: { kcal: 36, protein: 9, carb: 0, fat: 0 },
          },
        },
        {
          id: 'item_blank',
          name: '   ',
          amountText: '50g',
          quantity: 1,
          macros: { kcal: 100, protein: 0, carb: 20, fat: 0 },
        },
      ],
      rawInput: sampleMeal.rawInput,
      alsoSaveFavorite: true,
      catalogEnabledByItemId: { item_1: true },
    });

    expect(okResult.ok).toBe(true);
    if (okResult.ok) {
      expect(okResult.payload.editingMealId).toBe(sampleMeal.id);
      expect(okResult.payload.title).toBe('Akşam Revizesi');
      expect(okResult.payload.category).toBe('aksam');
      expect(okResult.payload.alsoSaveFavorite).toBe(true);
      expect(okResult.payload.catalogCandidatesToSave).toEqual([]);
      expect(okResult.payload.items).toHaveLength(1);
      expect(okResult.payload.items[0]?.name).toBe('Izgara Tavuk');
      expect(okResult.payload.items[0]?.amountText).toBe('1 porsiyon');
      expect(okResult.payload.items[0]?.autoCatalogCandidate).toBeUndefined();
    }
  });

  it('prepareConfirmationPayload handles create mode respecting catalog toggle flags', () => {
    const result = prepareConfirmationPayload({
      mode: 'create',
      title: '',
      category: 'antrenman_sonrasi',
      items: [
        {
          id: 'item_on',
          name: 'Proteinocean Kolajen',
          amountText: '1 ölçek (10g)',
          quantity: 1,
          macros: { kcal: 36, protein: 9, carb: 0, fat: 0 },
          autoCatalogCandidate: {
            brandName: 'Proteinocean',
            productName: 'Kolajen',
            servingLabel: '1 ölçek (10g)',
            macros: { kcal: 36, protein: 9, carb: 0, fat: 0 },
          },
        },
        {
          id: 'item_off',
          name: 'HIQ Isolate',
          amountText: '1 ölçek (30g)',
          quantity: 1,
          macros: { kcal: 112, protein: 26, carb: 1, fat: 0.4 },
          autoCatalogCandidate: {
            brandName: 'HIQ',
            productName: 'Isolate',
            servingLabel: '1 ölçek (30g)',
            macros: { kcal: 112, protein: 26, carb: 1, fat: 0.4 },
          },
        },
      ],
      rawInput: 'kolajen ve isolate',
      alsoSaveFavorite: false,
      catalogEnabledByItemId: { item_on: true, item_off: false },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.editingMealId).toBeUndefined();
      expect(result.payload.title).toBe('Proteinocean Kolajen');
      expect(result.payload.catalogCandidatesToSave).toEqual([
        {
          brandName: 'Proteinocean',
          productName: 'Kolajen',
          servingLabel: '1 ölçek (10g)',
          macros: { kcal: 36, protein: 9, carb: 0, fat: 0 },
        },
      ]);
      expect(result.payload.items[0]?.autoCatalogCandidate).toBeUndefined();
      expect(result.payload.items[1]?.autoCatalogCandidate).toBeUndefined();
    }
  });

  it('applyMealUpdateInList replaces only matching id in-place without duplicating and refreshes totals', () => {
    const older: MealEntry = {
      id: 'meal_other',
      date: '2027-01-01',
      timestamp: '2027-01-01T08:00:00.000Z',
      category: 'kahvalti',
      title: 'Kahvaltı',
      source: 'manual',
      items: [
        {
          id: 'i_o',
          name: 'Yumurta',
          amountText: '3 adet',
          quantity: 1,
          macros: { kcal: 225, protein: 18, carb: 1.5, fat: 15 },
        },
      ],
      totalMacros: { kcal: 225, protein: 18, carb: 1.5, fat: 15 },
    };

    const revised: MealEntry = {
      ...sampleMeal,
      title: 'Revize Tavuk',
      category: 'aksam',
      items: [
        {
          id: 'item_1',
          name: 'Tavuk Göğsü',
          amountText: '300g',
          quantity: 1,
          macros: { kcal: 495, protein: 93, carb: 0, fat: 10.5 },
        },
      ],
      totalMacros: { kcal: 495, protein: 93, carb: 0, fat: 10.5 },
    };

    const list = [sampleMeal, older];
    const next = applyMealUpdateInList(list, revised);
    expect(next).toHaveLength(2);
    expect(next[0]?.id).toBe('meal_rev_1');
    expect(next[0]?.title).toBe('Revize Tavuk');
    expect(next[1]).toBe(older);
    expect(sumMacros(next.map((m) => m.totalMacros))).toEqual({
      kcal: 720,
      protein: 111,
      carb: 1.5,
      fat: 25.5,
    });
    // Non-matching update does not append a duplicate
    const unchanged = applyMealUpdateInList(list, { ...revised, id: 'missing_id' });
    expect(unchanged).toHaveLength(2);
    expect(unchanged.map((m) => m.id)).toEqual(['meal_rev_1', 'meal_other']);
  });

  it('removeItemFromMealItems removes target item cleanly, handles missing id and last item', () => {
    expect(removeItemFromMealItems(sampleMeal.items, 'unknown')).toBeNull();

    const result = removeItemFromMealItems(sampleMeal.items, 'item_1');
    expect(result).not.toBeNull();
    expect(result?.removedIndex).toBe(0);
    expect(result?.removedItem.id).toBe('item_1');
    expect(result?.removedItem.autoCatalogCandidate).toBeUndefined();
    expect(result?.remainingItems.map((i) => i.id)).toEqual(['item_2']);

    // Removing last remaining item produces empty remainingItems
    const lastRemoval = removeItemFromMealItems(result!.remainingItems, 'item_2');
    expect(lastRemoval?.removedIndex).toBe(0);
    expect(lastRemoval?.remainingItems).toEqual([]);
  });

  it('restoreItemIntoMealItems restores at original index idempotently and handles out-of-order undos', () => {
    const firstRemoval = removeItemFromMealItems(sampleMeal.items, 'item_1')!;
    const secondRemoval = removeItemFromMealItems(firstRemoval.remainingItems, 'item_2')!;

    // Out-of-order undo: restore item_2 into empty list, then item_1 at index 0
    const afterRestore2 = restoreItemIntoMealItems(
      secondRemoval.remainingItems,
      secondRemoval.removedItem,
      secondRemoval.removedIndex
    );
    expect(afterRestore2.map((i) => i.id)).toEqual(['item_2']);

    const afterRestore1 = restoreItemIntoMealItems(
      afterRestore2,
      firstRemoval.removedItem,
      firstRemoval.removedIndex
    );
    expect(afterRestore1.map((i) => i.id)).toEqual(['item_1', 'item_2']);

    // Calling restore twice with the same item is idempotent
    const duplicateGuard = restoreItemIntoMealItems(
      afterRestore1,
      firstRemoval.removedItem,
      firstRemoval.removedIndex
    );
    expect(duplicateGuard.map((i) => i.id)).toEqual(['item_1', 'item_2']);

    // Mutating restored item does not mutate original snapshot
    afterRestore1[0]!.macros.kcal = 999;
    expect(firstRemoval.removedItem.macros.kcal).toBe(330);
  });
});
