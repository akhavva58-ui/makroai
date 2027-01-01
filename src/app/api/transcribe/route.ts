import { NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/utils/rateLimit';

export const runtime = 'nodejs';

const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB Groq limit
const GROQ_TRANSCRIBE_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const GROQ_PROMPT =
  'whey protein, kreatin, creatine, pirinç unu, tavuk göğsü, hindi füme, basmati, baldo pirinç, yulaf ezmesi, yulaf, zeytinyağı, fıstık ezmesi, lor peyniri, lor, gram, gr, ölçek, yemek kaşığı, tatlı kaşığı, kalori, makro, kcal, pre workout, pancar, muz, yumurta, proteinocean, bigjoy, hiq, hardline';

const PROMPT_TERMS_SET = new Set(
  GROQ_PROMPT.split(',')
    .map((term) => term.trim().toLocaleLowerCase('tr-TR'))
    .filter(Boolean)
);

const SILENCE_HALLUCINATION_PATTERNS: readonly RegExp[] = [
  /^altyaz[ıi](?:\s|:|$).*$/i,
  /^izledi[ğg]iniz\s+i[çc]in\s+te[şs]ekk[üu]r(ler| ederim)?[.!]*$/i,
  /^abone\s+olmay[ıi]\s+unutmay[ıi]n[.!]*$/i,
  /^thank\s+you\s+for\s+watching[.!]*$/i,
  /^thanks\s+for\s+watching[.!]*$/i,
];

interface NormalizedAudioFormat {
  ext: 'webm' | 'mp4' | 'm4a' | 'ogg' | 'wav' | 'mp3' | 'flac';
  mime: string;
  filename: string;
  detectedBy: 'magic' | 'mime' | 'extension' | 'default';
}

interface GroqSegment {
  no_speech_prob?: unknown;
  avg_logprob?: unknown;
  compression_ratio?: unknown;
}

type SuspiciousReason =
  | 'empty_transcript'
  | 'prompt_echo'
  | 'silence_hallucination'
  | 'no_speech_detected'
  | 'repetition_hallucination';

function readAscii(bytes: Uint8Array, start: number, end: number): string {
  if (bytes.length < end) return '';
  let out = '';
  for (let i = start; i < end; i += 1) {
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  return out;
}

function detectFormatFromMagicBytes(bytes: Uint8Array): NormalizedAudioFormat | null {
  // WebM / EBML header: 1A 45 DF A3
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return { ext: 'webm', mime: 'audio/webm', filename: 'recording.webm', detectedBy: 'magic' };
  }

  // ISO BMFF / MP4 / M4A container: 'ftyp' at offset 4..7
  if (readAscii(bytes, 4, 8) === 'ftyp') {
    const brand = readAscii(bytes, 8, 12);
    if (brand === 'M4A ') {
      return { ext: 'm4a', mime: 'audio/mp4', filename: 'recording.m4a', detectedBy: 'magic' };
    }
    return { ext: 'mp4', mime: 'audio/mp4', filename: 'recording.mp4', detectedBy: 'magic' };
  }

  // Ogg container: 'OggS'
  if (readAscii(bytes, 0, 4) === 'OggS') {
    return { ext: 'ogg', mime: 'audio/ogg', filename: 'recording.ogg', detectedBy: 'magic' };
  }

  // WAV container: 'RIFF'....'WAVE'
  if (readAscii(bytes, 0, 4) === 'RIFF' && readAscii(bytes, 8, 12) === 'WAVE') {
    return { ext: 'wav', mime: 'audio/wav', filename: 'recording.wav', detectedBy: 'magic' };
  }

  // FLAC container: 'fLaC'
  if (readAscii(bytes, 0, 4) === 'fLaC') {
    return { ext: 'flac', mime: 'audio/flac', filename: 'recording.flac', detectedBy: 'magic' };
  }

  // MP3: 'ID3' tag or MPEG frame sync
  if (
    readAscii(bytes, 0, 3) === 'ID3' ||
    (bytes.length >= 2 && bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0)
  ) {
    return { ext: 'mp3', mime: 'audio/mpeg', filename: 'recording.mp3', detectedBy: 'magic' };
  }

  return null;
}

function detectFormatFromMime(rawMime: string): NormalizedAudioFormat | null {
  const base = rawMime.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!base) return null;
  if (base === 'audio/webm' || base === 'video/webm') {
    return { ext: 'webm', mime: 'audio/webm', filename: 'recording.webm', detectedBy: 'mime' };
  }
  if (base === 'audio/m4a' || base === 'audio/x-m4a') {
    return { ext: 'm4a', mime: 'audio/mp4', filename: 'recording.m4a', detectedBy: 'mime' };
  }
  if (base === 'audio/mp4' || base === 'video/mp4' || base === 'audio/aac') {
    return { ext: 'mp4', mime: 'audio/mp4', filename: 'recording.mp4', detectedBy: 'mime' };
  }
  if (base === 'audio/ogg' || base === 'application/ogg' || base === 'audio/opus') {
    return { ext: 'ogg', mime: 'audio/ogg', filename: 'recording.ogg', detectedBy: 'mime' };
  }
  if (base === 'audio/wav' || base === 'audio/x-wav' || base === 'audio/wave') {
    return { ext: 'wav', mime: 'audio/wav', filename: 'recording.wav', detectedBy: 'mime' };
  }
  if (base === 'audio/mpeg' || base === 'audio/mp3') {
    return { ext: 'mp3', mime: 'audio/mpeg', filename: 'recording.mp3', detectedBy: 'mime' };
  }
  if (base === 'audio/flac') {
    return { ext: 'flac', mime: 'audio/flac', filename: 'recording.flac', detectedBy: 'mime' };
  }
  return null;
}

