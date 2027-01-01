# MakroAI — Faz 1 Özet Logbook

- **Repo & Dal:** `akhavva58-ui/makroai` (`main`)
- **Canlı URL:** `makroai-zeta.vercel.app`
- **Son Doğrulanmış Commit:** `232b532` (önceki ara adım: `e103c6b`)
- **Stack:** Next.js 15 (App Router), TypeScript, Tailwind CSS, Vercel (`iad1`, Node.js 26.x, Fluid Compute)

## Tamamlananlar
- **Mimari & PWA:** `storageService.ts` (localStorage/Async), `/?mode=record` kısayolu, marka-ürün supplement hiyerarşisi, manuel düzenleme, CSV/JSON içe-dışa aktarım ve Chrome üzerinden PWA kurulumu.
- **İki Adımlı Ses Akışı (`e103c6b`):** `InputBar.tsx` (`MediaRecorder`, `250ms` timeslice, `< 800ms` kontrolü, üzerine yazmayan ekleme) + `/api/transcribe` (`whisper-large-v3-turbo`, magic-byte MIME/uzantı normalizasyonu, halüsinasyon/echo filtreleri ve `422` debug logları).
- **Makro Ayrıştırma & Katı Katalog Eşleştirme (`232b532`):** `/api/parse-meal` (`gemini-helium`, `minimal` thinking), `supplementMatch.ts` ile katı eşleştirme (ör. `Protein Fusion 80` veya `Kolajen` geldiğinde `Whey Protein` ikamesini engelleme + tek seferlik düzeltme çağrısı), `ConfirmationSheet.tsx` üzerinde varsayılan açık otomatik katalog anahtarı ve `addBrandProduct` ile duplicate korumalı kayıt.
- **Testler:** `vitest`, `tsc --noEmit`, `eslint` ve `next build` geçişte.

## Bilinen Sınırlar & Sıradaki İşler
- **API Anahtarları:** Sohbette paylaşılan `GROQ_API_KEY` ve `GEMINI_API_KEY` değerlerini panellerden yenileyip Vercel Environment Variables'da güncellemek ve redeploy almak gerekiyor.
- **Çiğ / Pişmiş & Marka Tutarlılığı:** Et/pirinç/yulaf için tek tip ağırlık kuralı ve `4*P + 4*K + 9*Y` tolerans doğrulaması netleştirilmeli.
- **Mikro Besinler (Faz 1.5):** Opsiyonel `micros` (`fiberG`, `sodiumMg`, `potassiumMg`) alanlarının varsayılan kapalı/katlanır görünümle eklenmesi.
- **Çalışma Alanı Notu:** Yereldeki untracked `akhavva58-ui/` klasörü commit dışı bırakıldı; ihtiyaç yoksa temizlenebilir.
