import type { DailyGoals } from '@/types/nutrition';
import type {
  DayModeMap,
  DayModePreference,
  EffectiveDayType,
  GoalPreset,
  GoalShiftConfig,
  ResolvedDayGoal,
  WorkoutSession,
} from '@/types/phase2';
import { roundMacro } from '@/utils/macros';

export const GOAL_PRESETS: readonly GoalPreset[] = [
  {
    id: 'cut',
    label: 'Hafif Açık',
    goals: { kcal: 2150, protein: 170, carb: 210, fat: 70 },
  },
  {
    id: 'maintain',
    label: 'Denge',
    goals: { kcal: 2400, protein: 160, carb: 260, fat: 70 },
  },
  {
    id: 'bulk',
    label: 'Hacim',
    goals: { kcal: 2650, protein: 170, carb: 325, fat: 75 },
  },
] as const;

export const DEFAULT_GOAL_SHIFT_CONFIG: GoalShiftConfig = {
  autoShiftEnabled: true,
  workoutExtraKcal: 200,
};

export function sanitizeGoalShiftConfig(
  raw: Partial<GoalShiftConfig> | null | undefined
): GoalShiftConfig {
  const autoShiftEnabled =
    typeof raw?.autoShiftEnabled === 'boolean'
      ? raw.autoShiftEnabled
      : DEFAULT_GOAL_SHIFT_CONFIG.autoShiftEnabled;

  const parsedExtra = Number(raw?.workoutExtraKcal);
  const workoutExtraKcal = Number.isFinite(parsedExtra)
    ? Math.min(1500, Math.max(0, Math.round(parsedExtra)))
    : DEFAULT_GOAL_SHIFT_CONFIG.workoutExtraKcal;

  return {
    autoShiftEnabled,
    workoutExtraKcal,
  };
}

/**
 * Splits workout-day extra calories in a carb-heavy ratio while keeping protein fixed.
 * Default +200 kcal -> +43g carb (172 kcal, ~86%) and +3g fat (27 kcal, ~14%).
 */
export function computeTrainingShiftMacros(extraKcal: number): {
  extraKcal: number;
  addedCarbG: number;
  addedFatG: number;
} {
  const safeExtra = Number.isFinite(extraKcal)
    ? Math.min(1500, Math.max(0, Math.round(extraKcal)))
    : 0;

  if (safeExtra <= 0) {
    return { extraKcal: 0, addedCarbG: 0, addedFatG: 0 };
  }

  const addedFatG = Math.round((safeExtra * 0.15) / 9);
  const remainingKcal = Math.max(0, safeExtra - addedFatG * 9);
  const addedCarbG = Math.round(remainingKcal / 4);

  return {
    extraKcal: safeExtra,
    addedCarbG,
    addedFatG,
  };
}

export function resolveEffectiveDayGoal(
  date: string,
  baseGoals: DailyGoals,
  workouts: readonly WorkoutSession[],
  dayModes: DayModeMap,
  config: GoalShiftConfig
): ResolvedDayGoal {
  const safeConfig = sanitizeGoalShiftConfig(config);
  const override = dayModes[date];
  const preference: DayModePreference =
    override === 'training' || override === 'rest' ? override : 'auto';
  const hasAnyHevyData = workouts.length > 0;
  const hasHevyWorkout = workouts.some((w) => w.date === date);

  let dayType: EffectiveDayType;
  let source: 'manual' | 'hevy' | 'default';

  if (preference === 'training') {
    dayType = 'training';
    source = 'manual';
  } else if (preference === 'rest') {
    dayType = 'rest';
    source = 'manual';
  } else if (!hasAnyHevyData) {
    dayType = 'base';
    source = 'default';
  } else if (hasHevyWorkout) {
    dayType = 'training';
    source = 'hevy';
  } else {
    dayType = 'rest';
    source = 'hevy';
  }

  const normalizedBase: DailyGoals = {
    kcal: Math.round(Math.max(0, baseGoals.kcal)),
    protein: roundMacro(baseGoals.protein, 1),
    carb: roundMacro(baseGoals.carb, 1),
    fat: roundMacro(baseGoals.fat, 1),
  };

  if (safeConfig.autoShiftEnabled && dayType === 'training' && safeConfig.workoutExtraKcal > 0) {
    const { extraKcal, addedCarbG, addedFatG } = computeTrainingShiftMacros(
      safeConfig.workoutExtraKcal
    );
    return {
      date,
      dayType,
      preference,
      source,
      hasHevyWorkout,
      baseGoals: normalizedBase,
      effectiveGoals: {
        kcal: normalizedBase.kcal + extraKcal,
        protein: normalizedBase.protein,
        carb: roundMacro(normalizedBase.carb + addedCarbG, 1),
        fat: roundMacro(normalizedBase.fat + addedFatG, 1),
      },
      shiftAppliedKcal: extraKcal,
      addedCarbG,
      addedFatG,
    };
  }

  return {
    date,
    dayType,
    preference,
    source,
    hasHevyWorkout,
    baseGoals: normalizedBase,
    effectiveGoals: { ...normalizedBase },
    shiftAppliedKcal: 0,
    addedCarbG: 0,
    addedFatG: 0,
  };
}

export function findMatchingPreset(goals: DailyGoals): GoalPreset | null {
  return (
    GOAL_PRESETS.find(
      (preset) =>
        Math.round(preset.goals.kcal) === Math.round(goals.kcal) &&
        Math.round(preset.goals.protein) === Math.round(goals.protein) &&
        Math.round(preset.goals.carb) === Math.round(goals.carb) &&
        Math.round(preset.goals.fat) === Math.round(goals.fat)
    ) ?? null
  );
}
