import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  enqueueOfflineMealRequest,
  loadOfflineMealQueue,
  processOfflineMealQueue,
  removeOfflineMealRequest,
  shouldQueueParseFailure,
} from '@/services/offlineMealQueue';
import {
  LocalStorageNutritionService,
  STORAGE_KEYS,
} from '@/services/storageService';
import type { MealEntry, NutritionBackupV1 } from '@/types/nutrition';
import { createBackupJson, parseBackupJson } from '@/utils/export';
import {
  applyServiceWorkerUpdate,
  attachServiceWorkerUpdateListener,
  type SwRegistrationLike,
  type SwWorkerLike,
} from '@/utils/swUpdate';

class MockStorage implements Storage {
  private store = new Map<string, string>();
  public throwQuotaOnSet = false;

  get length(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) ?? null) : null;
  }

  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  setItem(key: string, value: string): void {
    if (this.throwQuotaOnSet) {
      const err = new Error('Storage quota exceeded');
      err.name = 'QuotaExceededError';
      throw err;
    }
    this.store.set(key, value);
  }
}

function makeSampleMeal(id: string, date = '2027-01-01', title = 'Örnek'): MealEntry {
  return {
    id,
    date,
    timestamp: `${date}T12:00:00.000Z`,
    category: 'ogle',
    title,
    items: [
      {
        id: `i_${id}`,
        name: 'Tavuk Göğsü',
        amountText: '200g',
        quantity: 1,
        macros: { kcal: 330, protein: 62, carb: 0, fat: 7 },
      },
    ],
    totalMacros: { kcal: 330, protein: 62, carb: 0, fat: 7 },
    source: 'manual',
  };
}

