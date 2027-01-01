'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { RefreshCw, X } from 'lucide-react';
import {
  applyServiceWorkerUpdate,
  attachServiceWorkerUpdateListener,
  type SwWorkerLike,
} from '@/utils/swUpdate';

const UPDATE_CHECK_MIN_INTERVAL_MS = 60_000;

export function PwaRegister({ children }: { children: React.ReactNode }) {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const waitingWorkerRef = useRef<SwWorkerLike | null>(null);
  const refreshRequestedRef = useRef(false);
  const reloadedRef = useRef(false);
  const fallbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    let disposed = false;
    let detachListener: (() => void) | null = null;
    let activeRegistration: ServiceWorkerRegistration | null = null;
    let lastUpdateCheckMs = Date.now();

    const triggerUpdateCheck = (force = false) => {
      if (!activeRegistration) return;
      const now = Date.now();
      if (!force && now - lastUpdateCheckMs < UPDATE_CHECK_MIN_INTERVAL_MS) return;
      lastUpdateCheckMs = now;
      activeRegistration.update().catch(() => undefined);
    };

    const handleControllerChange = () => {
      if (refreshRequestedRef.current && !reloadedRef.current) {
        reloadedRef.current = true;
        if (fallbackTimerRef.current !== null) {
          window.clearTimeout(fallbackTimerRef.current);
          fallbackTimerRef.current = null;
        }
        window.location.reload();
      }
    };

    const handleOnline = () => {
      triggerUpdateCheck(true);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerUpdateCheck(false);
      }
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    const register = () => {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then((registration) => {
          if (disposed) return;
          activeRegistration = registration;
          detachListener = attachServiceWorkerUpdateListener(
            registration,
            navigator.serviceWorker,
            (waitingWorker) => {
              if (disposed) return;
              waitingWorkerRef.current = waitingWorker;
              setUpdateAvailable(true);
            }
          );
        })
        .catch(() => {
          // Silent in restricted/dev contexts
        });
    };

    if (document.readyState === 'complete') {
      register();
    } else {
      window.addEventListener('load', register, { once: true });
    }

    return () => {
      disposed = true;
      window.removeEventListener('load', register);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
      navigator.serviceWorker.removeEventListener(
        'controllerchange',
        handleControllerChange
      );
      if (detachListener) {
        detachListener();
      }
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    };
  }, []);

  const handleRefreshApp = useCallback(() => {
    setIsApplying(true);
    refreshRequestedRef.current = true;
    const sent = applyServiceWorkerUpdate(waitingWorkerRef.current);
    if (!sent) {
      if (!reloadedRef.current) {
        reloadedRef.current = true;
        window.location.reload();
      }
      return;
    }

    fallbackTimerRef.current = window.setTimeout(() => {
      if (!reloadedRef.current) {
        reloadedRef.current = true;
        window.location.reload();
      }
    }, 1200);
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      {updateAvailable ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-x-0 top-3 z-[60] mx-auto w-full max-w-lg min-w-0 px-4"
        >
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 overflow-x-clip rounded-2xl border border-emerald-500/40 bg-[#101815]/95 px-3.5 py-2.5 shadow-lg backdrop-blur-md">
            <span className="min-w-0 flex-1 text-xs font-medium text-emerald-50">
              Yeni sürüm hazır
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={isApplying}
                onClick={handleRefreshApp}
                className="inline-flex h-8 items-center gap-1 rounded-xl bg-emerald-500 px-3 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
              >
                <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{isApplying ? 'Yenileniyor...' : 'Yenile'}</span>
              </button>
              <button
                type="button"
                onClick={() => setUpdateAvailable(false)}
                aria-label="Güncelleme bildirimini kapat"
                className="flex h-8 w-8 items-center justify-center rounded-xl text-zinc-400 transition-colors hover:bg-white/10 hover:text-zinc-100"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {children}
    </MotionConfig>
  );
}
