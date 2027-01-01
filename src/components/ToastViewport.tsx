'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  text: string;
  variant?: 'success' | 'error' | 'info';
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastViewportProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastViewport({ toasts, onDismiss }: ToastViewportProps) {
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-3 z-50 mx-auto flex w-full max-w-lg flex-col items-center gap-2 px-4"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const variant = toast.variant ?? 'success';
          const Icon =
            variant === 'error'
              ? AlertCircle
              : variant === 'info'
                ? Info
                : CheckCircle2;
          const toneClass =
            variant === 'error'
              ? 'border-rose-500/30 bg-[#1a1114]/95 text-rose-100'
              : variant === 'info'
                ? 'border-white/15 bg-[#18181b]/95 text-zinc-100'
                : 'border-emerald-500/30 bg-[#101815]/95 text-emerald-50';
          const iconClass =
            variant === 'error'
              ? 'text-rose-400'
              : variant === 'info'
                ? 'text-zinc-300'
                : 'text-emerald-400';

          return (
            <motion.div
              key={toast.id}
              role={variant === 'error' ? 'alert' : 'status'}
              initial={{ opacity: 0, y: -12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.96 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className={`pointer-events-auto flex w-full items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 backdrop-blur-md ${toneClass}`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${iconClass}`} aria-hidden="true" />
              <span className="min-w-0 flex-1 text-sm font-medium leading-snug">
                {toast.text}
              </span>
              {toast.actionLabel && toast.onAction ? (
                <button
                  type="button"
                  onClick={() => {
                    toast.onAction?.();
                    onDismiss(toast.id);
                  }}
                  className="shrink-0 rounded-lg bg-white/10 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-white/15"
                >
                  {toast.actionLabel}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label="Bildirimi kapat"
                className="shrink-0 rounded-lg p-1 text-zinc-400 transition-colors hover:bg-white/10 hover:text-zinc-100"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
