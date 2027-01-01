'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Save, X } from 'lucide-react';
import type { UpdateBrandProductInput } from '@/services/storageService';
import type { BrandProduct, SupplementBrand } from '@/types/nutrition';
import { formatMacroNumber, scaleMacros } from '@/utils/macros';
import {
  applyServingUnitPreset,
  buildProductEditDraft,
  parseDecimalInput,
  SERVING_UNIT_PRESETS,
  validateProductEditDraft,
  type ProductEditDraft,
} from '@/utils/productEditor';
import { normalizeBrandKey } from '@/utils/supplementMatch';

interface CatalogProductEditSheetProps {
  open: boolean;
  sourceBrand: SupplementBrand | null;
  product: BrandProduct | null;
  allBrands: SupplementBrand[];
  onClose: () => void;
  onSave: (input: UpdateBrandProductInput) => Promise<void>;
}

export function CatalogProductEditSheet({
  open,
  sourceBrand,
  product,
  allBrands,
  onClose,
  onSave,
}: CatalogProductEditSheetProps) {
  const hasTarget = Boolean(sourceBrand && product);

  const [draft, setDraft] = useState<ProductEditDraft>({
    productName: '',
    brandName: '',
    servingLabel: '1 ölçek',
    defaultAmount: '1',
    kcal: '0',
    protein: '0',
    carb: '0',
    fat: '0',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || !sourceBrand || !product) return;
    setDraft(buildProductEditDraft(sourceBrand, product));
    setError('');
  }, [open, sourceBrand, product]);

  useEffect(() => {
    if (!open || !hasTarget) return;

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
  }, [open, hasTarget]);

  const previewMacros = useMemo(() => {
    const parseOrZero = (raw: string) => {
      const res = parseDecimalInput(raw, { allowEmpty: true, emptyValue: 0 });
      return res.ok ? res.value : 0;
    };
    return {
      kcal: parseOrZero(draft.kcal),
      protein: parseOrZero(draft.protein),
      carb: parseOrZero(draft.carb),
      fat: parseOrZero(draft.fat),
    };
  }, [draft.kcal, draft.protein, draft.carb, draft.fat]);

  const previewDefaultAmount = useMemo(() => {
    const res = parseDecimalInput(draft.defaultAmount, { allowEmpty: false });
    return res.ok && res.value > 0 ? res.value : 1;
  }, [draft.defaultAmount]);

  const scaledPreview = useMemo(
    () => scaleMacros(previewMacros, previewDefaultAmount),
    [previewMacros, previewDefaultAmount]
  );

  const brandMoveNotice = useMemo(() => {
    if (!sourceBrand) return null;
    const trimmed = draft.brandName.trim();
    if (!trimmed) return null;
    const targetKey = normalizeBrandKey(trimmed);
    const sourceKey = normalizeBrandKey(sourceBrand.name);
    if (!targetKey || targetKey === sourceKey) return null;
    const existing = allBrands.find((b) => normalizeBrandKey(b.name) === targetKey);
    if (existing) {
      return `Bu ürün "${existing.name}" markasına taşınacak.`;
    }
    return `Yeni sabitli marka oluşturulacak: "${trimmed}".`;
  }, [allBrands, draft.brandName, sourceBrand]);

  const updateField = <K extends keyof ProductEditDraft>(
    key: K,
    value: ProductEditDraft[K]
  ) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    if (error) setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceBrand || !product) return;

    const validated = validateProductEditDraft(draft);
    if (!validated.ok) {
      setError(validated.error);
      return;
    }

    setSaving(true);
    setError('');
    try {
      await onSave({
        sourceBrandId: sourceBrand.id,
        productId: product.id,
        brandName: validated.data.brandName,
        productName: validated.data.productName,
        servingLabel: validated.data.servingLabel,
        defaultAmount: validated.data.defaultAmount,
        macros: validated.data.macros,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ürün güncellenemedi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {open && hasTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden overscroll-none"
          role="dialog"
          aria-modal="true"
          aria-label="Katalog ürününü düzenle"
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

          <motion.form
            onSubmit={(e) => void handleSubmit(e)}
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
                <h2 className="truncate text-base font-semibold text-zinc-100">
                  Ürünü Düzenle
                </h2>
                <p className="truncate text-xs text-zinc-400">
                  {sourceBrand?.name} · {product?.name}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Düzenleme penceresini kapat"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4.5 w-4.5" aria-hidden="true" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-clip overscroll-y-contain px-4 py-4 touch-pan-y [-webkit-overflow-scrolling:touch]">
              {/* Live 1-serving summary */}
              <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.06] px-3.5 py-2.5 tabular-nums">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-medium uppercase tracking-wide text-emerald-300">
                      1 Servis Önizleme
                    </span>
                    <p className="text-lg font-bold leading-tight text-zinc-50">
                      {formatMacroNumber(previewMacros.kcal, 0)} kcal
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium">
                    <span className="text-sky-300">
                      P {formatMacroNumber(previewMacros.protein, 1)}g
                    </span>
                    <span className="text-amber-300">
                      K {formatMacroNumber(previewMacros.carb, 1)}g
                    </span>
                    <span className="text-rose-300">
                      Y {formatMacroNumber(previewMacros.fat, 1)}g
                    </span>
                  </div>
                </div>
                {Math.abs(previewDefaultAmount - 1) > 1e-6 ? (
                  <p className="mt-1.5 border-t border-emerald-500/15 pt-1.5 text-[11px] text-emerald-100/80">
                    Varsayılan ({formatMacroNumber(previewDefaultAmount, 2)}×):{' '}
                    {formatMacroNumber(scaledPreview.kcal, 0)} kcal · P{' '}
                    {formatMacroNumber(scaledPreview.protein, 1)}g · K{' '}
                    {formatMacroNumber(scaledPreview.carb, 1)}g · Y{' '}
                    {formatMacroNumber(scaledPreview.fat, 1)}g
                  </p>
                ) : null}
              </div>

              {/* Product Name */}
              <div className="min-w-0">
                <label
                  htmlFor="edit-prod-name"
                  className="mb-1.5 block text-xs font-medium text-zinc-300"
                >
                  Ürün Adı
                </label>
                <input
                  id="edit-prod-name"
                  type="text"
                  value={draft.productName}
                  onChange={(e) => updateField('productName', e.target.value)}
                  placeholder="Örn: Whey Protein"
                  className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm text-zinc-100 placeholder:text-zinc-500"
                />
              </div>

              {/* Brand Name + Quick chips */}
              <div className="min-w-0 space-y-2">
                <div>
                  <label
                    htmlFor="edit-prod-brand"
                    className="mb-1.5 block text-xs font-medium text-zinc-300"
                  >
                    Marka
                  </label>
                  <input
                    id="edit-prod-brand"
                    type="text"
                    value={draft.brandName}
                    onChange={(e) => updateField('brandName', e.target.value)}
                    placeholder="Örn: Proteinocean, HIQ, Bigjoy"
                    className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm text-zinc-100 placeholder:text-zinc-500"
                  />
                </div>

                {allBrands.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {allBrands.map((brand) => {
                      const active =
                        normalizeBrandKey(draft.brandName) ===
                        normalizeBrandKey(brand.name);
                      return (
                        <button
                          key={brand.id}
                          type="button"
                          onClick={() => updateField('brandName', brand.name)}
                          className={`h-7 shrink-0 rounded-full px-2.5 text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-emerald-500 text-zinc-950'
                              : 'border border-white/[0.08] bg-[#18181d] text-zinc-300 hover:text-white'
                          }`}
                        >
                          {brand.name}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {brandMoveNotice ? (
                  <p className="text-[11px] text-amber-300">{brandMoveNotice}</p>
                ) : null}
              </div>

              {/* Serving Label + Unit Presets */}
              <div className="min-w-0 space-y-2">
                <div>
                  <label
                    htmlFor="edit-prod-serving"
                    className="mb-1.5 block text-xs font-medium text-zinc-300"
                  >
                    Varsayılan Porsiyon / Ölçek
                  </label>
                  <input
                    id="edit-prod-serving"
                    type="text"
                    value={draft.servingLabel}
                    onChange={(e) => updateField('servingLabel', e.target.value)}
                    placeholder="Örn: 1 ölçek (25g), 30g, 250ml"
                    className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm text-zinc-100 placeholder:text-zinc-500"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-zinc-500">Hızlı birim:</span>
                  {SERVING_UNIT_PRESETS.map((unit) => (
                    <button
                      key={unit}
                      type="button"
                      onClick={() =>
                        updateField(
                          'servingLabel',
                          applyServingUnitPreset(draft.servingLabel, unit)
                        )
                      }
                      className="h-7 shrink-0 rounded-lg border border-white/[0.08] bg-[#18181d] px-2.5 text-[11px] font-medium text-zinc-300 transition-colors hover:border-emerald-500/35 hover:text-emerald-300"
                    >
                      {unit}
                    </button>
                  ))}
                </div>
              </div>

              {/* Default Serving Multiplier */}
              <div className="min-w-0">
                <label
                  htmlFor="edit-prod-default-amount"
                  className="mb-1.5 block text-xs font-medium text-zinc-300"
                >
                  Varsayılan Servis Adedi
                </label>
                <input
                  id="edit-prod-default-amount"
                  type="text"
                  inputMode="decimal"
                  value={draft.defaultAmount}
                  onChange={(e) => updateField('defaultAmount', e.target.value)}
                  placeholder="1"
                  className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm font-medium text-zinc-100 tabular-nums placeholder:text-zinc-500"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  Hızlı eklemede kullanılan çarpan (örn: 1 veya 1,5). Virgül veya nokta kullanabilirsiniz.
                </p>
              </div>

              {/* Macros (per 1 serving) */}
              <div className="min-w-0 space-y-2">
                <p className="text-xs font-medium text-zinc-300">
                  Makro Değerleri <span className="text-zinc-500">(1 servis başına)</span>
                </p>
                <div className="grid min-w-0 grid-cols-2 gap-2.5">
                  <div className="min-w-0">
                    <label
                      htmlFor="edit-prod-kcal"
                      className="mb-1 block text-[11px] font-medium text-zinc-300"
                    >
                      Kalori (kcal)
                    </label>
                    <input
                      id="edit-prod-kcal"
                      type="text"
                      inputMode="decimal"
                      value={draft.kcal}
                      onChange={(e) => updateField('kcal', e.target.value)}
                      placeholder="0"
                      className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm font-semibold text-zinc-100 tabular-nums"
                    />
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="edit-prod-protein"
                      className="mb-1 block text-[11px] font-medium text-sky-300"
                    >
                      Protein (g)
                    </label>
                    <input
                      id="edit-prod-protein"
                      type="text"
                      inputMode="decimal"
                      value={draft.protein}
                      onChange={(e) => updateField('protein', e.target.value)}
                      placeholder="0"
                      className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm font-semibold text-zinc-100 tabular-nums"
                    />
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="edit-prod-carb"
                      className="mb-1 block text-[11px] font-medium text-amber-300"
                    >
                      Karbonhidrat (g)
                    </label>
                    <input
                      id="edit-prod-carb"
                      type="text"
                      inputMode="decimal"
                      value={draft.carb}
                      onChange={(e) => updateField('carb', e.target.value)}
                      placeholder="0"
                      className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm font-semibold text-zinc-100 tabular-nums"
                    />
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="edit-prod-fat"
                      className="mb-1 block text-[11px] font-medium text-rose-300"
                    >
                      Yağ (g)
                    </label>
                    <input
                      id="edit-prod-fat"
                      type="text"
                      inputMode="decimal"
                      value={draft.fat}
                      onChange={(e) => updateField('fat', e.target.value)}
                      placeholder="0"
                      className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm font-semibold text-zinc-100 tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {error ? (
                <p
                  role="alert"
                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
                >
                  {error}
                </p>
              ) : null}
            </div>

            {/* Sticky Footer */}
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-white/[0.08] bg-[#121216] px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="h-12 shrink-0 rounded-2xl border border-white/[0.1] bg-[#18181d] px-4 text-xs font-semibold text-zinc-300 transition-colors hover:bg-white/[0.08] hover:text-white disabled:opacity-60"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-12 min-w-[160px] flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-4 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 active:scale-[0.99] disabled:opacity-60"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                {saving ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}
              </button>
            </div>
          </motion.form>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
