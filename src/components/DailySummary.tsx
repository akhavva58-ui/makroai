'use client';

import { motion } from 'framer-motion';
import { AlertTriangle } from 'lucide-react';
import { DayModeBadge } from '@/components/DayModeBadge';
import type { DailyGoals, MacroValues } from '@/types/nutrition';
import type { DayModePreference, ResolvedDayGoal } from '@/types/phase2';
import { computeProgress, formatMacroNumber } from '@/utils/macros';

interface DailySummaryProps {
  totals: MacroValues;
  goals: DailyGoals;
  dayGoalInfo?: ResolvedDayGoal;
  onChangeDayMode?: (mode: DayModePreference) => void;
}

interface MacroBarProps {
  label: string;
  current: number;
  target: number;
  barColor: string;
  overColor: string;
  labelColor: string;
}

function MacroBar({
  label,
  current,
  target,
  barColor,
  overColor,
  labelColor,
}: MacroBarProps) {
  const { ratio, isOver, delta } = computeProgress(current, target);

  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-baseline justify-between gap-1">
        <span className={`text-[11px] font-semibold tracking-wide uppercase ${labelColor}`}>
          {label}
        </span>
        {isOver ? (
          <span
            className="inline-flex items-center gap-0.5 text-[11px] font-medium text-orange-300 tabular-nums"
            title={`Hedef ${formatMacroNumber(delta, 1)}g aşıldı`}
          >
            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
            +{formatMacroNumber(delta, 0)}
          </span>
        ) : (
          <span className="text-[11px] text-zinc-400 tabular-nums">
            {formatMacroNumber(target, 0)}g
          </span>
        )}
      </div>

      <div className="mb-1.5 flex items-baseline gap-1 tabular-nums">
        <span className="text-base font-semibold leading-none text-zinc-100">
          {formatMacroNumber(current, 1)}
        </span>
        <span className="text-[11px] text-zinc-400">g</span>
      </div>

      <div
        role="progressbar"
        aria-label={`${label} ilerlemesi`}
        aria-valuenow={Math.round(current)}
        aria-valuemin={0}
        aria-valuemax={Math.max(1, Math.round(target))}
        className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]"
      >
        <motion.div
          initial={false}
          animate={{ scaleX: ratio }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className={`h-full w-full origin-left rounded-full ${isOver ? overColor : barColor}`}
        />
      </div>
    </div>
  );
}

export function DailySummary({
  totals,
  goals,
  dayGoalInfo,
  onChangeDayMode,
}: DailySummaryProps) {
  const kcalProgress = computeProgress(totals.kcal, goals.kcal);
  const remainingKcal = Math.max(0, Math.round(goals.kcal - totals.kcal));
  const overKcal = Math.max(0, Math.round(totals.kcal - goals.kcal));

  return (
    <section
      aria-label="Günlük kalori ve makro özeti"
      className="sticky top-0 z-20 px-4 pt-1 pb-2.5 backdrop-blur-xl bg-[#09090b]/85"
    >
      <div className="min-w-0 overflow-x-clip rounded-3xl border border-white/[0.09] bg-[#121216] p-4">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-zinc-400">
              {kcalProgress.isOver ? 'Günlük Kalori Aşıldı' : 'Kalan Kalori'}
            </p>
            <div className="mt-1 flex items-baseline gap-2 tabular-nums">
              <span
                className={`text-3xl font-bold tracking-tight leading-none ${
                  kcalProgress.isOver ? 'text-orange-300' : 'text-zinc-50'
                }`}
              >
                {kcalProgress.isOver
                  ? `+${formatMacroNumber(overKcal, 0)}`
                  : formatMacroNumber(remainingKcal, 0)}
              </span>
              <span className="text-xs font-medium text-zinc-400">kcal</span>
            </div>
          </div>

          <div className="shrink-0 text-right tabular-nums">
            {kcalProgress.isOver ? (
              <span className="mb-1 inline-flex items-center gap-1 rounded-full border border-orange-500/30 bg-orange-500/10 px-2 py-0.5 text-[11px] font-semibold text-orange-300">
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                Hedef Üstü
              </span>
            ) : (
              <span className="mb-1 inline-block text-xs font-semibold text-emerald-400">
                %{kcalProgress.percent}
              </span>
            )}
            <p className="text-xs text-zinc-400">
              <span className="font-semibold text-zinc-200">
                {formatMacroNumber(totals.kcal, 0)}
              </span>{' '}
              / {formatMacroNumber(goals.kcal, 0)} kcal
            </p>
          </div>
        </div>

        {dayGoalInfo && onChangeDayMode ? (
          <div className="mt-2.5 min-w-0">
            <DayModeBadge
              goalInfo={dayGoalInfo}
              onChangeMode={onChangeDayMode}
              compact
            />
          </div>
        ) : null}

        <div
          role="progressbar"
          aria-label="Günlük kalori ilerlemesi"
          aria-valuenow={Math.round(totals.kcal)}
          aria-valuemin={0}
          aria-valuemax={Math.max(1, Math.round(goals.kcal))}
          className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/[0.08]"
        >
          <motion.div
            initial={false}
            animate={{ scaleX: kcalProgress.ratio }}
            transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            className={`h-full w-full origin-left rounded-full ${
              kcalProgress.isOver ? 'bg-orange-400' : 'bg-emerald-500'
            }`}
          />
        </div>

        <div className="mt-4 grid grid-cols-3 gap-3.5 border-t border-white/[0.06] pt-3.5">
          <MacroBar
            label="Protein"
            current={totals.protein}
            target={goals.protein}
            barColor="bg-sky-400"
            overColor="bg-orange-400"
            labelColor="text-sky-300"
          />
          <MacroBar
            label="Karb"
            current={totals.carb}
            target={goals.carb}
            barColor="bg-amber-400"
            overColor="bg-orange-400"
            labelColor="text-amber-300"
          />
          <MacroBar
            label="Yağ"
            current={totals.fat}
            target={goals.fat}
            barColor="bg-rose-400"
            overColor="bg-orange-400"
            labelColor="text-rose-300"
          />
        </div>
      </div>
    </section>
  );
}
