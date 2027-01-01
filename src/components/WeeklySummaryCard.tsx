'use client';

import Link from 'next/link';
import { ArrowRight, BarChart3 } from 'lucide-react';
import type { SevenDayNutritionSummary } from '@/utils/analytics';
import { formatMacroNumber } from '@/utils/macros';

interface WeeklySummaryCardProps {
  summary: SevenDayNutritionSummary;
}

export function WeeklySummaryCard({ summary }: WeeklySummaryCardProps) {
  const hasData = summary.loggedDaysCount > 0;
  const balance = summary.netKcalBalance;

  const balanceText =
    balance === null
      ? '—'
      : balance < 0
        ? `${formatMacroNumber(balance, 0)} kcal`
        : balance > 0
          ? `+${formatMacroNumber(balance, 0)} kcal`
          : '0 kcal';

  const balanceSub =
    balance === null
      ? 'Kayıt yok'
      : balance < 0
        ? 'açık'
        : balance > 0
          ? 'fazla'
          : 'denge';

  const balanceTone =
    balance === null
      ? 'text-zinc-400'
      : balance < -150
        ? 'text-emerald-300'
        : balance > 150
          ? 'text-amber-300'
          : 'text-zinc-100';

  return (
    <section
      aria-label="Son 7 gün kısa özet"
      className="min-w-0 overflow-x-clip px-4 pb-2"
    >
      <div className="min-w-0 overflow-x-clip rounded-3xl border border-white/[0.08] bg-[#121216] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-400">
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-xs font-semibold tracking-tight text-zinc-100">
                Son 7 Gün
              </h2>
              <p className="text-[11px] text-zinc-400 tabular-nums">
                {hasData
                  ? `${summary.loggedDaysCount}/7 gün kayıtlı`
                  : 'Henüz kayıt yok'}
              </p>
            </div>
          </div>

          <Link
            href="/analiz"
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-emerald-500/30 bg-emerald-500/12 px-2.5 text-[11px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20 active:scale-[0.98]"
          >
            <span>Detaylı Analiz</span>
            <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
          </Link>
        </div>

        <div className="mt-3 grid min-w-0 grid-cols-3 gap-2 border-t border-white/[0.06] pt-2.5">
          <div className="min-w-0 rounded-2xl bg-[#18181d] px-2.5 py-2">
            <p className="truncate text-[10px] font-medium text-zinc-400">Ort. Kalori</p>
            <p className="mt-0.5 text-sm font-bold leading-tight text-zinc-100 tabular-nums">
              {summary.avgKcal !== null ? formatMacroNumber(summary.avgKcal, 0) : '—'}
            </p>
            <p className="text-[10px] text-zinc-500 tabular-nums">
              {summary.avgKcal !== null ? 'kcal / gün' : 'Veri yok'}
            </p>
          </div>

          <div className="min-w-0 rounded-2xl bg-[#18181d] px-2.5 py-2">
            <p className="truncate text-[10px] font-medium text-sky-300/90">Protein Uyumu</p>
            <p className="mt-0.5 text-sm font-bold leading-tight text-sky-200 tabular-nums">
              {summary.proteinConsistencyPercent !== null
                ? `%${summary.proteinConsistencyPercent}`
                : '—'}
            </p>
            <p className="text-[10px] text-zinc-400 tabular-nums">
              {hasData
                ? `${summary.proteinHitDays}/${summary.loggedDaysCount} gün`
                : '≥ %90 hedef'}
            </p>
          </div>

          <div className="min-w-0 rounded-2xl bg-[#18181d] px-2.5 py-2">
            <p className="truncate text-[10px] font-medium text-zinc-400">Net 7G Denge</p>
            <p className={`mt-0.5 text-sm font-bold leading-tight tabular-nums ${balanceTone}`}>
              {balance !== null ? balanceText.replace(' kcal', '') : '—'}
            </p>
            <p className="text-[10px] text-zinc-400 tabular-nums">
              {balance !== null ? `kcal ${balanceSub}` : balanceSub}
            </p>
          </div>
        </div>

        {hasData && summary.loggedDaysCount < 7 ? (
          <p className="mt-2 text-[10px] leading-snug text-amber-300/90">
            Yalnızca {summary.loggedDaysCount} gün kayıtlı — eksik {summary.missingDaysCount}{' '}
            gün 0 kcal açık olarak hesaba katılmadı.
          </p>
        ) : null}
      </div>
    </section>
  );
}
