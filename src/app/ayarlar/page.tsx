'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  Dumbbell,
  FileSpreadsheet,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Ruler,
  Save,
  Scale,
  Trash2,
  Upload,
} from 'lucide-react';
import { CatalogProductEditSheet } from '@/components/CatalogProductEditSheet';
import { DayModeBadge } from '@/components/DayModeBadge';
import { ToastViewport, type ToastMessage } from '@/components/ToastViewport';
import {
  parseMeasurementsFile,
  parseWorkoutsFile,
} from '@/services/hevyImportService';
import {
  type BackupUndoSnapshot,
  DEFAULT_BODY_PROFILE,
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
import type {
  BiologicalSex,
  BodyMeasurement,
  BodyProfile,
  DayModeMap,
  DayModePreference,
  GoalShiftConfig,
  HevyImportMeta,
  WorkoutSession,
} from '@/types/phase2';
import { getLocalDateString } from '@/utils/date';
import {
  type BackupValidationMetadata,
  createBackupJson,
  entriesToCsv,
  parseBackupJson,
  triggerBrowserDownload,
} from '@/utils/export';
import {
  computeTrainingShiftMacros,
  DEFAULT_GOAL_SHIFT_CONFIG,
  findMatchingPreset,
  GOAL_PRESETS,
  resolveEffectiveDayGoal,
} from '@/utils/goalShift';
import { createId, formatMacroNumber } from '@/utils/macros';
import { parseDecimalInput } from '@/utils/productEditor';

function formatImportTimestamp(iso?: string): string {
  if (!iso) return 'Henüz içe aktarılmadı';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Henüz içe aktarılmadı';
  try {
    return new Intl.DateTimeFormat('tr-TR', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(dt);
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

export default function SettingsPage() {
  const [goals, setGoals] = useState<DailyGoals>(DEFAULT_GOALS);
  const [goalShift, setGoalShift] = useState<GoalShiftConfig>(DEFAULT_GOAL_SHIFT_CONFIG);
  const [brands, setBrands] = useState<SupplementBrand[]>([]);
  const [workouts, setWorkouts] = useState<WorkoutSession[]>([]);
  const [manualMeasurements, setManualMeasurements] = useState<BodyMeasurement[]>([]);
  const [bodyProfile, setBodyProfile] = useState<BodyProfile>(DEFAULT_BODY_PROFILE);
  const [profileHeightInput, setProfileHeightInput] = useState(
    String(DEFAULT_BODY_PROFILE.heightCm)
  );
  const [profileSex, setProfileSex] = useState<BiologicalSex>(DEFAULT_BODY_PROFILE.sex);
  const [savingProfile, setSavingProfile] = useState(false);
  const [dayModes, setDayModes] = useState<DayModeMap>({});
  const [importMeta, setImportMeta] = useState<HevyImportMeta>({
    workouts: { recordCount: 0, setCount: 0 },
    measurements: { recordCount: 0 },
  });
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

  // Backup import preview & undo state
  const [pendingBackup, setPendingBackup] = useState<NutritionBackupV1 | null>(null);
  const [pendingBackupMeta, setPendingBackupMeta] =
    useState<BackupValidationMetadata | null>(null);
  const [backupValidationError, setBackupValidationError] = useState<{
    error: string;
    details?: string[];
  } | null>(null);
  const [undoSnapshot, setUndoSnapshot] = useState<BackupUndoSnapshot | null>(null);
  const [undoingImport, setUndoingImport] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Phase 2 Hevy & measurement file inputs
  const [importingWorkouts, setImportingWorkouts] = useState(false);
  const [importingMeasurements, setImportingMeasurements] = useState(false);
  const workoutsInputRef = useRef<HTMLInputElement>(null);
  const measurementsInputRef = useRef<HTMLInputElement>(null);

  const todayDate = getLocalDateString();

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
      const timer = window.setTimeout(() => dismissToast(id), 3600);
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
      const [
        loadedGoals,
        loadedShift,
        loadedBrands,
        loadedWorkouts,
        loadedDayModes,
        loadedMeta,
        loadedUndoSnapshot,
        loadedManualMeasurements,
        loadedBodyProfile,
      ] = await Promise.all([
        storageService.getGoals(),
        storageService.getGoalShiftConfig(),
        storageService.getBrands(),
        storageService.getWorkouts(),
        storageService.getDayModes(),
        storageService.getImportMeta(),
        storageService.getBackupUndoSnapshot(),
        storageService.getManualMeasurements(),
        storageService.getBodyProfile(),
      ]);
      setGoals(loadedGoals);
      setGoalShift(loadedShift);
      setBrands(loadedBrands);
      setWorkouts(loadedWorkouts);
      setDayModes(loadedDayModes);
      setImportMeta(loadedMeta);
      setUndoSnapshot(loadedUndoSnapshot);
      setManualMeasurements(loadedManualMeasurements);
      setBodyProfile(loadedBodyProfile);
      setProfileHeightInput(String(loadedBodyProfile.heightCm));
      setProfileSex(loadedBodyProfile.sex);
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
  const matchingPreset = findMatchingPreset(goals);
  const shiftPreview = computeTrainingShiftMacros(goalShift.workoutExtraKcal);
  const todayGoalInfo = resolveEffectiveDayGoal(
    todayDate,
    goals,
    workouts,
    dayModes,
    goalShift
  );

  const handleSaveGoals = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGoals(true);
    try {
      const [savedGoals, savedShift] = await Promise.all([
        storageService.saveGoals(goals),
        storageService.saveGoalShiftConfig(goalShift),
      ]);
      setGoals(savedGoals);
      setGoalShift(savedShift);
      showToast('Günlük hedefler ve kaydırma ayarları kaydedildi ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Hedefler kaydedilemedi.', 'error');
    } finally {
      setSavingGoals(false);
    }
  };

  const handleSaveBodyProfile = async () => {
    const parsed = parseDecimalInput(profileHeightInput, { allowEmpty: false });
    if (!parsed.ok || parsed.value < 100 || parsed.value > 250) {
      showToast('Boy 100 ile 250 cm arasında geçerli bir sayı olmalıdır.', 'error');
      return;
    }
    setSavingProfile(true);
    try {
      const saved = await storageService.saveBodyProfile({
        heightCm: parsed.value,
        sex: profileSex,
      });
      setBodyProfile(saved);
      setProfileHeightInput(String(saved.heightCm));
      setProfileSex(saved.sex);
      showToast('Vücut profili kaydedildi ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Profil kaydedilemedi.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleImportWorkoutsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportingWorkouts(true);
    try {
      const parsed = await parseWorkoutsFile(file);
      const summary = await storageService.upsertWorkouts(parsed, file.name);
      await loadData();
      showToast(
        `Antrenmanlar aktarıldı: ${summary.added} yeni, ${summary.updated} güncellendi, ${summary.unchanged} tekrar atlandı.`
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Antrenman dosyası okunamadı.',
        'error'
      );
    } finally {
      setImportingWorkouts(false);
    }
  };

  const handleImportMeasurementsFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportingMeasurements(true);
    try {
      const parsed = await parseMeasurementsFile(file);
      const summary = await storageService.upsertMeasurements(parsed, file.name);
      await loadData();
      showToast(
        `Ölçümler aktarıldı: ${summary.added} yeni, ${summary.updated} güncellendi, ${summary.unchanged} tekrar atlandı.`
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Ölçüm dosyası okunamadı.',
        'error'
      );
    } finally {
      setImportingMeasurements(false);
    }
  };

  const handleClearWorkouts = async () => {
    try {
      await storageService.clearWorkouts();
      await loadData();
      showToast('Kayıtlı antrenman verileri temizlendi', 'info');
    } catch {
      showToast('Antrenman verileri silinemedi.', 'error');
    }
  };

  const handleClearMeasurements = async () => {
    try {
      await storageService.clearMeasurements();
      await loadData();
      showToast('İçe aktarılan ölçüm kayıtları temizlendi (manuel kayıtlar korundu)', 'info');
    } catch {
      showToast('Ölçüm verileri silinemedi.', 'error');
    }
  };

  const handleChangeTodayMode = async (mode: DayModePreference) => {
    try {
      const next = await storageService.setDayMode(todayDate, mode);
      setDayModes(next);
      const label =
        mode === 'training'
          ? 'İdman'
          : mode === 'rest'
            ? 'Dinlenme'
            : 'Otomatik';
      showToast(`Bugünün modu: ${label}`, 'info');
    } catch {
      showToast('Gün modu kaydedilemedi.', 'error');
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
        setPendingBackup(null);
        setPendingBackupMeta(null);
        setBackupValidationError({ error: parsed.error, details: parsed.details });
        showToast(parsed.error, 'error');
        return;
      }
      setBackupValidationError(null);
      setPendingBackup(parsed.data);
      setPendingBackupMeta(parsed.summary);
    } catch {
      setPendingBackup(null);
      setPendingBackupMeta(null);
      setBackupValidationError({
        error: 'Dosya okunamadı. Lütfen tekrar deneyin.',
      });
      showToast('Dosya okunamadı. Lütfen tekrar deneyin.', 'error');
    }
  };

  const handleApplyImport = async (mode: ImportMode) => {
    if (!pendingBackup) return;
    setImporting(true);
    try {
      const snapshot = await storageService.importAllDataWithUndo(pendingBackup, mode);
      setPendingBackup(null);
      setPendingBackupMeta(null);
      setBackupValidationError(null);
      setUndoSnapshot(snapshot);
      await loadData();
      showToast(
        mode === 'replace'
          ? 'Yedek geri yüklendi. Gerekirse tek adımda geri alabilirsiniz ✓'
          : 'Yedek verileri birleştirildi. Gerekirse tek adımda geri alabilirsiniz ✓'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'İçe aktarma başarısız.', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleUndoBackupImport = async () => {
    if (!undoSnapshot || undoingImport) return;
    setUndoingImport(true);
    try {
      const result = await storageService.undoLastBackupImport();
      if (result.restored) {
        setUndoSnapshot(null);
        await loadData();
        showToast('Son yedek içe aktarma geri alındı ✓', 'info');
      } else {
        setUndoSnapshot(null);
        showToast('Geri alınacak bir anlık görüntü bulunamadı.', 'info');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Geri alma başarısız.', 'error');
    } finally {
      setUndoingImport(false);
    }
  };

  const handleDismissUndoSnapshot = async () => {
    try {
      await storageService.clearBackupUndoSnapshot();
      setUndoSnapshot(null);
    } catch {
      setUndoSnapshot(null);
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

              {/* Quick Goal Presets (fill inputs only; user saves via Hedefleri Kaydet) */}
              <div className="min-w-0 space-y-2 border-t border-white/[0.06] pt-3">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-[11px] font-medium text-zinc-400">
                    Hazır Presetler (yalnızca alanları doldurur)
                  </span>
                </div>
                <div className="flex min-w-0 flex-wrap gap-2">
                  {GOAL_PRESETS.map((preset) => {
                    const isActive = matchingPreset?.id === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => setGoals({ ...preset.goals })}
                        className={`min-w-[100px] flex-1 rounded-2xl border px-3 py-2 text-left transition-colors ${
                          isActive
                            ? 'border-emerald-500/45 bg-emerald-500/14 text-emerald-200'
                            : 'border-white/[0.08] bg-[#18181d] text-zinc-200 hover:border-white/[0.16] hover:bg-[#202027]'
                        }`}
                      >
                        <p className="text-xs font-semibold">{preset.label}</p>
                        <p className="mt-0.5 text-[10px] leading-snug text-zinc-400 tabular-nums">
                          {preset.goals.kcal} · P{preset.goals.protein} K{preset.goals.carb} Y
                          {preset.goals.fat}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Training-day Auto Goal Shift */}
              <div className="min-w-0 space-y-2.5 rounded-2xl border border-white/[0.08] bg-[#18181d] p-3">
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-zinc-100">
                      Otomatik hedef kaydırma
                    </p>
                    <p className="mt-0.5 text-[11px] leading-snug text-zinc-400">
                      İdman günlerinde karbonhidrat ağırlıklı ek kalori uygulanır
                      (protein sabit). Hevy verisi yoksa baz hedef kullanılır.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={goalShift.autoShiftEnabled}
                    aria-label="Otomatik hedef kaydırma"
                    onClick={() =>
                      setGoalShift((prev) => ({
                        ...prev,
                        autoShiftEnabled: !prev.autoShiftEnabled,
                      }))
                    }
                    className={`relative flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors ${
                      goalShift.autoShiftEnabled
                        ? 'border-emerald-400/50 bg-emerald-500'
                        : 'border-white/[0.12] bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${
                        goalShift.autoShiftEnabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                  <label
                    htmlFor="goal-workout-extra-kcal"
                    className="text-xs font-medium text-zinc-300"
                  >
                    İdman günü ek kcal
                  </label>
                  <div className="flex shrink-0 items-center gap-2">
                    <input
                      id="goal-workout-extra-kcal"
                      type="number"
                      min="0"
                      max="1500"
                      step="25"
                      value={goalShift.workoutExtraKcal}
                      onChange={(e) =>
                        setGoalShift((prev) => ({
                          ...prev,
                          workoutExtraKcal: Math.min(
                            1500,
                            Math.max(0, Number(e.target.value) || 0)
                          ),
                        }))
                      }
                      className="h-9 w-24 rounded-xl border border-white/[0.1] bg-[#101014] px-2.5 text-right text-sm font-semibold text-zinc-100 tabular-nums"
                    />
                    <span className="text-xs text-zinc-400">kcal</span>
                  </div>
                </div>

                <p className="text-[11px] text-emerald-300/90 tabular-nums">
                  {goalShift.autoShiftEnabled && shiftPreview.extraKcal > 0
                    ? `İdman günü eklentisi: +${shiftPreview.extraKcal} kcal (+${shiftPreview.addedCarbG}g K · +${shiftPreview.addedFatG}g Y · P sabit)`
                    : 'Şu an tüm günlerde baz hedef kullanılıyor.'}
                </p>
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

          {backupValidationError ? (
            <div
              role="alert"
              className="mt-3 rounded-2xl border border-rose-500/35 bg-rose-500/[0.08] p-3.5"
            >
              <div className="flex min-w-0 items-start gap-2">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-300"
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-rose-200">
                    Yedek doğrulama başarısız
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-200">
                    {backupValidationError.error}
                  </p>
                  {backupValidationError.details &&
                  backupValidationError.details.length > 0 ? (
                    <ul className="mt-2 space-y-1 text-[11px] text-rose-200/90">
                      {backupValidationError.details.map((detail) => (
                        <li key={detail} className="break-words">
                          • {detail}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </div>
              <div className="mt-2.5 flex justify-end">
                <button
                  type="button"
                  onClick={() => setBackupValidationError(null)}
                  className="h-8 rounded-lg px-2.5 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.06] hover:text-white"
                >
                  Kapat
                </button>
              </div>
            </div>
          ) : null}

          {pendingBackup ? (
            <div className="mt-3 rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Şema Doğrulandı · Sürüm {pendingBackupMeta?.version ?? 1}</span>
                </p>
                {pendingBackupMeta?.exportedAt ? (
                  <span className="text-[10px] text-zinc-400 tabular-nums">
                    {formatImportTimestamp(pendingBackupMeta.exportedAt)}
                  </span>
                ) : null}
              </div>
              <p className="mt-1.5 text-xs text-zinc-200 tabular-nums">
                {pendingBackup.entries.length} öğün · {pendingBackup.favorites.length}{' '}
                favori · {pendingBackup.brands.length} marka
                {pendingBackupMeta ? ` (${pendingBackupMeta.productCount} ürün)` : ''}
              </p>
              <p className="mt-1 text-[11px] text-zinc-400">
                Uygulamadan önce mevcut verilerin tek adımlık geri alma anlık görüntüsü
                saklanır.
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
                  onClick={() => {
                    setPendingBackup(null);
                    setPendingBackupMeta(null);
                  }}
                  className="h-9 rounded-xl px-3 text-xs text-zinc-400 hover:text-white"
                >
                  İptal
                </button>
              </div>
            </div>
          ) : null}

          {undoSnapshot ? (
            <div className="mt-3 rounded-2xl border border-sky-500/30 bg-sky-500/[0.06] p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-sky-200">
                    Tek adımlık geri alma hazır
                  </p>
                  <p className="mt-0.5 text-[11px] text-zinc-300 tabular-nums">
                    Son işlem:{' '}
                    {undoSnapshot.importMode === 'replace' ? 'Üzerine Yaz' : 'Birleştir'} ·{' '}
                    {formatImportTimestamp(undoSnapshot.createdAt)} · Önceki:{' '}
                    {undoSnapshot.previousData.entries.length} öğün
                  </p>
                </div>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={undoingImport}
                  onClick={() => void handleUndoBackupImport()}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-500/20 px-3 text-xs font-semibold text-sky-100 border border-sky-500/35 transition-colors hover:bg-sky-500/30 disabled:opacity-60"
                >
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {undoingImport ? 'Geri Alınıyor...' : 'Son İçe Aktarmayı Geri Al'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={undoingImport}
                  onClick={() => void handleDismissUndoSnapshot()}
                  className="h-9 rounded-xl px-3 text-xs text-zinc-400 hover:text-white"
                >
                  Kapat
                </button>
              </div>
            </div>
          ) : null}
        </section>

        {/* Phase 2 Active Card: Client-side Hevy & Measurement Import */}
        <section
          id="hevy-import"
          aria-label="Hevy Antrenman ve Ölçüm Analizi"
          className="min-w-0 overflow-x-clip rounded-3xl border border-white/[0.08] bg-[#121216] p-4"
        >
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/12 text-emerald-400">
                <Activity className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-zinc-100">
                  Hevy Antrenman & Ölçüm Analizi
                </h2>
                <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">
                  Dosyalar sunucuya gönderilmeden yalnızca tarayıcınızda ayrıştırılır ve
                  tekrar aktarımlarda çift kayıt oluşturulmaz.
                </p>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <Link
                href="/kompozisyon"
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-sky-500/30 bg-sky-500/12 px-2.5 text-[11px] font-semibold text-sky-200 transition-colors hover:bg-sky-500/20"
              >
                <Ruler className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Kompozisyon</span>
                <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
              </Link>
              <Link
                href="/analiz"
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-emerald-500/30 bg-emerald-500/12 px-2.5 text-[11px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20"
              >
                <span>Analiz</span>
                <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="mt-4 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            {/* Slot 1: Workouts */}
            <div className="min-w-0 overflow-x-clip rounded-2xl border border-white/[0.08] bg-[#18181d] p-3.5">
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Dumbbell className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                  <p className="truncate text-xs font-semibold text-zinc-100">
                    Antrenmanlar
                  </p>
                </div>
                {importMeta.workouts.recordCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => void handleClearWorkouts()}
                    aria-label="Antrenman kayıtlarını temizle"
                    title="Antrenman kayıtlarını temizle"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              <p className="mt-1.5 text-[11px] text-zinc-300 tabular-nums">
                {importMeta.workouts.recordCount} antrenman
                {importMeta.workouts.setCount
                  ? ` · ${importMeta.workouts.setCount} set`
                  : ''}
              </p>
              <p className="mt-0.5 truncate text-[10px] text-zinc-400">
                {formatImportTimestamp(importMeta.workouts.lastImportedAt)}
              </p>
              {importMeta.workouts.lastFileName ? (
                <p className="mt-0.5 truncate text-[10px] text-zinc-500">
                  {importMeta.workouts.lastFileName}
                </p>
              ) : null}

              <input
                ref={workoutsInputRef}
                type="file"
                accept=".xlsx,.csv,.txt"
                onChange={(e) => void handleImportWorkoutsFile(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={importingWorkouts}
                onClick={() => workoutsInputRef.current?.click()}
                className="mt-3 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-emerald-500/35 bg-emerald-500/10 px-2.5 text-[11px] font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/18 disabled:opacity-60"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {importingWorkouts ? 'İşleniyor...' : 'idmanlar.xlsx / CSV'}
              </button>
            </div>

            {/* Slot 2: Measurements */}
            <div className="min-w-0 overflow-x-clip rounded-2xl border border-white/[0.08] bg-[#18181d] p-3.5">
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Scale className="h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />
                  <p className="truncate text-xs font-semibold text-zinc-100">
                    Ölçümler
                  </p>
                </div>
                {importMeta.measurements.recordCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => void handleClearMeasurements()}
                    aria-label="Ölçüm kayıtlarını temizle"
                    title="İçe aktarılan ölçüm kayıtlarını temizle"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              <p className="mt-1.5 text-[11px] text-zinc-300 tabular-nums">
                {importMeta.measurements.recordCount} ölçüm günü
                {manualMeasurements.length > 0 ? ` · ${manualMeasurements.length} manuel` : ''}
              </p>
              <p className="mt-0.5 truncate text-[10px] text-zinc-400">
                {formatImportTimestamp(importMeta.measurements.lastImportedAt)}
              </p>
              {importMeta.measurements.lastFileName ? (
                <p className="mt-0.5 truncate text-[10px] text-zinc-500">
                  {importMeta.measurements.lastFileName}
                </p>
              ) : null}

              <input
                ref={measurementsInputRef}
                type="file"
                accept=".xlsx,.csv,.txt"
                onChange={(e) => void handleImportMeasurementsFile(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={importingMeasurements}
                onClick={() => measurementsInputRef.current?.click()}
                className="mt-3 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-sky-500/35 bg-sky-500/10 px-2.5 text-[11px] font-semibold text-sky-200 transition-colors hover:bg-sky-500/18 disabled:opacity-60"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {importingMeasurements ? 'İşleniyor...' : 'ölçümler.xlsx / CSV'}
              </button>

              <Link
                href="/kompozisyon"
                className="mt-2 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#101014] px-2.5 text-[11px] font-semibold text-zinc-200 transition-colors hover:border-sky-500/35 hover:text-sky-200"
              >
                <Ruler className="h-3 w-3 shrink-0 text-sky-300" aria-hidden="true" />
                <span>Manuel Ölçüm & Kompozisyon</span>
              </Link>
            </div>
          </div>

          {/* Body Profile Defaults for /kompozisyon */}
          <div className="mt-3 min-w-0 space-y-2.5 rounded-2xl border border-white/[0.06] bg-[#18181d] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-zinc-100">
                  Vücut Profili (Kompozisyon Varsayılanları)
                </p>
                <p className="mt-0.5 text-[10px] text-zinc-400 tabular-nums">
                  Kayıtlı: {bodyProfile.heightCm} cm ·{' '}
                  {bodyProfile.sex === 'female' ? 'Kadın' : 'Erkek'}
                </p>
              </div>
              <button
                type="button"
                disabled={savingProfile}
                onClick={() => void handleSaveBodyProfile()}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl bg-sky-500/20 px-3 text-[11px] font-semibold text-sky-100 border border-sky-500/35 transition-colors hover:bg-sky-500/30 disabled:opacity-60"
              >
                <Save className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{savingProfile ? 'Kaydediliyor...' : 'Profili Kaydet'}</span>
              </button>
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <div className="flex min-w-[130px] flex-1 items-center gap-2">
                <label
                  htmlFor="profile-height-cm"
                  className="shrink-0 text-xs text-zinc-300"
                >
                  Boy (cm)
                </label>
                <input
                  id="profile-height-cm"
                  type="text"
                  inputMode="decimal"
                  value={profileHeightInput}
                  onChange={(e) => setProfileHeightInput(e.target.value)}
                  className="h-9 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#101014] px-2.5 text-sm font-semibold text-zinc-100 tabular-nums"
                />
              </div>

              <div
                role="group"
                aria-label="Varsayılan cinsiyet"
                className="grid shrink-0 grid-cols-2 gap-1 rounded-xl border border-white/[0.08] bg-[#101014] p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={profileSex === 'male'}
                  onClick={() => setProfileSex('male')}
                  className={`h-8 rounded-lg px-3 text-xs font-semibold transition-colors ${
                    profileSex === 'male'
                      ? 'bg-sky-500/25 text-sky-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Erkek
                </button>
                <button
                  type="button"
                  aria-pressed={profileSex === 'female'}
                  onClick={() => setProfileSex('female')}
                  className={`h-8 rounded-lg px-3 text-xs font-semibold transition-colors ${
                    profileSex === 'female'
                      ? 'bg-sky-500/25 text-sky-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Kadın
                </button>
              </div>
            </div>
          </div>

          {/* Today's day mode override */}
          <div className="mt-3 min-w-0 rounded-2xl border border-white/[0.06] bg-[#18181d] p-3">
            <DayModeBadge
              goalInfo={todayGoalInfo}
              onChangeMode={(mode) => void handleChangeTodayMode(mode)}
              defaultExpanded
              labelPrefix="Bugün:"
            />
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
