'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Dumbbell,
  Info,
  Moon,
  RotateCcw,
  Ruler,
  Scale,
  Settings,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { DayModeBadge } from '@/components/DayModeBadge';
import { MiniSparklineSvg } from '@/components/MiniSparklineSvg';
import { ToastViewport, type ToastMessage } from '@/components/ToastViewport';
import { DEFAULT_GOALS, storageService } from '@/services/storageService';
import type { DailyGoals, MealEntry } from '@/types/nutrition';
import type {
  AnalyticsRecommendation,
  BodyMeasurement,
  DayModeMap,
  DayModePreference,
  GoalShiftConfig,
  WorkoutSession,
} from '@/types/phase2';
import {
  ANALYSIS_PERIOD_OPTIONS,
  type AnalysisPeriodDays,
  buildAnalyticsRecommendations,
  buildHevyAndMeasurementAnalytics,
  buildPeriodNutritionSummary,
  EXPORT_REMINDER_TEXT,
} from '@/utils/analytics';
import {
  formatTurkishDateLabel,
  getLocalDateString,
  parseLocalDateString,
} from '@/utils/date';
import { DEFAULT_GOAL_SHIFT_CONFIG } from '@/utils/goalShift';
import { createId, formatMacroNumber } from '@/utils/macros';

export type AnalizTab = 'genel' | 'beslenme' | 'hevy';

export interface AnalizInitialData {
  todayDate?: string;
  baseGoals?: DailyGoals;
  entries?: MealEntry[];
  workouts?: WorkoutSession[];
  measurements?: BodyMeasurement[];
  dayModes?: DayModeMap;
  goalShiftConfig?: GoalShiftConfig;
}

export interface AnalizPageClientProps {
  initialTab?: AnalizTab;
  initialPeriod?: AnalysisPeriodDays;
  initialData?: AnalizInitialData;
}

const SHORT_TR_MONTHS = [
  'Oca',
  'Şub',
  'Mar',
  'Nis',
  'May',
  'Haz',
  'Tem',
  'Ağu',
  'Eyl',
  'Eki',
  'Kas',
  'Ara',
];

const SHORT_TR_DAYS = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];

function formatShortDay(dateStr: string): string {
  const dt = parseLocalDateString(dateStr);
  return `${dt.getDate()} ${SHORT_TR_MONTHS[dt.getMonth()] ?? ''}`;
}

function formatDateWithYear(dateStr: string): string {
  const dt = parseLocalDateString(dateStr);
  return `${dt.getDate()} ${SHORT_TR_MONTHS[dt.getMonth()] ?? ''} ${dt.getFullYear()}`;
}

function formatAxisDay(dateStr: string): string {
  const dt = parseLocalDateString(dateStr);
  return SHORT_TR_DAYS[dt.getDay()] ?? '';
}

