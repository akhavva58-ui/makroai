'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Mic, Pill, Sparkles, UtensilsCrossed } from 'lucide-react';
import { ConfirmationSheet } from '@/components/ConfirmationSheet';
import { DailySummary } from '@/components/DailySummary';
import { DateHeader } from '@/components/DateHeader';
import { InputBar } from '@/components/InputBar';
import { MealCard } from '@/components/MealCard';
import { OfflineQueueBanner } from '@/components/OfflineQueueBanner';
import { QuickFavorites } from '@/components/QuickFavorites';
import { SupplementPickerSheet } from '@/components/SupplementPickerSheet';
import { ToastViewport, type ToastMessage } from '@/components/ToastViewport';
import { WeeklySummaryCard } from '@/components/WeeklySummaryCard';
import {
  buildBrandsPayload,
  enqueueOfflineMealRequest,
  loadOfflineMealQueue,
  processOfflineMealQueue,
  removeOfflineMealRequest,
  shouldQueueParseFailure,
} from '@/services/offlineMealQueue';
import { DEFAULT_GOALS, storageService } from '@/services/storageService';
import {
  MEAL_CATEGORY_LABELS,
  type BrandProduct,
  type DailyGoals,
  type FavoriteMeal,
  type FoodItem,
  type MealCategory,
  type MealEntry,
  type ParseMealDraft,
  type SupplementBrand,
} from '@/types/nutrition';
import type {
  DayModeMap,
  DayModePreference,
  GoalShiftConfig,
  OfflineMealQueueItem,
  WorkoutSession,
} from '@/types/phase2';
import { buildSevenDayNutritionSummary } from '@/utils/analytics';
import {
  getDefaultMealCategoryForHour,
  getLocalDateString,
  shiftLocalDate,
} from '@/utils/date';
import {
  DEFAULT_GOAL_SHIFT_CONFIG,
  resolveEffectiveDayGoal,
} from '@/utils/goalShift';
import {
  calculateItemsTotal,
  createId,
  EMPTY_MACROS,
  formatServingAmount,
  scaleMacros,
  sumMacros,
} from '@/utils/macros';
import {
  applyMealUpdateInList,
  removeItemFromMealItems,
  restoreItemIntoMealItems,
  type ConfirmedMealPayload,
} from '@/utils/mealEditor';

function triggerHaptic() {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(15);
  }
}

function HomePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const todayDate = useMemo(() => getLocalDateString(), []);
  const [selectedDate, setSelectedDate] = useState<string>(todayDate);
  const [goals, setGoals] = useState<DailyGoals>(DEFAULT_GOALS);
  const [allEntries, setAllEntries] = useState<MealEntry[]>([]);
  const [entries, setEntries] = useState<MealEntry[]>([]);
  const [workouts, setWorkouts] = useState<WorkoutSession[]>([]);
  const [dayModes, setDayModes] = useState<DayModeMap>({});
  const [goalShiftConfig, setGoalShiftConfig] = useState<GoalShiftConfig>(
    DEFAULT_GOAL_SHIFT_CONFIG
  );
  const [favorites, setFavorites] = useState<FavoriteMeal[]>([]);
  const [brands, setBrands] = useState<SupplementBrand[]>([]);
  const [loading, setLoading] = useState(true);

  const [inputText, setInputText] = useState('');
  const [isParsing, setIsParsing] = useState(false);

  const [supplementSheetOpen, setSupplementSheetOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<MealEntry | null>(null);
  const [activeDraft, setActiveDraft] = useState<ParseMealDraft | null>(null);

  const [autoRecordSignal, setAutoRecordSignal] = useState(0);
  const [queuedMeals, setQueuedMeals] = useState<OfflineMealQueueItem[]>([]);
  const [isOnline, setIsOnline] = useState(true);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const handledModeParamRef = useRef(false);
  const brandsRef = useRef<SupplementBrand[]>([]);
  const selectedDateRef = useRef<string>(todayDate);
  const queueProcessingRef = useRef(false);
  const initialQueueAutoFlushRef = useRef(false);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (
      text: string,
      options?: {
        variant?: 'success' | 'error' | 'info';
        actionLabel?: string;
        onAction?: () => void;
        durationMs?: number;
      }
    ) => {
      const id = createId('toast');
      const toast: ToastMessage = {
        id,
        text,
        variant: options?.variant ?? 'success',
        actionLabel: options?.actionLabel,
        onAction: options?.onAction,
      };
      setToasts((prev) => [...prev.slice(-2), toast]);
      const timer = window.setTimeout(() => {
        dismissToast(id);
      }, options?.durationMs ?? (options?.actionLabel ? 4500 : 2800));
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

  const loadDayData = useCallback(
    async (dateStr: string) => {
      try {
        const [
          loadedGoals,
          loadedAllEntries,
          loadedFavorites,
          loadedBrands,
          loadedWorkouts,
          loadedDayModes,
          loadedShiftConfig,
        ] = await Promise.all([
          storageService.getGoals(),
          storageService.getEntries(),
          storageService.getFavorites(),
          storageService.getBrands(),
          storageService.getWorkouts(),
          storageService.getDayModes(),
          storageService.getGoalShiftConfig(),
        ]);
        setGoals(loadedGoals);
        setAllEntries(loadedAllEntries);
        setEntries(
          loadedAllEntries
            .filter((entry) => entry.date === dateStr)
            .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
        );
        setFavorites(loadedFavorites);
        setBrands(loadedBrands);
        setWorkouts(loadedWorkouts);
        setDayModes(loadedDayModes);
        setGoalShiftConfig(loadedShiftConfig);
      } catch {
        showToast('Veriler yüklenirken bir sorun oluştu.', { variant: 'error' });
      } finally {
        setLoading(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    void loadDayData(selectedDate);
  }, [selectedDate, loadDayData]);

  // Handle /?mode=record PWA shortcut once
  useEffect(() => {
    const mode = searchParams.get('mode');
    if (mode === 'record' && !handledModeParamRef.current) {
      handledModeParamRef.current = true;
      setAutoRecordSignal((prev) => prev + 1);
      router.replace('/', { scroll: false });
    }
  }, [searchParams, router]);

  const dayTotals = useMemo(
    () => sumMacros(entries.map((entry) => entry.totalMacros)),
    [entries]
  );

  const dayGoalInfo = useMemo(
    () =>
      resolveEffectiveDayGoal(
        selectedDate,
        goals,
        workouts,
        dayModes,
        goalShiftConfig
      ),
    [selectedDate, goals, workouts, dayModes, goalShiftConfig]
  );

  const weeklySummary = useMemo(
    () =>
      buildSevenDayNutritionSummary({
        endDate: selectedDate,
        entries: allEntries,
        baseGoals: goals,
        workouts,
        dayModes,
        goalShiftConfig,
      }),
    [selectedDate, allEntries, goals, workouts, dayModes, goalShiftConfig]
  );

  const handleChangeDayMode = useCallback(
    async (mode: DayModePreference) => {
      try {
        const nextModes = await storageService.setDayMode(selectedDate, mode);
        setDayModes(nextModes);
        const modeText =
          mode === 'training'
            ? 'İdman günü'
            : mode === 'rest'
              ? 'Dinlenme günü'
              : 'Otomatik';
        showToast(`Gün modu: ${modeText}`, { variant: 'info' });
      } catch {
        showToast('Gün modu güncellenemedi.', { variant: 'error' });
      }
    },
    [selectedDate, showToast]
  );

  useEffect(() => {
    brandsRef.current = brands;
  }, [brands]);

  useEffect(() => {
    selectedDateRef.current = selectedDate;
  }, [selectedDate]);

  const flushOfflineQueue = useCallback(
    async (options?: { onlyItemId?: string; force?: boolean; silent?: boolean }) => {
      if (queueProcessingRef.current) return;
      const pending = loadOfflineMealQueue();
      if (pending.length === 0) {
        setQueuedMeals([]);
        return;
      }

      queueProcessingRef.current = true;
      setIsSyncingQueue(true);
      try {
        const result = await processOfflineMealQueue({
          brands: brandsRef.current,
          addEntry: (entry) => storageService.addEntry(entry),
          onlyItemId: options?.onlyItemId,
          force: options?.force,
        });
        setQueuedMeals(result.items);

        if (result.succeeded.length > 0) {
          await loadDayData(selectedDateRef.current);
          showToast(
            result.succeeded.length === 1
              ? 'Bekleyen öğün işlendi ve eklendi ✓'
              : `${result.succeeded.length} bekleyen öğün otomatik işlendi ✓`,
            { variant: 'success', durationMs: 3600 }
          );
        } else if (options?.force && result.failedCount > 0) {
          showToast('İstek henüz işlenemedi; kuyrukta saklanmaya devam ediyor.', {
            variant: 'error',
            durationMs: 4200,
          });
        } else if (options?.force && result.skippedOffline && !options.silent) {
          showToast('Hâlâ çevrimdışısınız. Bağlantı gelince otomatik denenecek.', {
            variant: 'info',
          });
        }
      } finally {
        queueProcessingRef.current = false;
        setIsSyncingQueue(false);
      }
    },
    [loadDayData, showToast]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setQueuedMeals(loadOfflineMealQueue());
    setIsOnline(typeof navigator === 'undefined' ? true : navigator.onLine !== false);

    const handleOnline = () => {
      setIsOnline(true);
      void flushOfflineQueue({ force: false, silent: true });
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    const handleFocus = () => {
      const onlineNow = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
      setIsOnline(onlineNow);
      if (onlineNow) {
        void flushOfflineQueue({ force: false, silent: true });
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleFocus();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [flushOfflineQueue]);

  useEffect(() => {
    if (loading || initialQueueAutoFlushRef.current) return;
    initialQueueAutoFlushRef.current = true;
    const onlineNow = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    if (onlineNow && loadOfflineMealQueue().length > 0) {
      void flushOfflineQueue({ force: false, silent: true });
    }
  }, [loading, flushOfflineQueue]);

  const handleRemoveQueuedMeal = useCallback((id: string) => {
    setQueuedMeals(removeOfflineMealRequest(id));
  }, []);

  const handleParseMeal = async () => {
    const trimmed = inputText.trim();
    if (!trimmed) return;

    const currentHour = new Date().getHours();
    const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;

    if (isOfflineNow) {
      const { items: nextQueue } = enqueueOfflineMealRequest({
        text: trimmed,
        date: selectedDate,
        currentHour,
        lastError: 'Çevrimdışı olduğu için kuyruğa alındı.',
      });
      setQueuedMeals(nextQueue);
      setInputText('');
      showToast(
        'Çevrimdışı: Öğün isteği kuyruğa kaydedildi. Bağlantı gelince otomatik işlenecek.',
        { variant: 'info', durationMs: 4200 }
      );
      return;
    }

    setIsParsing(true);
    try {
      const response = await fetch('/api/parse-meal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: trimmed,
          brands: buildBrandsPayload(brands),
          currentHour,
        }),
      });

      let payload: {
        title?: string;
        suggestedCategory?: MealCategory;
        items?: FoodItem[];
        total?: typeof EMPTY_MACROS;
        error?: string;
      } = {};
      try {
        payload = (await response.json()) as typeof payload;
      } catch {
        payload = {};
      }

      if (!response.ok) {
        const errorText = payload.error || 'Öğün analiz edilemedi. Lütfen tekrar deneyin.';
        if (shouldQueueParseFailure({ status: response.status })) {
          const { items: nextQueue } = enqueueOfflineMealRequest({
            text: trimmed,
            date: selectedDate,
            currentHour,
            lastError: errorText,
          });
          setQueuedMeals(nextQueue);
          setInputText('');
          showToast(
            'Sunucu yanıt vermedi. İstek kuyruğa alındı ve otomatik tekrar denenecek.',
            { variant: 'info', durationMs: 4500 }
          );
          return;
        }
        showToast(errorText, { variant: 'error', durationMs: 4200 });
        return;
      }

      if (!payload.items || payload.items.length === 0) {
        showToast('Metinde tanımlanabilir bir besin bulunamadı.', { variant: 'error' });
        return;
      }

      setEditingEntry(null);
      setActiveDraft({
        title: payload.title || payload.items[0]?.name || 'Öğün',
        suggestedCategory: payload.suggestedCategory || getDefaultMealCategoryForHour(),
        items: payload.items,
        total: payload.total || calculateItemsTotal(payload.items),
        rawInput: trimmed,
        source: 'text',
      });
      setConfirmOpen(true);
    } catch {
      const { items: nextQueue } = enqueueOfflineMealRequest({
        text: trimmed,
        date: selectedDate,
        currentHour,
        lastError: 'Bağlantı hatası nedeniyle kuyruğa alındı.',
      });
      setQueuedMeals(nextQueue);
      setInputText('');
      showToast(
        'Bağlantı hatası. İstek kayıpsız kuyruğa alındı; çevrimiçi olunca otomatik denenecek.',
        { variant: 'info', durationMs: 4500 }
      );
    } finally {
      setIsParsing(false);
    }
  };

  const handleOpenManual = () => {
    const category = getDefaultMealCategoryForHour();
    setEditingEntry(null);
    setActiveDraft({
      title: '',
      suggestedCategory: category,
      items: [
        {
          id: createId('item'),
          name: '',
          amountText: '1 porsiyon',
          quantity: 1,
          macros: { ...EMPTY_MACROS },
          isEstimated: false,
        },
      ],
      total: { ...EMPTY_MACROS },
      source: 'manual',
    });
    setConfirmOpen(true);
  };

  const handleCloseConfirmSheet = useCallback(() => {
    setConfirmOpen(false);
    setEditingEntry(null);
    setActiveDraft(null);
  }, []);

  const handleEditEntry = useCallback((entry: MealEntry) => {
    setActiveDraft(null);
    setEditingEntry(entry);
    setConfirmOpen(true);
  }, []);

  const handleConfirmMeal = async (params: ConfirmedMealPayload) => {
    const {
      editingMealId,
      title,
      category,
      items,
      rawInput,
      alsoSaveFavorite,
      catalogCandidatesToSave,
    } = params;
    const targetMealId = editingMealId ?? editingEntry?.id;
    const isEdit = Boolean(targetMealId);

    try {
      if (targetMealId) {
        const updated = await storageService.updateMeal(targetMealId, {
          title,
          category,
          items,
          rawInput,
        });
        if (!updated) {
          throw new Error('Güncellenecek öğün kaydı bulunamadı.');
        }
        setEntries((prev) => applyMealUpdateInList(prev, updated));
      } else {
        await storageService.addEntry({
          date: selectedDate,
          timestamp: new Date().toISOString(),
          category,
          title,
          rawInput,
          items,
          source: activeDraft?.source ?? 'manual',
        });
        setInputText('');
      }

      if (alsoSaveFavorite) {
        await storageService.saveFavorite({
          name: title,
          defaultCategory: category,
          items: items.map((item) => ({ ...item, id: createId('item') })),
        });
      }

      let addedCatalogCount = 0;
      if (!isEdit && catalogCandidatesToSave.length > 0) {
        for (const candidate of catalogCandidatesToSave) {
          const result = await storageService.addBrandProduct({
            brandName: candidate.brandName,
            productName: candidate.productName,
            servingLabel: candidate.servingLabel,
            macros: candidate.macros,
            defaultAmount: 1,
            pinBrand: true,
          });
          if (result.created) {
            addedCatalogCount += 1;
          }
        }
      }

      triggerHaptic();
      handleCloseConfirmSheet();
      await loadDayData(selectedDate);
      const toastText = isEdit
        ? alsoSaveFavorite
          ? 'Güncellendi ve favorilere eklendi ✓'
          : 'Öğün güncellendi ✓'
        : addedCatalogCount > 0 && alsoSaveFavorite
          ? 'Eklendi, favori ve supplementlere kaydedildi ✓'
          : addedCatalogCount > 0
            ? 'Eklendi ve supplementlere kaydedildi ✓'
            : alsoSaveFavorite
              ? 'Eklendi ve favori yapıldı ✓'
              : 'Eklendi ✓';
      showToast(toastText);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Öğün kaydedilemedi.', {
        variant: 'error',
      });
      throw err;
    }
  };

  const handleQuickAddFavorite = async (fav: FavoriteMeal) => {
    try {
      await storageService.addEntry({
        date: selectedDate,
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
      triggerHaptic();
      await loadDayData(selectedDate);
      showToast('Eklendi ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Favori eklenemedi.', {
        variant: 'error',
      });
    }
  };

  const handleAddSupplement = async ({
    brand,
    product,
    servings,
    category,
  }: {
    brand: SupplementBrand;
    product: BrandProduct;
    servings: number;
    category: MealCategory;
  }) => {
    try {
      const scaled = scaleMacros(product.macros, servings);
      const amountText = formatServingAmount(product.servingLabel, servings);
      await storageService.addEntry({
        date: selectedDate,
        timestamp: new Date().toISOString(),
        category,
        title: `${brand.name} ${product.name}`,
        items: [
          {
            id: createId('item'),
            name: `${brand.name} ${product.name}`,
            amountText,
            quantity: servings,
            macros: scaled,
            isEstimated: false,
            confidence: 'high',
            notes: 'Kayıtlı supplement makroları kullanıldı',
          },
        ],
        source: 'supplement',
      });
      triggerHaptic();
      setSupplementSheetOpen(false);
      await loadDayData(selectedDate);
      showToast('Eklendi ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Supplement eklenemedi.', {
        variant: 'error',
      });
    }
  };

  const handleCreateBrand = async (
    name: string,
    shortTag?: string
  ): Promise<SupplementBrand> => {
    const created = await storageService.upsertBrand({
      name,
      shortTag,
      isPinned: true,
    });
    const updatedBrands = await storageService.getBrands();
    setBrands(updatedBrands);
    showToast(`${created.name} eklendi ✓`);
    return created;
  };

  const handleCreateProduct = async (
    brandId: string,
    product: Omit<BrandProduct, 'id' | 'brandId'>
  ): Promise<BrandProduct> => {
    const created = await storageService.upsertProduct(brandId, product);
    const updatedBrands = await storageService.getBrands();
    setBrands(updatedBrands);
    showToast(`${created.name} eklendi ✓`);
    return created;
  };

  const handleSaveEntryAsFavorite = async (entry: MealEntry) => {
    try {
      const name =
        entry.title?.trim() ||
        entry.items[0]?.name ||
        MEAL_CATEGORY_LABELS[entry.category];
      await storageService.saveFavorite({
        name,
        defaultCategory: entry.category,
        items: entry.items.map((item) => ({
          ...item,
          id: createId('item'),
          macros: { ...item.macros },
        })),
      });
      triggerHaptic();
      await loadDayData(selectedDate);
      showToast('Favorilere eklendi ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Favori kaydedilemedi.', {
        variant: 'error',
      });
    }
  };

  const handleDeleteEntry = async (entry: MealEntry) => {
    try {
      await storageService.deleteMeal(entry.id);
      await loadDayData(selectedDate);
      showToast('Öğün silindi', {
        variant: 'info',
        actionLabel: 'Geri Al',
        onAction: () => {
          void (async () => {
            try {
              await storageService.addEntry({
                id: entry.id,
                date: entry.date,
                timestamp: entry.timestamp,
                category: entry.category,
                title: entry.title,
                rawInput: entry.rawInput,
                items: entry.items,
                source: entry.source,
              });
              await loadDayData(selectedDate);
              showToast('Öğün geri yüklendi ✓');
            } catch {
              showToast('Öğün geri yüklenemedi.', { variant: 'error' });
            }
          })();
        },
      });
    } catch {
      showToast('Öğün silinemedi.', { variant: 'error' });
    }
  };

  const handleRemoveMealItem = async (entry: MealEntry, item: FoodItem) => {
    const removal = removeItemFromMealItems(entry.items, item.id);
    if (!removal) return;

    const { removedItem, removedIndex, remainingItems } = removal;
    let undone = false;

    try {
      if (remainingItems.length > 0) {
        const updated = await storageService.updateMeal(entry.id, {
          items: remainingItems,
        });
        if (updated) {
          setEntries((prev) => applyMealUpdateInList(prev, updated));
        }
        await loadDayData(selectedDate);
      } else {
        await storageService.deleteMeal(entry.id);
        await loadDayData(selectedDate);
      }

      triggerHaptic();
      showToast(
        remainingItems.length > 0
          ? `"${removedItem.name}" kaldırıldı`
          : `"${removedItem.name}" kaldırıldı (öğün silindi)`,
        {
          variant: 'info',
          actionLabel: 'Geri Al',
          durationMs: 5000,
          onAction: () => {
            if (undone) return;
            undone = true;
            void (async () => {
              try {
                const latestEntries = await storageService.getEntries();
                const currentMeal = latestEntries.find((e) => e.id === entry.id);
                if (currentMeal) {
                  const restoredItems = restoreItemIntoMealItems(
                    currentMeal.items,
                    removedItem,
                    removedIndex
                  );
                  await storageService.updateMeal(entry.id, {
                    items: restoredItems,
                  });
                } else {
                  await storageService.addEntry({
                    id: entry.id,
                    date: entry.date,
                    timestamp: entry.timestamp,
                    category: entry.category,
                    title: entry.title,
                    rawInput: entry.rawInput,
                    items: [removedItem],
                    source: entry.source,
                  });
                }
                await loadDayData(selectedDate);
                showToast(`"${removedItem.name}" geri yüklendi ✓`);
              } catch {
                showToast('Kalem geri yüklenemedi.', { variant: 'error' });
              }
            })();
          },
        }
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Kalem kaldırılamadı.', {
        variant: 'error',
      });
    }
  };

  return (
    <div className="min-h-dvh overflow-x-clip overscroll-y-contain bg-[#09090b] text-zinc-100 touch-pan-y">
      <ToastViewport toasts={toasts} onDismiss={dismissToast} />

      <div className="mx-auto flex min-h-dvh w-full max-w-lg min-w-0 flex-col pb-40">
        <DateHeader
          selectedDate={selectedDate}
          todayDate={todayDate}
          onSelectDate={setSelectedDate}
          onPrevDay={() => setSelectedDate((prev) => shiftLocalDate(prev, -1))}
          onNextDay={() => setSelectedDate((prev) => shiftLocalDate(prev, 1))}
        />

        <DailySummary
          totals={dayTotals}
          goals={dayGoalInfo.effectiveGoals}
          dayGoalInfo={dayGoalInfo}
          onChangeDayMode={(mode) => void handleChangeDayMode(mode)}
        />

        <WeeklySummaryCard summary={weeklySummary} />

        <QuickFavorites
          favorites={favorites}
          onQuickAddFavorite={(fav) => void handleQuickAddFavorite(fav)}
          onOpenSupplements={() => setSupplementSheetOpen(true)}
        />

        <OfflineQueueBanner
          items={queuedMeals}
          todayDate={todayDate}
          isOnline={isOnline}
          isSyncing={isSyncingQueue}
          onRetryItem={(id) => void flushOfflineQueue({ onlyItemId: id, force: true })}
          onRetryAll={() => void flushOfflineQueue({ force: true })}
          onRemoveItem={handleRemoveQueuedMeal}
        />

        <main className="min-w-0 flex-1 px-4 pt-3">
          <div className="mb-2.5 flex items-center justify-between">
            <h1 className="text-sm font-semibold tracking-tight text-zinc-200">
              Günün Öğünleri
            </h1>
            <span className="text-xs text-zinc-400 tabular-nums">
              {entries.length} kayıt
            </span>
          </div>

          {loading ? (
            <div className="space-y-2.5" aria-busy="true" aria-label="Öğünler yükleniyor">
              {[0, 1].map((idx) => (
                <div
                  key={idx}
                  className="h-24 animate-pulse rounded-2xl border border-white/[0.06] bg-[#121216]"
                />
              ))}
            </div>
          ) : entries.length === 0 ? (
            <div className="mt-2 rounded-3xl border border-dashed border-white/[0.1] bg-[#101014] px-5 py-8 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/12 text-emerald-400">
                <UtensilsCrossed className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="mt-3 text-base font-semibold text-zinc-100">
                Bu gün için henüz kayıt yok
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
                Aşağıdaki mikrofonla öğününü anlat, metin yazıp hesapla ya da yukarıdan
                supplement ve favori ekle.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-xs text-zinc-400">
                <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.05] px-2.5 py-1">
                  <Mic className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  İki adımlı ses
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.05] px-2.5 py-1">
                  <Sparkles className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                  Akıllı makro
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.05] px-2.5 py-1">
                  <Pill className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                  Tek tık supplement
                </span>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {entries.map((entry) => (
                <MealCard
                  key={entry.id}
                  entry={entry}
                  onEdit={handleEditEntry}
                  onSaveAsFavorite={(item) => void handleSaveEntryAsFavorite(item)}
                  onDelete={(item) => void handleDeleteEntry(item)}
                  onRemoveItem={(targetEntry, targetItem) =>
                    void handleRemoveMealItem(targetEntry, targetItem)
                  }
                />
              ))}
            </div>
          )}
        </main>
      </div>

      <InputBar
        text={inputText}
        onTextChange={setInputText}
        onParse={handleParseMeal}
        onOpenManual={handleOpenManual}
        onNotifyError={(msg) => showToast(msg, { variant: 'error', durationMs: 4200 })}
        onNotifyInfo={(msg) => showToast(msg, { variant: 'info' })}
        isParsing={isParsing}
        autoRecordSignal={autoRecordSignal}
      />

      <SupplementPickerSheet
        open={supplementSheetOpen}
        brands={brands}
        onClose={() => setSupplementSheetOpen(false)}
        onAddProduct={handleAddSupplement}
        onCreateBrand={handleCreateBrand}
        onCreateProduct={handleCreateProduct}
      />

      <ConfirmationSheet
        open={confirmOpen}
        mode={editingEntry ? 'edit' : 'create'}
        editingMeal={editingEntry}
        initialDraft={activeDraft}
        onClose={handleCloseConfirmSheet}
        onConfirm={handleConfirmMeal}
      />
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-[#09090b] px-4 pt-6">
          <div className="mx-auto max-w-lg space-y-3">
            <div className="h-11 rounded-2xl bg-[#121216]" />
            <div className="h-36 rounded-3xl bg-[#121216]" />
            <div className="h-24 rounded-2xl bg-[#121216]" />
          </div>
        </div>
      }
    >
      <HomePageContent />
    </Suspense>
  );
}
