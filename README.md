# MakroAI (Faz 1 — PWA)

AI destekli, mobil öncelikli, karanlık temalı (OLED `#09090b`) kişisel beslenme, makro ve supplement takip uygulaması.

## Özellikler
- **İki adımlı sesli giriş:** `MediaRecorder` ile ses kaydı → `/api/transcribe` (Groq Whisper `whisper-large-v3-turbo`, `language: 'tr'`) ile metin kutusuna aktarma → kullanıcı kontrolü sonrası **Hesapla (AI)**.
- **Detaylı yazılı giriş & AI ayrıştırma:** `/api/parse-meal` (`@google/genai` Interactions API, varsayılan `gemini-helium`, `thinking_level: minimal`) ile katı JSON makro hesabı ve kullanıcı marka/ürün eşleştirme.
- **Supplement hiyerarşisi:** Sabitlenmiş Marka → Ürün seçici, `+1` tek tık veya `0.5` adımlı ekleme (Proteinocean başlangıç verisiyle).
- **Favoriler:** Kullanım sıklığına göre sıralı tek dokunuşla ekleme ve `/favoriler` yönetim ekranı.
- **PWA kısayolu:** `/?mode=record` (`Sesle Öğün Ekle`) kısayolu ve statik varlıkları önbellekleyen Service Worker (`/api/` önbelleklenmez).
- **Dışa/İçe aktarım:** Türkçe karakter uyumlu UTF-8 BOM CSV ve Zod doğrulamalı JSON yedekleme (`/ayarlar`).
- **Depolama soyutlaması:** `src/services/storageService.ts` üzerinden tüm işlemler `async/Promise` tabanlıdır (Faz 2 / bulut veritabanı geçişine hazır).

## Yerel Kurulum
```bash
npm install
cp .env.example .env.local
# .env.local içine GROQ_API_KEY ve GEMINI_API_KEY anahtarlarını girin
npm run dev
```

## Doğrulama Komutları
```bash
npx vitest run
npx tsc --noEmit
npm run lint
npm run build
```

## Vercel Ortam Değişkenleri
Vercel proje ayarlarında **Settings → Environment Variables** altına ekleyin:

| Değişken | Zorunlu | Açıklama |
| --- | --- | --- |
| `GROQ_API_KEY` | Evet (sesli giriş) | Groq Whisper API anahtarı |
| `GEMINI_API_KEY` | Evet (AI analiz) | Google Gemini API anahtarı |
| `GEMINI_MODEL` | Opsiyonel | Varsayılan `gemini-helium` (örn: `gemini-3.5-flash-lite` veya `gemini-2.5-flash-lite`) |
| `GEMINI_THINKING_LEVEL` | Opsiyonel | Varsayılan destekleyen modellerde `minimal`, diğerlerinde otomatik `low` |
