'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import {
  CheckCircle2,
  Loader2,
  Mic,
  PenLine,
  Sparkles,
  Square,
  X,
} from 'lucide-react';

interface InputBarProps {
  text: string;
  onTextChange: Dispatch<SetStateAction<string>>;
  onParse: () => Promise<void>;
  onOpenManual: () => void;
  onNotifyError: (message: string) => void;
  onNotifyInfo: (message: string) => void;
  isParsing: boolean;
  /** Incrementing signal from /?mode=record shortcut */
  autoRecordSignal?: number;
}

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
];

const MIN_RECORDING_DURATION_MS = 800;
const RECORDER_TIMESLICE_MS = 250;

function detectSupportedMimeType(): string {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    return '';
  }
  if (typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  for (const candidate of PREFERRED_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return '';
}

function formatDuration(seconds: number): string {
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function mimeToFilename(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('m4a')) return 'recording.m4a';
  if (lower.includes('mp4') || lower.includes('aac')) return 'recording.mp4';
  if (lower.includes('ogg') || lower.includes('opus')) return 'recording.ogg';
  if (lower.includes('wav')) return 'recording.wav';
  return 'recording.webm';
}

async function acquireAudioStream(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.name === 'OverconstrainedError' || err.name === 'TypeError')
    ) {
      return navigator.mediaDevices.getUserMedia({ audio: true });
    }
    throw err;
  }
}

