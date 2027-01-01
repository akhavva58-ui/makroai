import { readFileSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AnalizPageClient,
  type AnalizInitialData,
} from '@/components/AnalizPageClient';
import type { MealEntry } from '@/types/nutrition';
import type { BodyMeasurement, WorkoutSession } from '@/types/phase2';

function makeMeal(date: string, kcal: number, protein: number, carb: number, fat: number): MealEntry {
  return {
    id: `m_${date}`,
    date,
    timestamp: `${date}T12:00:00.000Z`,
    category: 'ogle',
    title: 'Öğle',
    items: [
      {
        id: `i_${date}`,
        name: 'Tavuk Pilav',
        amountText: '1 porsiyon',
        quantity: 1,
        macros: { kcal, protein, carb, fat },
      },
    ],
    totalMacros: { kcal, protein, carb, fat },
    source: 'manual',
  };
}

const SAMPLE_WORKOUTS: WorkoutSession[] = [
  {
    id: 'wk_2026-12-30_push_1739',
    date: '2026-12-30',
    title: 'Push',
    startTime: '17:39',
    sets: [
      {
        id: 'wk_2026-12-30_push_1739::bench_press::1::normal',
        exerciseName: 'Bench Press',
        setIndex: 1,
        setType: 'normal',
        weightKg: 80,
        reps: 8,
        volumeKg: 640,
      },
    ],
    totalVolumeKg: 640,
    totalSets: 1,
    exerciseCount: 1,
  },
];

const SAMPLE_MEASUREMENTS: BodyMeasurement[] = [
  {
    id: 'meas_2026-12-30',
    date: '2026-12-30',
    weightKg: 82.4,
    waistCm: 86.2,
  },
];

const SAMPLE_DATA: AnalizInitialData = {
  todayDate: '2027-01-01',
  baseGoals: { kcal: 2400, protein: 160, carb: 260, fat: 70 },
  entries: [
    makeMeal('2026-12-26', 2300, 160, 240, 72),
    makeMeal('2026-12-28', 2500, 175, 275, 70),
    makeMeal('2026-12-30', 2550, 165, 295, 73),
    makeMeal('2026-12-31', 2180, 158, 220, 68),
    makeMeal('2027-01-01', 2250, 162, 235, 69),
  ],
  workouts: SAMPLE_WORKOUTS,
  measurements: SAMPLE_MEASUREMENTS,
  dayModes: {},
  goalShiftConfig: { autoShiftEnabled: true, workoutExtraKcal: 200 },
};

