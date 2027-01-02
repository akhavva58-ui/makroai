'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Info,
  Pencil,
  RotateCcw,
  Ruler,
  Save,
  Settings,
  Trash2,
} from 'lucide-react';
import { ToastViewport, type ToastMessage } from '@/components/ToastViewport';
import { DEFAULT_BODY_PROFILE, storageService } from '@/services/storageService';
import type {
  AnalyticsRecommendation,
  BiologicalSex,
  BodyMeasurement,
  BodyProfile,
  ManualMeasurementInput,
  ManualMeasurementPatch,
} from '@/types/phase2';
import {
  type BodyFatSourceMode,
  type CompositionFormDraft,
  computeBodyComposition,
  DEFAULT_HEIGHT_CM,
  draftToCompositionInput,
  FFMI_SCALE_BANDS,
  FFMI_UPPER_REVIEW_NOTE,
  formatSignedNumber,
  formatTrNumber,
  type MaleCircumferenceSource,
  measurementToCompositionDraft,
  TARGET_SHOULDER_WAIST_RATIO,
  validateCompositionDraftForSave,
} from '@/utils/bodyComposition';
import { getLocalDateString, parseLocalDateString } from '@/utils/date';
import { createId } from '@/utils/macros';

export interface KompozisyonInitialData {
  todayDate?: string;
  profile?: BodyProfile;
  importedMeasurements?: BodyMeasurement[];
  manualMeasurements?: BodyMeasurement[];
}

export interface KompozisyonPageClientProps {
  initialData?: KompozisyonInitialData;
}

const SHORT_TR_MONTHS = [
  'Oca',
  'Şub',
  'Mar',
  'Nis',
  'May',
  'Haz',
  'Tem',
  'Ağu',
  'Eyl',
  'Eki',
  'Kas',
  'Ara',
];

function formatDateTr(dateStr: string): string {
  const dt = parseLocalDateString(dateStr);
  return `${dt.getDate()} ${SHORT_TR_MONTHS[dt.getMonth()] ?? ''} ${dt.getFullYear()}`;
}

function compareCombinedDesc(a: BodyMeasurement, b: BodyMeasurement): number {
  if (a.date !== b.date) return b.date.localeCompare(a.date);
  const aManual = a.source === 'manual' ? 1 : 0;
  const bManual = b.source === 'manual' ? 1 : 0;
  if (aManual !== bManual) return bManual - aManual;
  const tsA = a.updatedAt ?? a.createdAt ?? '';
  const tsB = b.updatedAt ?? b.createdAt ?? '';
  if (tsA !== tsB) return tsB.localeCompare(tsA);
  return b.id.localeCompare(a.id);
}

function pickInitialMeasurement(
  imported: readonly BodyMeasurement[],
  manual: readonly BodyMeasurement[]
): BodyMeasurement | null {
  const taggedImported = imported.map((m) => ({ ...m, source: m.source ?? ('import' as const) }));
  const taggedManual = manual.map((m) => ({ ...m, source: 'manual' as const }));
  const combined = [...taggedManual, ...taggedImported].sort(compareCombinedDesc);
  return combined[0] ?? null;
}

function buildSourceLabel(measurement: BodyMeasurement | null, heightCm: number): string {
  if (!measurement) {
    return `Varsayılan (${formatTrNumber(heightCm, 1)} cm)`;
  }
  const kind = measurement.source === 'manual' ? 'Manuel' : 'Dosya';
  return `${kind}: ${formatDateTr(measurement.date)}`;
}

function buildFullManualPatch(data: ManualMeasurementInput): ManualMeasurementPatch {
  return {
    date: data.date,
    heightCm: data.heightCm,
    weightKg: data.weightKg,
    bodyFatPercent: data.bodyFatPercent,
    neckCm: data.neckCm,
    shoulderCm: data.shoulderCm,
    chestCm: data.chestCm,
    waistCm: data.waistCm,
    abdomenCm: data.abdomenCm,
    hipCm: data.hipCm,
    leftArmCm: data.leftArmCm,
    rightArmCm: data.rightArmCm,
    armCm: undefined,
    leftThighCm: data.leftThighCm,
    rightThighCm: data.rightThighCm,
    thighCm: undefined,
    notes: data.notes,
  };
}

