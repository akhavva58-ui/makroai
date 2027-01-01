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

    it('forwards audio to Groq Whisper with Turkish language and returns trimmed text', async () => {
      process.env.GROQ_API_KEY = 'test-groq-key';
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(JSON.stringify({ text: '  200 gram tavuk göğsü  ' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

      const form = new FormData();
      form.append('file', new Blob(['audio-data'], { type: 'audio/mp4' }), 'rec.m4a');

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
  });
});
