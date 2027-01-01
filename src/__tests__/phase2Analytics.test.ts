import { describe, expect, it } from 'vitest';
import type { DailyGoals, MealEntry } from '@/types/nutrition';
import type { BodyMeasurement, WorkoutSession } from '@/types/phase2';
import {
  buildAnalyticsRecommendations,
  buildHevyAndMeasurementAnalytics,
  buildPeriodNutritionSummary,
  buildSevenDayNutritionSummary,
} from '@/utils/analytics';
import {
  computeTrainingShiftMacros,
  DEFAULT_GOAL_SHIFT_CONFIG,
  findMatchingPreset,
  GOAL_PRESETS,
  resolveEffectiveDayGoal,
  sanitizeGoalShiftConfig,
} from '@/utils/goalShift';

function makeMeal(date: string, kcal: number, protein: number, carb: number, fat: number): MealEntry {
  return {
    id: `m_${date}_${kcal}`,
    date,
    timestamp: `${date}T12:00:00.000Z`,
    category: 'ogle',
    title: 'Test Öğün',
    items: [
      {
        id: `i_${date}`,
        name: 'Yemek',
        amountText: '1 porsiyon',
        quantity: 1,
        macros: { kcal, protein, carb, fat },
      },
    ],
    totalMacros: { kcal, protein, carb, fat },
    source: 'manual',
  };
}

function makeWorkout(
  date: string,
  title: string,
  sets: Array<{ exercise: string; weightKg: number; reps: number; setType?: 'normal' | 'warmup' }>
): WorkoutSession {
  const workoutSets = sets.map((s, idx) => ({
    id: `wk_${date}::${idx}`,
    exerciseName: s.exercise,
    setIndex: idx + 1,
    setType: s.setType ?? 'normal',
    weightKg: s.weightKg,
    reps: s.reps,
    volumeKg: s.weightKg * s.reps,
  }));
  const working = workoutSets.filter((s) => s.setType !== 'warmup');
  return {
    id: `wk_${date}_${title}`,
    date,
    title,
    sets: workoutSets,
    totalVolumeKg: working.reduce((sum, s) => sum + s.volumeKg, 0),
    totalSets: working.length,
    exerciseCount: new Set(sets.map((s) => s.exercise)).size,
  };
}

const BASE_GOALS: DailyGoals = { kcal: 2400, protein: 160, carb: 260, fat: 70 };

describe('goal presets and training-day goal shift', () => {
  it('defines exact preset macros and matches them accurately', () => {
    expect(GOAL_PRESETS).toEqual([
      { id: 'cut', label: 'Hafif Açık', goals: { kcal: 2150, protein: 170, carb: 210, fat: 70 } },
      { id: 'maintain', label: 'Denge', goals: { kcal: 2400, protein: 160, carb: 260, fat: 70 } },
      { id: 'bulk', label: 'Hacim', goals: { kcal: 2650, protein: 170, carb: 325, fat: 75 } },
    ]);
    expect(findMatchingPreset({ kcal: 2150, protein: 170, carb: 210, fat: 70 })?.id).toBe('cut');
    expect(findMatchingPreset({ kcal: 2300, protein: 160, carb: 260, fat: 70 })).toBeNull();
  });

  it('splits +200 kcal carb-heavily with protein strictly fixed', () => {
    const split = computeTrainingShiftMacros(200);
    expect(split).toEqual({ extraKcal: 200, addedCarbG: 43, addedFatG: 3 });
    expect(computeTrainingShiftMacros(0)).toEqual({ extraKcal: 0, addedCarbG: 0, addedFatG: 0 });
    expect(sanitizeGoalShiftConfig({ workoutExtraKcal: 5000 })).toEqual({
      autoShiftEnabled: true,
      workoutExtraKcal: 1500,
    });
  });

  it('falls back to base goals when no Hevy data exists and respects manual overrides', () => {
    const noHevy = resolveEffectiveDayGoal(
      '2027-01-01',
      BASE_GOALS,
      [],
      {},
      DEFAULT_GOAL_SHIFT_CONFIG
    );
    expect(noHevy.dayType).toBe('base');
    expect(noHevy.source).toBe('default');
    expect(noHevy.shiftAppliedKcal).toBe(0);
    expect(noHevy.effectiveGoals).toEqual(BASE_GOALS);

    const manualTrain = resolveEffectiveDayGoal(
      '2027-01-01',
      BASE_GOALS,
      [],
      { '2027-01-01': 'training' },
      DEFAULT_GOAL_SHIFT_CONFIG
    );
    expect(manualTrain.dayType).toBe('training');
    expect(manualTrain.source).toBe('manual');
    expect(manualTrain.shiftAppliedKcal).toBe(200);
    expect(manualTrain.effectiveGoals).toEqual({
      kcal: 2600,
      protein: 160, // fixed
      carb: 303,
      fat: 73,
    });

    const workouts = [makeWorkout('2027-01-01', 'Push', [{ exercise: 'Bench', weightKg: 80, reps: 8 }])];
    const hevyAuto = resolveEffectiveDayGoal(
      '2027-01-01',
      BASE_GOALS,
      workouts,
      {},
      DEFAULT_GOAL_SHIFT_CONFIG
    );
    expect(hevyAuto.dayType).toBe('training');
    expect(hevyAuto.source).toBe('hevy');
    expect(hevyAuto.shiftAppliedKcal).toBe(200);

    const manualRest = resolveEffectiveDayGoal(
      '2027-01-01',
      BASE_GOALS,
      workouts,
      { '2027-01-01': 'rest' },
      DEFAULT_GOAL_SHIFT_CONFIG
    );
    expect(manualRest.dayType).toBe('rest');
    expect(manualRest.source).toBe('manual');
    expect(manualRest.shiftAppliedKcal).toBe(0);

    const disabledShift = resolveEffectiveDayGoal(
      '2027-01-01',
      BASE_GOALS,
      workouts,
      {},
      { autoShiftEnabled: false, workoutExtraKcal: 200 }
    );
    expect(disabledShift.dayType).toBe('training');
    expect(disabledShift.shiftAppliedKcal).toBe(0);
    expect(disabledShift.effectiveGoals).toEqual(BASE_GOALS);
  });
});