function RecommendationCard({ rec }: { rec: AnalyticsRecommendation }) {
  const styles =
    rec.severity === 'positive'
      ? {
          wrap: 'border-emerald-500/25 bg-emerald-500/[0.06]',
          iconWrap: 'bg-emerald-500/15 text-emerald-300',
          title: 'text-emerald-200',
          Icon: CheckCircle2,
        }
      : rec.severity === 'warning'
        ? {
            wrap: 'border-amber-500/30 bg-amber-500/[0.07]',
            iconWrap: 'bg-amber-500/15 text-amber-300',
            title: 'text-amber-200',
            Icon: AlertTriangle,
          }
        : {
            wrap: 'border-sky-500/25 bg-sky-500/[0.06]',
            iconWrap: 'bg-sky-500/15 text-sky-300',
            title: 'text-sky-200',
            Icon: Info,
          };

  const { Icon } = styles;

  return (
    <article
      className={`min-h-0 min-w-0 overflow-x-clip rounded-2xl border p-3.5 touch-pan-y ${styles.wrap}`}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span
          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${styles.iconWrap}`}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className={`text-xs font-semibold ${styles.title}`}>{rec.title}</h3>
          <p className="mt-1 text-xs leading-relaxed text-zinc-300">{rec.body}</p>
        </div>
      </div>
    </article>
  );
}

function renderSummaryPills(record: BodyMeasurement): Array<{ label: string; value: string }> {
  const pills: Array<{ label: string; value: string }> = [];
  if (record.weightKg !== undefined) {
    pills.push({ label: 'Kilo', value: `${formatTrNumber(record.weightKg, 2)} kg` });
  }
  if (record.bodyFatPercent !== undefined) {
    pills.push({ label: 'Yağ', value: `%${formatTrNumber(record.bodyFatPercent, 2)}` });
  }
  if (record.waistCm !== undefined) {
    pills.push({ label: 'Bel', value: `${formatTrNumber(record.waistCm, 1)} cm` });
  }
  if (record.abdomenCm !== undefined) {
    pills.push({ label: 'Karın', value: `${formatTrNumber(record.abdomenCm, 1)} cm` });
  }
  if (record.shoulderCm !== undefined) {
    pills.push({ label: 'Omuz', value: `${formatTrNumber(record.shoulderCm, 1)} cm` });
  }
  if (record.leftArmCm !== undefined || record.rightArmCm !== undefined) {
    pills.push({
      label: 'Kol',
      value: `${record.leftArmCm !== undefined ? formatTrNumber(record.leftArmCm, 1) : '—'}/${
        record.rightArmCm !== undefined ? formatTrNumber(record.rightArmCm, 1) : '—'
      }`,
    });
  } else if (record.armCm !== undefined) {
    pills.push({ label: 'Kol', value: `${formatTrNumber(record.armCm, 1)} cm` });
  }
  if (record.leftThighCm !== undefined || record.rightThighCm !== undefined) {
    pills.push({
      label: 'Bacak',
      value: `${record.leftThighCm !== undefined ? formatTrNumber(record.leftThighCm, 1) : '—'}/${
        record.rightThighCm !== undefined ? formatTrNumber(record.rightThighCm, 1) : '—'
      }`,
    });
  } else if (record.thighCm !== undefined) {
    pills.push({ label: 'Bacak', value: `${formatTrNumber(record.thighCm, 1)} cm` });
  }
  return pills;
}

interface FieldDef {
  key: keyof Omit<CompositionFormDraft, 'date' | 'notes'>;
  label: string;
  placeholder: string;
}

const PRIMARY_FIELDS: readonly FieldDef[] = [
  { key: 'heightCm', label: 'Boy (cm)', placeholder: '170' },
  { key: 'weightKg', label: 'Kilo (kg)', placeholder: '82,5' },
  { key: 'bodyFatPercent', label: 'Girilen Yağ (%)', placeholder: '16,5' },
  { key: 'neckCm', label: 'Boyun (cm)', placeholder: '39' },
  { key: 'shoulderCm', label: 'Omuz (cm)', placeholder: '122' },
  { key: 'chestCm', label: 'Göğüs (cm)', placeholder: '104' },
  { key: 'waistCm', label: 'Bel (cm)', placeholder: '85' },
  { key: 'abdomenCm', label: 'Karın (cm)', placeholder: '89' },
  { key: 'hipCm', label: 'Kalça (cm)', placeholder: '99' },
  { key: 'leftArmCm', label: 'Sol Kol (cm)', placeholder: '38,5' },
  { key: 'rightArmCm', label: 'Sağ Kol (cm)', placeholder: '39' },
  { key: 'leftThighCm', label: 'Sol Bacak (cm)', placeholder: '59' },
  { key: 'rightThighCm', label: 'Sağ Bacak (cm)', placeholder: '59,5' },
];

export function KompozisyonPageClient({ initialData }: KompozisyonPageClientProps) {
  const hasInitialData = initialData !== undefined;
  const fallbackToday = useMemo(() => getLocalDateString(), []);
  const todayDate = initialData?.todayDate ?? fallbackToday;

  const initialProfile: BodyProfile = initialData?.profile ?? DEFAULT_BODY_PROFILE;
  const initialImported = initialData?.importedMeasurements ?? [];
  const initialManual = initialData?.manualMeasurements ?? [];
  const initialSeedRecord = pickInitialMeasurement(initialImported, initialManual);

  const [loading, setLoading] = useState(!hasInitialData);
  const [profile, setProfile] = useState<BodyProfile>(initialProfile);
  const [importedMeasurements, setImportedMeasurements] = useState<BodyMeasurement[]>(
    initialImported
  );
  const [manualMeasurements, setManualMeasurements] = useState<BodyMeasurement[]>(
    initialManual
  );
  const [draft, setDraft] = useState<CompositionFormDraft>(() =>
    measurementToCompositionDraft(initialSeedRecord, initialProfile, todayDate)
  );
  const [sourceLabel, setSourceLabel] = useState<string>(() =>
    buildSourceLabel(initialSeedRecord, initialProfile.heightCm ?? DEFAULT_HEIGHT_CM)
  );
  const [maleCircSource, setMaleCircSource] = useState<MaleCircumferenceSource>('waist');
  const [bfSourceMode, setBfSourceMode] = useState<BodyFatSourceMode>('auto');
  const [editingManualId, setEditingManualId] = useState<string | null>(null);
  const [showAllImported, setShowAllImported] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const formSectionRef = useRef<HTMLElement | null>(null);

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
      const timer = window.setTimeout(() => dismissToast(id), 3400);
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

  const reloadStorage = useCallback(async () => {
    const [loadedProfile, loadedImported, loadedManual] = await Promise.all([
      storageService.getBodyProfile(),
      storageService.getMeasurements(),
      storageService.getManualMeasurements(),
    ]);
    setProfile(loadedProfile);
    setImportedMeasurements(loadedImported);
    setManualMeasurements(loadedManual);
    return { loadedProfile, loadedImported, loadedManual };
  }, []);

  useEffect(() => {
    if (hasInitialData) return;
    let active = true;
    (async () => {
      try {
        const { loadedProfile, loadedImported, loadedManual } = await reloadStorage();
        if (!active) return;
        const latest = pickInitialMeasurement(loadedImported, loadedManual);
        setDraft(measurementToCompositionDraft(latest, loadedProfile, todayDate));
        setSourceLabel(buildSourceLabel(latest, loadedProfile.heightCm));
      } catch {
        if (active) {
          showToast('Ölçüm verileri yüklenemedi.', 'error');
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [hasInitialData, reloadStorage, showToast, todayDate]);

  const compositionInput = useMemo(
    () =>
      draftToCompositionInput(draft, profile.sex, {
        maleCircumferenceSource: maleCircSource,
        bodyFatSourceMode: bfSourceMode,
      }),
    [draft, profile.sex, maleCircSource, bfSourceMode]
  );

  const result = useMemo(
    () => computeBodyComposition(compositionInput),
    [compositionInput]
  );

  const hasBothMaleCircumferences =
    profile.sex === 'male' &&
    Boolean(compositionInput.waistCm) &&
    Boolean(compositionInput.abdomenCm);

  const hasBothBfSources =
    result.usNavy.value !== null && result.enteredBodyFatPercent !== null;

  const updateField = (
    key: keyof CompositionFormDraft,
    value: string
  ) => {
    setFormError(null);
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleChangeSex = async (sex: BiologicalSex) => {
    setProfile((prev) => ({ ...prev, sex }));
    try {
      const saved = await storageService.saveBodyProfile({ sex });
      setProfile(saved);
    } catch {
      // Keep local override active even if storage write fails
    }
  };

  const handleHeightBlur = async () => {
    const raw = draft.heightCm.trim().replace(',', '.');
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 100 || num > 250) return;
    try {
      const saved = await storageService.saveBodyProfile({ heightCm: num });
      setProfile(saved);
    } catch {
      // Ignore silent blur persistence failure
    }
  };

  const handleSaveAsNew = async () => {
    setFormError(null);
    const validated = validateCompositionDraftForSave(draft);
    if (!validated.ok) {
      setFormError(validated.error);
      showToast(validated.error, 'error');
      return;
    }

    setSaving(true);
    try {
      if (validated.heightCm !== undefined) {
        const savedProfile = await storageService.saveBodyProfile({
          heightCm: validated.heightCm,
          sex: profile.sex,
        });
        setProfile(savedProfile);
      }
      const created = await storageService.addManualMeasurement(validated.data);
      const { loadedProfile, loadedManual } = await reloadStorage();
      setEditingManualId(null);
      setDraft(measurementToCompositionDraft(created, loadedProfile, todayDate));
      setSourceLabel(buildSourceLabel(created, loadedProfile.heightCm));
      showToast(
        `Yeni manuel ölçüm kaydedildi (${loadedManual.length} manuel kayıt). İçe aktarılan dosya kayıtları korunuyor ✓`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ölçüm kaydedilemedi.';
      setFormError(msg);
      showToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateManual = async () => {
    if (!editingManualId) return;
    setFormError(null);
    const validated = validateCompositionDraftForSave(draft);
    if (!validated.ok) {
      setFormError(validated.error);
      showToast(validated.error, 'error');
      return;
    }

    setSaving(true);
    try {
      if (validated.heightCm !== undefined) {
        const savedProfile = await storageService.saveBodyProfile({
          heightCm: validated.heightCm,
          sex: profile.sex,
        });
        setProfile(savedProfile);
      }
      const updated = await storageService.updateManualMeasurement(
        editingManualId,
        buildFullManualPatch(validated.data)
      );
      if (!updated) {
        const msg = 'Düzenlenecek manuel kayıt bulunamadı.';
        setFormError(msg);
        showToast(msg, 'error');
        setEditingManualId(null);
        return;
      }
      const { loadedProfile } = await reloadStorage();
      setEditingManualId(null);
      setDraft(measurementToCompositionDraft(updated, loadedProfile, todayDate));
      setSourceLabel(buildSourceLabel(updated, loadedProfile.heightCm));
      showToast('Seçili manuel ölçüm güncellendi (dosya kayıtları etkilenmedi) ✓');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Manuel kayıt güncellenemedi.';
      setFormError(msg);
      showToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleReloadFromFile = async () => {
    setFormError(null);
    setEditingManualId(null);
    let currentProfile = profile;
    let currentImported = importedMeasurements;
    if (!hasInitialData) {
      try {
        const reloaded = await reloadStorage();
        currentProfile = reloaded.loadedProfile;
        currentImported = reloaded.loadedImported;
      } catch {
        // Fallback to in-memory snapshot
      }
    }
    const latestFileRecord = [...currentImported].sort(compareCombinedDesc)[0] ?? null;
    if (!latestFileRecord) {
      showToast(
        'Henüz içe aktarılan ölçüm dosyası yok. Ayarlar > ölçümler.xlsx / CSV bölümünden dosya yükleyebilirsiniz.',
        'info'
      );
      return;
    }
    setDraft(
      measurementToCompositionDraft(
        { ...latestFileRecord, source: 'import' },
        currentProfile,
        todayDate
      )
    );
    setSourceLabel(
      buildSourceLabel({ ...latestFileRecord, source: 'import' }, currentProfile.heightCm)
    );
    showToast(`Dosyadan en güncel ölçüm yüklendi: ${formatDateTr(latestFileRecord.date)}`, 'info');
  };

  const handleEditManualRecord = (record: BodyMeasurement) => {
    setFormError(null);
    setEditingManualId(record.id);
    setDraft(measurementToCompositionDraft(record, profile, todayDate));
    setSourceLabel(`Düzenleniyor · Manuel: ${formatDateTr(record.date)}`);
    formSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleLoadImportedIntoForm = (record: BodyMeasurement) => {
    setFormError(null);
    setEditingManualId(null);
    const tagged = { ...record, source: 'import' as const };
    setDraft(measurementToCompositionDraft(tagged, profile, todayDate));
    setSourceLabel(buildSourceLabel(tagged, profile.heightCm));
    showToast(`${formatDateTr(record.date)} dosya kaydı canlı forma yüklendi`, 'info');
    formSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleCancelEdit = () => {
    setFormError(null);
    setEditingManualId(null);
    const latest = pickInitialMeasurement(importedMeasurements, manualMeasurements);
    setDraft(measurementToCompositionDraft(latest, profile, todayDate));
    setSourceLabel(buildSourceLabel(latest, profile.heightCm));
  };

  const handleDeleteManualRecord = async (record: BodyMeasurement) => {
    try {
      const removed = await storageService.deleteManualMeasurement(record.id);
      if (!removed) {
        showToast('Manuel kayıt bulunamadı.', 'error');
        return;
      }
      const { loadedProfile, loadedImported, loadedManual } = await reloadStorage();
      if (editingManualId === record.id) {
        setEditingManualId(null);
        const latest = pickInitialMeasurement(loadedImported, loadedManual);
        setDraft(measurementToCompositionDraft(latest, loadedProfile, todayDate));
        setSourceLabel(buildSourceLabel(latest, loadedProfile.heightCm));
      }
      showToast(`${formatDateTr(record.date)} manuel ölçümü silindi (dosya kayıtları korundu)`, 'info');
    } catch {
      showToast('Manuel ölçüm silinemedi.', 'error');
    }
  };

  // Scale marker maps FFMI 16..28 onto 0%..100%
  const ffmiMarkerPercent =
    result.normalizedFfmi !== null
      ? Math.max(0, Math.min(100, ((result.normalizedFfmi - 16) / (28 - 16)) * 100))
      : null;

  const visibleImported = showAllImported
    ? importedMeasurements
    : importedMeasurements.slice(0, 5);

  const editingTarget = editingManualId
    ? manualMeasurements.find((m) => m.id === editingManualId) ?? null
    : null;

  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-x-clip bg-[#09090b] text-zinc-100 touch-pan-y">
      <ToastViewport toasts={toasts} onDismiss={dismissToast} />

      <div className="mx-auto flex min-h-0 w-full max-w-lg min-w-0 flex-1 flex-col gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <header className="flex min-w-0 shrink-0 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              href="/analiz"
              aria-label="Analiz paneline dön"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#121216] text-zinc-300 transition-colors hover:text-white"
            >
              <ArrowLeft className="h-4.5 w-4.5" aria-hidden="true" />
            </Link>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold tracking-tight text-zinc-50">
                Vücut Kompozisyonu
              </h1>
              <p className="flex min-w-0 items-center gap-1.5 text-[11px] text-zinc-400 tabular-nums">
                <Ruler className="h-3 w-3 shrink-0 text-sky-300" aria-hidden="true" />
                <span className="truncate">{sourceLabel}</span>
              </p>
            </div>
          </div>

          <Link
            href="/ayarlar"
            aria-label="Ayarlar"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#121216] text-zinc-300 transition-colors hover:text-white"
          >
            <Settings className="h-4.5 w-4.5" aria-hidden="true" />
          </Link>
        </header>

        {loading ? (
          <div
            className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-y-contain pb-[max(4rem,env(safe-area-inset-bottom))] touch-pan-y"
            aria-busy="true"
            aria-label="Kompozisyon paneli yükleniyor"
          >
            <div className="h-40 animate-pulse rounded-3xl border border-white/[0.06] bg-[#121216]" />
            <div className="h-28 animate-pulse rounded-3xl border border-white/[0.06] bg-[#121216]" />
            <div className="h-64 animate-pulse rounded-3xl border border-white/[0.06] bg-[#121216]" />
          </div>
        ) : (
          <main
            aria-label="Vücut kompozisyonu paneli"
            className="min-h-0 min-w-0 flex-1 space-y-4 overflow-x-clip overflow-y-auto overscroll-y-contain pb-[max(4rem,env(safe-area-inset-bottom))] touch-pan-y [-webkit-overflow-scrolling:touch]"
          >
            {/* 1. Live KPI Grid */}
            <section
              aria-label="Canlı kompozisyon metrikleri"
              className="min-h-0 min-w-0 overflow-x-clip rounded-3xl border border-white/[0.08] bg-[#121216] p-4 touch-pan-y"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-zinc-100">Canlı Hesaplama</h2>
                <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[10px] font-medium text-zinc-300 tabular-nums">
                  {profile.sex === 'female' ? 'Kadın Formülü' : 'Erkek Formülü'} ·{' '}
                  {result.heightCm !== null ? `${formatTrNumber(result.heightCm, 1)} cm` : `${DEFAULT_HEIGHT_CM} cm`}
                </span>
              </div>

              <div className="grid min-w-0 grid-cols-2 gap-2.5">
                {/* US Navy Body Fat */}
                <div className="min-w-0 rounded-2xl bg-[#18181d] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <p className="text-[11px] text-sky-300/90">US Navy Yağ %</p>
                    {result.usNavy.circumferenceUsed ? (
                      <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[9px] text-zinc-300">
                        {result.usNavy.circumferenceUsed === 'abdomen' ? 'Karın' : 'Bel'}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xl font-bold text-zinc-50 tabular-nums">
                    {result.usNavy.value !== null
                      ? `%${formatTrNumber(result.usNavy.value, 2)}`
                      : '—'}
                  </p>
                  {result.bodyFatDiffPercent !== null ? (
                    <p className="mt-0.5 text-[10px] text-zinc-300 tabular-nums">
                      Fark (Navy − Girilen):{' '}
                      <span className="font-semibold text-amber-200">
                        {formatSignedNumber(result.bodyFatDiffPercent, 2)} puan
                      </span>
                    </p>
                  ) : result.enteredBodyFatPercent !== null ? (
                    <p className="mt-0.5 text-[10px] text-zinc-400 tabular-nums">
                      Girilen: %{formatTrNumber(result.enteredBodyFatPercent, 2)}
                    </p>
                  ) : (
                    <p className="mt-0.5 text-[10px] text-zinc-500">
                      {result.usNavy.unavailableReason ?? 'Ölçü girin'}
                    </p>
                  )}

                  {hasBothMaleCircumferences ? (
                    <div
                      role="group"
                      aria-label="US Navy erkek çevre kaynağı"
                      className="mt-2 grid grid-cols-2 gap-1 rounded-lg bg-[#101014] p-0.5"
                    >
                      <button
                        type="button"
                        aria-pressed={maleCircSource === 'waist'}
                        onClick={() => setMaleCircSource('waist')}
                        className={`h-6 rounded-md text-[10px] font-semibold transition-colors ${
                          maleCircSource === 'waist'
                            ? 'bg-sky-500/25 text-sky-100'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        Bel
                      </button>
                      <button
                        type="button"
                        aria-pressed={maleCircSource === 'abdomen'}
                        onClick={() => setMaleCircSource('abdomen')}
                        className={`h-6 rounded-md text-[10px] font-semibold transition-colors ${
                          maleCircSource === 'abdomen'
                            ? 'bg-sky-500/25 text-sky-100'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        Karın
                      </button>
                    </div>
                  ) : null}
                </div>

                {/* LBM & Fat Mass */}
                <div className="min-w-0 rounded-2xl bg-[#18181d] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <p className="text-[11px] text-emerald-300/90">LBM / Yağ Kütlesi</p>
                    {result.activeBodyFatSource ? (
                      <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[9px] text-zinc-300">
                        {result.activeBodyFatSource === 'us_navy' ? 'Navy' : 'Girilen'}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xl font-bold text-zinc-50 tabular-nums">
                    {result.lbmKg !== null ? `${formatTrNumber(result.lbmKg, 2)} kg` : '—'}
                  </p>
                  <p className="mt-0.5 text-[10px] text-zinc-300 tabular-nums">
                    Yağ kütlesi:{' '}
                    <span className="font-semibold text-rose-300">
                      {result.fatMassKg !== null
                        ? `${formatTrNumber(result.fatMassKg, 2)} kg`
                        : '—'}
                    </span>
                  </p>

                  {hasBothBfSources ? (
                    <div
                      role="group"
                      aria-label="Yağ oranı kaynağı"
                      className="mt-2 grid grid-cols-2 gap-1 rounded-lg bg-[#101014] p-0.5"
                    >
                      <button
                        type="button"
                        aria-pressed={bfSourceMode === 'us_navy' || bfSourceMode === 'auto'}
                        onClick={() => setBfSourceMode('us_navy')}
                        className={`h-6 rounded-md text-[10px] font-semibold transition-colors ${
                          bfSourceMode === 'us_navy' || bfSourceMode === 'auto'
                            ? 'bg-emerald-500/25 text-emerald-100'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        US Navy
                      </button>
                      <button
                        type="button"
                        aria-pressed={bfSourceMode === 'entered'}
                        onClick={() => setBfSourceMode('entered')}
                        className={`h-6 rounded-md text-[10px] font-semibold transition-colors ${
                          bfSourceMode === 'entered'
                            ? 'bg-emerald-500/25 text-emerald-100'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        Girilen %
                      </button>
                    </div>
                  ) : null}
                </div>

                {/* Normalized FFMI & Raw FFMI */}
                <div className="min-w-0 rounded-2xl bg-[#18181d] p-3">
                  <p className="text-[11px] text-zinc-300">Normalize FFMI</p>
                  <p className="mt-1 text-xl font-bold text-zinc-50 tabular-nums">
                    {result.normalizedFfmi !== null
                      ? formatTrNumber(result.normalizedFfmi, 2)
                      : '—'}
                  </p>
                  <p className="mt-0.5 text-[10px] text-zinc-400 tabular-nums">
                    Ham:{' '}
                    {result.rawFfmi !== null ? formatTrNumber(result.rawFfmi, 2) : '—'}
                    {result.ffmiHeightAdjustment !== null
                      ? ` · Boy: ${formatSignedNumber(result.ffmiHeightAdjustment, 2)}`
                      : ''}
                  </p>
                </div>

                {/* Shoulder / Waist Ratio */}
                <div className="min-w-0 rounded-2xl bg-[#18181d] p-3">
                  <p className="text-[11px] text-amber-300/90">Omuz / Bel Oranı</p>
                  <p className="mt-1 text-xl font-bold text-zinc-50 tabular-nums">
                    {result.shoulderWaistRatio !== null
                      ? formatTrNumber(result.shoulderWaistRatio, 2)
                      : '—'}
                  </p>
                  <p className="mt-0.5 text-[10px] text-zinc-400 tabular-nums">
                    Hedef {formatTrNumber(TARGET_SHOULDER_WAIST_RATIO, 2)}
                    {result.shoulderWaistDelta !== null
                      ? ` · Δ ${formatSignedNumber(result.shoulderWaistDelta, 2)}`
                      : ' (Bel gerekir)'}
                  </p>
                </div>
              </div>
            </section>

            {/* 2. FFMI Scale */}
            <section
              aria-label="FFMI skalası"
              className="min-h-0 min-w-0 overflow-x-clip rounded-3xl border border-white/[0.08] bg-[#121216] p-4 touch-pan-y"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-zinc-100">FFMI Skalası</h2>
                <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[10px] font-semibold text-zinc-200 tabular-nums">
                  {result.ffmiBand
                    ? `${result.ffmiBand.label} (${result.ffmiBand.rangeLabel})`
                    : 'Hesap bekleniyor'}
                </span>
              </div>

              <div className="relative mt-4">
                <div className="flex h-3 w-full overflow-clip rounded-full bg-white/[0.06]">
                  <div className="w-[16.66%] bg-zinc-600/70" />
                  <div className="w-[16.67%] bg-sky-500/65" />
                  <div className="w-[16.67%] bg-emerald-500/70" />
                  <div className="w-[25%] bg-amber-400/75" />
                  <div className="w-[25%] bg-rose-500/75" />
                </div>
                {ffmiMarkerPercent !== null ? (
                  <span
                    aria-label={`Normalize FFMI konumu ${formatTrNumber(result.normalizedFfmi ?? 0, 2)}`}
                    style={{ left: `${ffmiMarkerPercent}%` }}
                    className="absolute -top-1 h-5 w-1.5 -translate-x-1/2 rounded-full border border-zinc-950 bg-white shadow"
                  />
                ) : null}
                <div className="mt-1.5 flex justify-between text-[10px] text-zinc-500 tabular-nums">
                  <span>16</span>
                  <span>18</span>
                  <span>20</span>
                  <span>22</span>
                  <span>25</span>
                  <span>28+</span>
                </div>
              </div>

              <div className="mt-3 grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4">
                {FFMI_SCALE_BANDS.map((band) => {
                  const isActive = result.ffmiBand?.id === band.id;
                  return (
                    <div
                      key={band.id}
                      className={`min-w-0 rounded-xl border px-2.5 py-2 text-left transition-colors ${
                        isActive
                          ? band.id === 'upper_review'
                            ? 'border-amber-400/50 bg-amber-500/15 text-amber-100'
                            : 'border-emerald-400/50 bg-emerald-500/15 text-emerald-100'
                          : 'border-white/[0.06] bg-[#18181d] text-zinc-400'
                      }`}
                    >
                      <p className="text-[11px] font-bold tabular-nums">{band.rangeLabel}</p>
                      <p className="text-[10px] leading-snug">{band.label}</p>
                    </div>
                  );
                })}
              </div>

              <p className="mt-3 rounded-2xl border border-white/[0.06] bg-[#18181d] p-2.5 text-[11px] leading-relaxed text-zinc-400">
                {FFMI_UPPER_REVIEW_NOTE}
              </p>
            </section>

            {/* 3. Live Override & Manual Measurement Form */}
            <section
              ref={formSectionRef}
              aria-label="Ölçüm formu ve canlı düzenleme"
              className="min-h-0 min-w-0 overflow-x-clip rounded-3xl border border-white/[0.08] bg-[#121216] p-4 touch-pan-y"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Canlı Düzenleme & Manuel Kayıt
                  </h2>
                  <p className="mt-0.5 text-[11px] text-zinc-400">
                    Değişiklikler anlık hesaplanır; kaydetme ham dosya kayıtlarını değiştirmez.
                  </p>
                </div>
                <div
                  role="group"
                  aria-label="Cinsiyet seçimi"
                  className="grid shrink-0 grid-cols-2 gap-1 rounded-xl border border-white/[0.08] bg-[#18181d] p-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={profile.sex === 'male'}
                    onClick={() => void handleChangeSex('male')}
                    className={`h-8 rounded-lg px-3 text-xs font-semibold transition-colors ${
                      profile.sex === 'male'
                        ? 'bg-sky-500/25 text-sky-100'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Erkek
                  </button>
                  <button
                    type="button"
                    aria-pressed={profile.sex === 'female'}
                    onClick={() => void handleChangeSex('female')}
                    className={`h-8 rounded-lg px-3 text-xs font-semibold transition-colors ${
                      profile.sex === 'female'
                        ? 'bg-sky-500/25 text-sky-100'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Kadın
                  </button>
                </div>
              </div>

              {editingTarget ? (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-sky-500/35 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">
                  <span className="min-w-0 flex-1">
                    Manuel kayıt düzenleniyor: <strong>{formatDateTr(editingTarget.date)}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    className="h-7 shrink-0 rounded-lg bg-white/[0.08] px-2.5 text-[11px] font-semibold text-zinc-200 hover:bg-white/[0.15]"
                  >
                    İptal
                  </button>
                </div>
              ) : null}

              <div className="mt-3 min-w-0 space-y-3">
                <div className="min-w-0">
                  <label
                    htmlFor="comp-date"
                    className="mb-1 block text-xs font-medium text-zinc-300"
                  >
                    Tarih
                  </label>
                  <input
                    id="comp-date"
                    type="date"
                    value={draft.date}
                    onChange={(e) => updateField('date', e.target.value)}
                    className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm font-semibold text-zinc-100 tabular-nums"
                  />
                </div>

                <div className="grid min-w-0 grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {PRIMARY_FIELDS.map((field) => (
                    <div key={field.key} className="min-w-0">
                      <label
                        htmlFor={`comp-${field.key}`}
                        className="mb-1 block truncate text-[11px] font-medium text-zinc-300"
                      >
                        {field.label}
                      </label>
                      <input
                        id={`comp-${field.key}`}
                        type="text"
                        inputMode="decimal"
                        value={draft[field.key]}
                        placeholder={field.placeholder}
                        onChange={(e) => updateField(field.key, e.target.value)}
                        onBlur={
                          field.key === 'heightCm' ? () => void handleHeightBlur() : undefined
                        }
                        className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-2.5 text-sm font-semibold text-zinc-100 placeholder:text-zinc-600 tabular-nums"
                      />
                    </div>
                  ))}
                </div>

                <div className="min-w-0">
                  <label
                    htmlFor="comp-notes"
                    className="mb-1 block text-xs font-medium text-zinc-300"
                  >
                    Notlar
                  </label>
                  <input
                    id="comp-notes"
                    type="text"
                    value={draft.notes}
                    placeholder="Örn: Sabah aç ölçüm"
                    onChange={(e) => updateField('notes', e.target.value)}
                    className="h-10 w-full min-w-0 rounded-xl border border-white/[0.1] bg-[#18181d] px-3 text-sm text-zinc-100 placeholder:text-zinc-600"
                  />
                </div>

                {formError ? (
                  <p
                    role="alert"
                    className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
                  >
                    {formError}
                  </p>
                ) : null}

                <div className="flex flex-wrap gap-2 pt-1">
                  {editingManualId ? (
                    <>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleUpdateManual()}
                        className="inline-flex h-11 min-w-[160px] flex-1 items-center justify-center gap-2 rounded-2xl bg-sky-500 px-4 text-xs font-semibold text-zinc-950 transition-colors hover:bg-sky-400 disabled:opacity-60"
                      >
                        <Save className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{saving ? 'Güncelleniyor...' : 'Manuel Kaydı Güncelle'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveAsNew()}
                        className="inline-flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-emerald-500/35 bg-emerald-500/12 px-3.5 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/20 disabled:opacity-60"
                      >
                        <span>Yeni Kayıt Ekle</span>
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleCancelEdit}
                        className="inline-flex h-11 items-center justify-center rounded-2xl border border-white/[0.1] bg-[#18181d] px-3.5 text-xs font-semibold text-zinc-300 hover:text-white disabled:opacity-60"
                      >
                        İptal
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveAsNew()}
                      className="inline-flex h-11 min-w-[160px] flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-4 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
                    >
                      <Save className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{saving ? 'Kaydediliyor...' : 'Ölçümlere Kaydet'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleReloadFromFile()}
                    className="inline-flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-white/[0.12] bg-[#18181d] px-3.5 text-xs font-semibold text-zinc-200 transition-colors hover:bg-[#22222a] disabled:opacity-60"
                  >
                    <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Dosyadan Yeniden Çek</span>
                  </button>
                </div>
              </div>
            </section>

            {/* 4. Deterministic Recommendations */}
            <section
              aria-label="İdeal aralığa yaklaşım önerileri"
              className="min-h-0 min-w-0 space-y-2.5 overflow-x-clip touch-pan-y"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <h2 className="text-sm font-semibold text-zinc-100">
                  İdeal Aralığa Yaklaşım
                </h2>
                <span className="text-[11px] text-zinc-400">Deterministik öneriler</span>
              </div>
              {result.recommendations.map((rec) => (
                <RecommendationCard key={rec.id} rec={rec} />
              ))}
            </section>

            {/* 5. Saved Measurements: Manual CRUD + Read-only File Records */}
            <section
              aria-label="Kayıtlı manuel ölçümler"
              className="min-h-0 min-w-0 space-y-2.5 overflow-x-clip touch-pan-y"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <h2 className="text-sm font-semibold text-zinc-100">
                  Manuel Ölçüm Kayıtları
                </h2>
                <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-sky-200 tabular-nums">
                  {manualMeasurements.length} kayıt
                </span>
              </div>

              {manualMeasurements.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-white/[0.12] bg-[#101014] px-4 py-5 text-center text-xs text-zinc-400">
                  Henüz ayrı manuel ölçüm kaydı yok. Yukarıdaki formdan{' '}
                  <strong className="text-zinc-200">Ölçümlere Kaydet</strong> ile
                  ekleyebilirsiniz.
                </p>
              ) : (
                <div className="space-y-2">
                  {manualMeasurements.map((record) => {
                    const pills = renderSummaryPills(record);
                    const isEditing = editingManualId === record.id;
                    return (
                      <article
                        key={record.id}
                        className={`min-w-0 overflow-x-clip rounded-2xl border p-3.5 ${
                          isEditing
                            ? 'border-sky-500/45 bg-sky-500/[0.08]'
                            : 'border-white/[0.08] bg-[#121216]'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-xs font-semibold text-zinc-100 tabular-nums">
                                {formatDateTr(record.date)}
                              </h3>
                              <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-200">
                                Manuel
                              </span>
                            </div>
                            {record.notes ? (
                              <p className="mt-1 break-words text-[11px] text-zinc-400">
                                {record.notes}
                              </p>
                            ) : null}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              aria-label={`${formatDateTr(record.date)} manuel ölçümünü düzenle`}
                              onClick={() => handleEditManualRecord(record)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 text-[11px] font-semibold text-zinc-200 transition-colors hover:bg-sky-500/20 hover:text-sky-100"
                            >
                              <Pencil className="h-3 w-3 shrink-0" aria-hidden="true" />
                              Düzenle
                            </button>
                            <button
                              type="button"
                              aria-label={`${formatDateTr(record.date)} manuel ölçümünü sil`}
                              onClick={() => void handleDeleteManualRecord(record)}
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-rose-500/15 hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        {pills.length > 0 ? (
                          <div className="mt-2.5 flex flex-wrap gap-1.5">
                            {pills.map((pill) => (
                              <span
                                key={`${record.id}_${pill.label}`}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#18181d] px-2 py-1 text-[10px] tabular-nums"
                              >
                                <span className="text-zinc-400">{pill.label}:</span>
                                <span className="font-semibold text-zinc-100">{pill.value}</span>
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Read-only Imported File Records */}
            <section
              aria-label="İçe aktarılan dosya ölçümleri"
              className="min-h-0 min-w-0 space-y-2.5 overflow-x-clip touch-pan-y"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <h2 className="text-sm font-semibold text-zinc-100">
                  Dosya Kayıtları (Salt Okunur)
                </h2>
                <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[10px] font-medium text-zinc-300 tabular-nums">
                  {importedMeasurements.length} kayıt
                </span>
              </div>

              {importedMeasurements.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-white/[0.12] bg-[#101014] px-4 py-5 text-center text-xs text-zinc-400">
                  İçe aktarılmış ölçüm dosyası bulunmuyor.{' '}
                  <Link
                    href="/ayarlar#hevy-import"
                    className="font-semibold text-emerald-300 underline decoration-emerald-500/40 underline-offset-2"
                  >
                    Ayarlar
                  </Link>{' '}
                  üzerinden dosya yükleyebilirsiniz.
                </p>
              ) : (
                <>
                  <div className="space-y-2">
                    {visibleImported.map((record) => {
                      const pills = renderSummaryPills(record);
                      return (
                        <article
                          key={record.id}
                          className="min-w-0 overflow-x-clip rounded-2xl border border-white/[0.08] bg-[#121216] p-3.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-xs font-semibold text-zinc-100 tabular-nums">
                                  {formatDateTr(record.date)}
                                </h3>
                                <span className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                                  Dosya
                                </span>
                              </div>
                              {record.notes ? (
                                <p className="mt-1 break-words text-[11px] text-zinc-400">
                                  {record.notes}
                                </p>
                              ) : null}
                            </div>

                            <button
                              type="button"
                              onClick={() => handleLoadImportedIntoForm(record)}
                              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 text-[11px] font-semibold text-zinc-200 transition-colors hover:bg-emerald-500/15 hover:text-emerald-200"
                            >
                              <Download className="h-3 w-3 shrink-0" aria-hidden="true" />
                              Forma Çek
                            </button>
                          </div>

                          {pills.length > 0 ? (
                            <div className="mt-2.5 flex flex-wrap gap-1.5">
                              {pills.map((pill) => (
                                <span
                                  key={`${record.id}_${pill.label}`}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#18181d] px-2 py-1 text-[10px] tabular-nums"
                                >
                                  <span className="text-zinc-400">{pill.label}:</span>
                                  <span className="font-semibold text-zinc-100">{pill.value}</span>
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </article>
                      );
                    })}
                  </div>

                  {importedMeasurements.length > 5 ? (
                    <button
                      type="button"
                      onClick={() => setShowAllImported((prev) => !prev)}
                      className="inline-flex h-9 w-full items-center justify-center rounded-xl border border-white/[0.08] bg-[#121216] text-xs font-semibold text-zinc-300 transition-colors hover:bg-white/[0.06] hover:text-white"
                    >
                      {showAllImported
                        ? 'Daha az göster'
                        : `Tümünü göster (${importedMeasurements.length})`}
                    </button>
                  ) : null}
                </>
              )}
            </section>
          </main>
        )}
      </div>
    </div>
  );
}
