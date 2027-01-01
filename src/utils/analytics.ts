import type { DailyGoals, MacroValues, MealEntry } from '@/types/nutrition';
import type {
  AnalyticsRecommendation,
  BodyMeasurement,
  DayModeMap,
  GoalShiftConfig,
  ResolvedDayGoal,
  WorkoutSession,
} from '@/types/phase2';
import { parseLocalDateString, shiftLocalDate } from '@/utils/date';
import { resolveEffectiveDayGoal } from '@/utils/goalShift';
import { formatMacroNumber, roundMacro, sumMacros } from '@/utils/macros';

export interface MacroEnergyShare {
  proteinPct: number;
  carbPct: number;
  fatPct: number;
}

export interface DayNutritionBreakdown {
  date: string;
  entryCount: number;
  isLogged: boolean;
  totals: MacroValues;
  goalInfo: ResolvedDayGoal;
  kcalDelta: number | null; // intake - effectiveGoals.kcal (null when unlogged)
  kcalDeviationPercent: number | null; // ((intake - target) / target) * 100
  proteinHit: boolean | null; // >= 90% of protein target
  macroShare: MacroEnergyShare;
}

export interface SevenDayNutritionSummary {
  startDate: string;
  endDate: string;
  days: DayNutritionBreakdown[];
  loggedDaysCount: number;
  missingDaysCount: number;
  avgKcal: number | null;
  avgProtein: number | null;
  avgCarb: number | null;
  avgFat: number | null;
  avgGoalKcal: number | null;
  avgGoalProtein: number | null;
  netKcalBalance: number | null; // sum of loggedDays kcalDelta ONLY
  avgDailyBalance: number | null;
  proteinHitDays: number;
  proteinConsistencyPercent: number | null;
}

export interface ExerciseTrendPoint {
  date: string;
  maxWeightKg: number;
  e1RmKg: number;
  volumeKg: number;
}

export interface ExerciseTrend {
  key: string;
  exerciseName: string;
  sessionCount: number;
  prWeightKg: number;
  prReps: number;
  bestE1RmKg: number;
  latestVolumeKg: number;
  volumeDeltaPercent: number | null;
  points: ExerciseTrendPoint[];
}

export interface MetricTrendPoint {
  date: string;
  value: number;
}

export interface MetricSummary {
  latest: number | null;
  latestDate: string | null;
  delta: number | null;
  min: number | null;
  max: number | null;
  points: MetricTrendPoint[];
}

export interface SplitNutritionAverage {
  dayCount: number;
  loggedCount: number;
  avgKcal: number | null;
  avgProtein: number | null;
  avgCarb: number | null;
  avgFat: number | null;
}

export interface HevyAndMeasurementAnalytics {
  hasWorkouts: boolean;
  hasMeasurements: boolean;
  hasAnyData: boolean;
  daySplit: {
    training: SplitNutritionAverage;
    rest: SplitNutritionAverage;
  };
  recentSessions: WorkoutSession[];
  exerciseTrends: ExerciseTrend[];
  measurementSummary: {
    weight: MetricSummary;
    waist: MetricSummary;
    latestExtras: {
      bodyFatPercent?: number;
      chestCm?: number;
      armCm?: number;
      hipCm?: number;
      neckCm?: number;
      thighCm?: number;
    };
    recent: BodyMeasurement[];
  };
}

function computeMacroShare(totals: MacroValues): MacroEnergyShare {
  const pKcal = Math.max(0, totals.protein) * 4;
  const cKcal = Math.max(0, totals.carb) * 4;
  const fKcal = Math.max(0, totals.fat) * 9;
  const total = pKcal + cKcal + fKcal;
  if (total <= 0) {
    return { proteinPct: 0, carbPct: 0, fatPct: 0 };
  }
  const proteinPct = Math.round((pKcal / total) * 100);
  const carbPct = Math.round((cKcal / total) * 100);
  const fatPct = Math.max(0, 100 - proteinPct - carbPct);
  return { proteinPct, carbPct, fatPct };
}

