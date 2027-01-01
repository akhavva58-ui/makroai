import { NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { MEAL_CATEGORIES, type FoodItem, type MealCategory } from '@/types/nutrition';
import { getDefaultMealCategoryForHour } from '@/utils/date';
import { calculateItemsTotal, createId, roundMacro, sanitizeMacros } from '@/utils/macros';
import { checkRateLimit, getClientIp } from '@/utils/rateLimit';

export const runtime = 'nodejs';

const requestBrandProductSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1).max(120),
  servingLabel: z.string().min(1).max(80),
  macros: z.object({
    kcal: z.number().finite().min(0),
    protein: z.number().finite().min(0),
    carb: z.number().finite().min(0),
    fat: z.number().finite().min(0),
  }),
});

const requestBrandSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1).max(100),
  products: z.array(requestBrandProductSchema).max(100),
});

const parseMealRequestSchema = z.object({
  text: z
    .string()
    .trim()
    .min(2, 'Lütfen en az birkaç karakterlik öğün açıklaması yazın.')
    .max(2000, 'Açıklama çok uzun (maksimum 2000 karakter).'),
  brands: z.array(requestBrandSchema).max(50).optional(),
  currentHour: z.number().int().min(0).max(23).optional(),
});

const modelItemSchema = z.object({
  name: z.string().min(1),
  amountText: z.string().min(1),
  quantity: z.number().finite().positive().default(1),
  macros: z.object({
    kcal: z.number().finite().min(0),
    protein: z.number().finite().min(0),
    carb: z.number().finite().min(0),
    fat: z.number().finite().min(0),
  }),
  isEstimated: z.boolean().optional(),
  confidence: z.enum(['high', 'medium', 'low']).optional(),
  notes: z.string().optional(),
});

const modelResponseSchema = z.object({
  title: z.string().optional(),
  suggestedCategory: z.enum(MEAL_CATEGORIES).optional(),
  items: z.array(modelItemSchema).min(1),
  total: z
    .object({
      kcal: z.number().finite().min(0),
      protein: z.number().finite().min(0),
      carb: z.number().finite().min(0),
      fat: z.number().finite().min(0),
    })
    .optional(),
});

const PARSE_MEAL_JSON_SCHEMA = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description: 'Öğün için kısa ve doğal Türkçe başlık (örn: "Tavuk & Pilav", "Sabah Kahvaltısı").',
    },
    suggestedCategory: {
      type: 'string',
      enum: [...MEAL_CATEGORIES],
      description: 'Bağlama ve saate en uygun öğün kategorisi.',
    },
    items: {
      type: 'array',
      description: 'Metinden ayrıştırılan her bir besin veya supplement kalemi.',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Türkçe besin veya ürün adı.' },
          amountText: { type: 'string', description: 'Miktar açıklaması (örn: "200g", "1 ölçek (25g)").' },
          quantity: { type: 'number', description: 'Miktar çarpanı (varsayılan 1).' },
          macros: {
            type: 'object',
            description: 'Bu satırın NET toplam makroları (quantity uygulanmış nihai değer).',
            properties: {
              kcal: { type: 'number' },
              protein: { type: 'number' },
              carb: { type: 'number' },
              fat: { type: 'number' },
            },
            required: ['kcal', 'protein', 'carb', 'fat'],
          },
          isEstimated: {
            type: 'boolean',
            description: 'Gramaj verilmediği için standart Türkiye porsiyonu varsayıldıysa true.',
          },
          confidence: {
            type: 'string',
            enum: ['high', 'medium', 'low'],
          },
          notes: {
            type: 'string',
            description: 'Varsayım veya açıklama (örn: "Çiğ ağırlık varsayıldı", "Kayıtlı ürün makroları kullanıldı").',
          },
        },
        required: ['name', 'amountText', 'quantity', 'macros'],
      },
    },
    total: {
      type: 'object',
      description: 'Tüm items kalemlerinin toplam makroları.',
      properties: {
        kcal: { type: 'number' },
        protein: { type: 'number' },
        carb: { type: 'number' },
        fat: { type: 'number' },
      },
      required: ['kcal', 'protein', 'carb', 'fat'],
    },
  },
  required: ['title', 'suggestedCategory', 'items', 'total'],
};

