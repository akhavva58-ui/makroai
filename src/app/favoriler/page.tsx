'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { ToastViewport, type ToastMessage } from '@/components/ToastViewport';
import { storageService } from '@/services/storageService';
import {
  MEAL_CATEGORIES,
  MEAL_CATEGORY_LABELS,
  type FavoriteMeal,
  type FoodItem,
  type MacroValues,
  type MealCategory,
} from '@/types/nutrition';
import { getLocalDateString } from '@/utils/date';
import {
  calculateItemsTotal,
  createId,
  EMPTY_MACROS,
  formatMacroNumber,
} from '@/utils/macros';

export default function FavoritesPage() {
  const [favorites, setFavorites] = useState<FavoriteMeal[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState('');
  const [defaultCategory, setDefaultCategory] = useState<MealCategory>('ogle');
  const [items, setItems] = useState<FoodItem[]>([]);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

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
      const timer = window.setTimeout(() => dismissToast(id), 2600);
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

  const loadFavorites = useCallback(async () => {
    try {
      const loaded = await storageService.getFavorites();
      setFavorites(loaded);
    } catch {
      showToast('Favoriler yüklenemedi.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadFavorites();
  }, [loadFavorites]);

  useEffect(() => {
    if (!editorOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setEditorOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [editorOpen]);

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('tr-TR');
    if (!q) return favorites;
    return favorites.filter((fav) => {
      if (fav.name.toLocaleLowerCase('tr-TR').includes(q)) return true;
      return fav.items.some((item) => item.name.toLocaleLowerCase('tr-TR').includes(q));
    });
  }, [favorites, search]);

  const openCreate = () => {
    setEditingId(null);
    setName('');
    setEmoji('');
    setDefaultCategory('ogle');
    setItems([
      {
        id: createId('item'),
        name: '',
        amountText: '1 porsiyon',
        quantity: 1,
        macros: { ...EMPTY_MACROS },
      },
    ]);
    setFormError('');
    setEditorOpen(true);
  };

  const openEdit = (fav: FavoriteMeal) => {
    setEditingId(fav.id);
    setName(fav.name);
    setEmoji(fav.emoji ?? '');
    setDefaultCategory(fav.defaultCategory);
    setItems(
      fav.items.map((item) => ({
        ...item,
        macros: { ...item.macros },
      }))
    );
    setFormError('');
    setEditorOpen(true);
  };

  const updateItemField = (id: string, patch: Partial<FoodItem>) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const updateItemMacro = (id: string, key: keyof MacroValues, raw: string) => {
    const value = Math.max(0, Number(raw) || 0);
    setItems((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, macros: { ...item.macros, [key]: value } } : item
      )
    );
  };

  const addItemRow = () => {
    setItems((prev) => [
      ...prev,
      {
        id: createId('item'),
        name: '',
        amountText: '1 porsiyon',
        quantity: 1,
        macros: { ...EMPTY_MACROS },
      },
    ]);
  };

  const removeItemRow = (id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const validItems = items
      .map((item) => ({
        ...item,
        name: item.name.trim(),
        amountText: item.amountText.trim() || '1 porsiyon',
      }))
      .filter((item) => item.name.length > 0);

    if (!trimmedName) {
      setFormError('Favori adı gerekli.');
      return;
    }
    if (validItems.length === 0) {
      setFormError('En az bir besin kalemi ekleyin.');
      return;
    }

    setSaving(true);
    setFormError('');
    try {
      await storageService.saveFavorite({
        id: editingId ?? undefined,
        name: trimmedName,
        emoji: emoji.trim() || undefined,
        defaultCategory,
        items: validItems,
      });
      setEditorOpen(false);
      await loadFavorites();
      showToast(editingId ? 'Favori güncellendi ✓' : 'Favori oluşturuldu ✓');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Favori kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (fav: FavoriteMeal) => {
    try {
      await storageService.deleteFavorite(fav.id);
      await loadFavorites();
      showToast('Favori silindi', 'info');
    } catch {
      showToast('Favori silinemedi.', 'error');
    }
  };

  const handleQuickAddToday = async (fav: FavoriteMeal) => {
    try {
      await storageService.addEntry({
        date: getLocalDateString(),
        timestamp: new Date().toISOString(),
        category: fav.defaultCategory,
        title: fav.name,
        items: fav.items.map((item) => ({
          ...item,
          id: createId('item'),
          macros: { ...item.macros },
        })),
        source: 'favorite',
      });
      await storageService.incrementFavoriteUsage(fav.id);
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(15);
      }
      await loadFavorites();
      showToast('Bugüne eklendi ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Öğün eklenemedi.', 'error');
    }
  };

  const editorTotals = calculateItemsTotal(items);

  return (
    <div className="min-h-dvh bg-[#09090b] text-zinc-100">
      <ToastViewport toasts={toasts} onDismiss={dismissToast} />

      <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col px-4 pb-12 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <header className="flex items-center justify-between gap-2 pb-4">
          <div className="flex items-center gap-2.5">
            <Link
              href="/"
              aria-label="Ana ekrana dön"
              className="flex h-10 w-10 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#121216] text-zinc-300 transition-colors hover:text-white"
            >
              <ArrowLeft className="h-4.5 w-4.5" aria-hidden="true" />
            </Link>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-zinc-50">
                Favoriler
              </h1>
              <p className="text-xs text-zinc-400">
                Sık yediğin öğünleri tek dokunuşla ekle
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-10 items-center gap-1.5 rounded-2xl bg-emerald-500 px-3.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Yeni Favori
          </button>
        </header>

        {/* Search */}
        <div className="relative mb-4">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Favori öğün veya besin ara..."
            aria-label="Favorilerde ara"
            className="h-11 w-full rounded-2xl border border-white/[0.09] bg-[#121216] pl-10 pr-4 text-sm text-zinc-100 placeholder:text-zinc-500"
          />
        </div>

        {/* List */}
        {loading ? (
          <div className="space-y-2.5">
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className="h-24 animate-pulse rounded-2xl border border-white/[0.06] bg-[#121216]"
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-white/[0.1] bg-[#101014] px-5 py-8 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/12 text-amber-300">
              <Star className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="mt-3 text-base font-semibold text-zinc-100">
              {search.trim() ? 'Sonuç bulunamadı' : 'Henüz favori öğün yok'}
            </p>
            <p className="mt-1 text-sm text-zinc-400">
              {search.trim()
                ? 'Farklı bir arama terimi deneyin.'
                : 'Ana ekrandan bir öğünü favoriye ekleyin veya sıfırdan oluşturun.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filtered.map((fav) => (
              <article
                key={fav.id}
                className="rounded-2xl border border-white/[0.08] bg-[#121216] p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-zinc-300">
                        {MEAL_CATEGORY_LABELS[fav.defaultCategory]}
                      </span>
                      <span className="text-[11px] text-zinc-400 tabular-nums">
                        {fav.usageCount} kez kullanıldı
                      </span>
                    </div>
                    <h2 className="mt-1.5 flex items-center gap-1.5 text-[15px] font-semibold text-zinc-100">
                      {fav.emoji ? <span aria-hidden="true">{fav.emoji}</span> : null}
                      <span className="truncate">{fav.name}</span>
                    </h2>
                    <p className="mt-0.5 truncate text-xs text-zinc-400">
                      {fav.items.map((item) => item.name).join(', ')}
                    </p>
                  </div>

                  <div className="shrink-0 text-right tabular-nums">
                    <span className="text-lg font-bold leading-none text-zinc-50">
                      {formatMacroNumber(fav.totalMacros.kcal, 0)}
                    </span>
                    <span className="block text-[11px] text-zinc-400">kcal</span>
                  </div>
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                  <div className="flex items-center gap-2.5 text-xs tabular-nums">
                    <span className="text-sky-300">
                      P {formatMacroNumber(fav.totalMacros.protein, 1)}g
                    </span>
                    <span className="text-amber-300">
                      K {formatMacroNumber(fav.totalMacros.carb, 1)}g
                    </span>
                    <span className="text-rose-300">
                      Y {formatMacroNumber(fav.totalMacros.fat, 1)}g
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleQuickAddToday(fav)}
                      className="inline-flex h-9 items-center gap-1 rounded-xl bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
                    >
                      <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                      Ekle
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(fav)}
                      aria-label={`${fav.name} düzenle`}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12] hover:text-white"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(fav)}
                      aria-label={`${fav.name} sil`}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-500/12 text-rose-300 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Create / Edit Bottom Sheet */}
      <AnimatePresence>
        {editorOpen ? (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center"
            role="dialog"
            aria-modal="true"
            aria-label={editingId ? 'Favori düzenle' : 'Yeni favori oluştur'}
          >
            <motion.button
              type="button"
              aria-label="Kapat"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setEditorOpen(false)}
              className="absolute inset-0 bg-black/75 backdrop-blur-sm"
            />

            <motion.form
              onSubmit={handleSave}
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
              className="relative z-10 flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl border border-white/[0.1] bg-[#121216]"
            >
              <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-white/15" aria-hidden="true" />

              <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
                <h2 className="text-base font-semibold text-zinc-100">
                  {editingId ? 'Favoriyi Düzenle' : 'Yeni Favori Oluştur'}
                </h2>
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  aria-label="Kapat"
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/[0.08] hover:text-white"
                >
                  <X className="h-4.5 w-4.5" aria-hidden="true" />
                </button>
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
                <div className="flex items-center justify-between rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.06] px-3.5 py-2.5 tabular-nums">
                  <span className="text-sm font-bold text-zinc-50">
                    {formatMacroNumber(editorTotals.kcal, 0)} kcal
                  </span>
                  <div className="flex items-center gap-3 text-xs">
                    <span className="text-sky-300">
                      P {formatMacroNumber(editorTotals.protein, 1)}g
                    </span>
                    <span className="text-amber-300">
                      K {formatMacroNumber(editorTotals.carb, 1)}g
                    </span>
                    <span className="text-rose-300">
                      Y {formatMacroNumber(editorTotals.fat, 1)}g
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  <div className="col-span-3">
                    <label className="mb-1 block text-xs font-medium text-zinc-400">
                      Favori Adı
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Örn: Klasik Kahvaltım"
                      className="h-10 w-full rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm text-zinc-100 placeholder:text-zinc-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-400">
                      Emoji
                    </label>
                    <input
                      type="text"
                      maxLength={4}
                      value={emoji}
                      onChange={(e) => setEmoji(e.target.value)}
                      placeholder="🍳"
                      className="h-10 w-full rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-center text-base text-zinc-100"
                    />
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-xs font-medium text-zinc-400">Varsayılan Öğün</p>
                  <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
                    {MEAL_CATEGORIES.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setDefaultCategory(cat)}
                        className={`h-8 shrink-0 rounded-full px-3 text-xs font-medium transition-colors ${
                          defaultCategory === cat
                            ? 'bg-emerald-500 text-zinc-950'
                            : 'border border-white/[0.08] bg-[#18181d] text-zinc-300'
                        }`}
                      >
                        {MEAL_CATEGORY_LABELS[cat]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-zinc-400">
                      Kalemler ({items.length})
                    </span>
                    <button
                      type="button"
                      onClick={addItemRow}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/[0.12]"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Kalem Ekle
                    </button>
                  </div>

                  {items.map((item) => (
                    <div
                      key={item.id}
                      className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#18181d] p-3"
                    >
                      <div className="flex items-start gap-2">
                        <div className="grid flex-1 grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={item.name}
                            onChange={(e) =>
                              updateItemField(item.id, { name: e.target.value })
                            }
                            placeholder="Besin adı"
                            aria-label="Besin adı"
                            className="col-span-2 h-9 rounded-lg border border-white/[0.09] bg-[#0f0f13] px-2.5 text-sm text-zinc-100 placeholder:text-zinc-500"
                          />
                          <input
                            type="text"
                            value={item.amountText}
                            onChange={(e) =>
                              updateItemField(item.id, { amountText: e.target.value })
                            }
                            placeholder="Miktar"
                            aria-label="Miktar"
                            className="h-9 rounded-lg border border-white/[0.09] bg-[#0f0f13] px-2.5 text-sm text-zinc-100 placeholder:text-zinc-500"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => removeItemRow(item.id)}
                          aria-label="Kalemi sil"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="grid grid-cols-4 gap-2">
                        <div>
                          <label className="mb-1 block text-[11px] text-zinc-400">kcal</label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={item.macros.kcal}
                            onChange={(e) => updateItemMacro(item.id, 'kcal', e.target.value)}
                            className="h-9 w-full rounded-lg border border-white/[0.09] bg-[#0f0f13] px-2 text-xs text-zinc-100 tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] text-sky-300">P (g)</label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={item.macros.protein}
                            onChange={(e) =>
                              updateItemMacro(item.id, 'protein', e.target.value)
                            }
                            className="h-9 w-full rounded-lg border border-white/[0.09] bg-[#0f0f13] px-2 text-xs text-zinc-100 tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] text-amber-300">K (g)</label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={item.macros.carb}
                            onChange={(e) => updateItemMacro(item.id, 'carb', e.target.value)}
                            className="h-9 w-full rounded-lg border border-white/[0.09] bg-[#0f0f13] px-2 text-xs text-zinc-100 tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] text-rose-300">Y (g)</label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={item.macros.fat}
                            onChange={(e) => updateItemMacro(item.id, 'fat', e.target.value)}
                            className="h-9 w-full rounded-lg border border-white/[0.09] bg-[#0f0f13] px-2 text-xs text-zinc-100 tabular-nums"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {formError ? (
                  <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                    {formError}
                  </p>
                ) : null}
              </div>

              <div className="border-t border-white/[0.08] px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
                <button
                  type="submit"
                  disabled={saving}
                  className="h-12 w-full rounded-2xl bg-emerald-500 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
                >
                  {saving ? 'Kaydediliyor...' : editingId ? 'Güncelle' : 'Favoriyi Kaydet'}
                </button>
              </div>
            </motion.form>
          </div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