describe('AnalizPageClient mobile scroll architecture and tabs', () => {
  it('renders Beslenme tab with vertical scroll classes and zero overflow-hidden / h-screen locks', () => {
    const html = renderToStaticMarkup(
      React.createElement(AnalizPageClient, {
        initialTab: 'beslenme',
        initialData: SAMPLE_DATA,
      })
    );

    expect(html).toContain('aria-label="Beslenme analizi"');
    expect(html).toMatch(/aria-selected="true"[^>]*>Beslenme<\/button>/);
    expect(html).toContain('Gün Bazlı Kalori');
    expect(html).toContain('P · K · Y Enerji Dağılımı');
    expect(html).toContain('Gün Kırılımı &amp; Hedef Sapması');

    // Required mobile scroll classes
    expect(html).toContain('h-dvh');
    expect(html).toContain('min-h-0');
    expect(html).toContain('min-w-0');
    expect(html).toContain('overflow-x-clip');
    expect(html).toContain('overflow-y-auto');
    expect(html).toContain('overscroll-y-contain');
    expect(html).toContain('touch-pan-y');
    expect(html).toContain('overflow-clip');

    // Forbidden vertical scroll locks
    expect(html).not.toContain('overflow-hidden');
    expect(html).not.toContain('h-screen');

    const source = readFileSync(
      path.resolve(process.cwd(), 'src/components/AnalizPageClient.tsx'),
      'utf8'
    );
    expect(source).not.toContain('overflow-hidden');
    expect(source).not.toContain('h-screen');

    const pageSource = readFileSync(
      path.resolve(process.cwd(), 'src/app/analiz/page.tsx'),
      'utf8'
    );
    expect(pageSource).not.toContain('overflow-hidden');
    expect(pageSource).not.toContain('h-screen');
  });

  it('renders Genel and Hevy & Ölçüm tabs cleanly (empty and populated)', () => {
    const genelHtml = renderToStaticMarkup(
      React.createElement(AnalizPageClient, {
        initialTab: 'genel',
        initialData: SAMPLE_DATA,
      })
    );
    expect(genelHtml).toContain('aria-label="Genel analiz"');
    expect(genelHtml).toContain('7 Günlük Özet');
    expect(genelHtml).toContain('İdman Özeti');
    expect(genelHtml).toContain('Bugünü İdman Günü İşaretle');
    expect(genelHtml).toContain('Yalnızca 5 gün kayıtlı');
    expect(genelHtml).not.toContain('overflow-hidden');

    const genelTrainingOverrideHtml = renderToStaticMarkup(
      React.createElement(AnalizPageClient, {
        initialTab: 'genel',
        initialData: {
          ...SAMPLE_DATA,
          dayModes: { '2027-01-01': 'training' },
        },
      })
    );
    expect(genelTrainingOverrideHtml).toContain('Bugün İdman Günü işaretli');
    expect(genelTrainingOverrideHtml).toContain('Otomatik’e Dön');
    expect(genelTrainingOverrideHtml).not.toContain('Bugünü İdman Günü İşaretle');

    const hevyPopulatedHtml = renderToStaticMarkup(
      React.createElement(AnalizPageClient, {
        initialTab: 'hevy',
        initialData: SAMPLE_DATA,
      })
    );
    expect(hevyPopulatedHtml).toContain('aria-label="Hevy ve ölçüm analizi"');
    expect(hevyPopulatedHtml).toContain('Son İdman + Beslenme Bağlamı &amp; Öneriler');
    expect(hevyPopulatedHtml).toContain(
      'Haftada 1 veya 2–4 haftada 1 toplu aktarım yeterli'
    );
    expect(hevyPopulatedHtml).toContain('İdman / Dinlenme Günü Kırılımı (7 Gün)');
    expect(hevyPopulatedHtml).toContain('Bench Press');
    expect(hevyPopulatedHtml).toContain('Güncel Kilo');
    expect(hevyPopulatedHtml).toContain('Bel Çevresi');
    expect(hevyPopulatedHtml).toContain('30 Ara 2026');
    expect(hevyPopulatedHtml).not.toContain('overflow-hidden');

    // Bodyweight 0 kg exercise must not display "e1RM 0 kg"; missing training-day meals warning & missing waist field
    const hevyEdgeHtml = renderToStaticMarkup(
      React.createElement(AnalizPageClient, {
        initialTab: 'hevy',
        initialData: {
          todayDate: '2027-01-01',
          entries: [],
          workouts: [
            {
              id: 'wk_2026-12-31_bw',
              date: '2026-12-31',
              title: 'Vücut Ağırlığı',
              sets: [
                {
                  id: 's1',
                  exerciseName: 'Şınav',
                  setIndex: 1,
                  setType: 'normal',
                  weightKg: 0,
                  reps: 15,
                  volumeKg: 0,
                },
                {
                  id: 's2',
                  exerciseName: 'Şınav',
                  setIndex: 2,
                  setType: 'normal',
                  weightKg: 0,
                  reps: 12,
                  volumeKg: 0,
                },
              ],
              totalVolumeKg: 0,
              totalSets: 2,
              exerciseCount: 1,
            },
          ],
          measurements: [
            {
              id: 'meas_2026-12-28',
              date: '2026-12-28',
              weightKg: 81.5,
            },
          ],
        },
      })
    );
    expect(hevyEdgeHtml).toContain('Son İdman + Beslenme Bağlamı &amp; Öneriler');
    expect(hevyEdgeHtml).toContain('beslenme kaydı eksik');
    expect(hevyEdgeHtml).toContain('Vücut ağırlığı · En iyi set: 15 tekrar');
    expect(hevyEdgeHtml).toContain('Son seans: 2 set · 27 tekrar');
    expect(hevyEdgeHtml).not.toContain('e1RM 0 kg');
    expect(hevyEdgeHtml).not.toContain('Son hacim: 0 kg');
    expect(hevyEdgeHtml).toContain('28 Ara 2026');
    expect(hevyEdgeHtml).toContain('Bel çevresi kaydı eksik');
    expect(hevyEdgeHtml).toContain('overflow-x-clip');
    expect(hevyEdgeHtml).toContain('touch-pan-y');
    expect(hevyEdgeHtml).toContain('min-w-0');
    expect(hevyEdgeHtml).not.toContain('overflow-hidden');
    expect(hevyEdgeHtml).not.toContain('h-screen');

    const hevyEmptyHtml = renderToStaticMarkup(
      React.createElement(AnalizPageClient, {
        initialTab: 'hevy',
        initialData: {
          todayDate: '2027-01-01',
          entries: [],
          workouts: [],
          measurements: [],
        },
      })
    );
    expect(hevyEmptyHtml).toContain('Henüz Hevy veya ölçüm verisi yok');
    expect(hevyEmptyHtml).toContain('href="/ayarlar#hevy-import"');
    expect(hevyEmptyHtml).toContain(
      'Haftada 1 veya 2–4 haftada 1 toplu aktarım yeterli'
    );
    expect(hevyEmptyHtml).not.toContain('overflow-hidden');
  });

  it('renders 7G / 14G / 30G period selector and responsive 14G/30G views without scroll locks', () => {
    const richData: AnalizInitialData = {
      ...SAMPLE_DATA,
      entries: [
        makeMeal('2026-12-08', 2200, 155, 220, 65),
        makeMeal('2026-12-20', 2450, 168, 265, 70),
        makeMeal('2026-12-26', 2300, 160, 240, 72),
        makeMeal('2026-12-30', 2550, 165, 295, 73),
        makeMeal('2027-01-01', 2250, 162, 235, 69),
      ],
      measurements: [
        { id: 'meas_2026-12-05', date: '2026-12-05', weightKg: 84.0, waistCm: 88.0 },
        { id: 'meas_2026-12-20', date: '2026-12-20', weightKg: 83.1, waistCm: 87.0 },
        { id: 'meas_2026-12-30', date: '2026-12-30', weightKg: 82.4, waistCm: 86.2 },
      ],
    };

    const genel14 = renderToStaticMarkup(
      React.createElement(AnalizPageClient, {
        initialTab: 'genel',
        initialPeriod: 14,
        initialData: richData,
      })
    );
    expect(genel14).toContain('aria-label="Analiz dönemi"');
    expect(genel14).toContain('14 Günlük Özet');
    expect(genel14).toContain('4/14 gün kayıtlı');
    expect(genel14).toContain('Net 14G Açık / Fazla');
    expect(genel14).toContain('Son 14g:');
    expect(genel14).toMatch(/aria-pressed="true"[^>]*>14G<\/button>/);
    expect(genel14).not.toContain('overflow-hidden');
    expect(genel14).not.toContain('h-screen');

    const beslenme30 = renderToStaticMarkup(
      React.createElement(AnalizPageClient, {
        initialTab: 'beslenme',
        initialPeriod: 30,
        initialData: richData,
      })
    );
    expect(beslenme30).toContain('30G');
    expect(beslenme30).toContain('Dönem Ort.');
    expect(beslenme30).toContain('kayıtsız gün hariç tutuldu');
    expect(beslenme30).toContain('Kayıtsız günleri göster');
    expect(beslenme30).toContain('overflow-x-clip');
    expect(beslenme30).toContain('overflow-y-auto');
    expect(beslenme30).toContain('overscroll-y-contain');
    expect(beslenme30).toContain('touch-pan-y');
    expect(beslenme30).not.toContain('overflow-hidden');
    expect(beslenme30).not.toContain('h-screen');

    const hevy30 = renderToStaticMarkup(
      React.createElement(AnalizPageClient, {
        initialTab: 'hevy',
        initialPeriod: 30,
        initialData: richData,
      })
    );
    expect(hevy30).toContain('İdman / Dinlenme Günü Kırılımı (30 Gün)');
    expect(hevy30).toContain('30G değişim');
    expect(hevy30).toContain('Son 30g: 1 kayıt');
    expect(hevy30).not.toContain('overflow-hidden');
    expect(hevy30).not.toContain('h-screen');
  });
});