function detectFormatFromFilename(rawFilename?: string): NormalizedAudioFormat | null {
  const lower = rawFilename?.trim().toLowerCase() ?? '';
  if (lower.endsWith('.webm')) {
    return { ext: 'webm', mime: 'audio/webm', filename: 'recording.webm', detectedBy: 'extension' };
  }
  if (lower.endsWith('.m4a')) {
    return { ext: 'm4a', mime: 'audio/mp4', filename: 'recording.m4a', detectedBy: 'extension' };
  }
  if (lower.endsWith('.mp4')) {
    return { ext: 'mp4', mime: 'audio/mp4', filename: 'recording.mp4', detectedBy: 'extension' };
  }
  if (lower.endsWith('.ogg') || lower.endsWith('.opus')) {
    return { ext: 'ogg', mime: 'audio/ogg', filename: 'recording.ogg', detectedBy: 'extension' };
  }
  if (lower.endsWith('.wav')) {
    return { ext: 'wav', mime: 'audio/wav', filename: 'recording.wav', detectedBy: 'extension' };
  }
  if (lower.endsWith('.mp3')) {
    return { ext: 'mp3', mime: 'audio/mpeg', filename: 'recording.mp3', detectedBy: 'extension' };
  }
  if (lower.endsWith('.flac')) {
    return { ext: 'flac', mime: 'audio/flac', filename: 'recording.flac', detectedBy: 'extension' };
  }
  return null;
}

function normalizeAudioFormat(
  bytes: Uint8Array,
  rawMime: string,
  rawFilename?: string
): NormalizedAudioFormat {
  return (
    detectFormatFromMagicBytes(bytes) ??
    detectFormatFromMime(rawMime) ??
    detectFormatFromFilename(rawFilename) ?? {
      ext: 'webm',
      mime: 'audio/webm',
      filename: 'recording.webm',
      detectedBy: 'default',
    }
  );
}

function isAllowedAudioMime(mimeType: string): boolean {
  if (!mimeType) return true; // Some mobile browsers omit MIME on Blob
  const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!base) return true;
  return (
    base.startsWith('audio/') ||
    base === 'video/webm' ||
    base === 'video/mp4' ||
    base === 'application/ogg' ||
    base === 'application/octet-stream'
  );
}

function parseOptionalDurationMs(raw: FormDataEntryValue | null): number | null {
  if (typeof raw !== 'string') return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed);
}

