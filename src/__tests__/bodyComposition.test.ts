import { readFileSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { AnalizPageClient } from '@/components/AnalizPageClient';
import { KompozisyonPageClient } from '@/components/KompozisyonPageClient';
import {
  DEFAULT_BODY_PROFILE,
  LocalStorageNutritionService,
  STORAGE_KEYS,
} from '@/services/storageService';
import type { BodyMeasurement } from '@/types/phase2';
import { buildHevyAndMeasurementAnalytics, buildSevenDayNutritionSummary } from '@/utils/analytics';
import {
  classifyFfmiBand,
  computeBodyComposition,
  computeUsNavyBodyFatPercent,
  draftToCompositionInput,
  FFMI_UPPER_REVIEW_NOTE,
  formatSignedNumber,
  measurementToCompositionDraft,
  roundSigned,
  validateCompositionDraftForSave,
} from '@/utils/bodyComposition';
import { DEFAULT_GOAL_SHIFT_CONFIG } from '@/utils/goalShift';

class MockStorage implements Storage {
  private store = new Map<string, string>();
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
    this.store.set(key, value);
  }
}

describe('bodyComposition formulas & recommendations', () => {
  it('computes signed rounding and Turkish formatting without clamping negatives', () => {
    expect(roundSigned(-2.345, 2)).toBe(-2.35);
    expect(roundSigned(-0.0001, 2)).toBe(0);
    expect(formatSignedNumber(1.65, 2)).toBe('+1,65');
    expect(formatSignedNumber(-1.65, 2)).toBe('−1,65');
    expect(formatSignedNumber(0, 2)).toBe('0');
  });

  it('computes male and female US Navy body fat percentages accurately', () => {
    const male180 = computeUsNavyBodyFatPercent({
      sex: 'male',
      heightCm: 180,
      neckCm: 38,
      waistCm: 85,
    });
    expect(male180.circumferenceUsed).toBe('waist');
    expect(male180.value).toBeCloseTo(16.11, 1);

    const male170 = computeUsNavyBodyFatPercent({
      sex: 'male',
      heightCm: 170,
      neckCm: 39.5,
      waistCm: 86,
    });
    expect(male170.value).toBeCloseTo(17.4, 1);

    const female165 = computeUsNavyBodyFatPercent({
      sex: 'female',
      heightCm: 165,
      neckCm: 33,
      waistCm: 70,
      hipCm: 96,
    });
    expect(female165.circumferenceUsed).toBe('waist');
    expect(female165.value).toBeCloseTo(24.86, 1);
  });

  it('guards invalid US Navy domains and respects male waist vs abdomen choice', () => {
    const invalidWaist = computeUsNavyBodyFatPercent({
      sex: 'male',
      heightCm: 170,
      neckCm: 40,
      waistCm: 39,
    });
    expect(invalidWaist.value).toBeNull();
    expect(invalidWaist.unavailableReason).toContain('boyun');

    const missingHip = computeUsNavyBodyFatPercent({
      sex: 'female',
      heightCm: 165,
      neckCm: 33,
      waistCm: 70,
    });
    expect(missingHip.value).toBeNull();
    expect(missingHip.unavailableReason).toContain('kalça');

    const missingHeight = computeUsNavyBodyFatPercent({
      sex: 'male',
      heightCm: 0,
      neckCm: 38,
      waistCm: 85,
    });
    expect(missingHeight.value).toBeNull();

    // Male defaults to waistCm, switches to abdomenCm on explicit toggle, and falls back when waistCm is missing
    const useWaist = computeUsNavyBodyFatPercent({
      sex: 'male',
      heightCm: 170,
      neckCm: 39.5,
      waistCm: 86,
      abdomenCm: 92,
    });
    const useAbdomen = computeUsNavyBodyFatPercent({
      sex: 'male',
      heightCm: 170,
      neckCm: 39.5,
      waistCm: 86,
      abdomenCm: 92,
      maleCircumferenceSource: 'abdomen',
    });
    const fallbackAbdomen = computeUsNavyBodyFatPercent({
      sex: 'male',
      heightCm: 170,
      neckCm: 39.5,
      abdomenCm: 92,
    });

    expect(useWaist.circumferenceUsed).toBe('waist');
    expect(useAbdomen.circumferenceUsed).toBe('abdomen');
    expect((useAbdomen.value ?? 0) > (useWaist.value ?? 0)).toBe(true);
    expect(fallbackAbdomen.circumferenceUsed).toBe('abdomen');
    expect(fallbackAbdomen.value).toBe(useAbdomen.value);
  });

  it('computes LBM, fat mass, raw FFMI, normalized FFMI (+6.1*(1.80-h)), and signed BF difference', () => {
    const res170 = computeBodyComposition({
      sex: 'male',
      heightCm: 170,
      weightKg: 87.65,
      bodyFatPercent: 17.89,
      neckCm: 39.5,
      waistCm: 86,
      shoulderCm: 128,
      bodyFatSourceMode: 'entered',
    });

    expect(res170.fatMassKg).toBe(15.68);
    expect(res170.lbmKg).toBe(71.97);
    expect(res170.rawFfmi).toBe(24.9);
    expect(res170.ffmiHeightAdjustment).toBe(0.61);
    expect(res170.normalizedFfmi).toBe(25.51);
    expect(res170.ffmiBand?.id).toBe('upper_review');
    expect(res170.ffmiBand?.note).toBe(FFMI_UPPER_REVIEW_NOTE);
    expect(res170.bodyFatDiffPercent).not.toBeNull();
    expect(res170.bodyFatDiffPercent).toBeLessThan(0); // 17.40 - 17.89 < 0 (signed preserved!)

    // Taller user (190 cm) gets negative height adjustment (-0.61)
    const res190 = computeBodyComposition({
      sex: 'male',
      heightCm: 190,
      weightKg: 90,
      bodyFatPercent: 15,
      bodyFatSourceMode: 'entered',
    });
    expect(res190.ffmiHeightAdjustment).toBe(-0.61);
    expect(res190.normalizedFfmi).toBeLessThan(res190.rawFfmi ?? 999);
  });

  it('computes Shoulder/Waist ratio strictly from waistCm (never abdomenCm) and classifies all FFMI bands', () => {
    const abdomenOnly = computeBodyComposition({
      sex: 'male',
      heightCm: 170,
      weightKg: 80,
      shoulderCm: 128,
      abdomenCm: 88,
    });
    expect(abdomenOnly.shoulderWaistRatio).toBeNull();
    expect(abdomenOnly.recommendations.some((r) => r.id === 'ratio_missing')).toBe(true);

    const withWaist = computeBodyComposition({
      sex: 'male',
      heightCm: 170,
      weightKg: 80,
      shoulderCm: 128,
      waistCm: 80,
      abdomenCm: 90,
    });
    expect(withWaist.shoulderWaistRatio).toBe(1.6);
    expect(withWaist.shoulderWaistDelta).toBe(0);
    expect(withWaist.targetWaistForRatioCm).toBe(80);
    expect(withWaist.targetShoulderForRatioCm).toBe(128);

    expect(classifyFfmiBand(17.9).id).toBe('below_average');
    expect(classifyFfmiBand(18.0).id).toBe('average');
    expect(classifyFfmiBand(19.99).id).toBe('average');
    expect(classifyFfmiBand(20.0).id).toBe('athletic');
    expect(classifyFfmiBand(21.99).id).toBe('athletic');
    expect(classifyFfmiBand(22.0).id).toBe('muscular');
    expect(classifyFfmiBand(24.99).id).toBe('muscular');
    expect(classifyFfmiBand(25.0).id).toBe('upper_review');
    expect(classifyFfmiBand(25.51).note).toBe(FFMI_UPPER_REVIEW_NOTE);
  });

  it('emits deterministic recommendations for missing data, divergence, BF zones, ratio gap, asymmetry, and abdomen/waist gap', () => {
    const missing = computeBodyComposition({ sex: 'male', heightCm: 170 });
    expect(missing.recommendations.some((r) => r.id === 'missing_inputs')).toBe(true);

    const rich = computeBodyComposition({
      sex: 'male',
      heightCm: 170,
      weightKg: 88,
      bodyFatPercent: 22.5,
      neckCm: 39,
      shoulderCm: 120,
      waistCm: 88,
      abdomenCm: 94,
      leftArmCm: 37,
      rightArmCm: 39,
      leftThighCm: 58,
      rightThighCm: 58.5,
      bodyFatSourceMode: 'entered',
    });
    const recIds = rich.recommendations.map((r) => r.id);
    expect(recIds).toContain('bf_divergence');
    expect(recIds).toContain('bf_range');
    expect(recIds).toContain('ratio_below_target');
    expect(recIds).toContain('bilateral_asymmetry');
    expect(recIds).toContain('abdomen_waist_gap');
  });

  it('converts and validates composition form drafts including Turkish decimal commas', () => {
    const draft = measurementToCompositionDraft(
      {
        id: 'meas_2027-01-02',
        date: '2027-01-02',
        weightKg: 87.65,
        armCm: 39,
      },
      { heightCm: 170, sex: 'male' },
      '2027-01-02'
    );
    expect(draft.heightCm).toBe('170');
    expect(draft.leftArmCm).toBe('39');
    expect(draft.rightArmCm).toBe('39');

    const commaDraft = {
      ...draft,
      weightKg: '86,45',
      bodyFatPercent: '17,2',
      waistCm: '85,5',
      abdomenCm: '90,2',
    };
    const compInput = draftToCompositionInput(commaDraft, 'male');
    expect(compInput.weightKg).toBe(86.45);
    expect(compInput.bodyFatPercent).toBe(17.2);

    const validated = validateCompositionDraftForSave(commaDraft);
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.data.weightKg).toBe(86.45);
      expect(validated.data.abdomenCm).toBe(90.2);
      expect(validated.data.waistCm).toBe(85.5);
    }

    const emptyMetricDraft = measurementToCompositionDraft(
      null,
      { heightCm: 170, sex: 'male' },
      '2027-01-02'
    );
    const rejected = validateCompositionDraftForSave(emptyMetricDraft);
    expect(rejected.ok).toBe(false);
  });
});

