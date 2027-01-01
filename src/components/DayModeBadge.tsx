'use client';

import { useState } from 'react';
import { Dumbbell, Moon, Sparkles } from 'lucide-react';
import type { DayModePreference, ResolvedDayGoal } from '@/types/phase2';
import { formatMacroNumber } from '@/utils/macros';

interface DayModeBadgeProps {
  goalInfo: ResolvedDayGoal;
  onChangeMode: (mode: DayModePreference) => void;
  compact?: boolean;
  defaultExpanded?: boolean;
  labelPrefix?: string;
}

const MODE_OPTIONS: ReadonlyArray<{
  value: DayModePreference;
  label: string;
}> = [
  { value: 'auto', label: 'Otomatik' },
  { value: 'training', label: 'İdman' },
  { value: 'rest', label: 'Dinlenme' },
];

export function DayModeBadge({
  goalInfo,
  onChangeMode,
  compact = false,
  defaultExpanded = false,
  labelPrefix,
}: DayModeBadgeProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const isTraining = goalInfo.dayType === 'training';
  const isRest = goalInfo.dayType === 'rest';
  const isManual = goalInfo.preference !== 'auto';

  const statusLabel = isTraining
    ? isManual
      ? 'İdman'
      : 'İdman (Oto)'
    : isRest
      ? isManual
        ? 'Dinlenme'
        : 'Dinlenme (Oto)'
      : 'Otomatik';

  const badgeTone = isTraining
    ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
    : isRest
      ? 'border-sky-500/30 bg-sky-500/10 text-sky-300'
      : 'border-white/[0.12] bg-white/[0.06] text-zinc-300';

  const Icon = isTraining ? Dumbbell : isRest ? Moon : Sparkles;

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-1.5">
        {labelPrefix ? (
          <span className="text-[11px] font-medium text-zinc-400">{labelPrefix}</span>
        ) : null}

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-label={`Gün modu: ${statusLabel}. Değiştirmek için dokunun`}
          className={`inline-flex shrink-0 items-center gap-1 rounded-full border font-semibold transition-colors hover:brightness-110 active:scale-[0.98] ${
            compact ? 'h-7 px-2.5 text-[11px]' : 'h-8 px-3 text-xs'
          } ${badgeTone}`}
        >
          <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>{statusLabel}</span>
        </button>

        {goalInfo.shiftAppliedKcal > 0 ? (
          <span className="inline-flex h-6 shrink-0 items-center rounded-full bg-emerald-500/15 px-2 text-[10px] font-semibold text-emerald-300 tabular-nums">
            +{formatMacroNumber(goalInfo.shiftAppliedKcal, 0)} kcal
          </span>
        ) : null}
      </div>

      {expanded ? (
        <div
          role="group"
          aria-label={`${goalInfo.date} gün modu seçimi`}
          className="mt-2 flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.08] bg-[#18181d] p-1"
        >
          {MODE_OPTIONS.map((option) => {
            const active = goalInfo.preference === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  onChangeMode(option.value);
                  if (!defaultExpanded) {
                    setExpanded(false);
                  }
                }}
                className={`h-7 flex-1 min-w-[68px] rounded-lg px-2 text-[11px] font-semibold transition-colors ${
                  active
                    ? option.value === 'training'
                      ? 'bg-emerald-500 text-zinc-950'
                      : option.value === 'rest'
                        ? 'bg-sky-400 text-zinc-950'
                        : 'bg-zinc-200 text-zinc-950'
                    : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
