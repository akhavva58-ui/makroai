import { describe, expect, it } from 'vitest';
import type { BrandProduct, SupplementBrand } from '@/types/nutrition';
import {
  applyServingUnitPreset,
  buildProductEditDraft,
  formatDecimalForInput,
  parseDecimalInput,
  validateProductEditDraft,
} from '@/utils/productEditor';
import {
  clampSwipeOffset,
  determineSwipeAxis,
  resolveSwipeRelease,
  shouldTriggerAutoRemove,
  SWIPE_REVEAL_WIDTH_PX,
} from '@/utils/swipeGesture';

describe('swipeGesture helpers', () => {
  it('stays undecided inside slop threshold and locks vertical on vertical or diagonal-vertical drags', () => {
    expect(determineSwipeAxis(5, 6, 0)).toBe('undecided');
    expect(determineSwipeAxis(-8, 9, 0)).toBe('undecided');

    // Pure vertical drag
    expect(determineSwipeAxis(2, 24, 0)).toBe('vertical');
    // Diagonal favoring vertical (absDx <= absDy * 1.35)
    expect(determineSwipeAxis(-15, 14, 0)).toBe('vertical');
    expect(determineSwipeAxis(-18, 15, 0)).toBe('vertical');
  });

  it('ignores right swipe when row is closed and locks horizontal on clear left swipe', () => {
    expect(determineSwipeAxis(30, 4, 0)).toBe('vertical');
    expect(determineSwipeAxis(-24, 8, 0)).toBe('horizontal');
    // Right swipe IS allowed when the reveal pocket is already open
    expect(determineSwipeAxis(24, 8, -SWIPE_REVEAL_WIDTH_PX)).toBe('horizontal');
  });

  it('clamps horizontal offset to [-rowWidth, 0]', () => {
    expect(clampSwipeOffset(40, 320)).toBe(0);
    expect(clampSwipeOffset(-120, 320)).toBe(-120);
    expect(clampSwipeOffset(-500, 320)).toBe(-320);
    expect(clampSwipeOffset(-50, 0)).toBe(0);
  });

  it('triggers reveal on short left swipe, auto-remove at ~50%, and close when swiped back right', () => {
    const rowWidth = 320;

    expect(shouldTriggerAutoRemove(-159, rowWidth)).toBe(false);
    expect(shouldTriggerAutoRemove(-160, rowWidth)).toBe(true);
    expect(shouldTriggerAutoRemove(-220, rowWidth)).toBe(true);

    // Below reveal threshold closes
    expect(resolveSwipeRelease({ offsetX: -30, startOffset: 0, rowWidth })).toBe('close');
    // Short swipe opens reveal pocket
    expect(resolveSwipeRelease({ offsetX: -40, startOffset: 0, rowWidth })).toBe('reveal');
    expect(resolveSwipeRelease({ offsetX: -120, startOffset: 0, rowWidth })).toBe('reveal');
    // Halfway swipe removes
    expect(resolveSwipeRelease({ offsetX: -160, startOffset: 0, rowWidth })).toBe('remove');
    // Swiping slightly right while open closes pocket
    expect(
      resolveSwipeRelease({
        offsetX: -50,
        startOffset: -SWIPE_REVEAL_WIDTH_PX,
        rowWidth,
      })
    ).toBe('close');
  });
});

