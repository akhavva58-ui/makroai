'use client';

import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ChevronDown,
  Keyboard,
  Mic,
  Pencil,
  PenLine,
  Pill,
  Star,
  Trash2,
} from 'lucide-react';
import {
  ENTRY_SOURCE_LABELS,
  MEAL_CATEGORY_LABELS,
  type EntrySource,
  type FoodItem,
  type MealEntry,
} from '@/types/nutrition';
import { formatTurkishTime } from '@/utils/date';
import { formatMacroNumber } from '@/utils/macros';
import { SwipeableMealItemRow } from '@/components/SwipeableMealItemRow';

interface MealCardProps {
  entry: MealEntry;
  onEdit: (entry: MealEntry) => void;
  onSaveAsFavorite: (entry: MealEntry) => void;
  onDelete: (entry: MealEntry) => void;
  onRemoveItem: (entry: MealEntry, item: FoodItem) => void;
}

function SourceBadgeIcon({ source }: { source: EntrySource }) {
  switch (source) {
    case 'voice':
      return <Mic className="h-3 w-3 text-emerald-400" aria-hidden="true" />;
    case 'supplement':
      return <Pill className="h-3 w-3 text-sky-400" aria-hidden="true" />;
    case 'favorite':
      return <Star className="h-3 w-3 text-amber-400" aria-hidden="true" />;
    case 'manual':
      return <PenLine className="h-3 w-3 text-zinc-400" aria-hidden="true" />;
    case 'text':
    default:
      return <Keyboard className="h-3 w-3 text-emerald-300" aria-hidden="true" />;
  }
}

export function MealCard({
  entry,
  onEdit,
  onSaveAsFavorite,
  onDelete,
  onRemoveItem,
}: MealCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [openSwipeItemId, setOpenSwipeItemId] = useState<string | null>(null);
  const [openMenuItemId, setOpenMenuItemId] = useState<string | null>(null);

  const categoryLabel = MEAL_CATEGORY_LABELS[entry.category];
  const sourceLabel = ENTRY_SOURCE_LABELS[entry.source];
  const displayTitle =
    entry.title?.trim() ||
    (entry.items.length === 1
      ? entry.items[0]?.name
      : `${categoryLabel} (${entry.items.length} kalem)`) ||
    categoryLabel;

  const toggleExpanded = () => {
    setExpanded((prev) => {
      const next = !prev;
      if (!next) {
        setOpenSwipeItemId(null);
        setOpenMenuItemId(null);
      }
      return next;
    });
  };

  return (
    <article className="min-w-0 overflow-x-clip rounded-2xl border border-white/[0.08] bg-[#121216] transition-colors hover:border-white/[0.12] touch-pan-y">
      <div className="flex min-w-0 items-center gap-2 px-4 py-3.5">
        <button
          type="button"
          onClick={toggleExpanded}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left"
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-zinc-300">
                {categoryLabel}
              </span>
              <span
                className="inline-flex items-center gap-1 rounded-md bg-white/[0.04] px-1.5 py-0.5 text-[11px] text-zinc-400"
                title={sourceLabel}
                aria-label={`Kaynak: ${sourceLabel}`}
              >
                <SourceBadgeIcon source={entry.source} />
                <span className="sr-only">{sourceLabel}</span>
              </span>
              <span className="text-[11px] text-zinc-400 tabular-nums">
                {formatTurkishTime(entry.timestamp)}
              </span>
            </div>

            <h3 className="mt-1.5 truncate text-[15px] font-semibold tracking-tight text-zinc-100">
              {displayTitle}
            </h3>

            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums">
              <span className="text-sky-300">P {formatMacroNumber(entry.totalMacros.protein, 1)}g</span>
              <span className="text-amber-300">K {formatMacroNumber(entry.totalMacros.carb, 1)}g</span>
              <span className="text-rose-300">Y {formatMacroNumber(entry.totalMacros.fat, 1)}g</span>
            </div>
          </div>

          <div className="shrink-0 text-right tabular-nums">
            <span className="text-lg font-bold leading-none text-zinc-50">
              {formatMacroNumber(entry.totalMacros.kcal, 0)}
            </span>
            <span className="block text-[11px] text-zinc-400">kcal</span>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => onEdit(entry)}
            aria-label={`${displayTitle} öğününü düzenle`}
            title="Düzenle"
            className="inline-flex h-8 items-center gap-1 rounded-xl bg-white/[0.06] px-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-emerald-500/15 hover:text-emerald-300"
          >
            <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Düzenle</span>
          </button>

          <button
            type="button"
            onClick={toggleExpanded}
            aria-expanded={expanded}
            aria-label={
              expanded ? `${displayTitle} detaylarını gizle` : `${displayTitle} detaylarını göster`
            }
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.05] text-zinc-400 transition-colors hover:bg-white/[0.1] hover:text-zinc-200"
          >
            <motion.span
              animate={{ rotate: expanded ? 180 : 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="flex items-center justify-center"
            >
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            </motion.span>
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {expanded ? (
          <motion.div
            key="details"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="min-w-0 overflow-x-clip rounded-b-2xl border-t border-white/[0.06] bg-[#0f0f13] px-4 pt-3 pb-3.5 touch-pan-y"
          >
            <ul className="min-w-0 max-h-[60dvh] space-y-2 overflow-y-auto overflow-x-clip overscroll-y-contain touch-pan-y [-webkit-overflow-scrolling:touch]">
              {entry.items.map((item) => (
                <SwipeableMealItemRow
                  key={item.id}
                  item={item}
                  isSwipeOpen={openSwipeItemId === item.id}
                  isMenuOpen={openMenuItemId === item.id}
                  onOpenSwipe={(id) => {
                    setOpenMenuItemId(null);
                    setOpenSwipeItemId(id);
                  }}
                  onCloseSwipe={(id) => {
                    setOpenSwipeItemId((prev) => (prev === id ? null : prev));
                  }}
                  onToggleMenu={(id) => {
                    setOpenSwipeItemId(null);
                    setOpenMenuItemId((prev) => (prev === id ? null : id));
                  }}
                  onCloseMenu={() => setOpenMenuItemId(null)}
                  onEditMeal={() => onEdit(entry)}
                  onRemove={(targetItem) => {
                    setOpenSwipeItemId((prev) => (prev === targetItem.id ? null : prev));
                    setOpenMenuItemId((prev) => (prev === targetItem.id ? null : prev));
                    onRemoveItem(entry, targetItem);
                  }}
                />
              ))}
            </ul>

            {entry.rawInput ? (
              <p className="mt-2.5 min-w-0 break-words rounded-xl border border-white/[0.05] bg-black/25 px-3 py-2 text-xs text-zinc-400">
                <span className="font-medium text-zinc-300">Ham giriş:</span> {entry.rawInput}
              </p>
            ) : null}

            <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
              <button
                type="button"
                onClick={() => onEdit(entry)}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-white/[0.06] px-3 text-xs font-semibold text-zinc-100 transition-colors hover:bg-white/[0.12]"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                Düzenle
              </button>
              <button
                type="button"
                onClick={() => onSaveAsFavorite(entry)}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-amber-500/12 px-3 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-500/20"
              >
                <Star className="h-3.5 w-3.5" aria-hidden="true" />
                Favoriye Ekle
              </button>
              <button
                type="button"
                onClick={() => onDelete(entry)}
                className="ml-auto inline-flex h-10 items-center gap-1.5 rounded-xl bg-rose-500/12 px-3 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Sil
              </button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </article>
  );
}