describe('offline meal queue and automatic retry', () => {
  let mockStorage: MockStorage;
  let storageAdapter: LocalStorageNutritionService;

  beforeEach(() => {
    mockStorage = new MockStorage();
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: mockStorage },
      configurable: true,
    });
    storageAdapter = new LocalStorageNutritionService();
  });

  it('classifies retriable vs non-retriable parse failures correctly', () => {
    expect(shouldQueueParseFailure({ isOffline: true })).toBe(true);
    expect(shouldQueueParseFailure({ isNetworkError: true })).toBe(true);
    expect(shouldQueueParseFailure({ status: 0 })).toBe(true);
    expect(shouldQueueParseFailure({ status: 408 })).toBe(true);
    expect(shouldQueueParseFailure({ status: 429 })).toBe(true);
    expect(shouldQueueParseFailure({ status: 500 })).toBe(true);
    expect(shouldQueueParseFailure({ status: 503 })).toBe(true);

    expect(shouldQueueParseFailure({ status: 400 })).toBe(false);
    expect(shouldQueueParseFailure({ status: 422 })).toBe(false);
    expect(shouldQueueParseFailure({})).toBe(false);
  });

  it('enqueues losslessly, deduplicates same day/text, persists, and allows removal', () => {
    const first = enqueueOfflineMealRequest(
      {
        text: '2 yumurta ve 1 dilim ekmek',
        date: '2027-01-01',
        currentHour: 9,
        lastError: 'Çevrimdışı',
      },
      mockStorage
    );
    expect(first.deduplicated).toBe(false);
    expect(first.items).toHaveLength(1);

    const dup = enqueueOfflineMealRequest(
      {
        text: '  2 Yumurta Ve 1 dilim ekmek  ',
        date: '2027-01-01',
        currentHour: 9,
      },
      mockStorage
    );
    expect(dup.deduplicated).toBe(true);
    expect(dup.items).toHaveLength(1);

    const diffDay = enqueueOfflineMealRequest(
      {
        text: '2 yumurta ve 1 dilim ekmek',
        date: '2027-01-02',
        currentHour: 9,
      },
      mockStorage
    );
    expect(diffDay.deduplicated).toBe(false);
    expect(loadOfflineMealQueue(mockStorage)).toHaveLength(2);

    const afterRemove = removeOfflineMealRequest(first.item.id, mockStorage);
    expect(afterRemove).toHaveLength(1);
    expect(mockStorage.getItem(STORAGE_KEYS.offlineMealQueue)).not.toBeNull();
  });

  it('skips automatic retry while offline, retains failures, and auto-logs on recovery', async () => {
    const enqueued = enqueueOfflineMealRequest(
      {
        text: '150g somon ve salata',
        date: '2026-12-30',
        currentHour: 19,
        lastError: 'Ağ hatası',
      },
      mockStorage
    );

    const fetchMock = vi.fn<typeof fetch>();

    // Offline auto-retry skips network calls completely
    const offlineAttempt = await processOfflineMealQueue({
      brands: [],
      addEntry: (entry) => storageAdapter.addEntry(entry),
      fetchFn: fetchMock,
      storage: mockStorage,
      isOnline: () => false,
      nowMs: 1000,
    });
    expect(offlineAttempt.skippedOffline).toBe(true);
    expect(offlineAttempt.items).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();

    // Online transient 503 failure keeps item in queue with incremented retryCount
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Servis geçici olarak yoğun' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const transientFail = await processOfflineMealQueue({
      brands: [],
      addEntry: (entry) => storageAdapter.addEntry(entry),
      fetchFn: fetchMock,
      storage: mockStorage,
      isOnline: () => true,
      nowMs: 2000,
    });
    expect(transientFail.failedCount).toBe(1);
    expect(transientFail.items).toHaveLength(1);
    expect(transientFail.items[0]?.retryCount).toBe(1);
    expect(transientFail.items[0]?.retriable).toBe(true);
    expect(transientFail.items[0]?.status).toBe('failed');

    // Too soon auto-retry respects minAutoRetryIntervalMs
    const throttled = await processOfflineMealQueue({
      brands: [],
      addEntry: (entry) => storageAdapter.addEntry(entry),
      fetchFn: fetchMock,
      storage: mockStorage,
      isOnline: () => true,
      nowMs: 5000,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(throttled.items).toHaveLength(1);

    // Recovery succeeds and saves on original date without autoCatalogCandidate mutation
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          title: 'Somon Akşam',
          suggestedCategory: 'aksam',
          items: [
            {
              id: 'i1',
              name: 'Somon',
              amountText: '150g',
              quantity: 1,
              macros: { kcal: 310, protein: 30, carb: 0, fat: 20 },
              autoCatalogCandidate: {
                brandName: 'Test',
                productName: 'Test',
                servingLabel: '1 ölçek',
                macros: { kcal: 100, protein: 20, carb: 0, fat: 0 },
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const recovered = await processOfflineMealQueue({
      brands: [],
      addEntry: (entry) => storageAdapter.addEntry(entry),
      fetchFn: fetchMock,
      storage: mockStorage,
      isOnline: () => true,
      onlyItemId: enqueued.item.id,
      force: true,
      nowMs: 20000,
    });
    expect(recovered.succeeded).toHaveLength(1);
    expect(recovered.items).toHaveLength(0);
    expect(loadOfflineMealQueue(mockStorage)).toHaveLength(0);

    const entries = await storageAdapter.getEntriesByDate('2026-12-30');
    expect(entries).toHaveLength(1);
    expect(entries[0]?.title).toBe('Somon Akşam');
    expect(entries[0]?.items[0]?.autoCatalogCandidate).toBeUndefined();
  });

  it('marks permanent 400 errors as non-retriable while keeping item for manual retry', async () => {
    enqueueOfflineMealRequest(
      { text: 'geçersiz istek', date: '2027-01-01', currentHour: 12 },
      mockStorage
    );
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'İstek doğrulanamadı' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const res = await processOfflineMealQueue({
      brands: [],
      addEntry: (entry) => storageAdapter.addEntry(entry),
      fetchFn: fetchMock,
      storage: mockStorage,
      isOnline: () => true,
      nowMs: 1000,
    });
    expect(res.items[0]?.retriable).toBe(false);
    expect(res.items[0]?.lastError).toBe('İstek doğrulanamadı');

    // Subsequent automatic run skips non-retriable item
    await processOfflineMealQueue({
      brands: [],
      addEntry: (entry) => storageAdapter.addEntry(entry),
      fetchFn: fetchMock,
      storage: mockStorage,
      isOnline: () => true,
      nowMs: 60_000,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('backup schema/version validation and one-step undo', () => {
  let mockStorage: MockStorage;
  let service: LocalStorageNutritionService;

  beforeEach(() => {
    mockStorage = new MockStorage();
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: mockStorage },
      configurable: true,
    });
    service = new LocalStorageNutritionService();
  });

  it('validates version, root shape, calendar dates, and returns summary metadata', () => {
    const missingVer = parseBackupJson(JSON.stringify({ goals: { kcal: 2000 } }));
    expect(missingVer.ok).toBe(false);
    if (!missingVer.ok) {
      expect(missingVer.code).toBe('MISSING_VERSION');
    }

    const wrongVer = parseBackupJson(JSON.stringify({ version: 2 }));
    expect(wrongVer.ok).toBe(false);
    if (!wrongVer.ok) {
      expect(wrongVer.code).toBe('UNSUPPORTED_VERSION');
      expect(wrongVer.error).toContain('2');
    }

    const invalidRoot = parseBackupJson('[]');
    expect(invalidRoot.ok).toBe(false);
    if (!invalidRoot.ok) {
      expect(invalidRoot.code).toBe('INVALID_ROOT');
    }

    const invalidDatePayload: NutritionBackupV1 = {
      version: 1,
      exportedAt: '2027-01-01T10:00:00.000Z',
      goals: { kcal: 2400, protein: 160, carb: 260, fat: 70 },
      entries: [makeSampleMeal('bad_date', '2027-02-29')],
      favorites: [],
      brands: [],
    };
    const badDate = parseBackupJson(JSON.stringify(invalidDatePayload));
    expect(badDate.ok).toBe(false);
    if (!badDate.ok) {
      expect(badDate.code).toBe('SCHEMA_INVALID');
      expect(badDate.details?.[0]).toContain('entries[0].date');
    }

    const validJson = createBackupJson({
      version: 1,
      exportedAt: '2027-01-01T10:00:00.000Z',
      goals: { kcal: 2400, protein: 160, carb: 260, fat: 70 },
      entries: [makeSampleMeal('m1', '2027-01-01')],
      favorites: [],
      brands: [
        {
          id: 'b1',
          name: 'Proteinocean',
          isPinned: true,
          products: [
            {
              id: 'p1',
              brandId: 'b1',
              name: 'Whey',
              servingLabel: '1 ölçek',
              defaultAmount: 1,
              macros: { kcal: 100, protein: 20, carb: 2, fat: 1 },
            },
          ],
        },
      ],
    });
    const okRes = parseBackupJson(validJson);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.summary).toEqual({
        version: 1,
        exportedAt: '2027-01-01T10:00:00.000Z',
        entryCount: 1,
        favoriteCount: 0,
        brandCount: 1,
        productCount: 1,
      });
    }
  });

  it('restores exact pre-import state via single-use undo for both replace and merge modes', async () => {
    await service.saveGoals({ kcal: 2200, protein: 170, carb: 220, fat: 65 });
    await service.addEntry(makeSampleMeal('orig_1', '2027-01-01', 'Orijinal Öğün'));

    const incomingBackup: NutritionBackupV1 = {
      version: 1,
      exportedAt: '2027-01-01T11:00:00.000Z',
      goals: { kcal: 2800, protein: 180, carb: 340, fat: 80 },
      entries: [makeSampleMeal('imp_1', '2027-01-01', 'Yedekten Öğün')],
      favorites: [],
      brands: [],
    };

    // Replace + undo
    await service.importAllDataWithUndo(incomingBackup, 'replace');
    expect((await service.getEntries()).map((e) => e.id)).toEqual(['imp_1']);
    expect((await service.getGoals()).kcal).toBe(2800);
    expect(await service.getBackupUndoSnapshot()).not.toBeNull();

    const replaceUndo = await service.undoLastBackupImport();
    expect(replaceUndo.restored).toBe(true);
    expect((await service.getEntries()).map((e) => e.id)).toEqual(['orig_1']);
    expect((await service.getGoals()).kcal).toBe(2200);
    expect(await service.getBackupUndoSnapshot()).toBeNull();

    // Second undo is a no-op
    const secondUndo = await service.undoLastBackupImport();
    expect(secondUndo.restored).toBe(false);

    // Merge + undo
    await service.importAllDataWithUndo(incomingBackup, 'merge');
    expect((await service.getEntries()).map((e) => e.id).sort()).toEqual([
      'imp_1',
      'orig_1',
    ]);
    await service.undoLastBackupImport();
    expect((await service.getEntries()).map((e) => e.id)).toEqual(['orig_1']);
    expect((await service.getGoals()).kcal).toBe(2200);
  });
});

describe('service worker v6 and update notification helpers', () => {
  function createMockWorker(initialState = 'installing'): SwWorkerLike & {
    emit: (event: string) => void;
    posted: unknown[];
  } {
    const listeners = new Map<string, Set<() => void>>();
    const posted: unknown[] = [];
    const worker = {
      state: initialState,
      posted,
      postMessage(msg: unknown) {
        posted.push(msg);
      },
      addEventListener(type: string, listener: () => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener(type: string, listener: () => void) {
        listeners.get(type)?.delete(listener);
      },
      emit(type: string) {
        listeners.get(type)?.forEach((fn) => fn());
      },
    };
    return worker;
  }

  function createMockRegistration(): SwRegistrationLike & {
    emit: (event: string) => void;
  } {
    const listeners = new Map<string, Set<() => void>>();
    return {
      waiting: null,
      installing: null,
      addEventListener(type: string, listener: () => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener(type: string, listener: () => void) {
        listeners.get(type)?.delete(listener);
      },
      emit(type: string) {
        listeners.get(type)?.forEach((fn) => fn());
      },
    };
  }

  it('uses makroai-static-v6 and explicit SKIP_WAITING handler in public/sw.js', () => {
    const swSource = readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');
    expect(swSource).toContain("const CACHE_NAME = 'makroai-static-v6';");
    expect(swSource).toContain("event.data.type === 'SKIP_WAITING'");
    expect(swSource).toContain('self.skipWaiting()');
  });

  it('detects waiting worker, updatefound transition, ignores first install, and posts SKIP_WAITING', () => {
    const onUpdate = vi.fn();

    // Case 1: already waiting with active controller
    const waitingWorker = createMockWorker('installed');
    const regWaiting = createMockRegistration();
    regWaiting.waiting = waitingWorker;
    const detach1 = attachServiceWorkerUpdateListener(
      regWaiting,
      { controller: {} },
      onUpdate
    );
    expect(onUpdate).toHaveBeenCalledWith(waitingWorker);
    detach1();

    // Case 2: updatefound -> installed with active controller
    onUpdate.mockReset();
    const regUpdate = createMockRegistration();
    const newWorker = createMockWorker('installing');
    const detach2 = attachServiceWorkerUpdateListener(
      regUpdate,
      { controller: {} },
      onUpdate
    );
    regUpdate.installing = newWorker;
    regUpdate.emit('updatefound');
    newWorker.state = 'installed';
    newWorker.emit('statechange');
    expect(onUpdate).toHaveBeenCalledWith(newWorker);
    detach2();

    // Case 3: first install (no controller) must not notify
    onUpdate.mockReset();
    const regFirst = createMockRegistration();
    const firstWorker = createMockWorker('installing');
    const detach3 = attachServiceWorkerUpdateListener(
      regFirst,
      { controller: null },
      onUpdate
    );
    regFirst.installing = firstWorker;
    regFirst.emit('updatefound');
    firstWorker.state = 'installed';
    firstWorker.emit('statechange');
    expect(onUpdate).not.toHaveBeenCalled();
    detach3();

    // Case 4: applyServiceWorkerUpdate posts SKIP_WAITING
    expect(applyServiceWorkerUpdate(null)).toBe(false);
    expect(applyServiceWorkerUpdate(waitingWorker)).toBe(true);
    expect(waitingWorker.posted).toEqual([{ type: 'SKIP_WAITING' }]);
  });
});
