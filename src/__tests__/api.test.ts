import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockInteractionsCreate = vi.fn();

vi.mock('@google/genai', () => {
  return {
    GoogleGenAI: class MockGoogleGenAI {
      interactions = {
        create: mockInteractionsCreate,
      };
    },
  };
});

import { POST as transcribePost } from '@/app/api/transcribe/route';
import { POST as parseMealPost } from '@/app/api/parse-meal/route';

describe('API routes', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.GROQ_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_MODEL;
    delete process.env.GEMINI_THINKING_LEVEL;
    mockInteractionsCreate.mockReset();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('POST /api/transcribe', () => {
    it('returns 503 Turkish message when GROQ_API_KEY is missing', async () => {
      const form = new FormData();
      form.append('file', new Blob(['abc'], { type: 'audio/webm' }), 'test.webm');

      const res = await transcribePost(
        new Request('http://localhost/api/transcribe', {
          method: 'POST',
          headers: { 'x-forwarded-for': '10.0.0.1' },
          body: form,
        })
      );
      expect(res.status).toBe(503);
      const data = (await res.json()) as { error: string };
      expect(data.error).toContain('GROQ_API_KEY');
    });

    it('rejects 0-byte audio with 400', async () => {
      process.env.GROQ_API_KEY = 'test-groq-key';
      const form = new FormData();
      form.append('file', new Blob([], { type: 'audio/webm' }), 'empty.webm');

      const res = await transcribePost(
        new Request('http://localhost/api/transcribe', {
          method: 'POST',
          headers: { 'x-forwarded-for': '10.0.0.2' },
          body: form,
        })
      );
      expect(res.status).toBe(400);
      const data = (await res.json()) as { error: string };
      expect(data.error).toContain('boş');
    });

    it('forwards audio to Groq Whisper with exact Turkish params and returns trimmed text', async () => {
      process.env.GROQ_API_KEY = 'test-groq-key';
      let capturedForm: FormData | null = null;
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (_url, init) => {
        capturedForm = init?.body instanceof FormData ? init.body : null;
        return new Response(
          JSON.stringify({ text: '  200 gram tavuk göğsü  ', duration: 2.4, segments: [] }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      });

      // Valid MP4 ftyp header with M4A brand
      const m4aBytes = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]);
      const form = new FormData();
      form.append('file', new Blob([m4aBytes], { type: 'audio/mp4' }), 'rec.m4a');
      form.append('durationMs', '2400');

      const res = await transcribePost(
        new Request('http://localhost/api/transcribe', {
          method: 'POST',
          headers: { 'x-forwarded-for': '10.0.0.3' },
          body: form,
        })
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ text: '200 gram tavuk göğsü' });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(capturedForm).not.toBeNull();
      const groqForm = capturedForm as unknown as FormData;
      expect(groqForm.get('model')).toBe('whisper-large-v3-turbo');
      expect(groqForm.get('language')).toBe('tr');
      expect(groqForm.get('temperature')).toBe('0');
      expect(groqForm.get('response_format')).toBe('verbose_json');
      const prompt = String(groqForm.get('prompt') ?? '');
      expect(prompt).toContain('whey protein');
      expect(prompt).toContain('kreatin');
      expect(prompt).toContain('proteinocean');
      expect(prompt).toContain('hardline');
      const sentFile = groqForm.get('file') as File;
      expect(sentFile.name).toBe('recording.m4a');
      expect(sentFile.type).toBe('audio/mp4');
    });

    it('normalizes mislabeled MP4 bytes to audio/mp4 recording.mp4 and WebM EBML header to audio/webm recording.webm', async () => {
      process.env.GROQ_API_KEY = 'test-groq-key';
      const sentFiles: Array<{ name: string; type: string }> = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        const body = init?.body as FormData;
        const file = body.get('file') as File;
        sentFiles.push({ name: file.name, type: file.type });
        return new Response(JSON.stringify({ text: '1 ölçek whey protein', duration: 1.8 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });

      // MP4 ftyp header (isom brand) mislabeled as audio/webm
      const mp4Bytes = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
      const mp4Form = new FormData();
      mp4Form.append('file', new Blob([mp4Bytes], { type: 'audio/webm' }), 'wrong.webm');

      const res1 = await transcribePost(
        new Request('http://localhost/api/transcribe', {
          method: 'POST',
          headers: { 'x-forwarded-for': '10.0.0.4' },
          body: mp4Form,
        })
      );
      expect(res1.status).toBe(200);

      // WebM EBML header sent without MIME
      const webmBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
      const webmForm = new FormData();
      webmForm.append('file', new Blob([webmBytes], { type: '' }), 'clip.bin');

      const res2 = await transcribePost(
        new Request('http://localhost/api/transcribe', {
          method: 'POST',
          headers: { 'x-forwarded-for': '10.0.0.5' },
          body: webmForm,
        })
      );
      expect(res2.status).toBe(200);

      expect(sentFiles).toEqual([
        { name: 'recording.mp4', type: 'audio/mp4' },
        { name: 'recording.webm', type: 'audio/webm' },
      ]);
    });

    it('rejects empty, prompt_echo, and no_speech_detected responses with 422 and safe debug info', async () => {
      process.env.GROQ_API_KEY = 'test-groq-key';
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

      const webmBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02]);
      const cases = [
        {
          payload: { text: '   ', duration: 0.9 },
          expectedReason: 'empty_transcript',
        },
        {
          payload: {
            text: 'whey protein, kreatin, creatine, pirinç unu',
            duration: 1.1,
          },
          expectedReason: 'prompt_echo',
        },
        {
          payload: {
            text: 'Altyazı M.K.',
            duration: 1.2,
          },
          expectedReason: 'silence_hallucination',
        },
        {
          payload: {
            text: 'merhaba',
            duration: 1.5,
            segments: [{ no_speech_prob: 0.92, avg_logprob: -1.4, compression_ratio: 1.1 }],
          },
          expectedReason: 'no_speech_detected',
        },
      ];

      for (const [idx, testCase] of cases.entries()) {
        vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
          new Response(JSON.stringify(testCase.payload), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );

        const form = new FormData();
        form.append('file', new Blob([webmBytes], { type: 'audio/webm' }), 'test.webm');
        form.append('durationMs', '1500');

        const res = await transcribePost(
          new Request('http://localhost/api/transcribe', {
            method: 'POST',
            headers: { 'x-forwarded-for': `10.0.0.${20 + idx}` },
            body: form,
          })
        );

        expect(res.status).toBe(422);
        const body = (await res.json()) as {
          error: string;
          debug: {
            detectedFormat: string;
            whisperDurationSec: number | null;
            clientDurationMs: number | null;
            reason: string;
          };
        };
        expect(body.debug.detectedFormat).toBe('webm');
        expect(body.debug.clientDurationMs).toBe(1500);
        expect(body.debug.whisperDurationSec).toBe(testCase.payload.duration);
        expect(body.debug.reason).toBe(testCase.expectedReason);
      }

      expect(warnSpy).toHaveBeenCalledTimes(cases.length);
    });
  });

  describe('POST /api/parse-meal', () => {
    it('returns 503 Turkish message when GEMINI_API_KEY is missing', async () => {
      const res = await parseMealPost(
        new Request('http://localhost/api/parse-meal', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': '10.0.1.1',
          },
          body: JSON.stringify({ text: '200g tavuk' }),
        })
      );
      expect(res.status).toBe(503);
      const data = (await res.json()) as { error: string };
      expect(data.error).toContain('GEMINI_API_KEY');
    });

    it('rejects too-short input with 400', async () => {
      process.env.GEMINI_API_KEY = 'test-gemini-key';
      const res = await parseMealPost(
        new Request('http://localhost/api/parse-meal', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': '10.0.1.2',
          },
          body: JSON.stringify({ text: 'a' }),
        })
      );
      expect(res.status).toBe(400);
    });

    it('parses structured Gemini response and deterministically recomputes total macros', async () => {
      process.env.GEMINI_API_KEY = 'test-gemini-key';
      mockInteractionsCreate.mockResolvedValueOnce({
        output_text: JSON.stringify({
          title: 'Antrenman Sonrası',
          suggestedCategory: 'antrenman_sonrasi',
          items: [
            {
              name: 'Proteinocean Whey Protein',
              amountText: '1 ölçek (25g)',
              quantity: 1,
              macros: { kcal: 97, protein: 18.8, carb: 1.8, fat: 1.5 },
              isEstimated: false,
              confidence: 'high',
              notes: 'Kayıtlı ürün makroları kullanıldı',
            },
            {
              name: 'Muz',
              amountText: '1 orta boy',
              quantity: 1,
              macros: { kcal: 105, protein: 1.3, carb: 27, fat: 0.4 },
              isEstimated: true,
              confidence: 'medium',
              notes: 'Orta boy muz varsayıldı',
            },
          ],
          // Deliberately inaccurate total from LLM to confirm server recomputes it
          total: { kcal: 9999, protein: 0, carb: 0, fat: 0 },
        }),
      });

      const res = await parseMealPost(
        new Request('http://localhost/api/parse-meal', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': '10.0.1.3',
          },
          body: JSON.stringify({
            text: '1 ölçek proteinocean whey ve 1 muz',
            brands: [
              {
                name: 'Proteinocean',
                products: [
                  {
                    name: 'Whey Protein',
                    servingLabel: '1 ölçek (25g)',
                    macros: { kcal: 97, protein: 18.8, carb: 1.8, fat: 1.5 },
                  },
                ],
              },
            ],
            currentHour: 18,
          }),
        })
      );

      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        title: string;
        suggestedCategory: string;
        items: Array<{ id: string; name: string }>;
        total: { kcal: number; protein: number; carb: number; fat: number };
      };
      expect(data.title).toBe('Antrenman Sonrası');
      expect(data.suggestedCategory).toBe('antrenman_sonrasi');
      expect(data.items).toHaveLength(2);
      expect(data.items[0]?.id).toBeTruthy();
      expect(data.total).toEqual({
        kcal: 202,
        protein: 20.1,
        carb: 28.8,
        fat: 1.9,
      });
      expect(mockInteractionsCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'gemini-helium',
          generation_config: expect.objectContaining({
            thinking_level: 'minimal',
          }),
        })
      );
    });

    it('supports GEMINI_MODEL=gemini-3.5-flash-lite with thinking_level minimal', async () => {
      process.env.GEMINI_API_KEY = 'test-gemini-key';
      process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
      mockInteractionsCreate.mockResolvedValueOnce({
        output_text: JSON.stringify({
          title: 'Ara Öğün',
          suggestedCategory: 'ara_ogun',
          items: [
            {
              name: 'Muz',
              amountText: '1 adet',
              quantity: 1,
              macros: { kcal: 105, protein: 1.3, carb: 27, fat: 0.4 },
            },
          ],
          total: { kcal: 105, protein: 1.3, carb: 27, fat: 0.4 },
        }),
      });

      const res = await parseMealPost(
        new Request('http://localhost/api/parse-meal', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': '10.0.1.4',
          },
          body: JSON.stringify({ text: '1 muz' }),
        })
      );

      expect(res.status).toBe(200);
      expect(mockInteractionsCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'gemini-3.5-flash-lite',
          generation_config: expect.objectContaining({
            thinking_level: 'minimal',
          }),
        })
      );
    });

    it('falls back to thinking_level low for models without minimal support (e.g. gemini-2.5-flash-lite)', async () => {
      process.env.GEMINI_API_KEY = 'test-gemini-key';
      process.env.GEMINI_MODEL = 'gemini-2.5-flash-lite';
      mockInteractionsCreate.mockResolvedValueOnce({
        output_text: JSON.stringify({
          title: 'Ara Öğün',
          suggestedCategory: 'ara_ogun',
          items: [
            {
              name: 'Elma',
              amountText: '1 adet',
              quantity: 1,
              macros: { kcal: 80, protein: 0.4, carb: 21, fat: 0.2 },
            },
          ],
          total: { kcal: 80, protein: 0.4, carb: 21, fat: 0.2 },
        }),
      });

      const res = await parseMealPost(
        new Request('http://localhost/api/parse-meal', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': '10.0.1.5',
          },
          body: JSON.stringify({ text: '1 elma' }),
        })
      );

      expect(res.status).toBe(200);
      expect(mockInteractionsCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'gemini-2.5-flash-lite',
          generation_config: expect.objectContaining({
            thinking_level: 'low',
          }),
        })
      );
    });

    it('keeps unmatched "Proteinocean Protein Fusion 80" separate from registered Whey Protein and returns autoCatalogCandidate', async () => {
      process.env.GEMINI_API_KEY = 'test-gemini-key';
      mockInteractionsCreate.mockResolvedValueOnce({
        output_text: JSON.stringify({
          title: 'Protein Fusion 80',
          suggestedCategory: 'antrenman_sonrasi',
          items: [
            {
              name: 'Proteinocean Protein Fusion 80',
              amountText: '1 ölçek (30g)',
              quantity: 1,
              macros: { kcal: 120, protein: 24, carb: 2, fat: 1.8 },
              isEstimated: true,
              confidence: 'medium',
              notes: 'Kayıtlı ürün bulunamadı, AI tahmini kullanıldı',
              autoCatalogCandidate: {
                brandName: 'Proteinocean',
                productName: 'Protein Fusion 80',
                servingLabel: '1 ölçek (30g)',
                macros: { kcal: 120, protein: 24, carb: 2, fat: 1.8 },
              },
            },
          ],
          total: { kcal: 120, protein: 24, carb: 2, fat: 1.8 },
        }),
      });

      const res = await parseMealPost(
        new Request('http://localhost/api/parse-meal', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': '10.0.1.6',
          },
          body: JSON.stringify({
            text: '1 ölçek Proteinocean Protein Fusion 80',
            brands: [
              {
                id: 'brand_proteinocean',
                name: 'Proteinocean',
                products: [
                  {
                    id: 'prod_po_whey',
                    name: 'Whey Protein',
                    servingLabel: '1 ölçek (25g)',
                    macros: { kcal: 97, protein: 18.8, carb: 1.8, fat: 1.5 },
                  },
                ],
              },
            ],
          }),
        })
      );

      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        items: Array<{
          name: string;
          isEstimated?: boolean;
          notes?: string;
          matchedProductId?: string;
          macros: { kcal: number; protein: number; carb: number; fat: number };
          autoCatalogCandidate?: {
            brandName: string;
            productName: string;
            servingLabel: string;
            macros: { kcal: number; protein: number; carb: number; fat: number };
          };
        }>;
      };
      const item = data.items[0]!;
      expect(item.name).toBe('Proteinocean Protein Fusion 80');
      expect(item.isEstimated).toBe(true);
      expect(item.matchedProductId).toBeUndefined();
      expect(item.notes).not.toContain('Kayıtlı ürün makroları kullanıldı');
      expect(item.macros).toEqual({ kcal: 120, protein: 24, carb: 2, fat: 1.8 });
      expect(item.autoCatalogCandidate).toEqual({
        brandName: 'Proteinocean',
        productName: 'Protein Fusion 80',
        servingLabel: '1 ölçek (30g)',
        macros: { kcal: 120, protein: 24, carb: 2, fat: 1.8 },
      });
    });

    it('catches false substitution of Whey Protein for Protein Fusion 80 and retries with corrective warning', async () => {
      process.env.GEMINI_API_KEY = 'test-gemini-key';
      // First Gemini call mistakenly substitutes registered Whey Protein
      mockInteractionsCreate
        .mockResolvedValueOnce({
          output_text: JSON.stringify({
            title: 'Whey Protein',
            suggestedCategory: 'antrenman_sonrasi',
            items: [
              {
                name: 'Proteinocean Whey Protein',
                amountText: '1 ölçek (25g)',
                quantity: 1,
                macros: { kcal: 97, protein: 18.8, carb: 1.8, fat: 1.5 },
                isEstimated: false,
                confidence: 'high',
                notes: 'Kayıtlı ürün makroları kullanıldı',
                matchedCatalogProduct: {
                  brandName: 'Proteinocean',
                  productName: 'Whey Protein',
                },
              },
            ],
            total: { kcal: 97, protein: 18.8, carb: 1.8, fat: 1.5 },
          }),
        })
        // Corrective retry returns genuine Protein Fusion 80 estimate
        .mockResolvedValueOnce({
          output_text: JSON.stringify({
            title: 'Protein Fusion 80',
            suggestedCategory: 'antrenman_sonrasi',
            items: [
              {
                name: 'Proteinocean Protein Fusion 80',
                amountText: '1 ölçek (30g)',
                quantity: 1,
                macros: { kcal: 118, protein: 24, carb: 2.1, fat: 1.4 },
                isEstimated: true,
                confidence: 'medium',
                notes: 'Kayıtlı ürün bulunamadı, AI tahmini kullanıldı',
                autoCatalogCandidate: {
                  brandName: 'Proteinocean',
                  productName: 'Protein Fusion 80',
                  servingLabel: '1 ölçek (30g)',
                  macros: { kcal: 118, protein: 24, carb: 2.1, fat: 1.4 },
                },
              },
            ],
            total: { kcal: 118, protein: 24, carb: 2.1, fat: 1.4 },
          }),
        });

      const res = await parseMealPost(
        new Request('http://localhost/api/parse-meal', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': '10.0.1.7',
          },
          body: JSON.stringify({
            text: '1 ölçek Proteinocean Protein Fusion 80',
            brands: [
              {
                id: 'brand_proteinocean',
                name: 'Proteinocean',
                products: [
                  {
                    id: 'prod_po_whey',
                    name: 'Whey Protein',
                    servingLabel: '1 ölçek (25g)',
                    macros: { kcal: 97, protein: 18.8, carb: 1.8, fat: 1.5 },
                  },
                ],
              },
            ],
          }),
        })
      );

      expect(res.status).toBe(200);
      expect(mockInteractionsCreate).toHaveBeenCalledTimes(2);
      const retryPrompt = String(mockInteractionsCreate.mock.calls[1]?.[0]?.input ?? '');
      expect(retryPrompt).toContain('DÜZELTME UYARISI');
      expect(retryPrompt).toContain('Whey Protein');
      const data = (await res.json()) as {
        items: Array<{
          name: string;
          isEstimated?: boolean;
          macros: { kcal: number; protein: number };
          autoCatalogCandidate?: { brandName: string; productName: string };
        }>;
      };
      expect(data.items[0]?.name).toBe('Proteinocean Protein Fusion 80');
      expect(data.items[0]?.macros.kcal).toBe(118);
      expect(data.items[0]?.isEstimated).toBe(true);
      expect(data.items[0]?.autoCatalogCandidate).toEqual(
        expect.objectContaining({
          brandName: 'Proteinocean',
          productName: 'Protein Fusion 80',
        })
      );
    });

    it('omits autoCatalogCandidate when matched product already exists in catalog', async () => {
      process.env.GEMINI_API_KEY = 'test-gemini-key';
      mockInteractionsCreate.mockResolvedValueOnce({
        output_text: JSON.stringify({
          title: 'Whey Shake',
          suggestedCategory: 'antrenman_sonrasi',
          items: [
            {
              name: 'Proteinocean Whey Protein',
              amountText: '1 ölçek (25g)',
              quantity: 1,
              macros: { kcal: 97, protein: 18.8, carb: 1.8, fat: 1.5 },
              isEstimated: false,
              confidence: 'high',
              notes: 'Kayıtlı ürün makroları kullanıldı',
              matchedCatalogProduct: {
                brandName: 'Proteinocean',
                productName: 'Whey Protein',
              },
              autoCatalogCandidate: {
                brandName: 'Proteinocean',
                productName: 'Whey Protein',
                servingLabel: '1 ölçek (25g)',
                macros: { kcal: 97, protein: 18.8, carb: 1.8, fat: 1.5 },
              },
            },
          ],
          total: { kcal: 97, protein: 18.8, carb: 1.8, fat: 1.5 },
        }),
      });

      const res = await parseMealPost(
        new Request('http://localhost/api/parse-meal', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': '10.0.1.8',
          },
          body: JSON.stringify({
            text: '1 ölçek Proteinocean Whey',
            brands: [
              {
                id: 'brand_proteinocean',
                name: 'Proteinocean',
                products: [
                  {
                    id: 'prod_po_whey',
                    name: 'Whey Protein',
                    servingLabel: '1 ölçek (25g)',
                    macros: { kcal: 97, protein: 18.8, carb: 1.8, fat: 1.5 },
                  },
                ],
              },
            ],
          }),
        })
      );

      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        items: Array<{ matchedProductId?: string; autoCatalogCandidate?: unknown }>;
      };
      expect(data.items[0]?.matchedProductId).toBe('prod_po_whey');
      expect(data.items[0]?.autoCatalogCandidate).toBeUndefined();
    });
  });
});