describe('manual measurement CRUD & raw imported record isolation', () => {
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

  it('defaults body profile to 170 cm male and persists validated updates', async () => {
    expect(await service.getBodyProfile()).toEqual(DEFAULT_BODY_PROFILE);
    const saved = await service.saveBodyProfile({ heightCm: 176.4, sex: 'female' });
    expect(saved).toEqual({ heightCm: 176.4, sex: 'female' });
    expect(await service.getBodyProfile()).toEqual({ heightCm: 176.4, sex: 'female' });

    // Out-of-bounds height preserves current valid value
    const clamped = await service.saveBodyProfile({ heightCm: 50 });
    expect(clamped.heightCm).toBe(176.4);
  });

  it('stores manual measurements separately without overwriting or deleting raw imported records on the same date', async () => {
    const imported: BodyMeasurement = {
      id: 'meas_2027-01-02',
      date: '2027-01-02',
      source: 'import',
      weightKg: 87.65,
      bodyFatPercent: 17.89,
      waistCm: 86,
      abdomenCm: 91.5,
      notes: 'Dosyadan',
    };
    await service.upsertMeasurements([imported], 'ölçümler.xlsx');

    const manual1 = await service.addManualMeasurement({
      date: '2027-01-02',
      heightCm: 170,
      weightKg: 86.9,
      waistCm: 85.2,
      abdomenCm: 90.0,
      shoulderCm: 125,
      leftArmCm: 38.5,
      rightArmCm: 39.5,
      hipCm: 99,
      notes: 'İlk manuel',
    });

    const manual2 = await service.addManualMeasurement({
      date: '2027-01-02',
      weightKg: 86.5,
      waistCm: 85.0,
      notes: 'İkinci manuel',
    });

    expect(manual1.id).toMatch(/^manual_meas_/);
    expect(manual2.id).toMatch(/^manual_meas_/);
    expect(manual1.id).not.toBe(manual2.id);
    expect(manual1.source).toBe('manual');
    expect(manual1.armCm).toBe(39);

    // Raw imported key is completely untouched
    const rawImportedAfterAdd = await service.getMeasurements();
    expect(rawImportedAfterAdd).toHaveLength(1);
    expect(rawImportedAfterAdd[0]).toMatchObject({
      id: 'meas_2027-01-02',
      weightKg: 87.65,
      waistCm: 86,
      notes: 'Dosyadan',
    });

    // Separate storage keys exist
    expect(mockStorage.getItem(STORAGE_KEYS.measurements)).not.toBeNull();
    expect(mockStorage.getItem(STORAGE_KEYS.manualMeasurements)).not.toBeNull();

    // getAllMeasurements puts manual before import on same date
    const combined = await service.getAllMeasurements();
    expect(combined).toHaveLength(3);
    expect(combined[2]?.id).toBe('meas_2027-01-02');

    // Editing manual1 updates ONLY manual1 and allows clearing optional fields via explicit undefined
    const edited = await service.updateManualMeasurement(manual1.id, {
      weightKg: 86.2,
      hipCm: undefined,
      notes: undefined,
    });
    expect(edited?.id).toBe(manual1.id);
    expect(edited?.weightKg).toBe(86.2);
    expect(edited?.hipCm).toBeUndefined();
    expect(edited?.notes).toBeUndefined();

    const manualsAfterEdit = await service.getManualMeasurements();
    expect(manualsAfterEdit.find((m) => m.id === manual2.id)?.weightKg).toBe(86.5);
    expect(manualsAfterEdit.find((m) => m.id === manual2.id)?.notes).toBe('İkinci manuel');
    expect((await service.getMeasurements())[0]?.weightKg).toBe(87.65);

    // Imported records are protected from manual update/delete
    expect(
      await service.updateManualMeasurement('meas_2027-01-02', { weightKg: 1 })
    ).toBeNull();
    expect(await service.deleteManualMeasurement('meas_2027-01-02')).toBe(false);

    // Deleting manual1 leaves manual2 and imported record intact
    expect(await service.deleteManualMeasurement(manual1.id)).toBe(true);
    expect((await service.getManualMeasurements()).map((m) => m.id)).toEqual([
      manual2.id,
    ]);
    expect(await service.getMeasurements()).toHaveLength(1);

    // Clearing imported measurements leaves manual measurements intact
    await service.clearMeasurements();
    expect(await service.getMeasurements()).toHaveLength(0);
    expect((await service.getManualMeasurements()).map((m) => m.id)).toEqual([
      manual2.id,
    ]);

    // Analytics prioritizes manual record over imported record on the same date
    const summary = buildSevenDayNutritionSummary({
      endDate: '2027-01-02',
      entries: [],
      baseGoals: { kcal: 2400, protein: 160, carb: 260, fat: 70 },
      workouts: [],
      dayModes: {},
      goalShiftConfig: DEFAULT_GOAL_SHIFT_CONFIG,
    });
    const analytics = buildHevyAndMeasurementAnalytics([], [imported, manual2], summary);
    expect(analytics.measurementSummary.weight.latest).toBe(86.5);
  });
});

