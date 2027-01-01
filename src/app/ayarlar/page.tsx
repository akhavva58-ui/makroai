'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowLeft,
  Download,
  FileSpreadsheet,
  Lock,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { CatalogProductEditSheet } from '@/components/CatalogProductEditSheet';
import { ToastViewport, type ToastMessage } from '@/components/ToastViewport';
import {
  DEFAULT_GOALS,
  storageService,
  type UpdateBrandProductInput,
} from '@/services/storageService';
import type {
  BrandProduct,
  DailyGoals,
  ImportMode,
  NutritionBackupV1,
  SupplementBrand,
} from '@/types/nutrition';
import { getLocalDateString } from '@/utils/date';
import {
  createBackupJson,
  entriesToCsv,
  parseBackupJson,
  triggerBrowserDownload,
} from '@/utils/export';
import { createId, formatMacroNumber } from '@/utils/macros';
import { parseDecimalInput } from '@/utils/productEditor';

export default function SettingsPage() {
  const [goals, setGoals] = useState<DailyGoals>(DEFAULT_GOALS);
  const [brands, setBrands] = useState<SupplementBrand[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingGoals, setSavingGoals] = useState(false);

  // Add brand state
  const [newBrandName, setNewBrandName] = useState('');
  const [newBrandTag, setNewBrandTag] = useState('');

  // Add product state (tracked per brand)
  const [addingProductBrandId, setAddingProductBrandId] = useState<string | null>(null);
  const [prodName, setProdName] = useState('');
  const [prodServing, setProdServing] = useState('1 ölçek');
  const [prodKcal, setProdKcal] = useState('');
  const [prodProtein, setProdProtein] = useState('');
  const [prodCarb, setProdCarb] = useState('');
  const [prodFat, setProdFat] = useState('');

  // Edit product sheet state
  const [editingTarget, setEditingTarget] = useState<{
    brand: SupplementBrand;
    product: BrandProduct;
  } | null>(null);

  // Backup import preview state
  const [pendingBackup, setPendingBackup] = useState<NutritionBackupV1 | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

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
      const timer = window.setTimeout(() => dismissToast(id), 3200);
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

  const loadData = useCallback(async () => {
    try {
      const [loadedGoals, loadedBrands] = await Promise.all([
        storageService.getGoals(),
        storageService.getBrands(),
      ]);
      setGoals(loadedGoals);
      setBrands(loadedBrands);
    } catch {
      showToast('Ayarlar yüklenemedi.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const estimatedMacroKcal = Math.round(
    goals.protein * 4 + goals.carb * 4 + goals.fat * 9
  );

  const handleSaveGoals = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGoals(true);
    try {
      const saved = await storageService.saveGoals(goals);
      setGoals(saved);
      showToast('Günlük hedefler kaydedildi ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Hedefler kaydedilemedi.', 'error');
    } finally {
      setSavingGoals(false);
    }
  };

  const handleAddBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newBrandName.trim();
    if (!trimmed) {
      showToast('Marka adı girin.', 'error');
      return;
    }
    try {
      await storageService.upsertBrand({
        name: trimmed,
        shortTag: newBrandTag.trim() || undefined,
        isPinned: true,
      });
      setNewBrandName('');
      setNewBrandTag('');
      await loadData();
      showToast('Marka eklendi ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Marka eklenemedi.', 'error');
    }
  };

  const handleTogglePin = async (brand: SupplementBrand) => {
    try {
      await storageService.toggleBrandPinned(brand.id);
      await loadData();
      showToast(
        brand.isPinned
          ? `${brand.name} hızlı menüden gizlendi`
          : `${brand.name} sabitlendi ✓`,
        'info'
      );
    } catch {
      showToast('Marka güncellenemedi.', 'error');
    }
  };

  const handleDeleteBrand = async (brand: SupplementBrand) => {
    try {
      await storageService.deleteBrand(brand.id);
      await loadData();
      showToast(`${brand.name} silindi`, 'info');
    } catch {
      showToast('Marka silinemedi.', 'error');
    }
  };

  const handleAddProduct = async (e: React.FormEvent, brandId: string) => {
    e.preventDefault();
    const trimmed = prodName.trim();
    if (!trimmed) {
      showToast('Ürün adı girin.', 'error');
      return;
    }

    const macroChecks: Array<{ label: string; raw: string }> = [
      { label: 'Kalori', raw: prodKcal },
      { label: 'Protein', raw: prodProtein },
      { label: 'Karbonhidrat', raw: prodCarb },
      { label: 'Yağ', raw: prodFat },
    ];
    const parsedValues: number[] = [];
    for (const check of macroChecks) {
      const parsed = parseDecimalInput(check.raw, { allowEmpty: true, emptyValue: 0 });
      if (!parsed.ok) {
        showToast(
          `${check.label} için geçerli bir sayı girin (virgül veya nokta kullanabilirsiniz).`,
          'error'
        );
        return;
      }
      parsedValues.push(parsed.value);
    }

    try {
      await storageService.upsertProduct(brandId, {
        name: trimmed,
        servingLabel: prodServing.trim() || '1 servis',
        defaultAmount: 1,
        macros: {
          kcal: parsedValues[0] ?? 0,
          protein: parsedValues[1] ?? 0,
          carb: parsedValues[2] ?? 0,
          fat: parsedValues[3] ?? 0,
        },
      });
      setAddingProductBrandId(null);
      setProdName('');
      setProdServing('1 ölçek');
      setProdKcal('');
      setProdProtein('');
      setProdCarb('');
      setProdFat('');
      await loadData();
      showToast('Ürün eklendi ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Ürün eklenemedi.', 'error');
    }
  };

  const handleUpdateProduct = async (input: UpdateBrandProductInput) => {
    const result = await storageService.updateBrandProduct(input);
    setEditingTarget(null);
    await loadData();
    if (result.brand.id !== input.sourceBrandId) {
      showToast(`Ürün güncellendi ve ${result.brand.name} markasına taşındı ✓`);
    } else {
      showToast('Ürün güncellendi ✓');
    }
  };

  const handleDeleteProduct = async (brandId: string, productId: string) => {
    try {
      await storageService.deleteProduct(brandId, productId);
      await loadData();
      showToast('Ürün silindi', 'info');
    } catch {
      showToast('Ürün silinemedi.', 'error');
    }
  };

  const handleRestoreSeed = async () => {
    try {
      await storageService.resetSeedBrands();
      await loadData();
      showToast('Proteinocean başlangıç verileri geri yüklendi ✓');
    } catch {
      showToast('Geri yükleme başarısız.', 'error');
    }
  };

  const handleExportCsv = async () => {
    try {
      const entries = await storageService.getEntries();
      if (entries.length === 0) {
        showToast('Dışa aktarılacak öğün kaydı bulunmuyor.', 'info');
        return;
      }
      const csv = entriesToCsv(entries);
      triggerBrowserDownload(
        csv,
        `makroai-kayitlar-${getLocalDateString()}.csv`,
        'text/csv;charset=utf-8'
      );
      showToast('CSV dosyası indirildi ✓');
    } catch {
      showToast('CSV dışa aktarılamadı.', 'error');
    }
  };

  const handleExportJson = async () => {
    try {
      const backup = await storageService.exportAllData();
      const json = createBackupJson(backup);
      triggerBrowserDownload(
        json,
        `makroai-yedek-${getLocalDateString()}.json`,
        'application/json;charset=utf-8'
      );
      showToast('JSON yedeği indirildi ✓');
    } catch {
      showToast('JSON yedeği oluşturulamadı.', 'error');
    }
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = parseBackupJson(text);
      if (!parsed.ok) {
        showToast(parsed.error, 'error');
        return;
      }
      setPendingBackup(parsed.data);
    } catch {
      showToast('Dosya okunamadı. Lütfen tekrar deneyin.', 'error');
    }
  };

  const handleApplyImport = async (mode: ImportMode) => {
    if (!pendingBackup) return;
    setImporting(true);
    try {
      await storageService.importAllData(pendingBackup, mode);
      setPendingBackup(null);
      await loadData();
      showToast(
        mode === 'replace'
          ? 'Yedek geri yüklendi (üzerine yazıldı) ✓'
          : 'Yedek verileri birleştirildi ✓'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'İçe aktarma başarısız.', 'error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="min-h-dvh overflow-x-clip overscroll-y-contain bg-[#09090b] text-zinc-100 touch-pan-y">
      <ToastViewport toasts={toasts} onDismiss={dismissToast} />

      <div className="mx-auto flex min-h-dvh w-full max-w-lg min-w-0 flex-col gap-5 px-4 pb-16 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <header className="flex min-w-0 items-center gap-2.5">
          <Link
            href="/"
            aria-label="Ana ekrana dön"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#121216] text-zinc-300 transition-colors hover:text-white"
          >
            <ArrowLeft className="h-4.5 w-4.5" aria-hidden="true" />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-bold tracking-tight text-zinc-50">Ayarlar</h1>
            <p className="text-xs text-zinc-400">
              Hedefler, markalar ve veri yedekleme
            </p>
          </div>
        </header>

        {/* Daily Goals */}
        <section className="min-w-0 overflow-x-clip rounded-3xl border border-white/[0.08] bg-[#121216] p-4">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-zinc-100">Günlük Hedefler</h2>
            <span className="text-[11px] text-zinc-400 tabular-nums">
              Makrolar ≈ {formatMacroNumber(estimatedMacroKcal, 0)} kcal
            </span>
          </div>

          {loading ? (
            <div className="h-28 animate-pulse rounded-2xl bg-[#18181d]" />
          ) : (
            <form onSubmit={handleSaveGoals} className="min-w-0 space-y-3">
              <div className="grid min-w-0 grid-cols-2 gap-2.5">
                <div className="min-w-0">
                  <label
                    htmlFor="goal-kcal"
                    className="mb-1 block text-xs font-medium text-zinc-300"
                  >
                    Kalori (kcal)
                  </label>
                  <input
                    id="goal-kcal"
                    type="number"
                    min="500"
                    step="10"
                    value={goals.kcal}
                    onChange={(e) =>
                      setGoals((prev) => ({
                        ...prev,
                        kcal: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm font-semibold text-zinc-100 tabular-nums"
                  />
                </div>
                <div className="min-w-0">
                  <label
                    htmlFor="goal-protein"
                    className="mb-1 block text-xs font-medium text-sky-300"
                  >
                    Protein (g)
                  </label>
                  <input
                    id="goal-protein"
                    type="number"
                    min="0"
                    step="1"
                    value={goals.protein}
                    onChange={(e) =>
                      setGoals((prev) => ({
                        ...prev,
                        protein: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm font-semibold text-zinc-100 tabular-nums"
                  />
                </div>
                <div className="min-w-0">
                  <label
                    htmlFor="goal-carb"
                    className="mb-1 block text-xs font-medium text-amber-300"
                  >
                    Karbonhidrat (g)
                  </label>
                  <input
                    id="goal-carb"
                    type="number"
                    min="0"
                    step="1"
                    value={goals.carb}
                    onChange={(e) =>
                      setGoals((prev) => ({
                        ...prev,
                        carb: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm font-semibold text-zinc-100 tabular-nums"
                  />
                </div>
                <div className="min-w-0">
                  <label
                    htmlFor="goal-fat"
                    className="mb-1 block text-xs font-medium text-rose-300"
                  >
                    Yağ (g)
                  </label>
                  <input
                    id="goal-fat"
                    type="number"
                    min="0"
                    step="1"
                    value={goals.fat}
                    onChange={(e) =>
                      setGoals((prev) => ({
                        ...prev,
                        fat: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm font-semibold text-zinc-100 tabular-nums"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingGoals}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                {savingGoals ? 'Kaydediliyor...' : 'Hedefleri Kaydet'}
              </button>
            </form>
          )}
        </section>

        {/* Supplement Brands & Products */}
        <section className="min-w-0 overflow-x-clip rounded-3xl border border-white/[0.08] bg-[#121216] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-zinc-100">
                Supplement Markaları ve Ürünler
              </h2>
              <p className="text-xs text-zinc-400">
                Sabitlenen markalar ana ekrandaki hızlı seçicide görünür.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleRestoreSeed()}
              title="Proteinocean başlangıç ürünlerini geri yükle"
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl bg-white/[0.06] px-2.5 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.12] hover:text-white"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Varsayılan
            </button>
          </div>

          <form onSubmit={handleAddBrand} className="mb-4 flex min-w-0 flex-wrap items-center gap-2">
            <input
              type="text"
              value={newBrandName}
              onChange={(e) => setNewBrandName(e.target.value)}
              placeholder="Yeni marka (örn: Bigjoy, HIQ)"
              aria-label="Yeni marka adı"
              className="h-10 min-w-[140px] flex-1 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm text-zinc-100 placeholder:text-zinc-500"
            />
            <input
              type="text"
              maxLength={4}
              value={newBrandTag}
              onChange={(e) => setNewBrandTag(e.target.value)}
              placeholder="Kod"
              aria-label="Marka kısaltması"
              className="h-10 w-16 shrink-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-2 text-center text-xs uppercase text-zinc-100 placeholder:text-zinc-500"
            />
            <button
              type="submit"
              aria-label="Marka ekle"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-zinc-950 hover:bg-emerald-400"
            >
              <Plus className="h-4.5 w-4.5" aria-hidden="true" />
            </button>
          </form>

          <div className="min-w-0 space-y-3">
            {brands.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-white/[0.12] py-5 text-center text-xs text-zinc-400">
                Kayıtlı marka yok. Yukarıdan ekleyebilir veya Varsayılan ile Proteinocean
                ürünlerini geri yükleyebilirsiniz.
              </p>
            ) : (
              brands.map((brand) => (
                <div
                  key={brand.id}
                  className="min-w-0 overflow-x-clip rounded-2xl border border-white/[0.08] bg-[#18181d] p-3.5"
                >
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-[11px] font-bold text-emerald-300">
                        {brand.shortTag || brand.name.slice(0, 2).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-zinc-100">
                          {brand.name}
                        </p>
                        <p className="text-[11px] text-zinc-400 tabular-nums">
                          {brand.products.length} ürün ·{' '}
                          {brand.isPinned ? 'Sabitli' : 'Gizli'}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleTogglePin(brand)}
                        aria-label={brand.isPinned ? `${brand.name} gizle` : `${brand.name} sabitle`}
                        title={brand.isPinned ? 'Hızlı menüden gizle' : 'Hızlı menüye sabitle'}
                        className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                          brand.isPinned
                            ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                            : 'bg-white/[0.06] text-zinc-400 hover:text-white'
                        }`}
                      >
                        {brand.isPinned ? (
                          <Pin className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <PinOff className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteBrand(brand)}
                        aria-label={`${brand.name} sil`}
                        className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-500/12 text-rose-300 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {brand.products.length > 0 ? (
                    <ul className="mt-3 min-w-0 space-y-1.5 border-t border-white/[0.06] pt-2.5">
                      {brand.products.map((product) => (
                        <li
                          key={product.id}
                          className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl bg-[#101014] px-3 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="break-words text-xs font-medium text-zinc-100">
                              {product.name}{' '}
                              <span className="text-zinc-400">({product.servingLabel})</span>
                              {Math.abs(product.defaultAmount - 1) > 1e-6 ? (
                                <span className="ml-1.5 inline-flex items-center rounded bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-medium text-zinc-300 tabular-nums">
                                  {formatMacroNumber(product.defaultAmount, 2)}×
                                </span>
                              ) : null}
                            </p>
                            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-400 tabular-nums">
                              <span>{formatMacroNumber(product.macros.kcal, 0)} kcal</span>
                              <span className="text-sky-300/90">
                                P {formatMacroNumber(product.macros.protein, 1)}
                              </span>
                              <span className="text-amber-300/90">
                                K {formatMacroNumber(product.macros.carb, 1)}
                              </span>
                              <span className="text-rose-300/90">
                                Y {formatMacroNumber(product.macros.fat, 1)}
                              </span>
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingTarget({ brand, product })}
                              aria-label={`${product.name} düzenle`}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 text-[11px] font-semibold text-zinc-200 transition-colors hover:bg-emerald-500/15 hover:text-emerald-300"
                            >
                              <Pencil className="h-3 w-3 shrink-0" aria-hidden="true" />
                              Düzenle
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteProduct(brand.id, product.id)}
                              aria-label={`${product.name} kaldır`}
                              title="Kaldır"
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-rose-500/15 hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {addingProductBrandId === brand.id ? (
                    <form
                      onSubmit={(e) => void handleAddProduct(e, brand.id)}
                      className="mt-3 min-w-0 space-y-2 overflow-x-clip rounded-xl border border-white/[0.08] bg-[#101014] p-3"
                    >
                      <input
                        type="text"
                        value={prodName}
                        onChange={(e) => setProdName(e.target.value)}
                        placeholder="Ürün adı"
                        aria-label="Ürün adı"
                        className="h-9 w-full min-w-0 rounded-lg border border-white/[0.1] bg-[#18181d] px-2.5 text-xs text-zinc-100"
                      />
                      <input
                        type="text"
                        value={prodServing}
                        onChange={(e) => setProdServing(e.target.value)}
                        placeholder="1 servis etiketi (örn: 1 ölçek 25g)"
                        aria-label="1 servis etiketi"
                        className="h-9 w-full min-w-0 rounded-lg border border-white/[0.1] bg-[#18181d] px-2.5 text-xs text-zinc-100"
                      />
                      <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={prodKcal}
                          onChange={(e) => setProdKcal(e.target.value)}
                          placeholder="kcal"
                          aria-label="Kalori"
                          className="h-9 w-full min-w-0 rounded-lg border border-white/[0.1] bg-[#18181d] px-2 text-xs text-zinc-100 tabular-nums"
                        />
                        <input
                          type="text"
                          inputMode="decimal"
                          value={prodProtein}
                          onChange={(e) => setProdProtein(e.target.value)}
                          placeholder="P"
                          aria-label="Protein"
                          className="h-9 w-full min-w-0 rounded-lg border border-white/[0.1] bg-[#18181d] px-2 text-xs text-zinc-100 tabular-nums"
                        />
                        <input
                          type="text"
                          inputMode="decimal"
                          value={prodCarb}
                          onChange={(e) => setProdCarb(e.target.value)}
                          placeholder="K"
                          aria-label="Karbonhidrat"
                          className="h-9 w-full min-w-0 rounded-lg border border-white/[0.1] bg-[#18181d] px-2 text-xs text-zinc-100 tabular-nums"
                        />
                        <input
                          type="text"
                          inputMode="decimal"
                          value={prodFat}
                          onChange={(e) => setProdFat(e.target.value)}
                          placeholder="Y"
                          aria-label="Yağ"
                          className="h-9 w-full min-w-0 rounded-lg border border-white/[0.1] bg-[#18181d] px-2 text-xs text-zinc-100 tabular-nums"
                        />
                      </div>
                      <div className="flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setAddingProductBrandId(null)}
                          className="h-8 rounded-lg px-2.5 text-xs text-zinc-400 hover:text-white"
                        >
                          Vazgeç
                        </button>
                        <button
                          type="submit"
                          className="h-8 rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
                        >
                          Kaydet
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setAddingProductBrandId(brand.id);
                        setProdName('');
                        setProdServing('1 ölçek');
                        setProdKcal('');
                        setProdProtein('');
                        setProdCarb('');
                        setProdFat('');
                      }}
                      className="mt-2.5 inline-flex h-9 w-full items-center justify-center gap-1 rounded-xl border border-dashed border-white/[0.14] text-xs font-medium text-zinc-300 hover:border-emerald-500/35 hover:text-emerald-300"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Ürün Ekle
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </section>

        {/* Export / Import */}
        <section className="min-w-0 overflow-x-clip rounded-3xl border border-white/[0.08] bg-[#121216] p-4">
          <h2 className="text-sm font-semibold text-zinc-100">
            Dışa / İçe Aktarma & Yedekleme
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            Türkçe karakter uyumlu UTF-8 BOM CSV ve tam JSON yedeği.
          </p>

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-white/[0.1] bg-[#18181d] px-3 text-xs font-semibold text-zinc-100 hover:bg-[#22222a]"
            >
              <FileSpreadsheet className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              CSV Dışa Aktar
            </button>
            <button
              type="button"
              onClick={() => void handleExportJson()}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-white/[0.1] bg-[#18181d] px-3 text-xs font-semibold text-zinc-100 hover:bg-[#22222a]"
            >
              <Download className="h-4 w-4 text-sky-400" aria-hidden="true" />
              JSON Yedek İndir
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleSelectBackupFile(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="mt-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-white/[0.16] text-xs font-semibold text-zinc-200 hover:border-emerald-500/40 hover:bg-emerald-500/5"
          >
            <Upload className="h-4 w-4 text-amber-300" aria-hidden="true" />
            JSON Yedek İçe Aktar
          </button>

          {pendingBackup ? (
            <div className="mt-3 rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-3.5">
              <p className="text-xs font-semibold text-amber-200">
                Yedek dosyası hazır:
              </p>
              <p className="mt-1 text-xs text-zinc-300 tabular-nums">
                {pendingBackup.entries.length} öğün · {pendingBackup.favorites.length}{' '}
                favori · {pendingBackup.brands.length} marka
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handleApplyImport('merge')}
                  className="h-9 flex-1 rounded-xl bg-emerald-500 px-3 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-60"
                >
                  Birleştir
                </button>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handleApplyImport('replace')}
                  className="h-9 flex-1 rounded-xl border border-rose-500/35 bg-rose-500/15 px-3 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-60"
                >
                  Üzerine Yaz
                </button>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => setPendingBackup(null)}
                  className="h-9 rounded-xl px-3 text-xs text-zinc-400 hover:text-white"
                >
                  İptal
                </button>
              </div>
            </div>
          ) : null}
        </section>

        {/* Phase 2 Disabled Placeholder Card */}
        <section
          aria-label="Faz 2: Yakında — Hevy Antrenman ve Ölçüm Analizi"
          data-disabled="true"
          className="min-w-0 overflow-x-clip rounded-3xl border border-dashed border-white/[0.1] bg-[#0e0e12] p-4 opacity-70"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white/[0.05] text-zinc-400">
              <Activity className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-zinc-300">
                  Hevy Antrenman & Ölçüm Analizi
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.08] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-300">
                  <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                  Yakında
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                Faz 2 kapsamında <span className="text-zinc-300">idmanlar.xlsx</span> ve{' '}
                <span className="text-zinc-300">ölçümler.xlsx</span> dosyalarını içe
                aktararak beslenme ve antrenman performansını birlikte analiz
                edebileceksiniz.
              </p>
            </div>
          </div>
        </section>
      </div>

      <CatalogProductEditSheet
        open={Boolean(editingTarget)}
        sourceBrand={editingTarget?.brand ?? null}
        product={editingTarget?.product ?? null}
        allBrands={brands}
        onClose={() => setEditingTarget(null)}
        onSave={handleUpdateProduct}
      />
    </div>
  );
}