function foldExerciseKey(name: string): string {
  return name
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function buildSevenDayNutritionSummary(params: {
  endDate: string;
  entries: readonly MealEntry[];
  baseGoals: DailyGoals;
  workouts: readonly WorkoutSession[];
  dayModes: DayModeMap;
  goalShiftConfig: GoalShiftConfig;
}): SevenDayNutritionSummary {
  const { endDate, entries, baseGoals, workouts, dayModes, goalShiftConfig } = params;
  const startDate = shiftLocalDate(endDate, -6);

  const entriesByDate = new Map<string, MealEntry[]>();
  for (const entry of entries) {
    const existing = entriesByDate.get(entry.date);
    if (existing) {
      existing.push(entry);
    } else {
      entriesByDate.set(entry.date, [entry]);
    }
  }

  const days: DayNutritionBreakdown[] = [];
  for (let i = -6; i <= 0; i += 1) {
    const date = shiftLocalDate(endDate, i);
    const dayEntries = entriesByDate.get(date) ?? [];
    const totals = sumMacros(dayEntries.map((e) => e.totalMacros));
    const goalInfo = resolveEffectiveDayGoal(
      date,
      baseGoals,
      workouts,
      dayModes,
      goalShiftConfig
    );

    // Missing or 0-kcal supplement-only days must never be treated as 0 kcal intake / full deficit
    const isLogged = dayEntries.length > 0 && totals.kcal > 0;

    const kcalDelta = isLogged ? Math.round(totals.kcal - goalInfo.effectiveGoals.kcal) : null;
    const kcalDeviationPercent =
      isLogged && goalInfo.effectiveGoals.kcal > 0
        ? Math.round(
            ((totals.kcal - goalInfo.effectiveGoals.kcal) / goalInfo.effectiveGoals.kcal) * 100
          )
        : null;
    const proteinHit = isLogged
      ? goalInfo.effectiveGoals.protein > 0
        ? totals.protein >= goalInfo.effectiveGoals.protein * 0.9
        : true
      : null;

    days.push({
      date,
      entryCount: dayEntries.length,
      isLogged,
      totals,
      goalInfo,
      kcalDelta,
      kcalDeviationPercent,
      proteinHit,
      macroShare: computeMacroShare(totals),
    });
  }

  const loggedDays = days.filter((d) => d.isLogged);
  const loggedDaysCount = loggedDays.length;
  const missingDaysCount = 7 - loggedDaysCount;

  if (loggedDaysCount === 0) {
    return {
      startDate,
      endDate,
      days,
      loggedDaysCount: 0,
      missingDaysCount: 7,
      avgKcal: null,
      avgProtein: null,
      avgCarb: null,
      avgFat: null,
      avgGoalKcal: null,
      avgGoalProtein: null,
      netKcalBalance: null,
      avgDailyBalance: null,
      proteinHitDays: 0,
      proteinConsistencyPercent: null,
    };
  }

  const avgKcal = Math.round(
    loggedDays.reduce((s, d) => s + d.totals.kcal, 0) / loggedDaysCount
  );
  const avgProtein = roundMacro(
    loggedDays.reduce((s, d) => s + d.totals.protein, 0) / loggedDaysCount,
    1
  );
  const avgCarb = roundMacro(
    loggedDays.reduce((s, d) => s + d.totals.carb, 0) / loggedDaysCount,
    1
  );
  const avgFat = roundMacro(
    loggedDays.reduce((s, d) => s + d.totals.fat, 0) / loggedDaysCount,
    1
  );
  const avgGoalKcal = Math.round(
    loggedDays.reduce((s, d) => s + d.goalInfo.effectiveGoals.kcal, 0) / loggedDaysCount
  );
  const avgGoalProtein = roundMacro(
    loggedDays.reduce((s, d) => s + d.goalInfo.effectiveGoals.protein, 0) / loggedDaysCount,
    1
  );

  const netKcalBalance = loggedDays.reduce((s, d) => s + (d.kcalDelta ?? 0), 0);
  const avgDailyBalance = Math.round(netKcalBalance / loggedDaysCount);
  const proteinHitDays = loggedDays.filter((d) => d.proteinHit === true).length;
  const proteinConsistencyPercent = Math.round((proteinHitDays / loggedDaysCount) * 100);

  return {
    startDate,
    endDate,
    days,
    loggedDaysCount,
    missingDaysCount,
    avgKcal,
    avgProtein,
    avgCarb,
    avgFat,
    avgGoalKcal,
    avgGoalProtein,
    netKcalBalance,
    avgDailyBalance,
    proteinHitDays,
    proteinConsistencyPercent,
  };
}

function getRecentWeightDelta(measurements: readonly BodyMeasurement[]): number | null {
  const withWeight = measurements
    .filter((m) => m.weightKg !== undefined && m.weightKg > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (withWeight.length < 2) return null;

  const latest = withWeight[withWeight.length - 1]!;
  const latestMs = parseLocalDateString(latest.date).getTime();

  const windowStart = withWeight.find((m) => {
    const diffDays = (latestMs - parseLocalDateString(m.date).getTime()) / 86400000;
    return diffDays >= 3 && diffDays <= 14;
  });

  if (!windowStart || windowStart.weightKg === undefined || latest.weightKg === undefined) {
    return null;
  }

  return Math.round((latest.weightKg - windowStart.weightKg) * 100) / 100;
}

export function buildAnalyticsRecommendations(
  summary: SevenDayNutritionSummary,
  workouts: readonly WorkoutSession[],
  measurements: readonly BodyMeasurement[]
): AnalyticsRecommendation[] {
  const recs: AnalyticsRecommendation[] = [];

  if (summary.loggedDaysCount === 0) {
    recs.push({
      id: 'no_data',
      severity: 'info',
      title: 'Henüz 7 günlük öğün kaydı yok',
      body: 'Analiz ve deterministik önerilerin oluşması için ana ekrandan en az bir günlük öğün ekleyin.',
    });
    return recs;
  }

  if (summary.loggedDaysCount < 7) {
    recs.push({
      id: 'incomplete_days',
      severity: 'warning',
      title: `Yalnızca ${summary.loggedDaysCount} gün kayıtlı`,
      body: `Eksik ${summary.missingDaysCount} gün 0 kcal açık olarak sayılmadı; ortalamalar ve net denge yalnızca kayıtlı ${summary.loggedDaysCount} gün üzerinden hesaplandı.`,
    });
  }

  // Protein consistency rules
  const proteinLowByConsistency =
    summary.proteinConsistencyPercent !== null && summary.proteinConsistencyPercent < 70;
  const proteinLowByAvg =
    summary.avgProtein !== null &&
    summary.avgGoalProtein !== null &&
    summary.avgGoalProtein > 0 &&
    summary.avgProtein < summary.avgGoalProtein * 0.85;

  if (proteinLowByConsistency || proteinLowByAvg) {
    recs.push({
      id: 'protein_low',
      severity: 'warning',
      title: 'Protein tutarlılığı hedefin altında',
      body: `Kayıtlı günlerin ${summary.proteinHitDays}/${summary.loggedDaysCount}’inde %90 hedefine ulaşıldı (ort. ${formatMacroNumber(summary.avgProtein ?? 0, 0)}g / ${formatMacroNumber(summary.avgGoalProtein ?? 0, 0)}g).`,
    });
  } else if (
    summary.proteinConsistencyPercent !== null &&
    summary.proteinConsistencyPercent >= 85 &&
    summary.loggedDaysCount >= 3
  ) {
    recs.push({
      id: 'protein_strong',
      severity: 'positive',
      title: 'Protein tutarlılığı güçlü',
      body: `Kayıtlı günlerin %${summary.proteinConsistencyPercent}’inde (%90 eşiği) protein hedefin yakalandı.`,
    });
  }

  // Calorie balance rules (require >= 2 logged days to avoid single-day noise)
  if (summary.loggedDaysCount >= 2 && summary.avgDailyBalance !== null) {
    const avgBal = summary.avgDailyBalance;
    if (avgBal <= -550) {
      recs.push({
        id: 'deficit_aggressive',
        severity: 'warning',
        title: 'Kalori açığı oldukça derin',
        body: `Kayıtlı günlerde ortalama ${formatMacroNumber(Math.abs(avgBal), 0)} kcal açık var. Toparlanma için porsiyonları hafif artırmayı değerlendirin.`,
      });
    } else if (avgBal < -150) {
      recs.push({
        id: 'deficit_moderate',
        severity: 'positive',
        title: 'Kontrollü kalori açığı',
        body: `Kayıtlı günlerde ortalama ${formatMacroNumber(Math.abs(avgBal), 0)} kcal açık ile dengeli ilerliyorsunuz.`,
      });
    } else if (Math.abs(avgBal) <= 150) {
      recs.push({
        id: 'kcal_on_target',
        severity: 'positive',
        title: 'Kalori dengesi hedefe yakın',
        body: `Günlük ortalama sapma yalnızca ${avgBal >= 0 ? '+' : '-'}${formatMacroNumber(Math.abs(avgBal), 0)} kcal.`,
      });
    } else if (avgBal < 450) {
      recs.push({
        id: 'surplus_moderate',
        severity: 'info',
        title: 'Hafif kalori fazlası',
        body: `Kayıtlı günlerde ortalama +${formatMacroNumber(avgBal, 0)} kcal fazla bulunuyor. Hacim hedefinde ideal, açık hedefinde gözden geçirin.`,
      });
    } else {
      recs.push({
        id: 'surplus_high',
        severity: 'warning',
        title: 'Kalori fazlası yüksek',
        body: `Kayıtlı günlerde ortalama +${formatMacroNumber(avgBal, 0)} kcal fazla var. Hedefinizi ve ara öğünleri kontrol edin.`,
      });
    }
  }

  // Training-day carb check
  const loggedTrainingDays = summary.days.filter(
    (d) => d.isLogged && d.goalInfo.dayType === 'training' && d.goalInfo.effectiveGoals.carb > 0
  );
  if (loggedTrainingDays.length > 0) {
    const avgTrainCarb =
      loggedTrainingDays.reduce((s, d) => s + d.totals.carb, 0) / loggedTrainingDays.length;
    const avgTrainCarbGoal =
      loggedTrainingDays.reduce((s, d) => s + d.goalInfo.effectiveGoals.carb, 0) /
      loggedTrainingDays.length;
    if (avgTrainCarb < avgTrainCarbGoal * 0.8) {
      recs.push({
        id: 'training_carb_low',
        severity: 'info',
        title: 'İdman günlerinde karbonhidrat düşük',
        body: `Antrenman günlerinde ortalama ${formatMacroNumber(avgTrainCarb, 0)}g / ${formatMacroNumber(avgTrainCarbGoal, 0)}g karbonhidrat alındı. Performans için idman öncesi/sonrası payı artırılabilir.`,
      });
    }
  }

  // Optional rapid weight drop check
  const weightDelta = getRecentWeightDelta(measurements);
  if (
    weightDelta !== null &&
    weightDelta <= -1.2 &&
    summary.avgDailyBalance !== null &&
    summary.avgDailyBalance <= -400
  ) {
    recs.push({
      id: 'rapid_weight_drop',
      severity: 'warning',
      title: 'Hızlı kilo düşüşü gözlemlendi',
      body: `Son ölçümlerde ${formatMacroNumber(Math.abs(weightDelta), 1)} kg düşüş ve derin kalori açığı birlikte görünüyor. Tempo sürdürülebilir olmayabilir.`,
    });
  }

  if (workouts.length === 0 && measurements.length === 0) {
    recs.push({
      id: 'hevy_hint',
      severity: 'info',
      title: 'Hevy & ölçüm verisi bağlı değil',
      body: 'Ayarlar bölümünden idmanlar.xlsx/CSV veya ölçümler.xlsx ekleyerek otomatik idman günü hedef kaydırmasını ve güç trendlerini açabilirsiniz.',
    });
  }

  return recs;
}

function buildSplitAverage(
  days: readonly DayNutritionBreakdown[]
): SplitNutritionAverage {
  const logged = days.filter((d) => d.isLogged);
  if (logged.length === 0) {
    return {
      dayCount: days.length,
      loggedCount: 0,
      avgKcal: null,
      avgProtein: null,
      avgCarb: null,
      avgFat: null,
    };
  }
  return {
    dayCount: days.length,
    loggedCount: logged.length,
    avgKcal: Math.round(logged.reduce((s, d) => s + d.totals.kcal, 0) / logged.length),
    avgProtein: roundMacro(
      logged.reduce((s, d) => s + d.totals.protein, 0) / logged.length,
      1
    ),
    avgCarb: roundMacro(
      logged.reduce((s, d) => s + d.totals.carb, 0) / logged.length,
      1
    ),
    avgFat: roundMacro(
      logged.reduce((s, d) => s + d.totals.fat, 0) / logged.length,
      1
    ),
  };
}

function buildMetricSummary(
  measurements: readonly BodyMeasurement[],
  accessor: (m: BodyMeasurement) => number | undefined,
  decimals: number
): MetricSummary {
  const points = measurements
    .map((m) => {
      const value = accessor(m);
      return value !== undefined && Number.isFinite(value) && value > 0
        ? { date: m.date, value }
        : null;
    })
    .filter((p): p is MetricTrendPoint => p !== null)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-14);

  if (points.length === 0) {
    return {
      latest: null,
      latestDate: null,
      delta: null,
      min: null,
      max: null,
      points: [],
    };
  }

  const first = points[0]!;
  const last = points[points.length - 1]!;
  const values = points.map((p) => p.value);
  const deltaRaw = points.length >= 2 ? last.value - first.value : null;
  const factor = 10 ** decimals;
  const delta = deltaRaw !== null ? Math.round(deltaRaw * factor) / factor : null;

  return {
    latest: last.value,
    latestDate: last.date,
    delta,
    min: Math.min(...values),
    max: Math.max(...values),
    points,
  };
}

function buildExerciseTrends(workouts: readonly WorkoutSession[]): ExerciseTrend[] {
  interface SessionExerciseAgg {
    date: string;
    maxWeightKg: number;
    maxWeightReps: number;
    bestE1RmKg: number;
    volumeKg: number;
  }

  interface ExerciseBucket {
    key: string;
    displayName: string;
    totalVolumeKg: number;
    prWeightKg: number;
    prReps: number;
    bestE1RmKg: number;
    bySession: Map<string, SessionExerciseAgg>;
  }

  const buckets = new Map<string, ExerciseBucket>();
  const chronological = [...workouts].sort((a, b) => a.date.localeCompare(b.date));

  for (const session of chronological) {
    const workingSets = session.sets.filter((s) => s.setType !== 'warmup');
    const setsToUse = workingSets.length > 0 ? workingSets : session.sets;

    for (const set of setsToUse) {
      const key = foldExerciseKey(set.exerciseName);
      if (!key) continue;

      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          key,
          displayName: set.exerciseName,
          totalVolumeKg: 0,
          prWeightKg: 0,
          prReps: 0,
          bestE1RmKg: 0,
          bySession: new Map(),
        };
        buckets.set(key, bucket);
      }

      const e1Rm =
        set.weightKg > 0 && set.reps > 0
          ? roundMacro(set.weightKg * (1 + set.reps / 30), 1)
          : set.weightKg;

      if (
        set.weightKg > bucket.prWeightKg ||
        (set.weightKg === bucket.prWeightKg && set.reps > bucket.prReps)
      ) {
        bucket.prWeightKg = set.weightKg;
        bucket.prReps = set.reps;
      }
      if (e1Rm > bucket.bestE1RmKg) {
        bucket.bestE1RmKg = e1Rm;
      }
      bucket.totalVolumeKg += Math.max(0, set.volumeKg);

      const sessionAgg = bucket.bySession.get(session.id) ?? {
        date: session.date,
        maxWeightKg: 0,
        maxWeightReps: 0,
        bestE1RmKg: 0,
        volumeKg: 0,
      };
      sessionAgg.volumeKg = roundMacro(sessionAgg.volumeKg + Math.max(0, set.volumeKg), 1);
      if (
        set.weightKg > sessionAgg.maxWeightKg ||
        (set.weightKg === sessionAgg.maxWeightKg && set.reps > sessionAgg.maxWeightReps)
      ) {
        sessionAgg.maxWeightKg = set.weightKg;
        sessionAgg.maxWeightReps = set.reps;
      }
      if (e1Rm > sessionAgg.bestE1RmKg) {
        sessionAgg.bestE1RmKg = e1Rm;
      }
      bucket.bySession.set(session.id, sessionAgg);
    }
  }

  return Array.from(buckets.values())
    .sort((a, b) => {
      if (b.bySession.size !== a.bySession.size) {
        return b.bySession.size - a.bySession.size;
      }
      return b.totalVolumeKg - a.totalVolumeKg;
    })
    .slice(0, 6)
    .map((bucket) => {
      const points: ExerciseTrendPoint[] = Array.from(bucket.bySession.values())
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-10)
        .map((s) => ({
          date: s.date,
          maxWeightKg: s.maxWeightKg,
          e1RmKg: s.bestE1RmKg,
          volumeKg: s.volumeKg,
        }));

      const firstPoint = points[0];
      const lastPoint = points[points.length - 1];
      const volumeDeltaPercent =
        points.length >= 2 && firstPoint && lastPoint && firstPoint.volumeKg > 0
          ? Math.round(((lastPoint.volumeKg - firstPoint.volumeKg) / firstPoint.volumeKg) * 100)
          : null;

      return {
        key: bucket.key,
        exerciseName: bucket.displayName,
        sessionCount: bucket.bySession.size,
        prWeightKg: bucket.prWeightKg,
        prReps: bucket.prReps,
        bestE1RmKg: bucket.bestE1RmKg,
        latestVolumeKg: lastPoint?.volumeKg ?? 0,
        volumeDeltaPercent,
        points,
      };
    });
}

