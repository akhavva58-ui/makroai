'use client';

import { useRef } from 'react';
import Link from 'next/link';
import { Calendar, ChevronLeft, ChevronRight, Settings } from 'lucide-react';
import { formatTurkishDateLabel } from '@/utils/date';

interface DateHeaderProps {
  selectedDate: string;
  todayDate: string;
  onSelectDate: (date: string) => void;
  onPrevDay: () => void;
  onNextDay: () => void;
}

export function DateHeader({
  selectedDate,
  todayDate,
  onSelectDate,
  onPrevDay,
  onNextDay,
}: DateHeaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const label = formatTurkishDateLabel(selectedDate, todayDate);
  const isToday = selectedDate === todayDate;

  const openPicker = () => {
    const input = inputRef.current;
    if (!input) return;
    if (typeof input.showPicker === 'function') {
      try {
        input.showPicker();
        return;
      } catch {
        // Fallback to focus/click on browsers blocking showPicker
      }
    }
    input.focus();
    input.click();
  };

  return (
    <header className="flex items-center justify-between gap-2 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2">
      <div className="flex min-w-0 items-center gap-1 rounded-2xl border border-white/[0.08] bg-[#121216] p-1">
        <button
          type="button"
          onClick={onPrevDay}
          aria-label="Önceki gün"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-white active:scale-95"
        >
          <ChevronLeft className="h-4.5 w-4.5" aria-hidden="true" />
        </button>

        <div className="relative flex items-center">
          <button
            type="button"
            onClick={openPicker}
            aria-label={`Tarih seç, seçili tarih: ${label}`}
            className="flex h-9 items-center gap-2 rounded-xl px-3 text-sm font-semibold tracking-tight text-zinc-100 transition-colors hover:bg-white/[0.07]"
          >
            <Calendar className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
            <span className="truncate whitespace-nowrap tabular-nums">{label}</span>
          </button>
          <input
            ref={inputRef}
            type="date"
            value={selectedDate}
            onChange={(e) => {
              if (e.target.value) onSelectDate(e.target.value);
            }}
            aria-label="Takvimden tarih seç"
            tabIndex={-1}
            className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
          />
        </div>

        <button
          type="button"
          onClick={onNextDay}
          aria-label="Sonraki gün"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-white active:scale-95"
        >
          <ChevronRight className="h-4.5 w-4.5" aria-hidden="true" />
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {!isToday ? (
          <button
            type="button"
            onClick={() => onSelectDate(todayDate)}
            className="h-11 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20"
          >
            Bugün
          </button>
        ) : null}

        <Link
          href="/ayarlar"
          aria-label="Ayarlar"
          title="Ayarlar"
          className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#121216] text-zinc-300 transition-colors hover:border-white/[0.14] hover:text-white"
        >
          <Settings className="h-4.5 w-4.5" aria-hidden="true" />
        </Link>
      </div>
    </header>
  );
}