describe('KompozisyonPageClient SSR, navigation links, and mobile scroll rules', () => {
  it('renders /kompozisyon with live metrics, FFMI bands, buttons, and zero scroll locks', () => {
    const html = renderToStaticMarkup(
      React.createElement(KompozisyonPageClient, {
        initialData: {
          todayDate: '2027-01-02',
          profile: { heightCm: 170, sex: 'male' },
          importedMeasurements: [
            {
              id: 'meas_2027-01-02',
              date: '2027-01-02',
              source: 'import',
              weightKg: 87.65,
              bodyFatPercent: 17.89,
              neckCm: 39.5,
              shoulderCm: 128,
              waistCm: 86,
              abdomenCm: 91.5,
            },
          ],
          manualMeasurements: [],
        },
      })
    );

    expect(html).toContain('Vücut Kompozisyonu');
    expect(html).toContain('Ölçümlere Kaydet');
    expect(html).toContain('Dosyadan Yeniden Çek');
    expect(html).toContain('170');
    expect(html).toContain('US Navy Yağ %');
    expect(html).toContain('LBM / Yağ Kütlesi');
    expect(html).toContain('Normalize FFMI');
    expect(html).toContain('Omuz / Bel Oranı');
    expect(html).toContain('18–20');
    expect(html).toContain('20–22');
    expect(html).toContain('22–25');
    expect(html).toContain('25+');
    expect(html).toContain('İdeal Aralığa Yaklaşım');

    // Required mobile scroll classes
    expect(html).toContain('h-dvh');
    expect(html).toContain('min-h-0');
    expect(html).toContain('min-w-0');
    expect(html).toContain('overflow-x-clip');
    expect(html).toContain('overflow-y-auto');
    expect(html).toContain('overscroll-y-contain');
    expect(html).toContain('touch-pan-y');

    // Forbidden vertical scroll locks
    expect(html).not.toContain('overflow-hidden');
    expect(html).not.toContain('h-screen');

    for (const relPath of [
      'src/components/KompozisyonPageClient.tsx',
      'src/app/kompozisyon/page.tsx',
      'src/app/ayarlar/page.tsx',
    ]) {
      const source = readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      expect(source).not.toContain('overflow-hidden');
      expect(source).not.toContain('h-screen');
    }

    const ayarlarSource = readFileSync(
      path.resolve(process.cwd(), 'src/app/ayarlar/page.tsx'),
      'utf8'
    );
    expect(ayarlarSource).toContain('href="/kompozisyon"');
  });

  it('links /kompozisyon from AnalizPageClient header and empty/populated Hevy tab', () => {
    const html = renderToStaticMarkup(
      React.createElement(AnalizPageClient, {
        initialTab: 'hevy',
        initialData: {
          todayDate: '2027-01-02',
          entries: [],
          workouts: [],
          measurements: [],
        },
      })
    );
    expect(html).toContain('href="/kompozisyon"');
    expect(html).toContain('Kompozisyon &amp; Manuel Ölçüm');
  });
});
