import type {
  DailyGoals,
  ImportMode,
  NutritionBackupV1,
} from '@/types/nutrition';

export type GoalPresetId = 'cut' | 'maintain' | 'bulk';

export interface GoalPreset {
  id: GoalPresetId;
  label: string;
  goals: DailyGoals;
}

export interface GoalShiftConfig {
  autoShiftEnabled: boolean;
  workoutExtraKcal: number;
}

export type DayModePreference = 'auto' | 'training' | 'rest';
export type DayModeOverride = 'training' | 'rest';
export type DayModeMap = Record<string, DayModeOverride>;
export type EffectiveDayType = 'training' | 'rest' | 'base';

export interface ResolvedDayGoal {
  date: string;
  dayType: EffectiveDayType;
  preference: DayModePreference;
  source: 'manual' | 'hevy' | 'default';
  hasHevyWorkout: boolean;
  baseGoals: DailyGoals;
  effectiveGoals: DailyGoals;
  shiftAppliedKcal: number;
  addedCarbG: number;
  addedFatG: number;
}

export type WorkoutSetType = 'normal' | 'warmup' | 'dropset' | 'failure';

export interface WorkoutSet {
  id: string;
  exerciseName: string;
  setIndex: number;
  setType: WorkoutSetType;
  weightKg: number;
  reps: number;
  volumeKg: number;
  rpe?: number;
}

export interface WorkoutSession {
  id: string;
  date: string; // YYYY-MM-DD
  title: string;
  startTime?: string; // HH:MM
  durationMinutes?: number;
  sets: WorkoutSet[];
  totalVolumeKg: number;
  totalSets: number;
  exerciseCount: number;
  sourceFile?: string;
}

export interface BodyMeasurement {
  id: string; // meas_YYYY-MM-DD
  date: string; // YYYY-MM-DD
  weightKg?: number;
  waistCm?: number;
  bodyFatPercent?: number;
  chestCm?: number;
  hipCm?: number;
  neckCm?: number;
  armCm?: number;
  thighCm?: number;
  notes?: string;
}

export interface ImportSlotMeta {
  lastImportedAt?: string;
  lastFileName?: string;
  recordCount: number;
  setCount?: number;
}

export interface HevyImportMeta {
  workouts: ImportSlotMeta;
  measurements: ImportSlotMeta;
}

export interface UpsertSummary<T> {
  items: T[];
  added: number;
  updated: number;
  unchanged: number;
}

export type RecommendationSeverity = 'info' | 'warning' | 'positive';

export interface AnalyticsRecommendation {
  id: string;
  severity: RecommendationSeverity;
  title: string;
  body: string;
}

export type AnalysisPeriodDays = 7 | 14 | 30;

export type OfflineQueueItemStatus = 'pending' | 'retrying' | 'failed';

export interface OfflineMealQueueItem {
  id: string;
  text: string;
  date: string;
  currentHour: number;
  createdAt: string;
  retryCount: number;
  retriable: boolean;
  lastAttemptAt?: string;
  lastError?: string;
  status: OfflineQueueItemStatus;
}

export interface BackupUndoSnapshot {
  createdAt: string;
  importMode: ImportMode;
  importedSummary: {
    entries: number;
    favorites: number;
    brands: number;
  };
  previousData: NutritionBackupV1;
}

