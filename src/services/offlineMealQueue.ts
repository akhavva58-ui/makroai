import { STORAGE_KEYS, type NutritionStorageAdapter } from '@/services/storageService';
import type {
  FoodItem,
  MacroValues,
  MealCategory,
  MealEntry,
  SupplementBrand,
} from '@/types/nutrition';
import type { OfflineMealQueueItem } from '@/types/phase2';
import { getDefaultMealCategoryForHour, isValidDateString } from '@/utils/date';
import { createId } from '@/utils/macros';

export const OFFLINE_QUEUE_STORAGE_KEY = STORAGE_KEYS.offlineMealQueue;
const DEFAULT_MIN_AUTO_RETRY_INTERVAL_MS = 10_000;

function resolveStorage(explicit?: Storage | null): Storage | null {
  if (explicit !== undefined) return explicit;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function shouldQueueParseFailure(params: {
  isOffline?: boolean;
  status?: number;
  isNetworkError?: boolean;
}): boolean {
  if (params.isOffline || params.isNetworkError) return true;
  if (params.status === undefined) return false;
  return (
    params.status === 0 ||
    params.status === 408 ||
    params.status === 429 ||
    params.status >= 500
  );
}

function isValidQueueItem(raw: unknown): raw is OfflineMealQueueItem {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const item = raw as Partial<OfflineMealQueueItem>;
  return (
    typeof item.id === 'string' &&
    item.id.length > 0 &&
    typeof item.text === 'string' &&
    item.text.trim().length > 0 &&
    typeof item.date === 'string' &&
    isValidDateString(item.date) &&
    typeof item.currentHour === 'number' &&
    Number.isFinite(item.currentHour) &&
    typeof item.createdAt === 'string' &&
    typeof item.retryCount === 'number' &&
    Number.isFinite(item.retryCount) &&
    item.retryCount >= 0 &&
    typeof item.retriable === 'boolean' &&
    (item.status === 'pending' || item.status === 'retrying' || item.status === 'failed')
  );
}

export function loadOfflineMealQueue(
  storage?: Storage | null
): OfflineMealQueueItem[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(OFFLINE_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidQueueItem);
  } catch {
    return [];
  }
}

export function saveOfflineMealQueue(
  items: readonly OfflineMealQueueItem[],
  storage?: Storage | null
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    if (items.length === 0) {
      store.removeItem(OFFLINE_QUEUE_STORAGE_KEY);
    } else {
      store.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(items));
    }
  } catch {
    // Best-effort storage write; avoid crashing UI on quota errors
  }
}

export function enqueueOfflineMealRequest(
  input: {
    text: string;
    date: string;
    currentHour: number;
    lastError?: string;
    nowIso?: string;
  },
  storage?: Storage | null
): {
  item: OfflineMealQueueItem;
  items: OfflineMealQueueItem[];
  deduplicated: boolean;
} {
  const trimmedText = input.text.trim();
  const normalizedKey = trimmedText.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ');
  const existing = loadOfflineMealQueue(storage);
  const duplicate = existing.find(
    (entry) =>
      entry.date === input.date &&
      entry.text.trim().toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ') === normalizedKey
  );

  if (duplicate) {
    const updatedDuplicate: OfflineMealQueueItem = {
      ...duplicate,
      retriable: true,
      status: 'pending',
      lastError: input.lastError ?? duplicate.lastError,
    };
    const next = existing.map((entry) =>
      entry.id === duplicate.id ? updatedDuplicate : entry
    );
    saveOfflineMealQueue(next, storage);
    return { item: updatedDuplicate, items: next, deduplicated: true };
  }

  const safeHour = Math.min(23, Math.max(0, Math.round(input.currentHour)));
  const newItem: OfflineMealQueueItem = {
    id: createId('qmeal'),
    text: trimmedText,
    date: input.date,
    currentHour: safeHour,
    createdAt: input.nowIso ?? new Date().toISOString(),
    retryCount: 0,
    retriable: true,
    lastError: input.lastError,
    status: 'pending',
  };

  const next = [...existing, newItem];
  saveOfflineMealQueue(next, storage);
  return { item: newItem, items: next, deduplicated: false };
}

export function removeOfflineMealRequest(
  id: string,
  storage?: Storage | null
): OfflineMealQueueItem[] {
  const existing = loadOfflineMealQueue(storage);
  const next = existing.filter((entry) => entry.id !== id);
  saveOfflineMealQueue(next, storage);
  return next;
}

export function clearOfflineMealQueue(storage?: Storage | null): void {
  saveOfflineMealQueue([], storage);
}

export function buildBrandsPayload(brands: readonly SupplementBrand[]) {
  return brands.map((b) => ({
    id: b.id,
    name: b.name,
    products: b.products.map((p) => ({
      id: p.id,
      name: p.name,
      servingLabel: p.servingLabel,
      macros: p.macros,
    })),
  }));
}