const SYSTEM_INSTRUCTION = `Sen Türkçe konuşan, hassas bir sporcu beslenme ve makro hesaplama asistanısın.
Kullanıcının serbest metin veya ses transkripsiyonu ile anlattığı öğünü kalemlerine ayırıp net makro değerlerini (kcal, protein, carb, fat) JSON olarak döndürürsün.

Kurallar:
1. Kullanıcı girdisindeki marka veya ürünler, sana verilen "Kullanıcının Kayıtlı Supplement ve Ürünleri" listesiyle eşleşiyorsa (yazım/transkripsiyon küçük farklarını tolere et: örn. "protein ocean" -> "Proteinocean", "kreatin" -> "Creatine Monohydrate"), MUTLAKA doğrudan kayıtlı makroları kullan ve miktar çarpanına göre ölçekle. Bu kalemlerde confidence: "high", isEstimated: false ve notes: "Kayıtlı ürün makroları kullanıldı" yaz.
2. Her kalemdeki "macros" alanı, o satırın quantity uygulanmış NET toplam makro değeridir (tekrar çarpılmayacaktır).
3. Gramaj veya ölçü belirtilmemişse Türkiye standart porsiyonlarını (1 orta yumurta ~50-60g, 1 dilim tam buğday ekmek ~30g, 1 yemek kaşığı zeytinyağı ~10g, 1 orta muz ~120g, 1 kase yoğurt ~150g vb.) kullan; isEstimated: true ve notes alanında kısa Türkçe açıklama yaz (örn: "Porsiyon belirtilmedi, 1 orta boy varsayıldı" veya "Çiğ ağırlık varsayıldı").
4. Çıktı dili %100 doğal Türkçe olsun. Yalnızca istenen JSON şemasına uygun yanıt üret.
5. Eğer metinde hiçbir yiyecek/içecek/supplement yoksa items dizisini boş bırakma; ancak gerçek dışı uydurma besin de ekleme. Kullanıcı anlamsız metin girdiyse mantıklı bir değerlendirme yap.`;

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
  }
  return trimmed;
}

function getHttpStatusFromError(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  if ('status' in err && typeof err.status === 'number') return err.status;
  if ('statusCode' in err && typeof err.statusCode === 'number') return err.statusCode;
  return null;
}

function formatBrandContext(brands: z.infer<typeof requestBrandSchema>[] | undefined): string {
  if (!brands || brands.length === 0) return 'Yok';
  const lines: string[] = [];
  for (const brand of brands) {
    for (const product of brand.products) {
      lines.push(
        `- ${brand.name} / ${product.name} (${product.servingLabel}): ${product.macros.kcal} kcal, P ${product.macros.protein}g, K ${product.macros.carb}g, Y ${product.macros.fat}g`
      );
    }
  }
  return lines.length > 0 ? lines.join('\n') : 'Yok';
}

const MINIMAL_THINKING_MODELS = [
  'gemini-helium',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.6-flash',
  'gemini-3-flash-preview',
] as const;

type SupportedThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