describe('productEditor helpers', () => {
  const sampleBrand: SupplementBrand = {
    id: 'brand_po',
    name: 'Proteinocean',
    shortTag: 'PO',
    isPinned: true,
    products: [],
  };

  const sampleProduct: BrandProduct = {
    id: 'prod_whey',
    brandId: 'brand_po',
    name: 'Whey Protein',
    servingLabel: '1 ölçek (25g)',
    defaultAmount: 1.5,
    macros: { kcal: 97, protein: 18.8, carb: 1.8, fat: 1.5 },
    isFavorite: true,
  };

  it('parses dot and comma decimals, optional blanks, and rejects invalid/negative values', () => {
    expect(parseDecimalInput('18,8')).toEqual({ ok: true, value: 18.8 });
    expect(parseDecimalInput('18.8')).toEqual({ ok: true, value: 18.8 });
    expect(parseDecimalInput(' 1,5 ')).toEqual({ ok: true, value: 1.5 });
    expect(parseDecimalInput('0')).toEqual({ ok: true, value: 0 });
    expect(parseDecimalInput('', { allowEmpty: true, emptyValue: 0 })).toEqual({
      ok: true,
      value: 0,
    });

    expect(parseDecimalInput('', { allowEmpty: false }).ok).toBe(false);
    expect(parseDecimalInput('-5').ok).toBe(false);
    expect(parseDecimalInput('1,2,3').ok).toBe(false);
    expect(parseDecimalInput('abc').ok).toBe(false);
    expect(parseDecimalInput('12g').ok).toBe(false);

    expect(formatDecimalForInput(18.8)).toBe('18.8');
    expect(formatDecimalForInput(Number.NaN)).toBe('0');
  });

  it('applies serving unit presets cleanly for g, ml, ölçek, porsiyon, and kapsül', () => {
    expect(applyServingUnitPreset('', 'g')).toBe('30g');
    expect(applyServingUnitPreset('', 'ml')).toBe('250ml');
    expect(applyServingUnitPreset('', 'ölçek')).toBe('1 ölçek');
    expect(applyServingUnitPreset('', 'porsiyon')).toBe('1 porsiyon');
    expect(applyServingUnitPreset('', 'kapsül')).toBe('1 kapsül');

    expect(applyServingUnitPreset('30', 'g')).toBe('30g');
    expect(applyServingUnitPreset('250', 'ml')).toBe('250ml');
    expect(applyServingUnitPreset('1,5', 'ölçek')).toBe('1,5 ölçek');
    expect(applyServingUnitPreset('1 ölçek (25g)', 'ml')).toBe('1 ölçek (25ml)');
    expect(applyServingUnitPreset('1 ölçek (25g)', 'porsiyon')).toBe('1 porsiyon (25g)');
    expect(applyServingUnitPreset('40g', 'ml')).toBe('40ml');
    expect(applyServingUnitPreset('2 kapsül', 'ölçek')).toBe('2 ölçek');
  });

  it('builds draft and validates full product edit payload with comma decimals', () => {
    const draft = buildProductEditDraft(sampleBrand, sampleProduct);
    expect(draft).toEqual({
      productName: 'Whey Protein',
      brandName: 'Proteinocean',
      servingLabel: '1 ölçek (25g)',
      defaultAmount: '1.5',
      kcal: '97',
      protein: '18.8',
      carb: '1.8',
      fat: '1.5',
    });

    const valid = validateProductEditDraft({
      productName: '  Whey Isolate  ',
      brandName: '  HIQ  ',
      servingLabel: '  1 ölçek (30g)  ',
      defaultAmount: '1,25',
      kcal: '112,6',
      protein: '26,45',
      carb: '',
      fat: '0.8',
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.data).toEqual({
        productName: 'Whey Isolate',
        brandName: 'HIQ',
        servingLabel: '1 ölçek (30g)',
        defaultAmount: 1.25,
        macros: {
          kcal: 113,
          protein: 26.5,
          carb: 0,
          fat: 0.8,
        },
      });
    }

    expect(
      validateProductEditDraft({ ...draft, productName: '   ' }).ok
    ).toBe(false);
    expect(
      validateProductEditDraft({ ...draft, brandName: '' }).ok
    ).toBe(false);
    expect(
      validateProductEditDraft({ ...draft, servingLabel: '' }).ok
    ).toBe(false);
    expect(
      validateProductEditDraft({ ...draft, defaultAmount: '0' }).ok
    ).toBe(false);
    expect(
      validateProductEditDraft({ ...draft, protein: 'yirmi' }).ok
    ).toBe(false);
  });
});
