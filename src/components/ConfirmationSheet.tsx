'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Pill, Plus, Star, Trash2, X } from 'lucide-react';
import {
  MEAL_CATEGORIES,
  MEAL_CATEGORY_LABELS,
  type FoodItem,
  type MacroValues,
  type MealCategory,
  type MealRecord,
  type ParseMealDraft,
} from '@/types/nutrition';
import {
  calculateItemsTotal,
  createId,
  EMPTY_MACROS,
  formatMacroNumber,
  scaleMacros,
} from '@/utils/macros';
import {
  buildCreateStateFromDraft,
  buildRevisionStateFromMeal,
  parseMacroInput,
  prepareConfirmationPayload,
  type ConfirmedMealPayload,
} from '@/utils/mealEditor';

interface ConfirmationSheetProps {
  open: boolean;
  mode?: 'create' | 'edit';
  editingMeal?: MealRecord | null;
  initialDraft?: ParseMealDraft | null;
  onClose: () => void;
  onConfirm: (params: ConfirmedMealPayload) => Promise<void>;
}

export function ConfirmationSheet({
  open,
  mode,
  editingMeal = null,
  initialDraft = null,
  onClose,
  onConfirm,
}: ConfirmationSheetProps) {
  const effectiveMode: 'create' | 'edit' = editingMeal ? 'edit' : (mode ?? 'create');
  const hasSource = Boolean(editingMeal || initialDraft);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<MealCategory>('ogle');
  const [items, setItems] = useState<FoodItem[]>([]);
  const [catalogEnabledByItemId, setCatalogEnabledByItemId] = useState<
    Record<string, boolean>
  >({});
  const [macroDrafts, setMacroDrafts] = useState<
    Record<string, Partial<Record<keyof MacroValues, string>>>
  >({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;

    if (editingMeal) {
      const state = buildRevisionStateFromMeal(editingMeal);
      setTitle(state.title);
      setCategory(state.category);
      setItems(state.items);
      setCatalogEnabledByItemId(state.catalogEnabledByItemId);
      setMacroDrafts({});
      setError('');
      return;
    }

    if (initialDraft) {
      const state = buildCreateStateFromDraft(initialDraft);
      setTitle(state.title);
      setCategory(state.category);
      setItems(state.items);
      setCatalogEnabledByItemId(state.catalogEnabledByItemId);
      setMacroDrafts({});
      setError('');
    }
  }, [open, editingMeal, initialDraft]);

  useEffect(() => {
    if (!open || !hasSource) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, hasSource]);

  const totalMacros = calculateItemsTotal(items);

  const updateItemField = (id: string, patch: Partial<FoodItem>) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const getMacroInputValue = (item: FoodItem, key: keyof MacroValues): string => {
    const draft = macroDrafts[item.id]?.[key];
    return draft !== undefined ? draft : String(item.macros[key]);
  };

  const updateItemMacro = (id: string, key: keyof MacroValues, rawVal: string) => {
    setMacroDrafts((prev) => ({
      ...prev,
      [id]: {
        ...prev[id],
        [key]: rawVal,
      },
    }));

    const parsed = parseMacroInput(rawVal);
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const nextMacros: MacroValues = { ...item.macros, [key]: parsed };
        const qty = item.quantity > 0 ? item.quantity : 1;
        return {
          ...item,
          macros: nextMacros,
          ...(item.autoCatalogCandidate
            ? {
                autoCatalogCandidate: {
                  ...item.autoCatalogCandidate,
                  macros: scaleMacros(nextMacros, 1 / qty),
                },
              }
            : {}),
        };
      })
    );
  };

  const clearMacroDraft = (id: string, key: keyof MacroValues) => {
    setMacroDrafts((prev) => {
      const itemDraft = prev[id];
      if (!itemDraft || !(key in itemDraft)) return prev;
      const nextItemDraft = { ...itemDraft };
      delete nextItemDraft[key];
      const next = { ...prev };
      if (Object.keys(nextItemDraft).length === 0) {
        delete next[id];
      } else {
        next[id] = nextItemDraft;
      }
      return next;
    });
  };

  const addManualItem = () => {
    setItems((prev) => [
      ...prev,
      {
        id: createId('item'),
        name: '',
        amountText: '1 porsiyon',
        quantity: 1,
        macros: { ...EMPTY_MACROS },
        isEstimated: false,
      },
    ]);
  };

  const removeItem = (id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
    setCatalogEnabledByItemId((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setMacroDrafts((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const toggleCatalogSave = (id: string) => {
    setCatalogEnabledByItemId((prev) => ({
      ...prev,
      [id]: !(prev[id] ?? true),
    }));
  };

  const submit = async (alsoSaveFavorite: boolean) => {
    const prepared = prepareConfirmationPayload({
      mode: effectiveMode,
      editingMealId: editingMeal?.id,
      title,
      category,
      items,
      rawInput: editingMeal?.rawInput ?? initialDraft?.rawInput,
      alsoSaveFavorite,
      catalogEnabledByItemId,
    });

    if (!prepared.ok) {
      setError(prepared.error);
      return;
    }

    setSaving(true);
    setError('');
    try {
      await onConfirm(prepared.payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Öğün kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {open && hasSource ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden overscroll-none"
          role="dialog"
          aria-modal="true"
          aria-label={effectiveMode === 'edit' ? 'Öğünü düzenle' : 'Öğün onayı ve düzenleme'}
        >
          <motion.button
            type="button"
            aria-label="Kapat"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/75 backdrop-blur-sm"
          />

          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 flex max-h-[92dvh] min-h-0 w-full max-w-lg flex-col overflow-x-clip rounded-t-3xl border border-white/[0.1] bg-[#121216]"
          >
            <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-white/15" aria-hidden="true" />

            {/* Header */}
            <div className="flex min-w-0 shrink-0 items-center justify-between gap-3 border-b border-white/[0.07] px-4 py-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold text-zinc-100">
                  {effectiveMode === 'edit' ? 'Öğünü Düzenle' : 'Öğün Özeti & Onay'}
                </h2>
                <p className="text-xs text-zinc-400">
                  {effectiveMode === 'edit'
                    ? 'Kayıtlı öğünü revize edin — mevcut kayıt güncellenir.'
                    : 'Kalemleri kontrol edip düzenleyebilirsiniz.'}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Onay penceresini kapat"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4.5 w-4.5" aria-hidden="true" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-clip overscroll-y-contain px-4 py-4 touch-pan-y [-webkit-overflow-scrolling:touch]">
              {/* Total live preview */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.06] px-3.5 py-2.5 tabular-nums">
                <div>
                  <span className="text-[11px] font-medium uppercase tracking-wide text-emerald-300">
                    Toplam
                  </span>
                  <p className="text-lg font-bold leading-tight text-zinc-50">
                    {formatMacroNumber(totalMacros.kcal, 0)} kcal
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium">
                  <span className="text-sky-300">
                    P {formatMacroNumber(totalMacros.protein, 1)}g
                  </span>
                  <span className="text-amber-300">
                    K {formatMacroNumber(totalMacros.carb, 1)}g
                  </span>
                  <span className="text-rose-300">
                    Y {formatMacroNumber(totalMacros.fat, 1)}g
                  </span>
                </div>
              </div>

              {/* Category selector */}
              <div>
                <p className="mb-2 text-xs font-medium text-zinc-400">Öğün Kategorisi</p>
                <div className="flex flex-wrap gap-1.5">
                  {MEAL_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategory(cat)}
                      className={`h-9 shrink-0 rounded-full px-3.5 text-xs font-medium transition-colors ${
                        category === cat
                          ? 'bg-emerald-500 text-zinc-950'
                          : 'border border-white/[0.08] bg-[#18181d] text-zinc-300 hover:text-white'
                      }`}
                    >
                      {MEAL_CATEGORY_LABELS[cat]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Meal title */}
              <div className="min-w-0">
                <label
                  htmlFor="confirm-meal-title"
                  className="mb-1.5 block text-xs font-medium text-zinc-400"
                >
                  Öğün Başlığı (opsiyonel)
                </label>
                <input
                  id="confirm-meal-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Örn: Tavuk & Basmati Pilav"
                  className="h-10 w-full min-w-0 rounded-xl border border-white/[0.09] bg-[#18181d] px-3 text-sm text-zinc-100 placeholder:text-zinc-500"
                />
              </div>

              {/* Items editor */}
              <div className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-medium text-zinc-400">
                    Kalemler ({items.length})
                  </p>
                  <button
                    type="button"
                    onClick={addManualItem}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/[0.12]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Manuel Kalem Ekle
                  </button>
                </div>

                {items.length === 0 ? (
                  <p className="rounded-2xl border border-dashed border-white/[0.12] bg-[#18181d]/60 px-3.5 py-5 text-center text-xs text-zinc-400">
                    Tüm kalemler kaldırıldı. Yeni bir kalem ekleyin.
                  </p>
                ) : null}

                {items.map((item) => {
                  const candidate =
                    effectiveMode === 'create' ? item.autoCatalogCandidate : undefined;
                  const catalogEnabled = catalogEnabledByItemId[item.id] ?? true;

                  return (
                    <div
                      key={item.id}
                      className="min-w-0 space-y-2.5 overflow-x-clip rounded-2xl border border-white/[0.08] bg-[#18181d] p-3"
                    >
                      <div className="flex min-w-0 items-start gap-2">
                        <div className="grid min-w-0 flex-1 grid-cols-3 gap-2">
                          <div className="col-span-2 min-w-0">
                            <label className="mb-1 block text-[11px] text-zinc-400">
                              Besin / Ürün Adı
                            </label>
                            <input
                              type="text"
                              value={item.name}
                              onChange={(e) =>
                                updateItemField(item.id, { name: e.target.value })
                              }
                              placeholder="Örn: Tavuk göğsü"
                              className="h-9 w-full min-w-0 rounded-lg border border-white/[0.09] bg-[#0f0f13] px-2.5 text-sm text-zinc-100 placeholder:text-zinc-500"
                            />
                          </div>
                          <div className="min-w-0">
                            <label className="mb-1 block text-[11px] text-zinc-400">
                              Miktar
                            </label>
                            <input
                              type="text"
                              value={item.amountText}
                              onChange={(e) =>
                                updateItemField(item.id, { amountText: e.target.value })
                              }
                              placeholder="200g"
                              className="h-9 w-full min-w-0 rounded-lg border border-white/[0.09] bg-[#0f0f13] px-2.5 text-sm text-zinc-100 placeholder:text-zinc-500"
                            />
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => removeItem(item.id)}
                          aria-label={`${item.name || 'Kalemi'} sil`}
                          className="mt-5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="grid min-w-0 grid-cols-4 gap-2">
                        <div className="min-w-0">
                          <label className="mb-1 block text-[11px] text-zinc-300">kcal</label>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={getMacroInputValue(item, 'kcal')}
                            onChange={(e) => updateItemMacro(item.id, 'kcal', e.target.value)}
                            onBlur={() => clearMacroDraft(item.id, 'kcal')}
                            className="h-9 w-full min-w-0 rounded-lg border border-white/[0.09] bg-[#0f0f13] px-2 text-xs font-medium text-zinc-100 tabular-nums"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="mb-1 block text-[11px] text-sky-300">P (g)</label>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={getMacroInputValue(item, 'protein')}
                            onChange={(e) =>
                              updateItemMacro(item.id, 'protein', e.target.value)
                            }
                            onBlur={() => clearMacroDraft(item.id, 'protein')}
                            className="h-9 w-full min-w-0 rounded-lg border border-white/[0.09] bg-[#0f0f13] px-2 text-xs font-medium text-zinc-100 tabular-nums"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="mb-1 block text-[11px] text-amber-300">K (g)</label>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={getMacroInputValue(item, 'carb')}
                            onChange={(e) => updateItemMacro(item.id, 'carb', e.target.value)}
                            onBlur={() => clearMacroDraft(item.id, 'carb')}
                            className="h-9 w-full min-w-0 rounded-lg border border-white/[0.09] bg-[#0f0f13] px-2 text-xs font-medium text-zinc-100 tabular-nums"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="mb-1 block text-[11px] text-rose-300">Y (g)</label>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={getMacroInputValue(item, 'fat')}
                            onChange={(e) => updateItemMacro(item.id, 'fat', e.target.value)}
                            onBlur={() => clearMacroDraft(item.id, 'fat')}
                            className="h-9 w-full min-w-0 rounded-lg border border-white/[0.09] bg-[#0f0f13] px-2 text-xs font-medium text-zinc-100 tabular-nums"
                          />
                        </div>
                      </div>

                      {item.notes || item.isEstimated ? (
                        <div className="min-w-0 flex flex-wrap items-center gap-1.5 break-words text-[11px] text-zinc-400">
                          {item.isEstimated ? (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-300">
                              Tahmini
                            </span>
                          ) : null}
                          {item.notes ? <span>{item.notes}</span> : null}
                        </div>
                      ) : null}

                      {candidate ? (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={catalogEnabled}
                          onClick={() => toggleCatalogSave(item.id)}
                          className={`flex w-full min-w-0 items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
                            catalogEnabled
                              ? 'border-sky-500/35 bg-sky-500/10 text-sky-100'
                              : 'border-white/[0.08] bg-[#121216] text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <Pill
                              className={`h-3.5 w-3.5 shrink-0 ${
                                catalogEnabled ? 'text-sky-400' : 'text-zinc-500'
                              }`}
                              aria-hidden="true"
                            />
                            <div className="min-w-0">
                              <p className="truncate text-xs font-medium leading-tight">
                                Yeni ürünü supplementlere ekle ({candidate.brandName} →{' '}
                                {candidate.productName})
                              </p>
                              <p className="text-[11px] text-zinc-400 tabular-nums">
                                {candidate.servingLabel} ·{' '}
                                {formatMacroNumber(candidate.macros.kcal, 0)} kcal
                              </p>
                            </div>
                          </div>

                          <span
                            aria-hidden="true"
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                              catalogEnabled ? 'bg-sky-500' : 'bg-zinc-700'
                            }`}
                          >
                            <span
                              className={`h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                                catalogEnabled ? 'translate-x-[18px]' : 'translate-x-[3px]'
                              }`}
                            />
                          </span>
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {error ? (
                <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {error}
                </p>
              ) : null}
            </div>

            {/* Sticky Footer */}
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-white/[0.08] bg-[#121216] px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                disabled={saving}
                onClick={() => void submit(true)}
                className="inline-flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-2xl border border-amber-500/30 bg-amber-500/12 px-4 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-500/20 disabled:opacity-60"
              >
                <Star className="h-4 w-4" aria-hidden="true" />
                {effectiveMode === 'edit' ? 'Güncelle + Favori' : 'Kaydet + Favori'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void submit(false)}
                className="h-12 min-w-[140px] flex-1 rounded-2xl bg-emerald-500 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 active:scale-[0.99] disabled:opacity-60"
              >
                {saving
                  ? 'Kaydediliyor...'
                  : effectiveMode === 'edit'
                    ? 'Güncelle'
                    : 'Kaydet'}
              </button>
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
