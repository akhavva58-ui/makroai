import { NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/utils/rateLimit';

export const runtime = 'nodejs';

const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB Groq limit
const GROQ_TRANSCRIBE_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const GROQ_PROMPT =
  'whey protein, creatine, kreatin, pirinç unu, tavuk göğsü, hindi füme, basmati, baldo pirinç, yulaf ezmesi, zeytinyağı, fıstık ezmesi, lor peyniri, gram, gr, ölçek, yemek kaşığı, tatlı kaşığı, kalori, makro, kcal, pre workout, pancar, muz, yumurta, proteinocean, bigjoy, hiq, hardline';

function resolveAudioFilename(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac')) {
    return 'recording.m4a';
  }
  if (lower.includes('mpeg') || lower.includes('mp3')) {
    return 'recording.mp3';
  }
  if (lower.includes('wav')) {
    return 'recording.wav';
  }
  if (lower.includes('ogg')) {
    return 'recording.ogg';
  }
  if (lower.includes('flac')) {
    return 'recording.flac';
  }
  return 'recording.webm';
}

function isAllowedAudioMime(mimeType: string): boolean {
  if (!mimeType) return true; // Some mobile browsers omit MIME on Blob
  const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!base) return true;
  return (
    base.startsWith('audio/') ||
    base === 'video/webm' ||
    base === 'application/octet-stream'
  );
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

  const mimeType = uploaded.type || 'audio/webm';
  if (!isAllowedAudioMime(mimeType)) {
    return NextResponse.json(
      { error: 'Desteklenmeyen ses dosyası biçimi. Lütfen mikrofon kaydını tekrar deneyin.' },
      { status: 400 }
    );
  }

  try {
    const buffer = await uploaded.arrayBuffer();
    const safeMime = mimeType.split(';')[0]?.trim() || 'audio/webm';
    const filename = resolveAudioFilename(mimeType);
    const groqForm = new FormData();
    groqForm.append('file', new Blob([buffer], { type: safeMime }), filename);
    groqForm.append('model', 'whisper-large-v3-turbo');
    groqForm.append('language', 'tr');
    groqForm.append('response_format', 'json');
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

    const text =
      payload && typeof payload === 'object' && 'text' in payload && typeof payload.text === 'string'
        ? payload.text.trim()
        : '';

    if (!text) {
      return NextResponse.json(
        { error: 'Konuşma algılanamadı. Mikrofona biraz daha yakın konuşup tekrar deneyin.' },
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