function detectSuspiciousTranscript(
  text: string,
  segments: unknown
): SuspiciousReason | null {
  const trimmed = text.trim();
  const stripped = trimmed.replace(/[\s.,!?;:…'"()[\]{}\-–—]+/g, '');
  if (!trimmed || stripped.length === 0) {
    return 'empty_transcript';
  }

  const normalized = trimmed.toLocaleLowerCase('tr-TR');
  if (normalized.startsWith('whey protein, kreatin')) {
    return 'prompt_echo';
  }

  const commaParts = normalized
    .split(',')
    .map((part) => part.replace(/[.!?]+$/g, '').trim())
    .filter(Boolean);
  let verbatimPromptMatches = 0;
  for (const part of commaParts) {
    if (PROMPT_TERMS_SET.has(part)) {
      verbatimPromptMatches += 1;
    }
  }
  if (verbatimPromptMatches >= 3) {
    return 'prompt_echo';
  }

  if (SILENCE_HALLUCINATION_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return 'silence_hallucination';
  }

  if (Array.isArray(segments) && segments.length > 0) {
    const typed = segments as GroqSegment[];
    const hasHighRepetition = typed.some(
      (seg) =>
        typeof seg?.compression_ratio === 'number' &&
        Number.isFinite(seg.compression_ratio) &&
        seg.compression_ratio >= 2.8
    );
    if (hasHighRepetition) {
      return 'repetition_hallucination';
    }

    const allNoSpeech = typed.every(
      (seg) =>
        typeof seg?.no_speech_prob === 'number' &&
        typeof seg?.avg_logprob === 'number' &&
        seg.no_speech_prob >= 0.85 &&
        seg.avg_logprob <= -1.0
    );
    if (allNoSpeech) {
      return 'no_speech_detected';
    }
  }

  return null;
}

async function callGroqWithRetry(apiKey: string, body: FormData): Promise<Response> {
  const attempts = 2;
  let lastError: unknown;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(GROQ_TRANSCRIBE_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        body,
        signal: AbortSignal.timeout(30_000),
      });

      if ((response.status === 429 || response.status >= 500) && attempt < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
        continue;
      }

      return response;
    } catch (err) {
      lastError = err;
      if (attempt < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Transcription request failed');
}

export async function POST(request: Request): Promise<NextResponse> {
  const ip = getClientIp(request);
  const rate = checkRateLimit(`transcribe:${ip}`, 30, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: `Çok fazla ses kaydı isteği gönderildi. Lütfen ${rate.retryAfterSec} saniye bekleyip tekrar deneyin.`,
      },
      { status: 429 }
    );
  }

  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          'Sesli giriş servisi yapılandırılmamış (GROQ_API_KEY eksik). Sunucu ortam değişkenlerini kontrol edin veya yazılı girişi kullanın.',
      },
      { status: 503 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: 'Ses verisi okunamadı. Lütfen kaydı tekrar deneyin.' },
      { status: 400 }
    );
  }

  const uploaded = formData.get('file') ?? formData.get('audio');
  if (!uploaded || typeof uploaded === 'string' || typeof uploaded.arrayBuffer !== 'function') {
    return NextResponse.json(
      { error: 'Ses dosyası bulunamadı. Lütfen tekrar konuşup kaydedin.' },
      { status: 400 }
    );
  }

  if (uploaded.size === 0) {
    return NextResponse.json(
      { error: 'Ses kaydı boş. Lütfen tekrar konuşup deneyin.' },
      { status: 400 }
    );
  }

  if (uploaded.size > MAX_AUDIO_BYTES) {
    return NextResponse.json(
      { error: 'Ses kaydı boyutu çok büyük (maksimum 25 MB). Daha kısa bir kayıt deneyin.' },
      { status: 413 }
    );
  }

  const rawMime = uploaded.type || '';
  const rawFilename = 'name' in uploaded && typeof uploaded.name === 'string' ? uploaded.name : undefined;
  const clientDurationMs = parseOptionalDurationMs(formData.get('durationMs'));

  if (!isAllowedAudioMime(rawMime)) {
    return NextResponse.json(
      { error: 'Desteklenmeyen ses dosyası biçimi. Lütfen mikrofon kaydını tekrar deneyin.' },
      { status: 400 }
    );
  }

  try {
    const buffer = await uploaded.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const normalizedFormat = normalizeAudioFormat(bytes, rawMime, rawFilename);

    const groqForm = new FormData();
    groqForm.append(
      'file',
      new Blob([buffer], { type: normalizedFormat.mime }),
      normalizedFormat.filename
    );
    groqForm.append('model', 'whisper-large-v3-turbo');
    groqForm.append('language', 'tr');
    groqForm.append('response_format', 'verbose_json');
    groqForm.append('temperature', '0');
    groqForm.append('prompt', GROQ_PROMPT);

    const groqRes = await callGroqWithRetry(apiKey, groqForm);

    if (!groqRes.ok) {
      if (groqRes.status === 401 || groqRes.status === 403) {
        return NextResponse.json(
          { error: 'Ses çözümleme anahtarı geçersiz veya yetkisiz. Ayarları kontrol edin.' },
          { status: 502 }
        );
      }
      if (groqRes.status === 429) {
        return NextResponse.json(
          { error: 'Ses çözümleme servisi şu an yoğun. Birkaç saniye sonra tekrar deneyin.' },
          { status: 429 }
        );
      }
      return NextResponse.json(
        { error: 'Ses metne dönüştürülemedi. Lütfen tekrar deneyin veya yazılı giriş yapın.' },
        { status: 502 }
      );
    }

    let payload: unknown;
    try {
      payload = await groqRes.json();
    } catch {
      return NextResponse.json(
        { error: 'Ses servisinden geçersiz yanıt alındı. Lütfen tekrar deneyin.' },
        { status: 502 }
      );
    }

    const record = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
    const text = typeof record.text === 'string' ? record.text.trim() : '';
    const whisperDurationSec =
      typeof record.duration === 'number' && Number.isFinite(record.duration)
        ? Math.round(record.duration * 100) / 100
        : null;

    const suspiciousReason = detectSuspiciousTranscript(text, record.segments);
    if (suspiciousReason) {
      const debug = {
        detectedFormat: normalizedFormat.ext,
        detectedMime: normalizedFormat.mime,
        detectedBy: normalizedFormat.detectedBy,
        sizeBytes: uploaded.size,
        clientDurationMs,
        whisperDurationSec,
        reason: suspiciousReason,
      };
      console.warn('[api/transcribe] suspicious_or_empty', debug);
      return NextResponse.json(
        {
          error:
            'Konuşma net algılanamadı. Mikrofona yakın ve biraz daha net konuşup tekrar deneyin.',
          debug,
        },
        { status: 422 }
      );
    }

    return NextResponse.json({ text }, { status: 200 });
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return NextResponse.json(
      {
        error: isTimeout
          ? 'Ses çözümleme isteği zaman aşımına uğradı. İnternet bağlantınızı kontrol edip tekrar deneyin.'
          : 'Ses servisine bağlanırken bir hata oluştu. Lütfen tekrar deneyin.',
      },
      { status: isTimeout ? 504 : 502 }
    );
  }
}