interface ParseMealApiPayload {
  title?: string;
  suggestedCategory?: MealCategory;
  items?: FoodItem[];
  total?: MacroValues;
  error?: string;
}

export async function executeQueuedMealRequest(
  item: OfflineMealQueueItem,
  deps: {
    brands: readonly SupplementBrand[];
    fetchFn?: typeof fetch;
    addEntry: NutritionStorageAdapter['addEntry'];
  }
): Promise<
  | { ok: true; savedEntry: MealEntry }
  | { ok: false; retriable: boolean; error: string }
> {
  const fetchFn = deps.fetchFn ?? fetch;

  let response: Response;
  try {
    response = await fetchFn('/api/parse-meal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: item.text,
        brands: buildBrandsPayload(deps.brands),
        currentHour: item.currentHour,
      }),
    });
  } catch {
    return {
      ok: false,
      retriable: true,
      error: 'Bağlantı kurulamadı. Çevrimiçi olunca otomatik tekrar denenecek.',
    };
  }

  let payload: ParseMealApiPayload = {};
  try {
    payload = (await response.json()) as ParseMealApiPayload;
  } catch {
    payload = {};
  }

  if (!response.ok) {
    return {
      ok: false,
      retriable: shouldQueueParseFailure({ status: response.status }),
      error: payload.error || 'Öğün analiz edilemedi. Tekrar deneyebilirsiniz.',
    };
  }

  if (!payload.items || payload.items.length === 0) {
    return {
      ok: false,
      retriable: false,
      error: 'Metinde tanımlanabilir bir besin bulunamadı.',
    };
  }

  // Strip autoCatalogCandidate so background queue processing never mutates supplement catalog
  const cleanedItems: FoodItem[] = payload.items.map((food) => {
    const copy: FoodItem = { ...food };
    delete copy.autoCatalogCandidate;
    return copy;
  });

  const savedEntry = await deps.addEntry({
    date: item.date,
    timestamp: new Date().toISOString(),
    category: payload.suggestedCategory || getDefaultMealCategoryForHour(item.currentHour),
    title: payload.title || cleanedItems[0]?.name || 'Öğün',
    rawInput: item.text,
    items: cleanedItems,
    source: 'text',
  });

  return { ok: true, savedEntry };
}

export async function processOfflineMealQueue(deps: {
  brands: readonly SupplementBrand[];
  addEntry: NutritionStorageAdapter['addEntry'];
  fetchFn?: typeof fetch;
  storage?: Storage | null;
  isOnline?: () => boolean;
  onlyItemId?: string;
  force?: boolean;
  minAutoRetryIntervalMs?: number;
  nowMs?: number;
}): Promise<{
  items: OfflineMealQueueItem[];
  succeeded: MealEntry[];
  failedCount: number;
  skippedOffline: boolean;
}> {
  const current = loadOfflineMealQueue(deps.storage);
  if (current.length === 0) {
    return { items: [], succeeded: [], failedCount: 0, skippedOffline: false };
  }

  const onlineCheck =
    deps.isOnline ??
    (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));

  if (!deps.force && !onlineCheck()) {
    return { items: current, succeeded: [], failedCount: 0, skippedOffline: true };
  }

  const nowMs = deps.nowMs ?? Date.now();
  const minInterval = deps.minAutoRetryIntervalMs ?? DEFAULT_MIN_AUTO_RETRY_INTERVAL_MS;
  const succeeded: MealEntry[] = [];
  let failedCount = 0;

  let working = [...current];
  const candidateIds = working
    .filter((item) => {
      if (deps.onlyItemId && item.id !== deps.onlyItemId) return false;
      if (deps.force) return true;
      if (!item.retriable) return false;
      if (item.lastAttemptAt) {
        const lastMs = Date.parse(item.lastAttemptAt);
        if (!Number.isNaN(lastMs) && nowMs - lastMs < minInterval) {
          return false;
        }
      }
      return true;
    })
    .map((item) => item.id);

  for (const itemId of candidateIds) {
    const item = working.find((entry) => entry.id === itemId);
    if (!item) continue;

    // Persist immediately after each item so a mid-batch reload cannot duplicate entries
    const result = await executeQueuedMealRequest(item, {
      brands: deps.brands,
      fetchFn: deps.fetchFn,
      addEntry: deps.addEntry,
    });

    if (result.ok) {
      succeeded.push(result.savedEntry);
      working = working.filter((entry) => entry.id !== itemId);
      saveOfflineMealQueue(working, deps.storage);
    } else {
      failedCount += 1;
      const attemptIso = new Date(deps.nowMs ?? Date.now()).toISOString();
      working = working.map((entry) =>
        entry.id === itemId
          ? {
              ...entry,
              status: 'failed',
              retryCount: entry.retryCount + 1,
              retriable: result.retriable,
              lastAttemptAt: attemptIso,
              lastError: result.error,
            }
          : entry
      );
      saveOfflineMealQueue(working, deps.storage);
    }
  }

  return { items: working, succeeded, failedCount, skippedOffline: false };
}
