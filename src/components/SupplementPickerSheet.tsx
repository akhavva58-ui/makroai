'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ChevronRight,
  Minus,
  Plus,
  Settings,
  X,
  Zap,
} from 'lucide-react';
import {
  MEAL_CATEGORIES,
  MEAL_CATEGORY_LABELS,
  type BrandProduct,
  type MealCategory,
  type SupplementBrand,
} from '@/types/nutrition';
import { getDefaultMealCategoryForHour } from '@/utils/date';
import { formatMacroNumber, formatServingAmount, scaleMacros } from '@/utils/macros';

interface SupplementPickerSheetProps {
  open: boolean;
  brands: SupplementBrand[];
  onClose: () => void;
  onAddProduct: (params: {
    brand: SupplementBrand;
    product: BrandProduct;
    servings: number;
    category: MealCategory;
  }) => Promise<void>;
  onCreateBrand: (name: string, shortTag?: string) => Promise<SupplementBrand>;
  onCreateProduct: (
    brandId: string,
    product: Omit<BrandProduct, 'id' | 'brandId'>
  ) => Promise<BrandProduct>;
}

export function SupplementPickerSheet({
  open,
  brands,
  onClose,
  onAddProduct,
  onCreateBrand,
  onCreateProduct,
}: SupplementPickerSheetProps) {
  const [selectedBrandId, setSelectedBrandId] = useState<string | null>(null);
  const [servingsByProduct, setServingsByProduct] = useState<Record<string, number>>({});
  const [category, setCategory] = useState<MealCategory>(() =>
    getDefaultMealCategoryForHour()
  );

  // Add brand inline form
  const [showAddBrand, setShowAddBrand] = useState(false);
  const [brandName, setBrandName] = useState('');
  const [brandTag, setBrandTag] = useState('');
  const [brandError, setBrandError] = useState('');
  const [savingBrand, setSavingBrand] = useState(false);

  // Add product inline form
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [prodName, setProdName] = useState('');
  const [prodServing, setProdServing] = useState('1 ölçek');
  const [prodKcal, setProdKcal] = useState('');
  const [prodProtein, setProdProtein] = useState('');
  const [prodCarb, setProdCarb] = useState('');
  const [prodFat, setProdFat] = useState('');
  const [prodError, setProdError] = useState('');
  const [savingProd, setSavingProd] = useState(false);

  const pinnedBrands = brands.filter((b) => b.isPinned);
  const selectedBrand = pinnedBrands.find((b) => b.id === selectedBrandId) ?? null;

  useEffect(() => {
    if (!open) return;
    setCategory(getDefaultMealCategoryForHour());
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const getServings = (product: BrandProduct): number => {
    return servingsByProduct[product.id] ?? product.defaultAmount ?? 1;
  };

  const adjustServings = (product: BrandProduct, delta: number) => {
    const current = getServings(product);
    const next = Math.max(0.5, Math.round((current + delta) * 2) / 2);
    setServingsByProduct((prev) => ({ ...prev, [product.id]: next }));
  };

  const handleSaveBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = brandName.trim();
    if (!trimmed) {
      setBrandError('Marka adı gerekli.');
      return;
    }
    setSavingBrand(true);
    setBrandError('');
    try {
      const created = await onCreateBrand(trimmed, brandTag.trim() || undefined);
      setBrandName('');
      setBrandTag('');
      setShowAddBrand(false);
      setSelectedBrandId(created.id);
    } catch (err) {
      setBrandError(err instanceof Error ? err.message : 'Marka eklenemedi.');
    } finally {
      setSavingBrand(false);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBrand) return;
    const trimmed = prodName.trim();
    if (!trimmed) {
      setProdError('Ürün adı gerekli.');
      return;
    }
    setSavingProd(true);
    setProdError('');
    try {
      await onCreateProduct(selectedBrand.id, {
        name: trimmed,
        servingLabel: prodServing.trim() || '1 servis',
        defaultAmount: 1,
        macros: {
          kcal: Number(prodKcal) || 0,
          protein: Number(prodProtein) || 0,
          carb: Number(prodCarb) || 0,
          fat: Number(prodFat) || 0,
        },
      });
      setProdName('');
      setProdServing('1 ölçek');
      setProdKcal('');
      setProdProtein('');
      setProdCarb('');
      setProdFat('');
      setShowAddProduct(false);
    } catch (err) {
      setProdError(err instanceof Error ? err.message : 'Ürün eklenemedi.');
    } finally {
      setSavingProd(false);
    }
  };

  return (
    <AnimatePresence>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden overscroll-none"
          role="dialog"
          aria-modal="true"
          aria-label="Supplement seçici"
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
            className="relative z-10 flex max-h-[88dvh] min-h-0 w-full max-w-lg flex-col overflow-x-clip rounded-t-3xl border border-white/[0.1] bg-[#121216] pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-white/15" aria-hidden="true" />

            {/* Header */}
            <div className="flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-white/[0.07] px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                {selectedBrand ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBrandId(null);
                      setShowAddProduct(false);
                    }}
                    className="inline-flex h-9 items-center gap-1 rounded-xl bg-white/[0.06] px-2.5 text-xs font-semibold text-zinc-200 transition-colors hover:bg-white/[0.12]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Markalar
                  </button>
                ) : null}
                <h2 className="truncate text-base font-semibold text-zinc-100">
                  {selectedBrand ? selectedBrand.name : 'Supplementler'}
                </h2>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Supplement penceresini kapat"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4.5 w-4.5" aria-hidden="true" />
              </button>
            </div>

            {/* Body */}
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-clip overscroll-y-contain px-4 py-4 touch-pan-y [-webkit-overflow-scrolling:touch]">
              {!selectedBrand ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-zinc-400">
                      Yalnızca sabitlenmiş markalarınız gösterilir.
                    </p>
                    <Link
                      href="/ayarlar"
                      onClick={onClose}
                      className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-zinc-300 hover:text-emerald-300"
                    >
                      <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                      Tümünü Yönet
                    </Link>
                  </div>

                  {pinnedBrands.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-white/[0.12] px-4 py-6 text-center">
                      <p className="text-sm font-medium text-zinc-200">
                        Sabitlenmiş marka bulunmuyor.
                      </p>
                      <p className="mt-1 text-xs text-zinc-400">
                        Aşağıdan yeni marka ekleyin veya Ayarlar bölümünden markalarınızı sabitleyin.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {pinnedBrands.map((brand) => (
                        <button
                          key={brand.id}
                          type="button"
                          onClick={() => {
                            setSelectedBrandId(brand.id);
                            setShowAddBrand(false);
                          }}
                          className="flex w-full items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#18181d] px-4 py-3.5 text-left transition-colors hover:border-emerald-500/35 hover:bg-[#1c1c23]"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-xs font-bold tracking-wider text-emerald-300">
                              {brand.shortTag || brand.name.slice(0, 2).toUpperCase()}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold text-zinc-100">
                                {brand.name}
                              </p>
                              <p className="text-xs text-zinc-400 tabular-nums">
                                {brand.products.length} ürün
                              </p>
                            </div>
                          </div>
                          <ChevronRight className="h-4.5 w-4.5 shrink-0 text-zinc-400" aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  )}

                  {!showAddBrand ? (
                    <button
                      type="button"
                      onClick={() => setShowAddBrand(true)}
                      className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-white/[0.16] text-sm font-semibold text-zinc-200 transition-colors hover:border-emerald-500/40 hover:bg-emerald-500/5 hover:text-emerald-300"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      Marka Ekle
                    </button>
                  ) : (
                    <form
                      onSubmit={handleSaveBrand}
                      className="space-y-3 rounded-2xl border border-white/[0.1] bg-[#18181d] p-3.5"
                    >
                      <div className="grid min-w-0 grid-cols-3 gap-2">
                        <div className="col-span-2 min-w-0">
                          <label className="mb-1 block text-xs font-medium text-zinc-300">
                            Marka Adı
                          </label>
                          <input
                            type="text"
                            value={brandName}
                            onChange={(e) => setBrandName(e.target.value)}
                            placeholder="Örn: Bigjoy, HIQ"
                            className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#0f0f13] px-3 text-sm text-zinc-100 placeholder:text-zinc-500"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="mb-1 block text-xs font-medium text-zinc-300">
                            Kısaltma
                          </label>
                          <input
                            type="text"
                            maxLength={4}
                            value={brandTag}
                            onChange={(e) => setBrandTag(e.target.value)}
                            placeholder="BJ"
                            className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#0f0f13] px-3 text-sm uppercase text-zinc-100 placeholder:text-zinc-500"
                          />
                        </div>
                      </div>
                      {brandError ? (
                        <p className="text-xs text-rose-300">{brandError}</p>
                      ) : null}
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setShowAddBrand(false);
                            setBrandError('');
                          }}
                          className="h-9 rounded-xl px-3 text-xs font-medium text-zinc-400 hover:text-white"
                        >
                          Vazgeç
                        </button>
                        <button
                          type="submit"
                          disabled={savingBrand}
                          className="h-9 rounded-xl bg-emerald-500 px-3.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
                        >
                          {savingBrand ? 'Kaydediliyor...' : 'Markayı Kaydet'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              ) : (
                <div className="min-w-0 space-y-4">
                  {/* Target meal category selector */}
                  <div>
                    <p className="mb-2 text-xs font-medium text-zinc-400">Eklenecek Öğün</p>
                    <div className="flex flex-wrap gap-1.5">
                      {MEAL_CATEGORIES.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setCategory(cat)}
                          className={`h-8 shrink-0 rounded-full px-3 text-xs font-medium transition-colors ${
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

                  {selectedBrand.products.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-white/[0.12] px-4 py-6 text-center">
                      <p className="text-sm font-medium text-zinc-200">
                        Bu markada henüz ürün yok.
                      </p>
                      <p className="mt-1 text-xs text-zinc-400">
                        Aşağıdan ilk ürünü ekleyebilirsiniz.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {selectedBrand.products.map((product) => {
                        const servings = getServings(product);
                        const scaled = scaleMacros(product.macros, servings);

                        return (
                          <div
                            key={product.id}
                            className="rounded-2xl border border-white/[0.08] bg-[#18181d] p-3.5"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-zinc-100">
                                  {product.name}
                                </p>
                                <p className="mt-0.5 text-xs text-zinc-400">
                                  {formatServingAmount(product.servingLabel, servings)}
                                </p>
                                <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs tabular-nums">
                                  <span className="font-semibold text-zinc-100">
                                    {formatMacroNumber(scaled.kcal, 0)} kcal
                                  </span>
                                  <span className="text-sky-300">
                                    P {formatMacroNumber(scaled.protein, 1)}g
                                  </span>
                                  <span className="text-amber-300">
                                    K {formatMacroNumber(scaled.carb, 1)}g
                                  </span>
                                  <span className="text-rose-300">
                                    Y {formatMacroNumber(scaled.fat, 1)}g
                                  </span>
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  void onAddProduct({
                                    brand: selectedBrand,
                                    product,
                                    servings: product.defaultAmount || 1,
                                    category,
                                  })
                                }
                                title="Varsayılan 1 servisle anında ekle"
                                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-2.5 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20"
                              >
                                <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                                +1
                              </button>
                            </div>

                            <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                              <div className="flex items-center gap-1 rounded-xl bg-[#0f0f13] p-1">
                                <button
                                  type="button"
                                  onClick={() => adjustServings(product, -0.5)}
                                  aria-label={`${product.name} servisini azalt`}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-300 hover:bg-white/[0.08] hover:text-white"
                                >
                                  <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <span className="min-w-[3.25rem] text-center text-xs font-semibold text-zinc-100 tabular-nums">
                                  {formatMacroNumber(servings, 1)}×
                                </span>
                                <button
                                  type="button"
                                  onClick={() => adjustServings(product, 0.5)}
                                  aria-label={`${product.name} servisini artır`}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-300 hover:bg-white/[0.08] hover:text-white"
                                >
                                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  void onAddProduct({
                                    brand: selectedBrand,
                                    product,
                                    servings,
                                    category,
                                  })
                                }
                                className="h-10 rounded-xl bg-emerald-500 px-4 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 active:scale-[0.98]"
                              >
                                Günlüğe Ekle
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {!showAddProduct ? (
                    <button
                      type="button"
                      onClick={() => setShowAddProduct(true)}
                      className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-white/[0.16] text-sm font-semibold text-zinc-200 transition-colors hover:border-emerald-500/40 hover:bg-emerald-500/5 hover:text-emerald-300"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      Ürün Ekle
                    </button>
                  ) : (
                    <form
                      onSubmit={handleSaveProduct}
                      className="space-y-3 rounded-2xl border border-white/[0.1] bg-[#18181d] p-3.5"
                    >
                      <div className="grid min-w-0 grid-cols-2 gap-2">
                        <div className="col-span-2 min-w-0">
                          <label className="mb-1 block text-xs font-medium text-zinc-300">
                            Ürün Adı
                          </label>
                          <input
                            type="text"
                            value={prodName}
                            onChange={(e) => setProdName(e.target.value)}
                            placeholder="Örn: Whey Isolate"
                            className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#0f0f13] px-3 text-sm text-zinc-100 placeholder:text-zinc-500"
                          />
                        </div>
                        <div className="col-span-2 min-w-0">
                          <label className="mb-1 block text-xs font-medium text-zinc-300">
                            1 Servis Etiketi
                          </label>
                          <input
                            type="text"
                            value={prodServing}
                            onChange={(e) => setProdServing(e.target.value)}
                            placeholder="Örn: 1 ölçek (30g)"
                            className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#0f0f13] px-3 text-sm text-zinc-100 placeholder:text-zinc-500"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="mb-1 block text-xs font-medium text-zinc-300">
                            Kalori (kcal)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={prodKcal}
                            onChange={(e) => setProdKcal(e.target.value)}
                            placeholder="0"
                            className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#0f0f13] px-3 text-sm text-zinc-100 tabular-nums"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="mb-1 block text-xs font-medium text-sky-300">
                            Protein (g)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={prodProtein}
                            onChange={(e) => setProdProtein(e.target.value)}
                            placeholder="0"
                            className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#0f0f13] px-3 text-sm text-zinc-100 tabular-nums"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="mb-1 block text-xs font-medium text-amber-300">
                            Karbonhidrat (g)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={prodCarb}
                            onChange={(e) => setProdCarb(e.target.value)}
                            placeholder="0"
                            className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#0f0f13] px-3 text-sm text-zinc-100 tabular-nums"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="mb-1 block text-xs font-medium text-rose-300">
                            Yağ (g)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={prodFat}
                            onChange={(e) => setProdFat(e.target.value)}
                            placeholder="0"
                            className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#0f0f13] px-3 text-sm text-zinc-100 tabular-nums"
                          />
                        </div>
                      </div>
                      {prodError ? (
                        <p className="text-xs text-rose-300">{prodError}</p>
                      ) : null}
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setShowAddProduct(false);
                            setProdError('');
                          }}
                          className="h-9 rounded-xl px-3 text-xs font-medium text-zinc-400 hover:text-white"
                        >
                          Vazgeç
                        </button>
                        <button
                          type="submit"
                          disabled={savingProd}
                          className="h-9 rounded-xl bg-emerald-500 px-3.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
                        >
                          {savingProd ? 'Kaydediliyor...' : 'Ürünü Kaydet'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
