import { describe, expect, it } from 'vitest';
import type { MealEntry } from '@/types/nutrition';
import {
  formatTurkishDateLabel,
  getDefaultMealCategoryForHour,
  getLocalDateString,
  isValidDateString,
  shiftLocalDate,
} from '@/utils/date';
import {
  createBackupJson,
  entriesToCsv,
  parseBackupJson,
  UTF8_BOM,
} from '@/utils/export';
import {
  calculateItemsTotal,
  computeProgress,
  formatServingAmount,
  scaleMacros,
  sumMacros,
} from '@/utils/macros';

describe('date utils', () => {
  it('formats local date strings and shifts across month/year boundaries', () => {
    expect(getLocalDateString(new Date(2027, 0, 1, 0, 15))).toBe('2027-01-01');
    expect(shiftLocalDate('2027-01-01', -1)).toBe('2026-12-31');
    expect(shiftLocalDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(isValidDateString('2027-02-29')).toBe(false);
    expect(isValidDateString('2027-01-01')).toBe(true);
  });

  it('produces Turkish relative date labels', () => {
    expect(formatTurkishDateLabel('2027-01-01', '2027-01-01')).toBe('Bugün (1 Oca)');
    expect(formatTurkishDateLabel('2026-12-31', '2027-01-01')).toBe('Dün (31 Ara)');
    expect(formatTurkishDateLabel('2027-01-02', '2027-01-01')).toBe('Yarın (2 Oca)');
    expect(formatTurkishDateLabel('2027-01-05', '2027-01-01')).toContain('5 Oca');
  });

  it('suggests sensible default meal category by hour', () => {
    expect(getDefaultMealCategoryForHour(8)).toBe('kahvalti');
    expect(getDefaultMealCategoryForHour(13)).toBe('ogle');
    expect(getDefaultMealCategoryForHour(19)).toBe('aksam');
    expect(getDefaultMealCategoryForHour(16)).toBe('ara_ogun');
  });
});

describe('macro utils', () => {
  it('scales and sums macros accurately without double-multiplying quantity', () => {
    const whey = { kcal: 97, protein: 18.8, carb: 1.8, fat: 1.5 };
    expect(scaleMacros(whey, 1.5)).toEqual({
      kcal: 146,
      protein: 28.2,
      carb: 2.7,
      fat: 2.3,
    });

    const total = calculateItemsTotal([
      {
        id: '1',
        name: 'Whey',
        amountText: '1,5× (1 ölçek)',
        quantity: 1.5,
        macros: { kcal: 146, protein: 28.2, carb: 2.7, fat: 2.3 },
      },
      {
        id: '2',
        name: 'Muz',
        amountText: '1 adet',
        quantity: 1,
        macros: { kcal: 105, protein: 1.3, carb: 27, fat: 0.4 },
      },
    ]);
    expect(total).toEqual({ kcal: 251, protein: 29.5, carb: 29.7, fat: 2.7 });
    expect(sumMacros([])).toEqual({ kcal: 0, protein: 0, carb: 0, fat: 0 });
  });

  it('computes progress and detects over-goal state', () => {
    expect(computeProgress(1200, 2400)).toEqual({
      ratio: 0.5,
      percent: 50,
      isOver: false,
      delta: -1200,
    });
    expect(computeProgress(2550, 2400)).toEqual({
      ratio: 1,
      percent: 106,
      isOver: true,
      delta: 150,
    });
    expect(formatServingAmount('1 ölçek (25g)', 1)).toBe('1 ölçek (25g)');
    expect(formatServingAmount('1 ölçek (25g)', 1.5)).toBe('1,5× (1 ölçek (25g))');
  });
});

describe('export utils', () => {
  const sampleEntry: MealEntry = {
    id: 'meal_1',
    date: '2027-01-01',
    timestamp: '2027-01-01T09:30:00.000Z',
    category: 'kahvalti',
    title: 'Sabah Öğünü, Özel',
    rawInput: '=SUM(A1:A2) testi',
    items: [
      {
        id: 'i1',
        name: 'Tavuk Göğsü',
        amountText: '200g',
        quantity: 1,
        macros: { kcal: 330, protein: 62, carb: 0, fat: 7 },
      },
    ],
    totalMacros: { kcal: 330, protein: 62, carb: 0, fat: 7 },
    source: 'voice',
  };

  it('generates UTF-8 BOM CSV preserving Turkish characters and neutralizing formula injection', () => {
    const csv = entriesToCsv([sampleEntry]);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv).toContain('Başlık');
    expect(csv).toContain('"Sabah Öğünü, Özel"');
    expect(csv).toContain('Tavuk Göğsü (200g)');
    expect(csv).toContain("'=SUM(A1:A2) testi");
  });

  it('round-trips valid backup JSON and rejects invalid/corrupt payloads', () => {
    const json = createBackupJson({
      version: 1,
      exportedAt: '2027-01-01T10:00:00.000Z',
      goals: { kcal: 2400, protein: 160, carb: 260, fat: 70 },
      entries: [sampleEntry],
      favorites: [],
      brands: [],
    });

    const okResult = parseBackupJson(json);
    expect(okResult.ok).toBe(true);
    if (okResult.ok) {
      expect(okResult.data.entries).toHaveLength(1);
    }

    expect(parseBackupJson('{bozuk').ok).toBe(false);
    expect(parseBackupJson(JSON.stringify({ version: 2 })).ok).toBe(false);
    expect(parseBackupJson('   ').ok).toBe(false);
  });
});