export function buildHevyAndMeasurementAnalytics(
  workouts: readonly WorkoutSession[],
  measurements: readonly BodyMeasurement[],
  nutritionSummary: SevenDayNutritionSummary
): HevyAndMeasurementAnalytics {
  const sortedWorkouts = [...workouts].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.startTime ?? '').localeCompare(a.startTime ?? '');
  });

  const sortedMeasurements = [...measurements].sort((a, b) => b.date.localeCompare(a.date));

  const trainingDays = nutritionSummary.days.filter(
    (d) => d.goalInfo.dayType === 'training'
  );
  const restDays = nutritionSummary.days.filter(
    (d) => d.goalInfo.dayType !== 'training'
  );

  const pickLatestExtra = (
    field: 'bodyFatPercent' | 'chestCm' | 'armCm' | 'hipCm' | 'neckCm' | 'thighCm'
  ): number | undefined => {
    const found = sortedMeasurements.find((m) => m[field] !== undefined);
    return found?.[field];
  };

  const hasWorkouts = sortedWorkouts.length > 0;
  const hasMeasurements = sortedMeasurements.length > 0;

  return {
    hasWorkouts,
    hasMeasurements,
    hasAnyData: hasWorkouts || hasMeasurements,
    daySplit: {
      training: buildSplitAverage(trainingDays),
      rest: buildSplitAverage(restDays),
    },
    recentSessions: sortedWorkouts.slice(0, 6),
    exerciseTrends: buildExerciseTrends(sortedWorkouts),
    measurementSummary: {
      weight: buildMetricSummary(sortedMeasurements, (m) => m.weightKg, 2),
      waist: buildMetricSummary(sortedMeasurements, (m) => m.waistCm, 1),
      latestExtras: {
        bodyFatPercent: pickLatestExtra('bodyFatPercent'),
        chestCm: pickLatestExtra('chestCm'),
        armCm: pickLatestExtra('armCm'),
        hipCm: pickLatestExtra('hipCm'),
        neckCm: pickLatestExtra('neckCm'),
        thighCm: pickLatestExtra('thighCm'),
      },
      recent: sortedMeasurements.slice(0, 6),
    },
  };
}