function RecommendationCard({ rec }: { rec: AnalyticsRecommendation }) {
  const styles =
    rec.severity === 'positive'
      ? {
          wrap: 'border-emerald-500/25 bg-emerald-500/[0.06]',
          iconWrap: 'bg-emerald-500/15 text-emerald-300',
          title: 'text-emerald-200',
          Icon: CheckCircle2,
        }
      : rec.severity === 'warning'
        ? {
            wrap: 'border-amber-500/30 bg-amber-500/[0.07]',
            iconWrap: 'bg-amber-500/15 text-amber-300',
            title: 'text-amber-200',
            Icon: AlertTriangle,
          }
        : {
            wrap: 'border-sky-500/25 bg-sky-500/[0.06]',
            iconWrap: 'bg-sky-500/15 text-sky-300',
            title: 'text-sky-200',
            Icon: Info,
          };

  const { Icon } = styles;

  return (
    <article
      className={`min-h-0 min-w-0 overflow-x-clip rounded-2xl border p-3.5 touch-pan-y ${styles.wrap}`}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span
          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${styles.iconWrap}`}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className={`text-xs font-semibold ${styles.title}`}>{rec.title}</h3>
          <p className="mt-1 text-xs leading-relaxed text-zinc-300">{rec.body}</p>
        </div>
      </div>
    </article>
  );
}

export function AnalizPageClient({
  initialTab = 'genel',
  initialPeriod = 7,
  initialData,
}: AnalizPageClientProps) {
  const hasInitialData = initialData !== undefined;
  const fallbackToday = useMemo(() => getLocalDateString(), []);
  const todayDate = initialData?.todayDate ?? fallbackToday;

  const [activeTab, setActiveTab] = useState<AnalizTab>(initialTab);
  const [periodDays, setPeriodDays] = useState<AnalysisPeriodDays>(initialPeriod);
  const [showEmptyDays, setShowEmptyDays] = useState(false);
  const [loading, setLoading] = useState(!hasInitialData);

  const [baseGoals, setBaseGoals] = useState<DailyGoals>(
    initialData?.baseGoals ?? DEFAULT_GOALS
  );
  const [entries, setEntries] = useState<MealEntry[]>(initialData?.entries ?? []);
  const [workouts, setWorkouts] = useState<WorkoutSession[]>(
    initialData?.workouts ?? []
  );
  const [measurements, setMeasurements] = useState<BodyMeasurement[]>(
    initialData?.measurements ?? []
  );
  const [dayModes, setDayModes] = useState<DayModeMap>(
    initialData?.dayModes ?? {}
  );
  const [goalShiftConfig, setGoalShiftConfig] = useState<GoalShiftConfig>(
    initialData?.goalShiftConfig ?? DEFAULT_GOAL_SHIFT_CONFIG
  );

  const panelRef = useRef<HTMLElement | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (text: string, variant: 'success' | 'error' | 'info' = 'success') => {
      const id = createId('toast');
      setToasts((prev) => [...prev.slice(-2), { id, text, variant }]);
      const timer = window.setTimeout(() => dismissToast(id), 2800);
      toastTimersRef.current.set(id, timer);
    },
    [dismissToast]
  );

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (panelRef.current) {
      panelRef.current.scrollTop = 0;
    }
  }, [activeTab, periodDays]);

  const loadData = useCallback(async () => {
    try {
      const [
        loadedGoals,
        loadedEntries,
        loadedWorkouts,
        loadedMeasurements,
        loadedDayModes,
        loadedShiftConfig,
      ] = await Promise.all([
        storageService.getGoals(),
        storageService.getEntries(),
        storageService.getWorkouts(),
        storageService.getAllMeasurements(),
        storageService.getDayModes(),
        storageService.getGoalShiftConfig(),
      ]);

      setBaseGoals(loadedGoals);
      setEntries(loadedEntries);
      setWorkouts(loadedWorkouts);
      setMeasurements(loadedMeasurements);
      setDayModes(loadedDayModes);
      setGoalShiftConfig(loadedShiftConfig);
    } catch {
      showToast('Analiz verileri yüklenemedi.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (hasInitialData) return;
    void loadData();
  }, [hasInitialData, loadData]);

  const handleChangeDayMode = useCallback(
    async (date: string, mode: DayModePreference) => {
      try {
        const nextModes = await storageService.setDayMode(date, mode);
        setDayModes(nextModes);
        const modeText =
          mode === 'training'
            ? 'İdman günü'
            : mode === 'rest'
              ? 'Dinlenme günü'
              : 'Otomatik';
        showToast(`${formatShortDay(date)}: ${modeText} olarak ayarlandı`, 'info');
      } catch {
        showToast('Gün modu güncellenemedi.', 'error');
      }
    },
    [showToast]
  );

  const summary = useMemo(
    () =>
      buildPeriodNutritionSummary({
        endDate: todayDate,
        periodDays,
        entries,
        baseGoals,
        workouts,
        dayModes,
        goalShiftConfig,
      }),
    [todayDate, periodDays, entries, baseGoals, workouts, dayModes, goalShiftConfig]
  );

  const recommendations = useMemo(
    () => buildAnalyticsRecommendations(summary, workouts, measurements),
    [summary, workouts, measurements]
  );

  const hevyAnalytics = useMemo(
    () => buildHevyAndMeasurementAnalytics(workouts, measurements, summary),
    [workouts, measurements, summary]
  );

  const avgMacroShare = useMemo(() => {
    if (summary.loggedDaysCount === 0) return null;
    const pKcal = Math.max(0, summary.avgProtein ?? 0) * 4;
    const cKcal = Math.max(0, summary.avgCarb ?? 0) * 4;
    const fKcal = Math.max(0, summary.avgFat ?? 0) * 9;
    const total = pKcal + cKcal + fKcal;
    if (total <= 0) return null;
    const proteinPct = Math.round((pKcal / total) * 100);
    const carbPct = Math.round((cKcal / total) * 100);
    const fatPct = Math.max(0, 100 - proteinPct - carbPct);
    return { proteinPct, carbPct, fatPct };
  }, [summary]);

  const chartMaxKcal = useMemo(() => {
    const values = summary.days.flatMap((d) => [
      d.totals.kcal,
      d.goalInfo.effectiveGoals.kcal,
    ]);
    return Math.max(1000, ...values, 2400) * 1.1;
  }, [summary.days]);

  const tabs: ReadonlyArray<{ id: AnalizTab; label: string }> = [
    { id: 'genel', label: 'Genel' },
    { id: 'beslenme', label: 'Beslenme' },
    { id: 'hevy', label: 'Hevy & Ölçüm' },
  ];

  const netBalance = summary.netKcalBalance;
  const netBalanceLabel =
    netBalance === null
      ? '—'
      : netBalance < 0
        ? `${formatMacroNumber(netBalance, 0)} kcal`
        : netBalance > 0
          ? `+${formatMacroNumber(netBalance, 0)} kcal`
          : '0 kcal';

  const netBalanceSub =
    netBalance === null
      ? 'Kayıtlı gün yok'
      : netBalance < 0
        ? 'Kayıtlı günlerde net açık'
        : netBalance > 0
          ? 'Kayıtlı günlerde net fazla'
          : 'Tam denge';

  const netBalanceColor =
    netBalance === null
      ? 'text-zinc-400'
      : netBalance < -150
        ? 'text-emerald-300'
        : netBalance > 150
          ? 'text-amber-300'
          : 'text-zinc-100';

  const extraEntries: Array<{ label: string; value: string }> = [];
  const { latestExtras } = hevyAnalytics.measurementSummary;
  if (latestExtras.bodyFatPercent !== undefined) {
    extraEntries.push({
      label: 'Yağ Oranı',
      value: `%${formatMacroNumber(latestExtras.bodyFatPercent, 1)}`,
    });
  }
  if (latestExtras.shoulderCm !== undefined) {
    extraEntries.push({
      label: 'Omuz',
      value: `${formatMacroNumber(latestExtras.shoulderCm, 1)} cm`,
    });
  }
  if (latestExtras.chestCm !== undefined) {
    extraEntries.push({
      label: 'Göğüs',
      value: `${formatMacroNumber(latestExtras.chestCm, 1)} cm`,
    });
  }
  if (latestExtras.abdomenCm !== undefined) {
    extraEntries.push({
      label: 'Karın',
      value: `${formatMacroNumber(latestExtras.abdomenCm, 1)} cm`,
    });
  }
  if (latestExtras.armCm !== undefined) {
    extraEntries.push({
      label: 'Kol',
      value: `${formatMacroNumber(latestExtras.armCm, 1)} cm`,
    });
  }
  if (latestExtras.hipCm !== undefined) {
    extraEntries.push({
      label: 'Kalça',
      value: `${formatMacroNumber(latestExtras.hipCm, 1)} cm`,
    });
  }
  if (latestExtras.neckCm !== undefined) {
    extraEntries.push({
      label: 'Boyun',
      value: `${formatMacroNumber(latestExtras.neckCm, 1)} cm`,
    });
  }
  if (latestExtras.thighCm !== undefined) {
    extraEntries.push({
      label: 'Bacak',
      value: `${formatMacroNumber(latestExtras.thighCm, 1)} cm`,
    });
  }

  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-x-clip bg-[#09090b] text-zinc-100 touch-pan-y">
      <ToastViewport toasts={toasts} onDismiss={dismissToast} />

      <div className="mx-auto flex min-h-0 w-full max-w-lg min-w-0 flex-1 flex-col gap-4 px-4 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <header className="flex min-w-0 shrink-0 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              href="/"
              aria-label="Ana ekrana dön"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#121216] text-zinc-300 transition-colors hover:text-white"
            >
              <ArrowLeft className="h-4.5 w-4.5" aria-hidden="true" />
            </Link>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold tracking-tight text-zinc-50">
                Analiz Paneli
              </h1>
              <p className="flex items-center gap-1 text-xs text-zinc-400 tabular-nums">
                <Calendar className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  {formatShortDay(summary.startDate)} – {formatShortDay(summary.endDate)} ·{' '}
                  {periodDays}G
                </span>
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <Link
              href="/kompozisyon"
              aria-label="Vücut kompozisyonu"
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-2xl border border-sky-500/30 bg-sky-500/10 px-2.5 text-[11px] font-semibold text-sky-200 transition-colors hover:bg-sky-500/20"
            >
              <Ruler className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Kompozisyon</span>
            </Link>
            <Link
              href="/ayarlar"
              aria-label="Ayarlar"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#121216] text-zinc-300 transition-colors hover:text-white"
            >
              <Settings className="h-4.5 w-4.5" aria-hidden="true" />
            </Link>
          </div>
        </header>

        {/* Top 3-tab selector and compact period selector */}
        <div className="min-w-0 shrink-0 space-y-2">
          <div
            role="tablist"
            aria-label="Analiz sekmeleri"
            className="grid min-w-0 shrink-0 grid-cols-3 gap-1 rounded-2xl border border-white/[0.08] bg-[#121216] p-1"
          >
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`h-9 min-w-0 truncate rounded-xl px-2 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-emerald-500 text-zinc-950'
                      : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex min-w-0 items-center justify-between gap-2 px-0.5">
            <span className="text-[11px] font-medium text-zinc-400">Dönem</span>
            <div
              role="group"
              aria-label="Analiz dönemi"
              className="grid shrink-0 grid-cols-3 gap-1 rounded-xl border border-white/[0.08] bg-[#121216] p-0.5"
            >
              {ANALYSIS_PERIOD_OPTIONS.map((option) => {
                const selected = periodDays === option;
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setPeriodDays(option);
                      setShowEmptyDays(false);
                    }}
                    className={`h-7 min-w-[44px] rounded-lg px-2.5 text-[11px] font-semibold tabular-nums transition-colors ${
                      selected
                        ? 'bg-white/[0.14] text-zinc-50'
                        : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200'
                    }`}
                  >
                    {option}G
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {loading ? (
          <div
            className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-y-contain pb-[max(4rem,env(safe-area-inset-bottom))] touch-pan-y"
            aria-busy="true"
            aria-label="Analiz yükleniyor"
          >
            <div className="h-36 animate-pulse rounded-3xl border border-white/[0.06] bg-[#121216]" />
            <div className="h-28 animate-pulse rounded-3xl border border-white/[0.06] bg-[#121216]" />
          </div>
        ) : activeTab === 'genel' ? (
          <main
            ref={panelRef}
            role="tabpanel"
            aria-label="Genel analiz"
            className="min-h-0 min-w-0 flex-1 space-y-4 overflow-x-clip overflow-y-auto overscroll-y-contain pb-[max(4rem,env(safe-area-inset-bottom))] touch-pan-y [-webkit-overflow-scrolling:touch]"
          >
            {/* Period metric grid */}
            <section className="min-h-0 min-w-0 overflow-x-clip rounded-3xl border border-white/[0.08] bg-[#121216] p-4 touch-pan-y">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-zinc-100">
                  {periodDays} Günlük Özet
                </h2>
                <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-zinc-300 tabular-nums">
                  {summary.loggedDaysCount}/{periodDays} gün kayıtlı
                </span>
              </div>

              <div className="mt-3 grid min-w-0 grid-cols-2 gap-2.5">
                <div className="min-w-0 rounded-2xl bg-[#18181d] p-3">
                  <p className="text-[11px] text-zinc-400">Ort. Kalori</p>
                  <p className="mt-1 text-xl font-bold text-zinc-50 tabular-nums">
                    {summary.avgKcal !== null
                      ? formatMacroNumber(summary.avgKcal, 0)
                      : '—'}
                  </p>
                  <p className="mt-0.5 text-[11px] text-zinc-400 tabular-nums">
                    {summary.avgGoalKcal !== null
                      ? `Hedef ort. ${formatMacroNumber(summary.avgGoalKcal, 0)} kcal`
                      : 'Kayıt yok'}
                  </p>
                </div>

                <div className="min-w-0 rounded-2xl bg-[#18181d] p-3">
                  <p className="text-[11px] text-zinc-400">Net {periodDays}G Açık / Fazla</p>
                  <p className={`mt-1 text-xl font-bold tabular-nums ${netBalanceColor}`}>
                    {netBalanceLabel}
                  </p>
                  <p className="mt-0.5 text-[11px] text-zinc-400">{netBalanceSub}</p>
                </div>

                <div className="min-w-0 rounded-2xl bg-[#18181d] p-3">
                  <p className="text-[11px] text-sky-300/90">Protein Tutarlılığı</p>
                  <p className="mt-1 text-xl font-bold text-sky-200 tabular-nums">
                    {summary.proteinConsistencyPercent !== null
                      ? `%${summary.proteinConsistencyPercent}`
                      : '—'}
                  </p>
                  <p className="mt-0.5 text-[11px] text-zinc-400 tabular-nums">
                    {summary.loggedDaysCount > 0
                      ? `${summary.proteinHitDays}/${summary.loggedDaysCount} gün (≥ %90)`
                      : '≥ %90 hedef eşiği'}
                  </p>
                </div>

                <div className="min-w-0 rounded-2xl bg-[#18181d] p-3">
                  <p className="text-[11px] text-zinc-400">Günlük Ort. Sapma</p>
                  <p className="mt-1 text-xl font-bold text-zinc-100 tabular-nums">
                    {summary.avgDailyBalance !== null
                      ? `${summary.avgDailyBalance > 0 ? '+' : ''}${formatMacroNumber(summary.avgDailyBalance, 0)}`
                      : '—'}
                  </p>
                  <p className="mt-0.5 text-[11px] text-zinc-400">
                    {summary.avgDailyBalance !== null
                      ? 'kcal / kayıtlı gün'
                      : 'Veri bekleniyor'}
                  </p>
                </div>
              </div>

              {summary.loggedDaysCount > 0 ? (
                <div className="mt-3 grid min-w-0 grid-cols-3 gap-2 border-t border-white/[0.06] pt-3">
                  <div className="min-w-0 text-center">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-sky-300">
                      Ort. Protein
                    </p>
                    <p className="mt-0.5 text-sm font-bold text-zinc-100 tabular-nums">
                      {formatMacroNumber(summary.avgProtein ?? 0, 1)}g
                    </p>
                  </div>
                  <div className="min-w-0 text-center">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                      Ort. Karb
                    </p>
                    <p className="mt-0.5 text-sm font-bold text-zinc-100 tabular-nums">
                      {formatMacroNumber(summary.avgCarb ?? 0, 1)}g
                    </p>
                  </div>
                  <div className="min-w-0 text-center">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-rose-300">
                      Ort. Yağ
                    </p>
                    <p className="mt-0.5 text-sm font-bold text-zinc-100 tabular-nums">
                      {formatMacroNumber(summary.avgFat ?? 0, 1)}g
                    </p>
                  </div>
                </div>
              ) : null}
            </section>

            {/* Compact İdman Özeti card */}
            {(() => {
              const { latestSession, trainingDaysInPeriod, highlight } =
                hevyAnalytics.workoutOverview;
              const todayGoalInfo = summary.days[summary.days.length - 1]?.goalInfo;
              const isManualTraining = todayGoalInfo?.preference === 'training';
              const isManualRest = todayGoalInfo?.preference === 'rest';

              return (
                <section
                  aria-label="İdman özeti"
                  className="min-h-0 min-w-0 overflow-x-clip rounded-3xl border border-white/[0.08] bg-[#121216] p-4 touch-pan-y"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-400">
                        <Dumbbell className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <h2 className="text-sm font-semibold text-zinc-100">İdman Özeti</h2>
                    </div>
                    <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-zinc-300 tabular-nums">
                      Son {periodDays}g: {trainingDaysInPeriod} idman
                    </span>
                  </div>

                  <div className="mt-3 space-y-1.5 text-xs">
                    {latestSession ? (
                      <p className="min-w-0 text-zinc-200 tabular-nums">
                        <span className="font-semibold text-zinc-100">
                          {latestSession.title}
                        </span>{' '}
                        <span className="text-zinc-400">
                          · {formatDateWithYear(latestSession.date)}
                          {latestSession.totalVolumeKg > 0
                            ? ` · ${formatMacroNumber(latestSession.totalVolumeKg, 0)} kg`
                            : ` · ${latestSession.totalSets} set`}
                        </span>
                      </p>
                    ) : (
                      <p className="text-zinc-400">
                        Henüz Hevy antrenmanı içe aktarılmadı.
                      </p>
                    )}

                    {highlight ? (
                      <p className="min-w-0 text-[11px] leading-snug text-emerald-300/90 tabular-nums">
                        Öne çıkan: {highlight.label}
                      </p>
                    ) : null}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
                    {isManualTraining ? (
                      <>
                        <span className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-2.5 text-[11px] font-semibold text-emerald-300 tabular-nums">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Bugün İdman Günü işaretli</span>
                          {todayGoalInfo && todayGoalInfo.shiftAppliedKcal > 0
                            ? ` (+${formatMacroNumber(todayGoalInfo.shiftAppliedKcal, 0)} kcal)`
                            : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleChangeDayMode(todayDate, 'auto')}
                          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-white/[0.1] bg-[#18181d] px-2.5 text-[11px] font-semibold text-zinc-200 transition-colors hover:bg-white/[0.08]"
                        >
                          <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>Otomatik’e Dön</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleChangeDayMode(todayDate, 'training')}
                          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-emerald-500 px-3 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 active:scale-[0.98]"
                        >
                          <Dumbbell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Bugünü İdman Günü İşaretle</span>
                        </button>
                        {isManualRest ? (
                          <button
                            type="button"
                            onClick={() => void handleChangeDayMode(todayDate, 'auto')}
                            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-white/[0.1] bg-[#18181d] px-2.5 text-[11px] font-semibold text-zinc-200 transition-colors hover:bg-white/[0.08]"
                          >
                            <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>Otomatik’e Dön</span>
                          </button>
                        ) : null}
                      </>
                    )}
                  </div>
                </section>
              );
            })()}

            {/* Deterministic recommendations */}
            <section className="min-h-0 min-w-0 space-y-2.5 overflow-x-clip touch-pan-y">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <h2 className="text-sm font-semibold text-zinc-100">
                  Kural Tabanlı Öneriler
                </h2>
                <span className="text-[11px] text-zinc-400">Deterministik analiz</span>
              </div>
              {recommendations.map((rec) => (
                <RecommendationCard key={rec.id} rec={rec} />
              ))}
            </section>
          </main>
        ) : activeTab === 'beslenme' ? (
          <main
            ref={panelRef}
            role="tabpanel"
            aria-label="Beslenme analizi"
            className="min-h-0 min-w-0 flex-1 space-y-4 overflow-x-clip overflow-y-auto overscroll-y-contain pb-[max(4rem,env(safe-area-inset-bottom))] touch-pan-y [-webkit-overflow-scrolling:touch]"
          >
            {/* Calorie bar chart */}
            <section className="min-h-0 min-w-0 overflow-x-clip rounded-3xl border border-white/[0.08] bg-[#121216] p-4 touch-pan-y">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-zinc-100">
                  Gün Bazlı Kalori
                </h2>
                <span className="text-[11px] text-zinc-400">
                  Çizgi: Günlük hedef · {periodDays}G
                </span>
              </div>

              {periodDays === 7 ? (
                <div className="mt-4 grid h-40 min-w-0 grid-cols-7 items-stretch gap-1.5 px-0.5">
                  {summary.days.map((day) => {
                    const intakePct = day.isLogged
                      ? Math.min(100, Math.max(4, (day.totals.kcal / chartMaxKcal) * 100))
                      : 0;
                    const targetPct = Math.min(
                      96,
                      Math.max(4, (day.goalInfo.effectiveGoals.kcal / chartMaxKcal) * 100)
                    );
                    const isOver =
                      day.isLogged && day.totals.kcal > day.goalInfo.effectiveGoals.kcal;

                    return (
                      <div
                        key={day.date}
                        className="flex min-h-0 min-w-0 flex-col items-center justify-end gap-1"
                      >
                        <span className="shrink-0 text-[9px] font-medium text-zinc-400 tabular-nums">
                          {day.isLogged ? formatMacroNumber(day.totals.kcal, 0) : '—'}
                        </span>
                        <div className="relative flex min-h-0 w-full flex-1 items-end justify-center rounded-lg bg-white/[0.04]">
                          {/* Per-day target marker */}
                          <span
                            aria-hidden="true"
                            style={{ bottom: `${targetPct}%` }}
                            className="pointer-events-none absolute inset-x-0.5 h-0.5 rounded-full bg-white/45"
                          />
                          {day.isLogged ? (
                            <div
                              style={{ height: `${intakePct}%` }}
                              className={`w-full rounded-t-lg transition-all ${
                                isOver ? 'bg-orange-400/90' : 'bg-emerald-500/90'
                              }`}
                            />
                          ) : (
                            <div className="mb-1 h-4 w-3/4 rounded border border-dashed border-white/[0.15]" />
                          )}
                        </div>
                        <span className="shrink-0 text-[10px] font-medium text-zinc-400">
                          {formatAxisDay(day.date)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="mt-4 min-w-0 overflow-x-clip touch-pan-y">
                  <div
                    className={`flex h-40 min-w-0 items-stretch px-0.5 ${
                      periodDays === 14 ? 'gap-[3px]' : 'gap-[2px]'
                    }`}
                  >
                    {summary.days.map((day) => {
                      const intakePct = day.isLogged
                        ? Math.min(100, Math.max(4, (day.totals.kcal / chartMaxKcal) * 100))
                        : 0;
                      const targetPct = Math.min(
                        96,
                        Math.max(4, (day.goalInfo.effectiveGoals.kcal / chartMaxKcal) * 100)
                      );
                      const isOver =
                        day.isLogged && day.totals.kcal > day.goalInfo.effectiveGoals.kcal;

                      return (
                        <div
                          key={day.date}
                          title={`${formatShortDay(day.date)}: ${
                            day.isLogged
                              ? `${formatMacroNumber(day.totals.kcal, 0)} kcal`
                              : 'Kayıt yok'
                          }`}
                          className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-end"
                        >
                          <div className="relative flex min-h-0 w-full flex-1 items-end justify-center rounded-sm bg-white/[0.04]">
                            <span
                              aria-hidden="true"
                              style={{ bottom: `${targetPct}%` }}
                              className="pointer-events-none absolute inset-x-0 h-[1.5px] bg-white/40"
                            />
                            {day.isLogged ? (
                              <div
                                style={{ height: `${intakePct}%` }}
                                className={`w-full rounded-t-sm transition-all ${
                                  isOver ? 'bg-orange-400/90' : 'bg-emerald-500/90'
                                }`}
                              />
                            ) : (
                              <span
                                aria-hidden="true"
                                className="mb-0.5 h-1 w-full rounded-full bg-white/[0.12]"
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-1.5 flex min-w-0 items-center justify-between gap-2 text-[10px] text-zinc-400 tabular-nums">
                    <span>{formatShortDay(summary.startDate)}</span>
                    <span>
                      {formatShortDay(
                        summary.days[Math.floor((summary.days.length - 1) / 2)]?.date ??
                          summary.endDate
                      )}
                    </span>
                    <span>{formatShortDay(summary.endDate)}</span>
                  </div>
                </div>
              )}

              {/* Stacked P-K-Y macro distribution */}
              <div className="mt-4 border-t border-white/[0.06] pt-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-zinc-200">
                    P · K · Y Enerji Dağılımı
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-zinc-400">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-sky-400" />P
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-amber-400" />K
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-rose-400" />Y
                    </span>
                  </div>
                </div>

                {periodDays === 7 ? (
                  <div className="space-y-2">
                    {summary.days.map((day) => (
                      <div key={`share_${day.date}`} className="flex min-w-0 items-center gap-2">
                        <span className="w-12 shrink-0 text-[11px] font-medium text-zinc-400 tabular-nums">
                          {formatShortDay(day.date)}
                        </span>
                        {day.isLogged ? (
                          <div className="flex h-2.5 min-w-0 flex-1 overflow-clip rounded-full bg-white/[0.06]">
                            <div
                              style={{ width: `${day.macroShare.proteinPct}%` }}
                              className="h-full bg-sky-400"
                              title={`Protein %${day.macroShare.proteinPct}`}
                            />
                            <div
                              style={{ width: `${day.macroShare.carbPct}%` }}
                              className="h-full bg-amber-400"
                              title={`Karb %${day.macroShare.carbPct}`}
                            />
                            <div
                              style={{ width: `${day.macroShare.fatPct}%` }}
                              className="h-full bg-rose-400"
                              title={`Yağ %${day.macroShare.fatPct}`}
                            />
                          </div>
                        ) : (
                          <div className="flex h-2.5 min-w-0 flex-1 items-center rounded-full border border-dashed border-white/[0.12] px-2" />
                        )}
                        <span className="w-20 shrink-0 text-right text-[10px] text-zinc-400 tabular-nums">
                          {day.isLogged
                            ? `${day.macroShare.proteinPct}/${day.macroShare.carbPct}/${day.macroShare.fatPct}%`
                            : 'Kayıt yok'}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {avgMacroShare ? (
                      <div className="flex min-w-0 items-center gap-2 rounded-xl bg-white/[0.04] px-2 py-1.5">
                        <span className="w-16 shrink-0 text-[11px] font-semibold text-zinc-200">
                          Dönem Ort.
                        </span>
                        <div className="flex h-2.5 min-w-0 flex-1 overflow-clip rounded-full bg-white/[0.06]">
                          <div
                            style={{ width: `${avgMacroShare.proteinPct}%` }}
                            className="h-full bg-sky-400"
                          />
                          <div
                            style={{ width: `${avgMacroShare.carbPct}%` }}
                            className="h-full bg-amber-400"
                          />
                          <div
                            style={{ width: `${avgMacroShare.fatPct}%` }}
                            className="h-full bg-rose-400"
                          />
                        </div>
                        <span className="w-20 shrink-0 text-right text-[10px] font-semibold text-zinc-200 tabular-nums">
                          {avgMacroShare.proteinPct}/{avgMacroShare.carbPct}/{avgMacroShare.fatPct}%
                        </span>
                      </div>
                    ) : null}

                    {[...summary.days]
                      .reverse()
                      .filter((d) => d.isLogged)
                      .slice(0, 14)
                      .map((day) => (
                        <div key={`share_${day.date}`} className="flex min-w-0 items-center gap-2">
                          <span className="w-16 shrink-0 text-[11px] font-medium text-zinc-400 tabular-nums">
                            {formatShortDay(day.date)}
                          </span>
                          <div className="flex h-2.5 min-w-0 flex-1 overflow-clip rounded-full bg-white/[0.06]">
                            <div
                              style={{ width: `${day.macroShare.proteinPct}%` }}
                              className="h-full bg-sky-400"
                              title={`Protein %${day.macroShare.proteinPct}`}
                            />
                            <div
                              style={{ width: `${day.macroShare.carbPct}%` }}
                              className="h-full bg-amber-400"
                              title={`Karb %${day.macroShare.carbPct}`}
                            />
                            <div
                              style={{ width: `${day.macroShare.fatPct}%` }}
                              className="h-full bg-rose-400"
                              title={`Yağ %${day.macroShare.fatPct}`}
                            />
                          </div>
                          <span className="w-20 shrink-0 text-right text-[10px] text-zinc-400 tabular-nums">
                            {day.macroShare.proteinPct}/{day.macroShare.carbPct}/{day.macroShare.fatPct}%
                          </span>
                        </div>
                      ))}

                    {summary.loggedDaysCount === 0 ? (
                      <p className="text-[11px] text-zinc-400">
                        Bu dönemde henüz öğün kaydı bulunmuyor.
                      </p>
                    ) : null}
                    {summary.missingDaysCount > 0 ? (
                      <p className="text-[10px] text-zinc-500 tabular-nums">
                        {summary.missingDaysCount} kayıtsız gün hariç tutuldu
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            </section>

            {/* Day-by-day breakdown cards */}
            {(() => {
              const reversedDays = [...summary.days].reverse();
              const isCollapsiblePeriod = periodDays > 7;
              const isImportantDay = (day: (typeof reversedDays)[number]) =>
                day.isLogged ||
                day.date === todayDate ||
                day.goalInfo.dayType === 'training' ||
                day.goalInfo.source === 'manual';
              const visibleDays =
                isCollapsiblePeriod && !showEmptyDays
                  ? reversedDays.filter(isImportantDay)
                  : reversedDays;
              const hiddenEmptyCount = reversedDays.filter((d) => !isImportantDay(d)).length;

              return (
                <section className="min-h-0 min-w-0 space-y-2.5 overflow-x-clip touch-pan-y">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <h2 className="text-sm font-semibold text-zinc-100">
                      Gün Kırılımı & Hedef Sapması
                    </h2>
                    {isCollapsiblePeriod && hiddenEmptyCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setShowEmptyDays((prev) => !prev)}
                        className="rounded-lg bg-white/[0.06] px-2.5 py-1 text-[10px] font-semibold text-zinc-300 transition-colors hover:bg-white/[0.12] hover:text-zinc-100 tabular-nums"
                      >
                        {showEmptyDays
                          ? 'Kayıtsız günleri gizle'
                          : `Kayıtsız günleri göster (${hiddenEmptyCount})`}
                      </button>
                    ) : null}
                  </div>

                  {visibleDays.map((day) => {
                    const dev = day.kcalDeviationPercent;
                    const devTone =
                      dev === null
                        ? 'bg-white/[0.06] text-zinc-400'
                        : dev > 10
                          ? 'bg-orange-500/15 text-orange-300'
                          : dev < -15
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-emerald-500/15 text-emerald-300';

                    return (
                      <article
                        key={`card_${day.date}`}
                        className="min-h-0 min-w-0 overflow-x-clip rounded-2xl border border-white/[0.08] bg-[#121216] p-3.5 touch-pan-y"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-xs font-semibold text-zinc-100">
                                {formatTurkishDateLabel(day.date, todayDate)}
                              </h3>
                              <span
                                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${devTone}`}
                              >
                                {dev === null
                                  ? 'Kayıt yok'
                                  : `${dev > 0 ? '+' : ''}%${dev}`}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-zinc-400 tabular-nums">
                              {day.isLogged ? (
                                <>
                                  <span className="font-semibold text-zinc-100">
                                    {formatMacroNumber(day.totals.kcal, 0)}
                                  </span>{' '}
                                  / {formatMacroNumber(day.goalInfo.effectiveGoals.kcal, 0)} kcal
                                </>
                              ) : (
                                `Hedef: ${formatMacroNumber(day.goalInfo.effectiveGoals.kcal, 0)} kcal (hesaba katılmadı)`
                              )}
                            </p>
                          </div>

                          <div className="min-w-0">
                            <DayModeBadge
                              goalInfo={day.goalInfo}
                              onChangeMode={(mode) => void handleChangeDayMode(day.date, mode)}
                              compact
                            />
                          </div>
                        </div>

                        {day.isLogged ? (
                          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-white/[0.06] pt-2 text-[11px] tabular-nums">
                            <span className="text-sky-300">
                              P {formatMacroNumber(day.totals.protein, 1)} /{' '}
                              {formatMacroNumber(day.goalInfo.effectiveGoals.protein, 0)}g
                            </span>
                            <span className="text-amber-300">
                              K {formatMacroNumber(day.totals.carb, 1)} /{' '}
                              {formatMacroNumber(day.goalInfo.effectiveGoals.carb, 0)}g
                            </span>
                            <span className="text-rose-300">
                              Y {formatMacroNumber(day.totals.fat, 1)} /{' '}
                              {formatMacroNumber(day.goalInfo.effectiveGoals.fat, 0)}g
                            </span>
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                </section>
              );
            })()}
          </main>
        ) : (
          <main
            ref={panelRef}
            role="tabpanel"
            aria-label="Hevy ve ölçüm analizi"
            className="min-h-0 min-w-0 flex-1 space-y-4 overflow-x-clip overflow-y-auto overscroll-y-contain pb-[max(4rem,env(safe-area-inset-bottom))] touch-pan-y [-webkit-overflow-scrolling:touch]"
          >
            {!hevyAnalytics.hasAnyData ? (
              <section className="min-h-0 min-w-0 overflow-x-clip rounded-3xl border border-dashed border-white/[0.12] bg-[#101014] px-5 py-10 text-center touch-pan-y">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/12 text-emerald-400">
                  <Activity className="h-6 w-6" aria-hidden="true" />
                </div>
                <h2 className="mt-3 text-base font-semibold text-zinc-100">
                  Henüz Hevy veya ölçüm verisi yok
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                  Ayarlar sayfasından <span className="text-zinc-200">idmanlar.xlsx</span> /
                  Hevy CSV ve <span className="text-zinc-200">ölçümler.xlsx</span>{' '}
                  dosyalarınızı cihazınızda (sunucuya göndermeden) içe aktarabilirsiniz.
                </p>
                <p className="mt-2 text-[11px] text-zinc-500">{EXPORT_REMINDER_TEXT}</p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <Link
                    href="/ayarlar#hevy-import"
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
                  >
                    <Settings className="h-4 w-4" aria-hidden="true" />
                    Ayarlar’a Git
                  </Link>
                  <Link
                    href="/kompozisyon"
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-sky-500/35 bg-sky-500/12 px-4 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-500/20"
                  >
                    <Ruler className="h-4 w-4" aria-hidden="true" />
                    Kompozisyon & Manuel Ölçüm
                  </Link>
                </div>
              </section>
            ) : (
              <>
                {/* Top Card: Son İdman + Beslenme Bağlamı & Öneriler */}
                {(() => {
                  const ctx = hevyAnalytics.trainingContext;
                  const ctxTone =
                    ctx.nutritionContextSeverity === 'positive'
                      ? 'border-emerald-500/25 bg-emerald-500/[0.07] text-emerald-200'
                      : ctx.nutritionContextSeverity === 'warning'
                        ? 'border-amber-500/30 bg-amber-500/[0.07] text-amber-200'
                        : 'border-sky-500/25 bg-sky-500/[0.07] text-sky-200';
                  const CtxIcon =
                    ctx.nutritionContextSeverity === 'positive'
                      ? CheckCircle2
                      : ctx.nutritionContextSeverity === 'warning'
                        ? AlertTriangle
                        : Info;

                  return (
                    <section
                      aria-label="Son idman ve beslenme bağlamı"
                      className="min-h-0 min-w-0 overflow-x-clip rounded-3xl border border-white/[0.08] bg-[#121216] p-4 touch-pan-y"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <h2 className="min-w-0 flex-1 text-sm font-semibold text-zinc-100">
                          Son İdman + Beslenme Bağlamı & Öneriler
                        </h2>
                        {ctx.volumeTrendDeltaPercent !== null ? (
                          <span
                            className={`inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                              ctx.volumeTrendDeltaPercent >= 0
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {ctx.volumeTrendDeltaPercent >= 0 ? (
                              <TrendingUp className="h-3 w-3" aria-hidden="true" />
                            ) : (
                              <TrendingDown className="h-3 w-3" aria-hidden="true" />
                            )}
                            {ctx.volumeTrendDeltaPercent > 0
                              ? `+%${ctx.volumeTrendDeltaPercent}`
                              : `%${ctx.volumeTrendDeltaPercent}`}
                          </span>
                        ) : null}
                      </div>

                      <p className="mt-2 text-xs leading-relaxed text-zinc-200 tabular-nums">
                        {ctx.volumeTrendHeadline}
                      </p>

                      {ctx.recentAvgSets !== null ? (
                        <p className="mt-1 text-[11px] text-zinc-400 tabular-nums">
                          Ort. {formatMacroNumber(ctx.recentAvgSets, 1)} set
                          {ctx.recentAvgVolumeKg !== null && ctx.recentAvgVolumeKg > 0
                            ? ` · ${formatMacroNumber(ctx.recentAvgVolumeKg, 0)} kg hacim / antrenman`
                            : ''}
                        </p>
                      ) : null}

                      <div
                        className={`mt-3 flex min-w-0 items-start gap-2 rounded-2xl border p-3 text-xs leading-relaxed ${ctxTone}`}
                      >
                        <CtxIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        <p className="min-w-0 flex-1">{ctx.nutritionContextMessage}</p>
                      </div>

                      {ctx.actionTips.length > 0 ? (
                        <ul className="mt-2.5 space-y-1.5 text-[11px] leading-snug text-zinc-300">
                          {ctx.actionTips.map((tip) => (
                            <li key={tip} className="flex min-w-0 items-start gap-2">
                              <span
                                aria-hidden="true"
                                className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"
                              />
                              <span className="min-w-0 flex-1">{tip}</span>
                            </li>
                          ))}
                        </ul>
                      ) : null}

                      <p className="mt-3 border-t border-white/[0.06] pt-2.5 text-[11px] text-zinc-400">
                        {ctx.exportReminder}
                      </p>
                    </section>
                  );
                })()}

                {/* Training vs Rest Day Split */}
                <section className="min-h-0 min-w-0 overflow-x-clip rounded-3xl border border-white/[0.08] bg-[#121216] p-4 touch-pan-y">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    İdman / Dinlenme Günü Kırılımı ({periodDays} Gün)
                  </h2>
                  <div className="mt-3 grid min-w-0 grid-cols-2 gap-2.5">
                    <div className="min-w-0 rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.05] p-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                        <Dumbbell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>İdman Günü</span>
                      </div>
                      <p className="mt-1 text-lg font-bold text-zinc-50 tabular-nums">
                        {hevyAnalytics.daySplit.training.avgKcal !== null
                          ? `${formatMacroNumber(hevyAnalytics.daySplit.training.avgKcal, 0)} kcal`
                          : '—'}
                      </p>
                      <p className="text-[10px] text-zinc-400 tabular-nums">
                        {hevyAnalytics.daySplit.training.dayCount} gün ·{' '}
                        {hevyAnalytics.daySplit.training.loggedCount} kayıtlı
                      </p>
                      {hevyAnalytics.daySplit.training.avgProtein !== null ? (
                        <p className="mt-1.5 text-[10px] text-zinc-300 tabular-nums">
                          P {formatMacroNumber(hevyAnalytics.daySplit.training.avgProtein, 0)}g · K{' '}
                          {formatMacroNumber(hevyAnalytics.daySplit.training.avgCarb ?? 0, 0)}g · Y{' '}
                          {formatMacroNumber(hevyAnalytics.daySplit.training.avgFat ?? 0, 0)}g
                        </p>
                      ) : null}
                    </div>

                    <div className="min-w-0 rounded-2xl border border-sky-500/20 bg-sky-500/[0.05] p-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-300">
                        <Moon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Dinlenme / Baz</span>
                      </div>
                      <p className="mt-1 text-lg font-bold text-zinc-50 tabular-nums">
                        {hevyAnalytics.daySplit.rest.avgKcal !== null
                          ? `${formatMacroNumber(hevyAnalytics.daySplit.rest.avgKcal, 0)} kcal`
                          : '—'}
                      </p>
                      <p className="text-[10px] text-zinc-400 tabular-nums">
                        {hevyAnalytics.daySplit.rest.dayCount} gün ·{' '}
                        {hevyAnalytics.daySplit.rest.loggedCount} kayıtlı
                      </p>
                      {hevyAnalytics.daySplit.rest.avgProtein !== null ? (
                        <p className="mt-1.5 text-[10px] text-zinc-300 tabular-nums">
                          P {formatMacroNumber(hevyAnalytics.daySplit.rest.avgProtein, 0)}g · K{' '}
                          {formatMacroNumber(hevyAnalytics.daySplit.rest.avgCarb ?? 0, 0)}g · Y{' '}
                          {formatMacroNumber(hevyAnalytics.daySplit.rest.avgFat ?? 0, 0)}g
                        </p>
                      ) : null}
                    </div>
                  </div>
                </section>

                {/* Exercise volume & PR trends */}
                {hevyAnalytics.exerciseTrends.length > 0 ? (
                  <section className="min-h-0 min-w-0 space-y-2.5 overflow-x-clip touch-pan-y">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                      <h2 className="text-sm font-semibold text-zinc-100">
                        Temel Hareket Hacim & PR Trendi
                      </h2>
                      <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[10px] font-medium text-zinc-300 tabular-nums">
                        {hevyAnalytics.exerciseTrendsScope === 'period'
                          ? `Son ${periodDays}g`
                          : 'Tüm kayıtlar'}
                      </span>
                    </div>
                    {hevyAnalytics.exerciseTrends.map((trend) => {
                      const delta = trend.isBodyweightOnly
                        ? trend.repsDeltaPercent
                        : trend.volumeDeltaPercent;
                      const chartPoints = trend.points.map((p) => ({
                        date: p.date,
                        value: trend.isBodyweightOnly ? p.totalReps : p.volumeKg,
                      }));

                      return (
                        <article
                          key={trend.key}
                          className="min-h-0 min-w-0 overflow-x-clip rounded-2xl border border-white/[0.08] bg-[#121216] p-3.5 touch-pan-y"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <h3 className="truncate text-xs font-semibold text-zinc-100">
                                {trend.exerciseName}
                              </h3>
                              <p className="mt-0.5 text-[11px] text-zinc-400 tabular-nums">
                                {trend.isBodyweightOnly
                                  ? trend.maxReps > 0
                                    ? `Vücut ağırlığı · En iyi set: ${trend.maxReps} tekrar`
                                    : `${trend.sessionCount} seans · ${trend.latestSetCount} set`
                                  : `PR: ${formatMacroNumber(trend.prWeightKg, 1)} kg × ${trend.prReps} · e1RM ${formatMacroNumber(trend.bestE1RmKg, 1)} kg`}
                              </p>
                            </div>
                            {delta !== null ? (
                              <span
                                className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                                  delta >= 0
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : 'bg-amber-500/15 text-amber-300'
                                }`}
                              >
                                {delta >= 0 ? (
                                  <TrendingUp className="h-3 w-3" aria-hidden="true" />
                                ) : (
                                  <TrendingDown className="h-3 w-3" aria-hidden="true" />
                                )}
                                {delta > 0 ? `+${delta}%` : `${delta}%`}
                              </span>
                            ) : (
                              <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] text-zinc-400 tabular-nums">
                                {trend.sessionCount} seans
                              </span>
                            )}
                          </div>

                          <div className="mt-2.5">
                            <MiniSparklineSvg
                              points={chartPoints}
                              ariaLabel={
                                trend.isBodyweightOnly
                                  ? `${trend.exerciseName} tekrar trendi`
                                  : `${trend.exerciseName} hacim trendi`
                              }
                              strokeColor="#10b981"
                              fillColor="rgba(16, 185, 129, 0.14)"
                              height={52}
                            />
                          </div>
                          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-400 tabular-nums">
                            <span>
                              {trend.isBodyweightOnly
                                ? `Son seans: ${trend.latestSetCount} set · ${trend.latestTotalReps} tekrar`
                                : `Son hacim: ${formatMacroNumber(trend.latestVolumeKg, 0)} kg`}
                            </span>
                            <span>{trend.sessionCount} antrenman</span>
                          </div>
                        </article>
                      );
                    })}
                  </section>
                ) : null}

                {/* Weight & Waist Summary */}
                {hevyAnalytics.hasMeasurements ? (
                  <section className="min-h-0 min-w-0 space-y-2.5 overflow-x-clip touch-pan-y">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                      <div className="flex items-center gap-2">
                        <Scale className="h-4 w-4 text-sky-300" aria-hidden="true" />
                        <h2 className="text-sm font-semibold text-zinc-100">
                          Kilo & Bel Çevresi Özeti
                        </h2>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {hevyAnalytics.measurementSummary.latestDate ? (
                          <span className="text-[11px] text-zinc-400 tabular-nums">
                            Son kayıt: {formatDateWithYear(hevyAnalytics.measurementSummary.latestDate)}
                          </span>
                        ) : null}
                        <Link
                          href="/kompozisyon"
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 text-[10px] font-semibold text-sky-200 transition-colors hover:bg-sky-500/20"
                        >
                          <span>Kompozisyon & Manuel</span>
                          <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                        </Link>
                      </div>
                    </div>

                    {hevyAnalytics.measurementSummary.missingFields.length === 0 &&
                    hevyAnalytics.measurementSummary.latestEntryMissingFields.length > 0 &&
                    hevyAnalytics.measurementSummary.latestDate ? (
                      <p className="px-1 text-[11px] text-amber-300/90 tabular-nums">
                        Son kayıtta ({formatDateWithYear(hevyAnalytics.measurementSummary.latestDate)}) eksik alan:{' '}
                        {hevyAnalytics.measurementSummary.latestEntryMissingFields
                          .map((f) => (f === 'kilo' ? 'kilo' : 'bel çevresi'))
                          .join(', ')}
                        .
                      </p>
                    ) : null}

                    {hevyAnalytics.measurementSummary.weight.latest !== null ? (
                      <article className="min-h-0 min-w-0 overflow-x-clip rounded-2xl border border-white/[0.08] bg-[#121216] p-3.5 touch-pan-y">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <div>
                            <p className="text-[11px] text-zinc-400">Güncel Kilo</p>
                            <p className="text-xl font-bold text-zinc-50 tabular-nums">
                              {formatMacroNumber(
                                hevyAnalytics.measurementSummary.weight.latest,
                                2
                              )}{' '}
                              <span className="text-xs font-medium text-zinc-400">kg</span>
                            </p>
                            {hevyAnalytics.measurementSummary.weight.latestDate ? (
                              <p className="mt-0.5 text-[10px] text-zinc-500 tabular-nums">
                                Son kayıt: {formatDateWithYear(hevyAnalytics.measurementSummary.weight.latestDate)}
                              </p>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {hevyAnalytics.measurementSummary.weight.delta !== null ? (
                              <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300 tabular-nums">
                                {hevyAnalytics.measurementSummary.weight.delta > 0 ? '+' : ''}
                                {formatMacroNumber(
                                  hevyAnalytics.measurementSummary.weight.delta,
                                  2
                                )}{' '}
                                kg
                              </span>
                            ) : null}
                            <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-zinc-400 tabular-nums">
                              {hevyAnalytics.measurementSummary.weight.scope === 'all_time'
                                ? 'Dönem dışı son kayıt'
                                : hevyAnalytics.measurementSummary.weight.periodPointCount === 1
                                  ? 'Bu dönemde 1 kayıt'
                                  : `${periodDays}G değişim`}
                            </span>
                          </div>
                        </div>
                        <div className="mt-2.5">
                          <MiniSparklineSvg
                            points={hevyAnalytics.measurementSummary.weight.points}
                            ariaLabel="Kilo değişim grafiği"
                            strokeColor="#38bdf8"
                            fillColor="rgba(56, 189, 248, 0.14)"
                          />
                        </div>
                        <div className="mt-1 flex flex-wrap justify-between gap-2 text-[10px] text-zinc-400 tabular-nums">
                          <span>
                            Min: {formatMacroNumber(hevyAnalytics.measurementSummary.weight.min ?? 0, 1)} kg
                          </span>
                          <span>
                            Max: {formatMacroNumber(hevyAnalytics.measurementSummary.weight.max ?? 0, 1)} kg
                          </span>
                        </div>
                      </article>
                    ) : (
                      <article className="min-h-0 min-w-0 overflow-x-clip rounded-2xl border border-dashed border-white/[0.12] bg-[#101014] px-3.5 py-3 touch-pan-y">
                        <p className="text-xs font-medium text-zinc-300">Kilo kaydı eksik</p>
                        <p className="mt-0.5 text-[11px] text-zinc-400">
                          Ölçümler dosyasında kilo sütunu bulunamadı.
                        </p>
                      </article>
                    )}

                    {hevyAnalytics.measurementSummary.waist.latest !== null ? (
                      <article className="min-h-0 min-w-0 overflow-x-clip rounded-2xl border border-white/[0.08] bg-[#121216] p-3.5 touch-pan-y">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <div>
                            <p className="text-[11px] text-zinc-400">Bel Çevresi</p>
                            <p className="text-xl font-bold text-zinc-50 tabular-nums">
                              {formatMacroNumber(
                                hevyAnalytics.measurementSummary.waist.latest,
                                1
                              )}{' '}
                              <span className="text-xs font-medium text-zinc-400">cm</span>
                            </p>
                            {hevyAnalytics.measurementSummary.waist.latestDate ? (
                              <p className="mt-0.5 text-[10px] text-zinc-500 tabular-nums">
                                Son kayıt: {formatDateWithYear(hevyAnalytics.measurementSummary.waist.latestDate)}
                              </p>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {hevyAnalytics.measurementSummary.waist.delta !== null ? (
                              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300 tabular-nums">
                                {hevyAnalytics.measurementSummary.waist.delta > 0 ? '+' : ''}
                                {formatMacroNumber(
                                  hevyAnalytics.measurementSummary.waist.delta,
                                  1
                                )}{' '}
                                cm
                              </span>
                            ) : null}
                            <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-zinc-400 tabular-nums">
                              {hevyAnalytics.measurementSummary.waist.scope === 'all_time'
                                ? 'Dönem dışı son kayıt'
                                : hevyAnalytics.measurementSummary.waist.periodPointCount === 1
                                  ? 'Bu dönemde 1 kayıt'
                                  : `${periodDays}G değişim`}
                            </span>
                          </div>
                        </div>
                        <div className="mt-2.5">
                          <MiniSparklineSvg
                            points={hevyAnalytics.measurementSummary.waist.points}
                            ariaLabel="Bel çevresi değişim grafiği"
                            strokeColor="#f59e0b"
                            fillColor="rgba(245, 158, 11, 0.14)"
                          />
                        </div>
                        <div className="mt-1 flex flex-wrap justify-between gap-2 text-[10px] text-zinc-400 tabular-nums">
                          <span>
                            Min: {formatMacroNumber(hevyAnalytics.measurementSummary.waist.min ?? 0, 1)} cm
                          </span>
                          <span>
                            Max: {formatMacroNumber(hevyAnalytics.measurementSummary.waist.max ?? 0, 1)} cm
                          </span>
                        </div>
                      </article>
                    ) : (
                      <article className="min-h-0 min-w-0 overflow-x-clip rounded-2xl border border-dashed border-white/[0.12] bg-[#101014] px-3.5 py-3 touch-pan-y">
                        <p className="text-xs font-medium text-zinc-300">Bel çevresi kaydı eksik</p>
                        <p className="mt-0.5 text-[11px] text-zinc-400">
                          Ölçümler dosyasında bel sütunu bulunamadı.
                        </p>
                      </article>
                    )}

                    {extraEntries.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {extraEntries.map((item) => (
                          <span
                            key={item.label}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#121216] px-3 py-1.5 text-[11px] tabular-nums"
                          >
                            <span className="text-zinc-400">{item.label}:</span>
                            <span className="font-semibold text-zinc-100">{item.value}</span>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </section>
                ) : (
                  <section className="flex min-w-0 flex-wrap items-center justify-between gap-3 overflow-x-clip rounded-2xl border border-dashed border-sky-500/30 bg-sky-500/[0.05] px-4 py-3 touch-pan-y">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-sky-200">
                        Vücut kompozisyonu & manuel ölçüm
                      </p>
                      <p className="mt-0.5 text-[11px] text-zinc-400">
                        US Navy yağ %, LBM, normalize FFMI ve Omuz/Bel oranını hesaplayın.
                      </p>
                    </div>
                    <Link
                      href="/kompozisyon"
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-sky-500/35 bg-sky-500/15 px-3 text-[11px] font-semibold text-sky-100 transition-colors hover:bg-sky-500/25"
                    >
                      <Ruler className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Kompozisyon</span>
                    </Link>
                  </section>
                )}

                {/* Recent workouts list */}
                {hevyAnalytics.recentSessions.length > 0 ? (
                  <section className="min-h-0 min-w-0 space-y-2 overflow-x-clip touch-pan-y">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                      <h2 className="text-sm font-semibold text-zinc-100">
                        Son Antrenmanlar
                      </h2>
                      <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[10px] font-medium text-zinc-300 tabular-nums">
                        {hevyAnalytics.sessionsInPeriodCount > 0
                          ? `Son ${periodDays}g: ${hevyAnalytics.sessionsInPeriodCount} kayıt`
                          : 'Dönem dışı son kayıtlar'}
                      </span>
                    </div>
                    {hevyAnalytics.recentSessions.map((session) => (
                      <div
                        key={session.id}
                        className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-[#121216] px-3.5 py-3 touch-pan-y"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-zinc-100">
                            {session.title}
                          </p>
                          <p className="text-[11px] text-zinc-400 tabular-nums">
                            {formatShortDay(session.date)}
                            {session.startTime ? ` · ${session.startTime}` : ''} ·{' '}
                            {session.exerciseCount} hareket
                          </p>
                        </div>
                        <div className="shrink-0 text-right tabular-nums">
                          <p className="text-xs font-semibold text-emerald-300">
                            {formatMacroNumber(session.totalVolumeKg, 0)} kg
                          </p>
                          <p className="text-[10px] text-zinc-400">
                            {session.totalSets} set
                          </p>
                        </div>
                      </div>
                    ))}
                  </section>
                ) : null}
              </>
            )}
          </main>
        )}
      </div>
    </div>
  );
}