describe('7-day empty-day math and deterministic recommendations', () => {
  it('returns no_data recommendation and null averages when 0 days are logged', () => {
    const summary = buildSevenDayNutritionSummary({
      endDate: '2027-01-01',
      entries: [],
      baseGoals: BASE_GOALS,
      workouts: [],
      dayModes: {},
      goalShiftConfig: DEFAULT_GOAL_SHIFT_CONFIG,
    });
    expect(summary.loggedDaysCount).toBe(0);
    expect(summary.missingDaysCount).toBe(7);
    expect(summary.avgKcal).toBeNull();
    expect(summary.netKcalBalance).toBeNull();

    const recs = buildAnalyticsRecommendations(summary, [], []);
    expect(recs.map((r) => r.id)).toEqual(['no_data']);
  });

  it('excludes unlogged and 0-kcal supplement-only days from deficit and averages', () => {
    const entries: MealEntry[] = [
      makeMeal('2026-12-30', 2200, 165, 220, 65),
      makeMeal('2026-12-31', 2300, 155, 240, 70),
      makeMeal('2027-01-01', 0, 0, 0, 0), // e.g. creatine only
    ];
    const summary = buildSevenDayNutritionSummary({
      endDate: '2027-01-01',
      entries,
      baseGoals: BASE_GOALS,
      workouts: [],
      dayModes: {},
      goalShiftConfig: DEFAULT_GOAL_SHIFT_CONFIG,
    });

    expect(summary.loggedDaysCount).toBe(2);
    expect(summary.missingDaysCount).toBe(5);
    expect(summary.avgKcal).toBe(2250);
    // Only -200 + -100 = -300 (never -12,300 from empty days!)
    expect(summary.netKcalBalance).toBe(-300);
    expect(summary.avgDailyBalance).toBe(-150);
    expect(summary.proteinConsistencyPercent).toBe(100);

    const recs = buildAnalyticsRecommendations(summary, [], []);
    expect(recs.some((r) => r.id === 'incomplete_days' && r.title === 'Yalnızca 2 gün kayıtlı')).toBe(
      true
    );
    expect(recs.some((r) => r.id === 'kcal_on_target')).toBe(true);
    expect(recs.some((r) => r.id === 'hevy_hint')).toBe(true);
  });

  it('triggers low protein, aggressive deficit, training carb low, and rapid weight drop rules', () => {
    const workouts = [
      makeWorkout('2026-12-30', 'Upper', [{ exercise: 'Bench', weightKg: 80, reps: 8 }]),
      makeWorkout('2027-01-01', 'Lower', [{ exercise: 'Squat', weightKg: 100, reps: 5 }]),
    ];
    const measurements: BodyMeasurement[] = [
      { id: 'meas_2026-12-25', date: '2026-12-25', weightKg: 84.0 },
      { id: 'meas_2027-01-01', date: '2027-01-01', weightKg: 82.3 },
    ];
    const entries = [
      makeMeal('2026-12-29', 1700, 90, 150, 60),
      makeMeal('2026-12-30', 1800, 100, 160, 65),
      makeMeal('2027-01-01', 1750, 95, 140, 65),
    ];

    const summary = buildSevenDayNutritionSummary({
      endDate: '2027-01-01',
      entries,
      baseGoals: BASE_GOALS,
      workouts,
      dayModes: {},
      goalShiftConfig: DEFAULT_GOAL_SHIFT_CONFIG,
    });
    const recs = buildAnalyticsRecommendations(summary, workouts, measurements);
    const ids = recs.map((r) => r.id);

    expect(ids).toContain('incomplete_days');
    expect(ids).toContain('protein_low');
    expect(ids).toContain('deficit_aggressive');
    expect(ids).toContain('training_carb_low');
    expect(ids).toContain('rapid_weight_drop');
    expect(ids).not.toContain('hevy_hint');
  });

  it('triggers strong protein, moderate deficit, moderate surplus, and high surplus rules', () => {
    const dates = ['2026-12-29', '2026-12-30', '2026-12-31'];
    const modDefSummary = buildSevenDayNutritionSummary({
      endDate: '2027-01-01',
      entries: dates.map((d) => makeMeal(d, 2100, 165, 220, 60)),
      baseGoals: BASE_GOALS,
      workouts: [],
      dayModes: {},
      goalShiftConfig: DEFAULT_GOAL_SHIFT_CONFIG,
    });
    const modDefIds = buildAnalyticsRecommendations(modDefSummary, [], []).map((r) => r.id);
    expect(modDefIds).toContain('protein_strong');
    expect(modDefIds).toContain('deficit_moderate');

    const modSurSummary = buildSevenDayNutritionSummary({
      endDate: '2027-01-01',
      entries: dates.map((d) => makeMeal(d, 2700, 160, 320, 75)),
      baseGoals: BASE_GOALS,
      workouts: [],
      dayModes: {},
      goalShiftConfig: DEFAULT_GOAL_SHIFT_CONFIG,
    });
    expect(
      buildAnalyticsRecommendations(modSurSummary, [], []).map((r) => r.id)
    ).toContain('surplus_moderate');

    const highSurSummary = buildSevenDayNutritionSummary({
      endDate: '2027-01-01',
      entries: dates.map((d) => makeMeal(d, 3050, 160, 380, 90)),
      baseGoals: BASE_GOALS,
      workouts: [],
      dayModes: {},
      goalShiftConfig: DEFAULT_GOAL_SHIFT_CONFIG,
    });
    expect(
      buildAnalyticsRecommendations(highSurSummary, [], []).map((r) => r.id)
    ).toContain('surplus_high');
  });

  it('computes Hevy training/rest split, exercise PR/e1RM trends, and weight/waist summary', () => {
    const workouts = [
      makeWorkout('2026-12-26', 'Push', [
        { exercise: 'Bench Press', weightKg: 60, reps: 10, setType: 'warmup' },
        { exercise: 'Bench Press', weightKg: 80, reps: 8 },
        { exercise: 'Bench Press', weightKg: 80, reps: 8 },
      ]),
      makeWorkout('2026-12-30', 'Push', [
        { exercise: 'Bench Press', weightKg: 85, reps: 6 },
        { exercise: 'Bench Press', weightKg: 85, reps: 6 },
      ]),
    ];
    const measurements: BodyMeasurement[] = [
      { id: 'meas_2026-12-26', date: '2026-12-26', weightKg: 83.0, waistCm: 87.0 },
      { id: 'meas_2026-12-30', date: '2026-12-30', weightKg: 82.2, waistCm: 86.0, armCm: 40 },
    ];
    const entries = [
      makeMeal('2026-12-30', 2550, 165, 290, 75),
      makeMeal('2026-12-31', 2350, 160, 250, 70),
    ];

    const nutrition = buildSevenDayNutritionSummary({
      endDate: '2027-01-01',
      entries,
      baseGoals: BASE_GOALS,
      workouts,
      dayModes: {},
      goalShiftConfig: DEFAULT_GOAL_SHIFT_CONFIG,
    });

    const analytics = buildHevyAndMeasurementAnalytics(workouts, measurements, nutrition);
    expect(analytics.hasAnyData).toBe(true);
    expect(analytics.daySplit.training.avgKcal).toBe(2550);
    expect(analytics.daySplit.rest.avgKcal).toBe(2350);

    const bench = analytics.exerciseTrends[0]!;
    expect(bench.exerciseName).toBe('Bench Press');
    expect(bench.sessionCount).toBe(2);
    expect(bench.prWeightKg).toBe(85);
    expect(bench.prReps).toBe(6);
    expect(bench.bestE1RmKg).toBeCloseTo(102, 1); // 85 * (1 + 6/30) = 102
    expect(bench.latestVolumeKg).toBe(1020);
    expect(bench.volumeDeltaPercent).toBe(-20); // (1020 - 1280)/1280 = -20.3% -> -20%

    expect(analytics.measurementSummary.weight.latest).toBe(82.2);
    expect(analytics.measurementSummary.weight.delta).toBe(-0.8);
    expect(analytics.measurementSummary.waist.latest).toBe(86.0);
    expect(analytics.measurementSummary.waist.delta).toBe(-1);
    expect(analytics.measurementSummary.latestExtras.armCm).toBe(40);
    expect(analytics.measurementSummary.latestDate).toBe('2026-12-30');
    expect(analytics.measurementSummary.missingFields).toEqual([]);
    expect(analytics.measurementSummary.latestEntryMissingFields).toEqual([]);
  });

  it('builds workoutOverview highlight, bodyweight 0 kg rep trends, trainingContext warnings/tips, and missing measurement info', () => {
    const bwWorkouts = [
      makeWorkout('2026-12-28', 'Calisthenics', [
        { exercise: 'Şınav', weightKg: 0, reps: 15 },
        { exercise: 'Şınav', weightKg: 0, reps: 15 },
      ]),
      makeWorkout('2026-12-31', 'Calisthenics', [
        { exercise: 'Şınav', weightKg: 0, reps: 20 },
        { exercise: 'Şınav', weightKg: 0, reps: 16 },
        { exercise: 'Şınav', weightKg: 0, reps: 14 },
      ]),
    ];

    const noMealSummary = buildSevenDayNutritionSummary({
      endDate: '2027-01-01',
      entries: [],
      baseGoals: BASE_GOALS,
      workouts: bwWorkouts,
      dayModes: { '2027-01-01': 'training' },
      goalShiftConfig: DEFAULT_GOAL_SHIFT_CONFIG,
    });

    const measurements: BodyMeasurement[] = [
      { id: 'meas_2026-12-25', date: '2026-12-25', weightKg: 82.0, waistCm: 86.0 },
      { id: 'meas_2026-12-30', date: '2026-12-30', weightKg: 81.4 }, // waist missing on latest entry
    ];

    const bwAnalytics = buildHevyAndMeasurementAnalytics(bwWorkouts, measurements, noMealSummary);

    expect(bwAnalytics.workoutOverview.latestSession?.title).toBe('Calisthenics');
    expect(bwAnalytics.workoutOverview.latestSession?.date).toBe('2026-12-31');
    // 2 Hevy days + 1 manual override today = 3 training days in last 7
    expect(bwAnalytics.workoutOverview.trainingDaysLast7).toBe(3);
    expect(bwAnalytics.workoutOverview.hevySessionsLast7).toBe(2);
    expect(bwAnalytics.workoutOverview.highlight?.isBodyweightOnly).toBe(true);
    expect(bwAnalytics.workoutOverview.highlight?.deltaPercent).toBe(67); // (50 - 30) / 30 = 67%

    const pushup = bwAnalytics.exerciseTrends[0]!;
    expect(pushup.isBodyweightOnly).toBe(true);
    expect(pushup.maxReps).toBe(20);
    expect(pushup.latestTotalReps).toBe(50);
    expect(pushup.latestSetCount).toBe(3);
    expect(pushup.repsDeltaPercent).toBe(67);

    expect(bwAnalytics.trainingContext.volumeTrendDeltaPercent).toBe(50); // 3 sets vs 2 sets
    expect(bwAnalytics.trainingContext.volumeTrendHeadline).toContain('artışta');
    expect(bwAnalytics.trainingContext.nutritionContextSeverity).toBe('warning');
    expect(bwAnalytics.trainingContext.nutritionContextMessage).toContain('beslenme kaydı eksik');
    expect(bwAnalytics.trainingContext.exportReminder).toBe(
      'Haftada 1 veya 2–4 haftada 1 toplu aktarım yeterli'
    );

    expect(bwAnalytics.measurementSummary.latestDate).toBe('2026-12-30');
    expect(bwAnalytics.measurementSummary.missingFields).toEqual([]);
    expect(bwAnalytics.measurementSummary.latestEntryMissingFields).toEqual(['bel']);
  });

  it('reports rising/falling/steady volume trends and protein/carb compliance on logged training days', () => {
    const weightedWorkouts = [
      makeWorkout('2026-12-26', 'Push', [{ exercise: 'Bench', weightKg: 80, reps: 10 }]), // 800
      makeWorkout('2026-12-30', 'Push', [{ exercise: 'Bench', weightKg: 100, reps: 10 }]), // 1000 (+25%)
    ];
    const strongMeals = [makeMeal('2026-12-30', 2600, 165, 300, 72)];
    const strongSummary = buildSevenDayNutritionSummary({
      endDate: '2027-01-01',
      entries: strongMeals,
      baseGoals: BASE_GOALS,
      workouts: weightedWorkouts,
      dayModes: {},
      goalShiftConfig: DEFAULT_GOAL_SHIFT_CONFIG,
    });
    const strongAnalytics = buildHevyAndMeasurementAnalytics(weightedWorkouts, [], strongSummary);
    expect(strongAnalytics.trainingContext.volumeTrendDeltaPercent).toBe(25);
    expect(strongAnalytics.trainingContext.volumeTrendHeadline).toContain('yükselişte');
    expect(strongAnalytics.trainingContext.nutritionContextSeverity).toBe('positive');
    expect(strongAnalytics.trainingContext.nutritionContextMessage).toContain('uyumu güçlü');

    const fallingWorkouts = [
      makeWorkout('2026-12-26', 'Push', [{ exercise: 'Bench', weightKg: 100, reps: 10 }]), // 1000
      makeWorkout('2026-12-30', 'Push', [{ exercise: 'Bench', weightKg: 80, reps: 10 }]), // 800 (-20%)
    ];
    const lowCarbMeals = [makeMeal('2026-12-30', 2100, 165, 180, 70)];
    const lowCarbSummary = buildSevenDayNutritionSummary({
      endDate: '2027-01-01',
      entries: lowCarbMeals,
      baseGoals: BASE_GOALS,
      workouts: fallingWorkouts,
      dayModes: {},
      goalShiftConfig: DEFAULT_GOAL_SHIFT_CONFIG,
    });
    const fallingAnalytics = buildHevyAndMeasurementAnalytics(fallingWorkouts, [], lowCarbSummary);
    expect(fallingAnalytics.trainingContext.volumeTrendDeltaPercent).toBe(-20);
    expect(fallingAnalytics.trainingContext.volumeTrendHeadline).toContain('düşüşte');
    expect(fallingAnalytics.trainingContext.nutritionContextMessage).toContain('karbonhidrat');
    expect(fallingAnalytics.trainingContext.nutritionContextMessage).toContain('altında');
    expect(fallingAnalytics.trainingContext.actionTips.length).toBeGreaterThanOrEqual(1);
  });

  it('computes 14G and 30G summaries excluding empty/0-kcal days and scoping measurement trends & splits', () => {
    const workouts = [
      makeWorkout('2026-12-10', 'Old Push', [{ exercise: 'Bench', weightKg: 75, reps: 8 }]),
      makeWorkout('2026-12-22', 'Mid Pull', [{ exercise: 'Row', weightKg: 70, reps: 10 }]),
      makeWorkout('2026-12-30', 'New Push', [{ exercise: 'Bench', weightKg: 85, reps: 8 }]),
    ];
    const measurements: BodyMeasurement[] = [
      { id: 'meas_2026-12-05', date: '2026-12-05', weightKg: 84.5, waistCm: 88.5 },
      { id: 'meas_2026-12-20', date: '2026-12-20', weightKg: 83.0, waistCm: 87.0 },
      { id: 'meas_2026-12-30', date: '2026-12-30', weightKg: 82.0, waistCm: 86.0 },
    ];
    const entries: MealEntry[] = [
      makeMeal('2026-12-10', 2700, 170, 320, 75), // inside 30G, outside 14G
      makeMeal('2026-12-22', 2600, 165, 300, 72), // inside 14G & 30G (training)
      makeMeal('2026-12-29', 2200, 155, 220, 68), // inside 7G/14G/30G (rest)
      makeMeal('2026-12-30', 2500, 165, 280, 70), // inside 7G/14G/30G (training)
      makeMeal('2027-01-01', 0, 0, 0, 0), // 0-kcal supplement day, MUST be excluded
    ];

    const summary14 = buildPeriodNutritionSummary({
      endDate: '2027-01-01',
      periodDays: 14,
      entries,
      baseGoals: BASE_GOALS,
      workouts,
      dayModes: {},
      goalShiftConfig: DEFAULT_GOAL_SHIFT_CONFIG,
    });
    expect(summary14.periodDays).toBe(14);
    expect(summary14.days).toHaveLength(14);
    expect(summary14.loggedDaysCount).toBe(3);
    expect(summary14.missingDaysCount).toBe(11);
    expect(summary14.avgKcal).toBe(Math.round((2600 + 2200 + 2500) / 3));
    // Effective goals: 12-22 (2600), 12-29 (2400), 12-30 (2600) => deltas 0, -200, -100 => -300
    expect(summary14.netKcalBalance).toBe(-300);

    const recs14 = buildAnalyticsRecommendations(summary14, workouts, measurements);
    const incomplete14 = recs14.find((r) => r.id === 'incomplete_days');
    expect(incomplete14?.title).toBe('Yalnızca 3 gün kayıtlı');
    expect(incomplete14?.body).toContain('Son 14 günde eksik 11 gün');

    const analytics14 = buildHevyAndMeasurementAnalytics(workouts, measurements, summary14);
    expect(analytics14.periodDays).toBe(14);
    expect(analytics14.sessionsInPeriodCount).toBe(2);
    expect(analytics14.exerciseTrendsScope).toBe('period');
    expect(analytics14.daySplit.training.avgKcal).toBe(2550); // (2600 + 2500) / 2
    expect(analytics14.daySplit.rest.avgKcal).toBe(2200);
    expect(analytics14.measurementSummary.weight.scope).toBe('period');
    expect(analytics14.measurementSummary.weight.periodPointCount).toBe(2);
    expect(analytics14.measurementSummary.weight.delta).toBe(-1); // 82.0 - 83.0
    expect(analytics14.measurementSummary.waist.delta).toBe(-1); // 86.0 - 87.0

    const summary30 = buildPeriodNutritionSummary({
      endDate: '2027-01-01',
      periodDays: 30,
      entries,
      baseGoals: BASE_GOALS,
      workouts,
      dayModes: {},
      goalShiftConfig: DEFAULT_GOAL_SHIFT_CONFIG,
    });
    expect(summary30.periodDays).toBe(30);
    expect(summary30.days).toHaveLength(30);
    expect(summary30.loggedDaysCount).toBe(4);
    expect(summary30.missingDaysCount).toBe(26);
    expect(summary30.avgKcal).toBe(Math.round((2700 + 2600 + 2200 + 2500) / 4));
    // 12-10 delta +100, 12-22 delta 0, 12-29 delta -200, 12-30 delta -100 => -200
    expect(summary30.netKcalBalance).toBe(-200);

    const analytics30 = buildHevyAndMeasurementAnalytics(workouts, measurements, summary30);
    expect(analytics30.sessionsInPeriodCount).toBe(3);
    expect(analytics30.daySplit.training.avgKcal).toBe(2600); // (2700 + 2600 + 2500) / 3
    expect(analytics30.daySplit.rest.avgKcal).toBe(2200);
    expect(analytics30.measurementSummary.weight.periodPointCount).toBe(3);
    expect(analytics30.measurementSummary.weight.delta).toBe(-2.5); // 82.0 - 84.5
    expect(analytics30.measurementSummary.waist.delta).toBe(-2.5); // 86.0 - 88.5

    // 7G window falls back to all_time measurement scope when no measurement is in the last 7 days
    const oldMeasOnly = [{ id: 'meas_2026-12-05', date: '2026-12-05', weightKg: 84.5 }];
    const summary7 = buildSevenDayNutritionSummary({
      endDate: '2027-01-01',
      entries: [],
      baseGoals: BASE_GOALS,
      workouts: [],
      dayModes: {},
      goalShiftConfig: DEFAULT_GOAL_SHIFT_CONFIG,
    });
    const analytics7Fallback = buildHevyAndMeasurementAnalytics([], oldMeasOnly, summary7);
    expect(analytics7Fallback.measurementSummary.weight.scope).toBe('all_time');
    expect(analytics7Fallback.measurementSummary.weight.periodPointCount).toBe(0);
    expect(analytics7Fallback.measurementSummary.weight.latest).toBe(84.5);
  });
});
