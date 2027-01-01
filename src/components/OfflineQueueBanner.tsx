'use client';

import { AlertCircle, CloudOff, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import type { OfflineMealQueueItem } from '@/types/phase2';
import { formatTurkishDateLabel } from '@/utils/date';

export interface OfflineQueueBannerProps {
  items: OfflineMealQueueItem[];
  todayDate: string;
  isOnline: boolean;
  isSyncing: boolean;
  onRetryItem: (id: string) => void;
  onRetryAll: () => void;
  onRemoveItem: (id: string) => void;
}

export function OfflineQueueBanner({
  items,
  todayDate,
  isOnline,
  isSyncing,
  onRetryItem,
  onRetryAll,
  onRemoveItem,
}: OfflineQueueBannerProps) {
  if (items.length === 0) return null;

  return (
    <section
      aria-label="Bekleyen öğün kuyruğu"
      className="mx-4 mt-3 min-w-0 overflow-x-clip rounded-2xl border border-amber-500/30 bg-amber-500/[0.07] p-3.5"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
            {isSyncing ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <CloudOff className="h-4 w-4" aria-hidden="true" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-xs font-semibold text-amber-100 tabular-nums">
              {items.length} bekleyen öğün isteği
            </h2>
            <p className="text-[10px] leading-snug text-zinc-300">
              {isSyncing
                ? 'Arka planda yeniden deneniyor...'
                : !isOnline
                  ? 'Çevrimdışı · Bağlantı gelince otomatik işlenecek'
                  : 'Bağlantı hazır · Otomatik veya manuel tekrar denenebilir'}
            </p>
          </div>
        </div>

        {items.length > 1 ? (
          <button
            type="button"
            disabled={isSyncing}
            onClick={onRetryAll}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-amber-400/30 bg-amber-500/15 px-2.5 text-[11px] font-semibold text-amber-100 transition-colors hover:bg-amber-500/25 disabled:opacity-60"
          >
            <RefreshCw className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Tümünü Dene</span>
          </button>
        ) : null}
      </div>

      <ul className="mt-2.5 space-y-2">
        {items.map((item) => (
          <li
            key={item.id}
            className="min-w-0 rounded-xl border border-white/[0.08] bg-[#121216]/85 p-2.5"
          >
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="break-words text-xs font-medium text-zinc-100">
                  {item.text}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-zinc-400 tabular-nums">
                  <span>{formatTurkishDateLabel(item.date, todayDate)}</span>
                  {item.retryCount > 0 ? <span>· {item.retryCount} deneme</span> : null}
                  {!item.retriable ? (
                    <span className="inline-flex items-center gap-0.5 text-rose-300">
                      <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                      Kontrol gerekli
                    </span>
                  ) : null}
                </div>
                {item.lastError ? (
                  <p className="mt-1 text-[10px] leading-snug text-amber-200/80">
                    {item.lastError}
                  </p>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => onRetryItem(item.id)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 text-[11px] font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 disabled:opacity-60"
                >
                  <RefreshCw className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Tekrar Dene</span>
                </button>
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => onRemoveItem(item.id)}
                  aria-label="Bekleyen isteği sil"
                  title="Sil"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-60"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
