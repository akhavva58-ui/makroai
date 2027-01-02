import type { DailyGoals, MacroValues, MealEntry } from '@/types/nutrition';
import type {
  AnalysisPeriodDays,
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

export type { AnalysisPeriodDays };

export const ANALYSIS_PERIOD_OPTIONS: readonly AnalysisPeriodDays[] = [7, 14, 30] as const;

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
  periodDays: number;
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

export type PeriodNutritionSummary = SevenDayNutritionSummary;

export const EXPORT_REMINDER_TEXT =
  'Haftada 1 veya 2–4 haftada 1 toplu aktarım yeterli';

export interface ExerciseTrendPoint {
  date: string;
  maxWeightKg: number;
  e1RmKg: number;
  volumeKg: number;
  totalReps: number;
  setCount: number;
  maxReps: number;
}

export interface ExerciseTrend {
  key: string;
  exerciseName: string;
  sessionCount: number;
  isBodyweightOnly: boolean;
  prWeightKg: number;
  prReps: number;
  maxReps: number;
  bestE1RmKg: number;
  latestVolumeKg: number;
  latestTotalReps: number;
  latestSetCount: number;
  volumeDeltaPercent: number | null;
  repsDeltaPercent: number | null;
  points: ExerciseTrendPoint[];
}

export interface WorkoutHighlight {
  exerciseName: string;
  label: string;
  deltaPercent: number | null;
  isBodyweightOnly: boolean;
}

export interface WorkoutOverviewSummary {
  periodDays: number;
  latestSession: WorkoutSession | null;
  trainingDaysLast7: number;
  hevySessionsLast7: number;
  trainingDaysInPeriod: number;
  hevySessionsInPeriod: number;
  highlight: WorkoutHighlight | null;
}

export interface HevyNutritionContext {
  volumeTrendHeadline: string;
  volumeTrendDeltaPercent: number | null;
  recentAvgSets: number | null;
  recentAvgVolumeKg: number | null;
  nutritionContextMessage: string;
  nutritionContextSeverity: 'positive' | 'warning' | 'info';
  actionTips: string[];
  exportReminder: string;
}

export interface MetricTrendPoint {
  date: string;
  value: number;
}

export interface MetricSummary {
  scope: 'period' | 'all_time' | 'none';
  periodPointCount: number;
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
  periodDays: number;
  hasWorkouts: boolean;
  hasMeasurements: boolean;
  hasAnyData: boolean;
  exerciseTrendsScope: 'period' | 'all_time';
  sessionsInPeriodCount: number;
  workoutOverview: WorkoutOverviewSummary;
  trainingContext: HevyNutritionContext;
  daySplit: {
    training: SplitNutritionAverage;
    rest: SplitNutritionAverage;
  };
  recentSessions: WorkoutSession[];
  exerciseTrends: ExerciseTrend[];
  measurementSummary: {
    latestDate: string | null;
    missingFields: Array<'kilo' | 'bel'>;
    latestEntryMissingFields: Array<'kilo' | 'bel'>;
    weight: MetricSummary;
    waist: MetricSummary;
    latestExtras: {
      bodyFatPercent?: number;
      shoulderCm?: number;
      chestCm?: number;
      abdomenCm?: number;
      armCm?: number;
      hipCm?: number;
      neckCm?: number;
      thighCm?: number;
    };
    recent: BodyMeasurement[];
  };
}

function compareMeasurementsDesc(a: BodyMeasurement, b: BodyMeasurement): number {
  if (a.date !== b.date) return b.date.localeCompare(a.date);
  const aManual = a.source === 'manual' ? 1 : 0;
  const bManual = b.source === 'manual' ? 1 : 0;
  if (aManual !== bManual) return bManual - aManual;
  const tsA = a.updatedAt ?? a.createdAt ?? '';
  const tsB = b.updatedAt ?? b.createdAt ?? '';
  if (tsA !== tsB) return tsB.localeCompare(tsA);
  return b.id.localeCompare(a.id);
}

function compareMeasurementsAsc(a: BodyMeasurement, b: BodyMeasurement): number {
  return -compareMeasurementsDesc(a, b);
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

export function buildPeriodNutritionSummary(params: {
  endDate: string;
  periodDays: AnalysisPeriodDays;
  entries: readonly MealEntry[];
  baseGoals: DailyGoals;
  workouts: readonly WorkoutSession[];
  dayModes: DayModeMap;
  goalShiftConfig: GoalShiftConfig;
}): SevenDayNutritionSummary {
  const { endDate, entries, baseGoals, workouts, dayModes, goalShiftConfig } = params;
  const safePeriod: AnalysisPeriodDays =
    params.periodDays === 14 ? 14 : params.periodDays === 30 ? 30 : 7;
  const startDate = shiftLocalDate(endDate, -(safePeriod - 1));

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
  for (let i = -(safePeriod - 1); i <= 0; i += 1) {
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
  const missingDaysCount = safePeriod - loggedDaysCount;

  if (loggedDaysCount === 0) {
    return {
      periodDays: safePeriod,
      startDate,
      endDate,
      days,
      loggedDaysCount: 0,
      missingDaysCount: safePeriod,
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
    periodDays: safePeriod,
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

export function buildSevenDayNutritionSummary(params: {
  endDate: string;
  entries: readonly MealEntry[];
  baseGoals: DailyGoals;
  workouts: readonly WorkoutSession[];
  dayModes: DayModeMap;
  goalShiftConfig: GoalShiftConfig;
}): SevenDayNutritionSummary {
  return buildPeriodNutritionSummary({
    ...params,
    periodDays: 7,
  });
}

function getRecentWeightDelta(
  measurements: readonly BodyMeasurement[],
  periodDays: number,
  endDate: string
): number | null {
  const allWithWeight = measurements
    .filter((m) => m.weightKg !== undefined && m.weightKg > 0)
    .sort(compareMeasurementsAsc);
  const upToEndDate = allWithWeight.filter((m) => m.date <= endDate);
  const withWeight = upToEndDate.length >= 2 ? upToEndDate : allWithWeight;
  if (withWeight.length < 2) return null;

  const latest = withWeight[withWeight.length - 1]!;
  const latestMs = parseLocalDateString(latest.date).getTime();
  const maxSpanDays = Math.max(14, periodDays);

  const windowStart = withWeight.find((m) => {
    const diffDays = (latestMs - parseLocalDateString(m.date).getTime()) / 86400000;
    return diffDays >= 3 && diffDays <= maxSpanDays;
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
  const periodDays = summary.periodDays || summary.days.length || 7;

  if (summary.loggedDaysCount === 0) {
    recs.push({
      id: 'no_data',
      severity: 'info',
      title: `Henüz ${periodDays} günlük öğün kaydı yok`,
      body: 'Analiz ve deterministik önerilerin oluşması için ana ekrandan en az bir günlük öğün ekleyin.',
    });
    return recs;
  }

  if (summary.loggedDaysCount < periodDays) {
    recs.push({
      id: 'incomplete_days',
      severity: 'warning',
      title: `Yalnızca ${summary.loggedDaysCount} gün kayıtlı`,
      body: `Son ${periodDays} günde eksik ${summary.missingDaysCount} gün 0 kcal açık olarak sayılmadı; ortalamalar ve net denge yalnızca kayıtlı ${summary.loggedDaysCount} gün üzerinden hesaplandı.`,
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
  const weightDelta = getRecentWeightDelta(measurements, periodDays, summary.endDate);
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
  startDate: string,
  endDate: string,
  accessor: (m: BodyMeasurement) => number | undefined,
  decimals: number
): MetricSummary {
  const allPoints = [...measurements]
    .sort(compareMeasurementsAsc)
    .map((m) => {
      const value = accessor(m);
      return value !== undefined && Number.isFinite(value) && value > 0
        ? { date: m.date, value }
        : null;
    })
    .filter((p): p is MetricTrendPoint => p !== null);

  const periodPoints = allPoints.filter((p) => p.date >= startDate && p.date <= endDate);

  if (allPoints.length === 0) {
    return {
      scope: 'none',
      periodPointCount: 0,
      latest: null,
      latestDate: null,
      delta: null,
      min: null,
      max: null,
      points: [],
    };
  }

  const scope: 'period' | 'all_time' = periodPoints.length > 0 ? 'period' : 'all_time';
  const points = scope === 'period' ? periodPoints : allPoints.slice(-14);

  const first = points[0]!;
  const last = points[points.length - 1]!;
  const values = points.map((p) => p.value);
  const deltaRaw = points.length >= 2 ? last.value - first.value : null;
  const factor = 10 ** decimals;
  const delta = deltaRaw !== null ? Math.round(deltaRaw * factor) / factor : null;

  return {
    scope,
    periodPointCount: periodPoints.length,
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
    totalReps: number;
    setCount: number;
    maxReps: number;
  }

  interface ExerciseBucket {
    key: string;
    displayName: string;
    totalVolumeKg: number;
    totalReps: number;
    prWeightKg: number;
    prReps: number;
    maxReps: number;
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
          totalReps: 0,
          prWeightKg: 0,
          prReps: 0,
          maxReps: 0,
          bestE1RmKg: 0,
          bySession: new Map(),
        };
        buckets.set(key, bucket);
      }

      const safeReps = Math.max(0, Math.round(Number.isFinite(set.reps) ? set.reps : 0));
      const e1Rm =
        set.weightKg > 0 && safeReps > 0
          ? roundMacro(set.weightKg * (1 + safeReps / 30), 1)
          : set.weightKg;

      if (
        set.weightKg > bucket.prWeightKg ||
        (set.weightKg === bucket.prWeightKg && safeReps > bucket.prReps)
      ) {
        bucket.prWeightKg = set.weightKg;
        bucket.prReps = safeReps;
      }
      if (safeReps > bucket.maxReps) {
        bucket.maxReps = safeReps;
      }
      if (e1Rm > bucket.bestE1RmKg) {
        bucket.bestE1RmKg = e1Rm;
      }
      bucket.totalVolumeKg += Math.max(0, set.volumeKg);
      bucket.totalReps += safeReps;

      const sessionAgg = bucket.bySession.get(session.id) ?? {
        date: session.date,
        maxWeightKg: 0,
        maxWeightReps: 0,
        bestE1RmKg: 0,
        volumeKg: 0,
        totalReps: 0,
        setCount: 0,
        maxReps: 0,
      };
      sessionAgg.volumeKg = roundMacro(sessionAgg.volumeKg + Math.max(0, set.volumeKg), 1);
      sessionAgg.totalReps += safeReps;
      sessionAgg.setCount += 1;
      if (safeReps > sessionAgg.maxReps) {
        sessionAgg.maxReps = safeReps;
      }
      if (
        set.weightKg > sessionAgg.maxWeightKg ||
        (set.weightKg === sessionAgg.maxWeightKg && safeReps > sessionAgg.maxWeightReps)
      ) {
        sessionAgg.maxWeightKg = set.weightKg;
        sessionAgg.maxWeightReps = safeReps;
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
      if (b.totalVolumeKg !== a.totalVolumeKg) {
        return b.totalVolumeKg - a.totalVolumeKg;
      }
      return b.totalReps - a.totalReps;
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
          totalReps: s.totalReps,
          setCount: s.setCount,
          maxReps: s.maxReps,
        }));

      const firstPoint = points[0];
      const lastPoint = points[points.length - 1];
      const isBodyweightOnly = bucket.prWeightKg <= 0;
      const volumeDeltaPercent =
        points.length >= 2 && firstPoint && lastPoint && firstPoint.volumeKg > 0
          ? Math.round(((lastPoint.volumeKg - firstPoint.volumeKg) / firstPoint.volumeKg) * 100)
          : null;
      const repsDeltaPercent =
        points.length >= 2 && firstPoint && lastPoint && firstPoint.totalReps > 0
          ? Math.round(((lastPoint.totalReps - firstPoint.totalReps) / firstPoint.totalReps) * 100)
          : null;

      return {
        key: bucket.key,
        exerciseName: bucket.displayName,
        sessionCount: bucket.bySession.size,
        isBodyweightOnly,
        prWeightKg: bucket.prWeightKg,
        prReps: bucket.prReps,
        maxReps: bucket.maxReps,
        bestE1RmKg: bucket.bestE1RmKg,
        latestVolumeKg: lastPoint?.volumeKg ?? 0,
        latestTotalReps: lastPoint?.totalReps ?? 0,
        latestSetCount: lastPoint?.setCount ?? 0,
        volumeDeltaPercent,
        repsDeltaPercent,
        points,
      };
    });
}

function buildWorkoutHighlight(
  exerciseTrends: readonly ExerciseTrend[]
): WorkoutHighlight | null {
  if (exerciseTrends.length === 0) return null;

  const getDelta = (t: ExerciseTrend): number | null =>
    t.isBodyweightOnly ? t.repsDeltaPercent : t.volumeDeltaPercent;

  const withDelta = exerciseTrends.filter((t) => getDelta(t) !== null);
  let chosen: ExerciseTrend;

  if (withDelta.length > 0) {
    const positives = withDelta.filter((t) => (getDelta(t) ?? 0) > 0);
    const pool = positives.length > 0 ? positives : withDelta;
    chosen = [...pool].sort((a, b) => {
      const da = getDelta(a) ?? 0;
      const db = getDelta(b) ?? 0;
      if (positives.length > 0 && db !== da) return db - da;
      if (positives.length === 0 && Math.abs(db) !== Math.abs(da)) {
        return Math.abs(db) - Math.abs(da);
      }
      if (b.sessionCount !== a.sessionCount) return b.sessionCount - a.sessionCount;
      return b.bestE1RmKg - a.bestE1RmKg;
    })[0]!;
  } else {
    chosen = [...exerciseTrends].sort((a, b) => {
      if (b.bestE1RmKg !== a.bestE1RmKg) return b.bestE1RmKg - a.bestE1RmKg;
      if (b.sessionCount !== a.sessionCount) return b.sessionCount - a.sessionCount;
      return b.maxReps - a.maxReps;
    })[0]!;
  }

  const delta = getDelta(chosen);
  let label: string;
  if (chosen.isBodyweightOnly) {
    if (delta !== null) {
      label = `${chosen.exerciseName}: ${chosen.maxReps} tekrar (${delta > 0 ? '+' : ''}%${delta} tekrar)`;
    } else {
      label = `${chosen.exerciseName}: ${chosen.maxReps} tekrar (${chosen.sessionCount} seans)`;
    }
  } else if (delta !== null) {
    label = `${chosen.exerciseName}: ${formatMacroNumber(chosen.prWeightKg, 1)} kg × ${chosen.prReps} (hacim ${delta > 0 ? '+' : ''}%${delta})`;
  } else {
    label = `${chosen.exerciseName}: PR ${formatMacroNumber(chosen.prWeightKg, 1)} kg × ${chosen.prReps}`;
  }

  return {
    exerciseName: chosen.exerciseName,
    label,
    deltaPercent: delta,
    isBodyweightOnly: chosen.isBodyweightOnly,
  };
}

function buildHevyNutritionContext(
  contextWorkouts: readonly WorkoutSession[],
  nutritionSummary: SevenDayNutritionSummary
): HevyNutritionContext {
  const periodDays = nutritionSummary.periodDays || nutritionSummary.days.length || 7;
  const maxRecent = periodDays === 30 ? 12 : periodDays === 14 ? 8 : 6;
  const recent = contextWorkouts.slice(0, maxRecent);
  const recentAvgSets =
    recent.length > 0
      ? roundMacro(recent.reduce((s, w) => s + w.totalSets, 0) / recent.length, 1)
      : null;
  const recentAvgVolumeKg =
    recent.length > 0
      ? Math.round(recent.reduce((s, w) => s + w.totalVolumeKg, 0) / recent.length)
      : null;

  let volumeTrendHeadline = 'Henüz antrenman kaydı yok; yalnızca ölçüm verisi mevcut.';
  let volumeTrendDeltaPercent: number | null = null;
  let trendDirection: 'rising' | 'falling' | 'steady' | 'none' = 'none';

  if (recent.length === 1) {
    const only = recent[0]!;
    const volText =
      only.totalVolumeKg > 0
        ? ` · ${formatMacroNumber(only.totalVolumeKg, 0)} kg hacim`
        : '';
    volumeTrendHeadline = `Son kayıt: ${only.title} (${only.totalSets} set${volText}). Eğilim için en az 2 antrenman gerekir.`;
  } else if (recent.length >= 2) {
    const splitIdx = recent.length >= 4 ? Math.floor(recent.length / 2) : 1;
    const newerSlice = recent.slice(0, splitIdx);
    const olderSlice = recent.slice(splitIdx);

    const newerAvgVol =
      newerSlice.reduce((s, w) => s + w.totalVolumeKg, 0) / newerSlice.length;
    const olderAvgVol =
      olderSlice.reduce((s, w) => s + w.totalVolumeKg, 0) / olderSlice.length;

    const newerAvgSets =
      newerSlice.reduce((s, w) => s + w.totalSets, 0) / newerSlice.length;
    const olderAvgSets =
      olderSlice.reduce((s, w) => s + w.totalSets, 0) / olderSlice.length;

    if (olderAvgVol > 0) {
      volumeTrendDeltaPercent = Math.round(((newerAvgVol - olderAvgVol) / olderAvgVol) * 100);
      if (volumeTrendDeltaPercent >= 5) {
        trendDirection = 'rising';
        volumeTrendHeadline = `Son ${recent.length} idmanda hacim eğilimi yükselişte (+%${volumeTrendDeltaPercent}).`;
      } else if (volumeTrendDeltaPercent <= -5) {
        trendDirection = 'falling';
        volumeTrendHeadline = `Son ${recent.length} idmanda hacim eğilimi düşüşte (%${volumeTrendDeltaPercent}).`;
      } else {
        trendDirection = 'steady';
        volumeTrendHeadline = `Son ${recent.length} idmanda hacim eğilimi dengeli (${volumeTrendDeltaPercent > 0 ? '+' : ''}%${volumeTrendDeltaPercent}).`;
      }
    } else if (olderAvgSets > 0) {
      volumeTrendDeltaPercent = Math.round(((newerAvgSets - olderAvgSets) / olderAvgSets) * 100);
      if (volumeTrendDeltaPercent >= 5) {
        trendDirection = 'rising';
        volumeTrendHeadline = `Son ${recent.length} idmanda set sayısı artışta (+%${volumeTrendDeltaPercent}).`;
      } else if (volumeTrendDeltaPercent <= -5) {
        trendDirection = 'falling';
        volumeTrendHeadline = `Son ${recent.length} idmanda set sayısı düşüşte (%${volumeTrendDeltaPercent}).`;
      } else {
        trendDirection = 'steady';
        volumeTrendHeadline = `Son ${recent.length} idmanda set sayısı dengeli (${volumeTrendDeltaPercent > 0 ? '+' : ''}%${volumeTrendDeltaPercent}).`;
      }
    } else {
      trendDirection = 'steady';
      volumeTrendHeadline = `Son ${recent.length} idman kayıtlı; set/hacim karşılaştırması için ek veri bekleniyor.`;
    }
  }

  // Training-day nutrition context
  const trainingDays = nutritionSummary.days.filter((d) => d.goalInfo.dayType === 'training');
  const loggedTrainingDays = trainingDays.filter((d) => d.isLogged);
  const missingTrainingCount = trainingDays.length - loggedTrainingDays.length;

  let nutritionContextMessage: string;
  let nutritionContextSeverity: 'positive' | 'warning' | 'info' = 'info';
  const actionTips: string[] = [];

  if (trainingDays.length === 0) {
    nutritionContextSeverity = 'info';
    nutritionContextMessage = `Son ${periodDays} günde işaretlenmiş veya Hevy ile eşleşen idman günü bulunmuyor.`;
    if (contextWorkouts.length > 0) {
      actionTips.push(
        'Bugün antrenman yaptıysanız Genel sekmesinden tek tıkla idman günü işaretleyerek hedef kaydırmasını etkinleştirebilirsiniz.'
      );
    }
  } else if (loggedTrainingDays.length === 0) {
    nutritionContextSeverity = 'warning';
    nutritionContextMessage = `Son ${periodDays} gündeki ${trainingDays.length} idman gününde beslenme kaydı eksik; protein ve karbonhidrat uyumu değerlendirilemedi.`;
    actionTips.push(
      'İdman günlerinde öğünlerinizi kaydetmek toparlanma ve hedef kaydırması yorumlarını netleştirir.'
    );
  } else {
    const avgP =
      loggedTrainingDays.reduce((s, d) => s + d.totals.protein, 0) / loggedTrainingDays.length;
    const avgPGoal =
      loggedTrainingDays.reduce((s, d) => s + d.goalInfo.effectiveGoals.protein, 0) /
      loggedTrainingDays.length;
    const avgC =
      loggedTrainingDays.reduce((s, d) => s + d.totals.carb, 0) / loggedTrainingDays.length;
    const avgCGoal =
      loggedTrainingDays.reduce((s, d) => s + d.goalInfo.effectiveGoals.carb, 0) /
      loggedTrainingDays.length;

    const pPct = avgPGoal > 0 ? Math.round((avgP / avgPGoal) * 100) : 100;
    const cPct = avgCGoal > 0 ? Math.round((avgC / avgCGoal) * 100) : 100;
    const proteinOk = pPct >= 90;
    const carbOk = cPct >= 85;
    const partialSuffix =
      missingTrainingCount > 0 ? ` (${missingTrainingCount} idman günü kayıtsız)` : '';

    if (proteinOk && carbOk) {
      nutritionContextSeverity = 'positive';
      nutritionContextMessage = `İdman günlerinde protein (%${pPct}) ve karbonhidrat (%${cPct}) uyumu güçlü${partialSuffix}.`;
    } else if (!proteinOk && !carbOk) {
      nutritionContextSeverity = 'warning';
      nutritionContextMessage = `İdman günlerinde protein (%${pPct}) ve karbonhidrat (%${cPct}) hedeflerin gerisinde${partialSuffix}.`;
      actionTips.push(
        'Antrenman sonrası öğüne protein ve karbonhidrat ekleyerek toparlanmayı destekleyin.'
      );
    } else if (!proteinOk) {
      nutritionContextSeverity = 'warning';
      nutritionContextMessage = `İdman günlerinde karbonhidrat (%${cPct}) dengeli, protein (%${pPct}) hedefin altında${partialSuffix}.`;
      actionTips.push(
        'Ana öğünlerde protein porsiyonunu hafif artırmak kas onarımını destekler.'
      );
    } else {
      nutritionContextSeverity = 'info';
      nutritionContextMessage = `İdman günlerinde protein (%${pPct}) güçlü, karbonhidrat (%${cPct}) hedefin altında${partialSuffix}.`;
      actionTips.push(
        'İdman öncesi veya sonrası karbonhidrat payını artırarak enerji ve hacim korunabilir.'
      );
    }
  }

  if (actionTips.length < 2) {
    if (trendDirection === 'falling') {
      actionTips.push(
        'Hacim/set düşüşü yorgunluk veya deload kaynaklıysa dinlenme günlerinde kalori ve proteini koruyun.'
      );
    } else if (trendDirection === 'rising') {
      actionTips.push(
        'Artan antrenman yükünü sürdürmek için kayıtlı günlerde protein hedefine sadık kalmaya devam edin.'
      );
    } else if (trendDirection === 'steady' && actionTips.length === 0) {
      actionTips.push(
        'Mevcut hacim istikrarlı; bir sonraki fazda tekrar veya ağırlıkta küçük artış hedeflenebilir.'
      );
    }
  }

  return {
    volumeTrendHeadline,
    volumeTrendDeltaPercent,
    recentAvgSets,
    recentAvgVolumeKg,
    nutritionContextMessage,
    nutritionContextSeverity,
    actionTips: actionTips.slice(0, 2),
    exportReminder: EXPORT_REMINDER_TEXT,
  };
}

export function buildHevyAndMeasurementAnalytics(
  workouts: readonly WorkoutSession[],
  measurements: readonly BodyMeasurement[],
  nutritionSummary: SevenDayNutritionSummary
): HevyAndMeasurementAnalytics {
  const periodDays = nutritionSummary.periodDays || nutritionSummary.days.length || 7;
  const recentLimit = periodDays === 30 ? 12 : periodDays === 14 ? 8 : 6;

  const sortedWorkouts = [...workouts].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.startTime ?? '').localeCompare(a.startTime ?? '');
  });

  const sortedMeasurements = [...measurements].sort(compareMeasurementsDesc);

  const trainingDays = nutritionSummary.days.filter(
    (d) => d.goalInfo.dayType === 'training'
  );
  const restDays = nutritionSummary.days.filter(
    (d) => d.goalInfo.dayType !== 'training'
  );

  const pickLatestExtra = (
    field:
      | 'bodyFatPercent'
      | 'shoulderCm'
      | 'chestCm'
      | 'abdomenCm'
      | 'armCm'
      | 'hipCm'
      | 'neckCm'
      | 'thighCm'
  ): number | undefined => {
    const found = sortedMeasurements.find((m) => m[field] !== undefined);
    return found?.[field];
  };

  const hasWorkouts = sortedWorkouts.length > 0;
  const hasMeasurements = sortedMeasurements.length > 0;
  const periodWorkouts = sortedWorkouts.filter(
    (w) => w.date >= nutritionSummary.startDate && w.date <= nutritionSummary.endDate
  );
  const exerciseTrendsScope: 'period' | 'all_time' =
    periodWorkouts.length > 0 ? 'period' : 'all_time';
  const workoutsForTrends = periodWorkouts.length > 0 ? periodWorkouts : sortedWorkouts;

  const exerciseTrends = buildExerciseTrends(workoutsForTrends);
  const weightSummary = buildMetricSummary(
    sortedMeasurements,
    nutritionSummary.startDate,
    nutritionSummary.endDate,
    (m) => m.weightKg,
    2
  );
  const waistSummary = buildMetricSummary(
    sortedMeasurements,
    nutritionSummary.startDate,
    nutritionSummary.endDate,
    (m) => m.waistCm,
    1
  );

  const missingFields: Array<'kilo' | 'bel'> = [];
  if (hasMeasurements) {
    if (weightSummary.latest === null) missingFields.push('kilo');
    if (waistSummary.latest === null) missingFields.push('bel');
  }

  const latestMeasurement = sortedMeasurements[0];
  const latestEntryMissingFields: Array<'kilo' | 'bel'> = [];
  if (latestMeasurement) {
    if (latestMeasurement.weightKg === undefined) latestEntryMissingFields.push('kilo');
    if (latestMeasurement.waistCm === undefined) latestEntryMissingFields.push('bel');
  }

  const hevySessionsInPeriod = periodWorkouts.length;
  const recentSessions =
    periodWorkouts.length > 0
      ? periodWorkouts.slice(0, recentLimit)
      : sortedWorkouts.slice(0, 6);

  return {
    periodDays,
    hasWorkouts,
    hasMeasurements,
    hasAnyData: hasWorkouts || hasMeasurements,
    exerciseTrendsScope,
    sessionsInPeriodCount: hevySessionsInPeriod,
    workoutOverview: {
      periodDays,
      latestSession: sortedWorkouts[0] ?? null,
      trainingDaysLast7: trainingDays.length,
      hevySessionsLast7: hevySessionsInPeriod,
      trainingDaysInPeriod: trainingDays.length,
      hevySessionsInPeriod,
      highlight: buildWorkoutHighlight(exerciseTrends),
    },
    trainingContext: buildHevyNutritionContext(workoutsForTrends, nutritionSummary),
    daySplit: {
      training: buildSplitAverage(trainingDays),
      rest: buildSplitAverage(restDays),
    },
    recentSessions,
    exerciseTrends,
    measurementSummary: {
      latestDate: latestMeasurement?.date ?? null,
      missingFields,
      latestEntryMissingFields,
      weight: weightSummary,
      waist: waistSummary,
      latestExtras: {
        bodyFatPercent: pickLatestExtra('bodyFatPercent'),
        shoulderCm: pickLatestExtra('shoulderCm'),
        chestCm: pickLatestExtra('chestCm'),
        abdomenCm: pickLatestExtra('abdomenCm'),
        armCm: pickLatestExtra('armCm'),
        hipCm: pickLatestExtra('hipCm'),
        neckCm: pickLatestExtra('neckCm'),
        thighCm: pickLatestExtra('thighCm'),
      },
      recent: sortedMeasurements.slice(0, 6),
    },
  };
}
