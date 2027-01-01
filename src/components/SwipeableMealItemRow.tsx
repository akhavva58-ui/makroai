'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { MoreVertical, Pencil, Trash2 } from 'lucide-react';
import type { FoodItem } from '@/types/nutrition';
import { formatMacroNumber } from '@/utils/macros';
import {
  clampSwipeOffset,
  determineSwipeAxis,
  resolveSwipeRelease,
  shouldTriggerAutoRemove,
  SWIPE_REVEAL_WIDTH_PX,
} from '@/utils/swipeGesture';

interface SwipeableMealItemRowProps {
  item: FoodItem;
  isSwipeOpen: boolean;
  isMenuOpen: boolean;
  onOpenSwipe: (itemId: string) => void;
  onCloseSwipe: (itemId: string) => void;
  onToggleMenu: (itemId: string) => void;
  onCloseMenu: () => void;
  onEditMeal: () => void;
  onRemove: (item: FoodItem) => void;
}

type DragAxis = 'idle' | 'undecided' | 'horizontal' | 'vertical';

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  startOffset: number;
  rowWidth: number;
  axis: DragAxis;
  lastOffset: number;
  crossedAutoRemove: boolean;
}

export function SwipeableMealItemRow({
  item,
  isSwipeOpen,
  isMenuOpen,
  onOpenSwipe,
  onCloseSwipe,
  onToggleMenu,
  onCloseMenu,
  onEditMeal,
  onRemove,
}: SwipeableMealItemRowProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const didSwipeRef = useRef(false);
  const removedRef = useRef(false);
  const removeTimerRef = useRef<number | null>(null);

  const [offsetX, setOffsetX] = useState(isSwipeOpen ? -SWIPE_REVEAL_WIDTH_PX : 0);
  const [isDragging, setIsDragging] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [willAutoRemove, setWillAutoRemove] = useState(false);

  useEffect(() => {
    if (isDragging || isRemoving) return;
    setOffsetX(isSwipeOpen ? -SWIPE_REVEAL_WIDTH_PX : 0);
    setWillAutoRemove(false);
  }, [isSwipeOpen, isDragging, isRemoving]);

  useEffect(() => {
    return () => {
      if (removeTimerRef.current !== null) {
        window.clearTimeout(removeTimerRef.current);
        removeTimerRef.current = null;
      }
    };
  }, []);

  const triggerRemove = (slideOut = false) => {
    if (removedRef.current) return;
    removedRef.current = true;
    setIsDragging(false);
    setIsRemoving(true);
    setWillAutoRemove(true);
    onCloseMenu();

    if (slideOut) {
      const width = rowRef.current?.getBoundingClientRect().width ?? 320;
      setOffsetX(-width);
      removeTimerRef.current = window.setTimeout(() => {
        removeTimerRef.current = null;
        onRemove(item);
      }, 150);
    } else {
      onRemove(item);
    }
  };

  const resetGestureState = (nextOffset: number) => {
    dragRef.current = null;
    setIsDragging(false);
    setOffsetX(nextOffset);
    setWillAutoRemove(false);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (removedRef.current || isRemoving) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, [data-no-swipe="true"]')) {
      return;
    }

    const rowWidth = rowRef.current?.getBoundingClientRect().width ?? 0;
    const startOffset = isSwipeOpen ? -SWIPE_REVEAL_WIDTH_PX : 0;

    didSwipeRef.current = false;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startOffset,
      rowWidth,
      axis: 'undecided',
      lastOffset: startOffset,
      crossedAutoRemove: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;

    if (drag.axis === 'undecided') {
      const resolved = determineSwipeAxis(dx, dy, drag.startOffset);
      if (resolved === 'undecided') return;

      if (resolved === 'vertical') {
        // Yield completely to native vertical scrolling
        dragRef.current = null;
        return;
      }

      drag.axis = 'horizontal';
      didSwipeRef.current = true;
      onCloseMenu();
      setIsDragging(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore browsers that disallow pointer capture on synthetic events
      }
    }

    if (drag.axis !== 'horizontal') return;

    if (e.cancelable) {
      e.preventDefault();
    }

    const nextOffset = clampSwipeOffset(drag.startOffset + dx, drag.rowWidth);
    drag.lastOffset = nextOffset;
    setOffsetX(nextOffset);

    const autoRemoveNow = shouldTriggerAutoRemove(nextOffset, drag.rowWidth);
    if (autoRemoveNow !== drag.crossedAutoRemove) {
      drag.crossedAutoRemove = autoRemoveNow;
      setWillAutoRemove(autoRemoveNow);
      if (
        autoRemoveNow &&
        typeof navigator !== 'undefined' &&
        typeof navigator.vibrate === 'function'
      ) {
        navigator.vibrate(10);
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    if (drag.axis !== 'horizontal') {
      dragRef.current = null;
      return;
    }

    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors
      }
    }

    const action = resolveSwipeRelease({
      offsetX: drag.lastOffset,
      startOffset: drag.startOffset,
      rowWidth: drag.rowWidth,
    });
    dragRef.current = null;

    if (action === 'remove') {
      triggerRemove(true);
      return;
    }

    setIsDragging(false);
    setWillAutoRemove(false);

    if (action === 'reveal') {
      setOffsetX(-SWIPE_REVEAL_WIDTH_PX);
      onOpenSwipe(item.id);
    } else {
      setOffsetX(0);
      onCloseSwipe(item.id);
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors
      }
    }

    resetGestureState(drag.startOffset);
  };

  const handleForegroundClick = () => {
    if (didSwipeRef.current) {
      didSwipeRef.current = false;
      return;
    }
    if (isSwipeOpen) {
      onCloseSwipe(item.id);
    }
  };

  const showActionLayer = offsetX < 0 || isSwipeOpen || isRemoving;

  return (
    <li className="min-w-0">
      <div ref={rowRef} className="relative overflow-clip rounded-xl">
        {/* Background swipe-to-remove action pocket */}
        <div
          aria-hidden={!showActionLayer}
          className={`absolute inset-0 flex items-stretch justify-end rounded-xl transition-colors duration-150 ${
            willAutoRemove ? 'bg-rose-600' : 'bg-rose-500/90'
          } ${showActionLayer ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        >
          <button
            type="button"
            data-no-swipe="true"
            tabIndex={isSwipeOpen ? 0 : -1}
            aria-label={`${item.name} kalemini kaldır`}
            onClick={() => triggerRemove(true)}
            className="flex min-w-[88px] flex-col items-center justify-center gap-0.5 px-3 text-center text-[11px] font-semibold text-white transition-opacity hover:opacity-95"
          >
            <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="leading-tight">
              {willAutoRemove ? 'Bırakınca kaldır' : 'Kaldır'}
            </span>
          </button>
        </div>

        {/* Foreground row (solid opaque bg prevents red bleed-through) */}
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onClick={handleForegroundClick}
          style={{ transform: `translate3d(${offsetX}px, 0, 0)` }}
          className={`relative z-10 flex min-w-0 items-start justify-between gap-2 rounded-xl bg-[#16161c] px-3 py-2.5 touch-pan-y ${
            isDragging
              ? 'select-none'
              : 'transition-transform duration-200 ease-out'
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className="break-words text-sm font-medium text-zinc-100">
                {item.name}
              </span>
              {item.amountText ? (
                <span className="text-xs text-zinc-400">· {item.amountText}</span>
              ) : null}
              {item.isEstimated ? (
                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                  Tahmini
                </span>
              ) : null}
            </div>

            {item.notes ? (
              <p className="mt-0.5 break-words text-xs text-zinc-400">{item.notes}</p>
            ) : null}

            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums">
              <span className="font-semibold text-zinc-100">
                {formatMacroNumber(item.macros.kcal, 0)} kcal
              </span>
              <span className="text-sky-300">
                P {formatMacroNumber(item.macros.protein, 1)}
              </span>
              <span className="text-amber-300">
                K {formatMacroNumber(item.macros.carb, 1)}
              </span>
              <span className="text-rose-300">
                Y {formatMacroNumber(item.macros.fat, 1)}
              </span>
            </div>
          </div>

          <button
            type="button"
            data-no-swipe="true"
            onClick={(e) => {
              e.stopPropagation();
              onCloseSwipe(item.id);
              onToggleMenu(item.id);
            }}
            aria-label={`${item.name} seçenekleri`}
            aria-haspopup="menu"
            aria-expanded={isMenuOpen}
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${
              isMenuOpen
                ? 'bg-white/[0.12] text-white'
                : 'text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100'
            }`}
          >
            <MoreVertical className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Non-swipe menu alternative */}
      <AnimatePresence initial={false}>
        {isMenuOpen ? (
          <motion.div
            key="item-menu"
            role="menu"
            aria-label={`${item.name} işlem menüsü`}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className="mt-1.5 flex flex-wrap items-center justify-end gap-1.5 rounded-xl border border-white/[0.08] bg-[#15151b] p-1.5"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseMenu();
                onEditMeal();
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/[0.06] px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12]"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              Öğünü Düzenle
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseMenu();
                triggerRemove(false);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-rose-500/15 px-2.5 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/25"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Kalemi Kaldır
            </button>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </li>
  );
}