function resolveThinkingLevel(model: string): SupportedThinkingLevel {
  const override = process.env.GEMINI_THINKING_LEVEL?.trim().toLowerCase();
  if (
    override === 'minimal' ||
    override === 'low' ||
    override === 'medium' ||
    override === 'high'
  ) {
    return override;
  }

  const normalized = model.trim().toLowerCase().replace(/^models\//, '');
  const supportsMinimal = MINIMAL_THINKING_MODELS.some(
    (supported) => normalized === supported || normalized.startsWith(`${supported}-`)
  );
  return supportsMinimal ? 'minimal' : 'low';
}

export async function POST(request: Request): Promise<NextResponse> {
  const ip = getClientIp(request);
  const rate = checkRateLimit(`parse-meal:${ip}`, 30, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: `Çok fazla analiz isteği gönderildi. Lütfen ${rate.retryAfterSec} saniye bekleyip tekrar deneyin.`,
      },
      { status: 429 }
    );
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          'AI analiz servisi yapılandırılmamış (GEMINI_API_KEY eksik). Sunucu ortam değişkenlerini kontrol edin veya manuel öğün ekleyin.',
      },
      { status: 503 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'İstek gövdesi geçerli bir JSON değil.' },
      { status: 400 }
    );
  }

  const parsedRequest = parseMealRequestSchema.safeParse(rawBody);
  if (!parsedRequest.success) {
    const firstIssue = parsedRequest.error.issues[0]?.message;
    return NextResponse.json(
      { error: firstIssue || 'Lütfen geçerli bir öğün açıklaması girin.' },
      { status: 400 }
    );
  }

  const { text, brands, currentHour } = parsedRequest.data;
  const defaultCategory = getDefaultMealCategoryForHour(currentHour);
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-helium';

  const userPrompt = [
    `Saat bilgisi (0-23): ${currentHour ?? new Date().getHours()}`,
    `Varsayılan öğün kategorisi (ipucu): ${defaultCategory}`,
    '',
    'Kullanıcının Kayıtlı Supplement ve Ürünleri:',
    formatBrandContext(brands),
    '',
    `Kullanıcının öğün açıklaması: """${text}"""`,
  ].join('\n');

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { timeout: 30_000 },
  });

  let rawOutput: string | null = null;
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const interaction = await ai.interactions.create({
        model,
        store: false,
        system_instruction: SYSTEM_INSTRUCTION,
        input: userPrompt,
        generation_config: {
          thinking_level: resolveThinkingLevel(model),
          max_output_tokens: 4096,
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: PARSE_MEAL_JSON_SCHEMA,
        },
      });
      rawOutput = interaction.output_text ?? null;
      lastError = undefined;
      break;
    } catch (err) {
      lastError = err;
      const status = getHttpStatusFromError(err);
      const isTransient = status === 429 || (status !== null && status >= 500);
      if (attempt === 0 && isTransient) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        continue;
      }
      break;
    }
  }

  if (lastError) {
    const status = getHttpStatusFromError(lastError);
    if (status === 401 || status === 403) {
      return NextResponse.json(
        { error: 'AI analiz anahtarı geçersiz veya yetkisiz. Sunucu ayarlarını kontrol edin.' },
        { status: 502 }
      );
    }
    if (status === 429) {
      return NextResponse.json(
        { error: 'AI servisi şu an yoğun. Birkaç saniye sonra tekrar deneyin.' },
        { status: 429 }
      );
    }
    const isTimeout =
      lastError instanceof Error &&
      (lastError.name === 'TimeoutError' || lastError.name === 'AbortError' || /timeout/i.test(lastError.message));
    return NextResponse.json(
      {
        error: isTimeout
          ? 'Öğün analizi zaman aşımına uğradı. Lütfen tekrar deneyin.'
          : 'Öğün analizi sırasında bir hata oluştu. Lütfen tekrar deneyin veya manuel ekleyin.',
      },
      { status: isTimeout ? 504 : 502 }
    );
  }

  if (!rawOutput) {
    return NextResponse.json(
      { error: 'AI boş yanıt döndürdü. Lütfen öğünü biraz daha net yazıp tekrar deneyin.' },
      { status: 502 }
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(extractJsonText(rawOutput));
  } catch {
    return NextResponse.json(
      { error: 'AI yanıtı çözümlenemedi. Lütfen tekrar deneyin.' },
      { status: 502 }
    );
  }

  const validated = modelResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    return NextResponse.json(
      { error: 'Öğündeki besinler ayrıştırılamadı. Miktarları ve isimleri daha açık yazın.' },
      { status: 422 }
    );
  }

  const items: FoodItem[] = validated.data.items.map((item) => ({
    id: createId('item'),
    name: item.name.trim(),
    amountText: item.amountText.trim(),
    quantity: roundMacro(item.quantity > 0 ? item.quantity : 1, 2),
    macros: sanitizeMacros(item.macros),
    isEstimated: item.isEstimated,
    confidence: item.confidence,
    notes: item.notes?.trim() || undefined,
  }));

  if (items.length === 0) {
    return NextResponse.json(
      { error: 'Metinde tanımlanabilir bir besin bulunamadı.' },
      { status: 422 }
    );
  }

  const total = calculateItemsTotal(items);
  const suggestedCategory: MealCategory =
    validated.data.suggestedCategory ?? defaultCategory;
  const title = validated.data.title?.trim() || items[0]?.name || 'Öğün';

  return NextResponse.json(
    {
      title,
      suggestedCategory,
      items,
      total,
    },
    { status: 200 }
  );
}
