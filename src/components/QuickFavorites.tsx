'use client';

import Link from 'next/link';
import { Pill, Star, Zap } from 'lucide-react';
import type { FavoriteMeal } from '@/types/nutrition';
import { formatMacroNumber } from '@/utils/macros';

interface QuickFavoritesProps {
  favorites: FavoriteMeal[];
  onQuickAddFavorite: (fav: FavoriteMeal) => void;
  onOpenSupplements: () => void;
}

export function QuickFavorites({
  favorites,
  onQuickAddFavorite,
  onOpenSupplements,
}: QuickFavoritesProps) {
  return (
    <section aria-label="Hızlı ekleme şeridi" className="px-4 py-1.5">
      <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1 overscroll-x-contain [touch-action:pan-x_pan-y]">
        <button
          type="button"
          onClick={onOpenSupplements}
          className="inline-flex h-11 shrink-0 items-center gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/12 px-3.5 text-sm font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20 active:scale-[0.97]"
        >
          <Pill className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Supplementler</span>
        </button>

        {favorites.map((fav) => (
          <button
            key={fav.id}
            type="button"
            onClick={() => onQuickAddFavorite(fav)}
            title={`${fav.name} — Tek dokunuşla ekle (${formatMacroNumber(fav.totalMacros.kcal, 0)} kcal)`}
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-2xl border border-white/[0.08] bg-[#141418] px-3.5 text-sm font-medium text-zinc-100 transition-colors hover:border-white/[0.16] hover:bg-[#1c1c22] active:scale-[0.97]"
          >
            {fav.emoji ? (
              <span aria-hidden="true" className="text-base leading-none">
                {fav.emoji}
              </span>
            ) : (
              <Zap className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
            )}
            <span className="max-w-[135px] truncate">{fav.name}</span>
            <span className="text-xs font-medium text-zinc-400 tabular-nums">
              {formatMacroNumber(fav.totalMacros.kcal, 0)}
            </span>
          </button>
        ))}

        <Link
          href="/favoriler"
          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-2xl border border-dashed border-white/[0.14] bg-transparent px-3.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-white/[0.24] hover:bg-white/[0.04] hover:text-white"
        >
          <Star className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
          <span>Favorileri Yönet</span>
        </Link>
      </div>
    </section>
  );
}