export function InputBar({
  text,
  onTextChange,
  onParse,
  onOpenManual,
  onNotifyError,
  onNotifyInfo,
  isParsing,
  autoRecordSignal = 0,
}: InputBarProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [showRecordBanner, setShowRecordBanner] = useState(false);
  const [transcribeReadyNotice, setTranscribeReadyNotice] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const chunkMimeRef = useRef<string>('');
  const recordingStartedAtRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);
  const handledSignalRef = useRef(0);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const releaseTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  // Auto-grow textarea between 1 and ~5 lines
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(Math.max(el.scrollHeight, 44), 132);
    el.style.height = `${nextHeight}px`;
  }, [text]);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      stopTimer();
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore unmount stop errors
        }
      }
      releaseTracks();
    };
  }, [stopTimer, releaseTracks]);

  const transcribeBlob = useCallback(
    async (blob: Blob, mimeType: string, durationMs: number) => {
      if (durationMs < MIN_RECORDING_DURATION_MS || blob.size === 0) {
        onNotifyError('Kayıt çok kısa, biraz daha net konuş');
        return;
      }

      setIsTranscribing(true);
      try {
        const formData = new FormData();
        formData.append('file', blob, mimeToFilename(mimeType));
        formData.append('durationMs', String(Math.round(durationMs)));

        const response = await fetch('/api/transcribe', {
          method: 'POST',
          body: formData,
        });

        let payload: { text?: string; error?: string } = {};
        try {
          payload = (await response.json()) as { text?: string; error?: string };
        } catch {
          payload = {};
        }

        if (!response.ok) {
          onNotifyError(
            payload.error || 'Ses metne dönüştürülemedi. Lütfen tekrar deneyin.'
          );
          return;
        }

        const transcript = payload.text?.trim() ?? '';
        if (!transcript) {
          onNotifyError('Konuşma algılanamadı. Lütfen tekrar deneyin.');
          return;
        }

        // Two-step voice input: append non-destructively and DO NOT auto-parse.
        onTextChange((prev) => {
          const trimmedPrev = prev.trimEnd();
          return trimmedPrev ? `${trimmedPrev} ${transcript}` : transcript;
        });
        setTranscribeReadyNotice(true);
        onNotifyInfo('Ses metne aktarıldı — kontrol edip "Hesapla (AI)" ile analiz edin.');
        window.setTimeout(() => textareaRef.current?.focus(), 60);
      } catch {
        onNotifyError('Bağlantı hatası nedeniyle ses çözümlenemedi.');
      } finally {
        setIsTranscribing(false);
      }
    },
    [onNotifyError, onNotifyInfo, onTextChange]
  );

  const startRecording = useCallback(
    async (fromShortcut = false) => {
      if (isRecording || isTranscribing) return;

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function' ||
        typeof MediaRecorder === 'undefined'
      ) {
        setShowRecordBanner(false);
        onNotifyError(
          'Tarayıcınız ses kaydını desteklemiyor. Yazılı girişi kullanabilirsiniz.'
        );
        return;
      }

      setShowRecordBanner(false);
      setTranscribeReadyNotice(false);
      cancelledRef.current = false;

      try {
        const stream = await acquireAudioStream();
        streamRef.current = stream;

        const preferredMime = detectSupportedMimeType();
        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);

        chunksRef.current = [];
        chunkMimeRef.current = '';
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            if (!chunkMimeRef.current && event.data.type) {
              chunkMimeRef.current = event.data.type;
            }
            chunksRef.current.push(event.data);
          }
        };

        recorder.onstop = () => {
          stopTimer();
          releaseTracks();
          setIsRecording(false);
          setElapsedSec(0);
          const durationMs = Math.max(0, Date.now() - recordingStartedAtRef.current);
          const chunks = chunksRef.current;
          const finalMime =
            chunkMimeRef.current || recorder.mimeType || preferredMime || 'audio/webm';
          chunksRef.current = [];
          chunkMimeRef.current = '';
          mediaRecorderRef.current = null;

          if (cancelledRef.current) return;
          const audioBlob = new Blob(chunks, { type: finalMime });
          void transcribeBlob(audioBlob, finalMime, durationMs);
        };

        recorder.onerror = () => {
          stopTimer();
          releaseTracks();
          setIsRecording(false);
          setElapsedSec(0);
          chunksRef.current = [];
          chunkMimeRef.current = '';
          onNotifyError('Kayıt sırasında bir mikrofon hatası oluştu.');
        };

        recordingStartedAtRef.current = Date.now();
        recorder.start(RECORDER_TIMESLICE_MS);
        setIsRecording(true);
        setElapsedSec(0);
        timerRef.current = window.setInterval(() => {
          setElapsedSec((prev) => prev + 1);
        }, 1000);
        if (typeof navigator.vibrate === 'function') {
          navigator.vibrate(15);
        }
      } catch (err) {
        releaseTracks();
        if (fromShortcut) {
          setShowRecordBanner(true);
          return;
        }
        const isDenied =
          err instanceof DOMException &&
          (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
        onNotifyError(
          isDenied
            ? 'Mikrofon izni reddedildi. Tarayıcı ayarlarından izin verip tekrar deneyin.'
            : 'Mikrofon başlatılamadı. Cihazınızda başka bir uygulama kullanıyor olabilir.'
        );
      }
    },
    [isRecording, isTranscribing, onNotifyError, releaseTracks, stopTimer, transcribeBlob]
  );

  const stopRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        if (typeof recorder.requestData === 'function') {
          recorder.requestData();
        }
      } catch {
        // Some browsers throw if no buffered data is available yet
      }
      try {
        recorder.stop();
      } catch {
        stopTimer();
        releaseTracks();
        setIsRecording(false);
      }
    }
  }, [releaseTracks, stopTimer]);

  // Handle /?mode=record PWA shortcut
  useEffect(() => {
    if (autoRecordSignal <= handledSignalRef.current) return;
    handledSignalRef.current = autoRecordSignal;
    setShowRecordBanner(true);
    void startRecording(true);
  }, [autoRecordSignal, startRecording]);

  const hasText = text.trim().length > 0;
  const isBusy = isParsing || isTranscribing;

  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.08] bg-[#09090b]/92 backdrop-blur-xl">
      <div className="mx-auto w-full max-w-lg px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {showRecordBanner && !isRecording && !isTranscribing ? (
          <div className="mb-2.5 flex h-11 w-full items-center gap-1 rounded-2xl border border-emerald-500/35 bg-emerald-500/12 pl-3.5 pr-1.5">
            <button
              type="button"
              onClick={() => void startRecording(false)}
              className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-semibold text-emerald-200 transition-colors hover:text-emerald-100"
            >
              <Mic className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span className="truncate">Sesli kayıt hazır — başlatmak için dokun</span>
            </button>
            <button
              type="button"
              onClick={() => setShowRecordBanner(false)}
              aria-label="Sesli kayıt uyarısını kapat"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-emerald-300 transition-colors hover:bg-emerald-500/20"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {isRecording ? (
          <div className="mb-2 flex items-center justify-between rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-200">
            <span className="inline-flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-rose-400" aria-hidden="true" />
              Dinleniyor... Bitince durdur düğmesine dokunun
            </span>
            <span className="tabular-nums">{formatDuration(elapsedSec)}</span>
          </div>
        ) : isTranscribing ? (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-200">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" aria-hidden="true" />
            Ses metne dönüştürülüyor...
          </div>
        ) : transcribeReadyNotice && hasText ? (
          <div
            role="status"
            className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 pl-3 pr-1.5 py-1 text-xs font-medium text-emerald-200"
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
              <span className="truncate">
                Ses metne aktarıldı — kontrol edip &apos;Hesapla (AI)&apos; ile analiz edin
              </span>
            </span>
            <button
              type="button"
              onClick={() => setTranscribeReadyNotice(false)}
              aria-label="Bilgi mesajını kapat"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-emerald-300 transition-colors hover:bg-emerald-500/20"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : null}

        <div className="flex items-end gap-2">
          <div className="relative flex min-w-0 flex-1 items-end rounded-2xl border border-white/[0.1] bg-[#141418] focus-within:border-emerald-500/50">
            <textarea
              ref={textareaRef}
              rows={1}
              value={text}
              onChange={(e) => onTextChange(e.target.value)}
              disabled={isParsing}
              placeholder="Örn: 200g tavuk göğsü, 150g basmati pilav, 1 ölçek whey"
              aria-label="Öğün açıklaması"
              className="max-h-[132px] min-h-[44px] w-full resize-none bg-transparent py-2.5 pl-3.5 pr-9 text-sm leading-snug text-zinc-100 placeholder:text-zinc-500 focus:outline-none disabled:opacity-60"
            />
            {hasText && !isParsing ? (
              <button
                type="button"
                onClick={() => {
                  setTranscribeReadyNotice(false);
                  onTextChange('');
                }}
                aria-label="Metni temizle"
                className="mb-1.5 mr-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-zinc-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          {/* Large Thumb-Zone Microphone Button */}
          <div className="relative shrink-0">
            {isRecording ? (
              <span
                aria-hidden="true"
                className="animate-record-pulse pointer-events-none absolute inset-0 rounded-2xl bg-rose-500/50"
              />
            ) : null}
            <button
              type="button"
              onClick={() => {
                if (isRecording) {
                  stopRecording();
                } else {
                  void startRecording(false);
                }
              }}
              disabled={isTranscribing || isParsing}
              aria-label={isRecording ? 'Ses kaydını durdur' : 'Sesle öğün kaydet'}
              className={`relative flex h-12 w-12 items-center justify-center rounded-2xl transition-colors active:scale-95 disabled:opacity-50 ${
                isRecording
                  ? 'bg-rose-500 text-white hover:bg-rose-400'
                  : 'border border-white/[0.1] bg-[#18181d] text-zinc-100 hover:border-emerald-500/40 hover:text-emerald-300'
              }`}
            >
              {isTranscribing ? (
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              ) : isRecording ? (
                <Square className="h-4 w-4 fill-current" aria-hidden="true" />
              ) : (
                <Mic className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Action row */}
        <div className="mt-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onOpenManual}
            disabled={isBusy}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 disabled:opacity-50"
          >
            <PenLine className="h-3.5 w-3.5" aria-hidden="true" />
            Manuel Ekle
          </button>

          {hasText ? (
            <button
              type="button"
              onClick={() => {
                setTranscribeReadyNotice(false);
                void onParse();
              }}
              disabled={isBusy}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-emerald-500 px-4 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 active:scale-[0.98] disabled:opacity-60"
            >
              {isParsing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Hesaplanıyor...
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  Hesapla (AI)
                </>
              )}
            </button>
          ) : (
            <span className="text-[11px] text-zinc-500">
              Sesli kayıt metne dönüşür, onayınızla hesaplanır
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
