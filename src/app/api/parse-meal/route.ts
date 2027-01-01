import { NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  MEAL_CATEGORIES,
  type FoodItem,
  type MacroValues,
  type MealCategory,
  type SupplementCatalogCandidate,
} from '@/types/nutrition';
import { getDefaultMealCategoryForHour } from '@/utils/date';
import {
  calculateItemsTotal,
  createId,
  roundMacro,
  sanitizeMacros,
  scaleMacros,
} from '@/utils/macros';
import { checkRateLimit, getClientIp } from '@/utils/rateLimit';
import {
  detectFalseCatalogMatch,
  findExistingCatalogProduct,
  type FalseCatalogMatchResult,
} from '@/utils/supplementMatch';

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

const macrosObjectSchema = z.object({
  kcal: z.number().finite().min(0),
  protein: z.number().finite().min(0),
  carb: z.number().finite().min(0),
  fat: z.number().finite().min(0),
});

const autoCatalogCandidateSchema = z.object({
  brandName: z.string().trim().min(1),
  productName: z.string().trim().min(1),
  servingLabel: z.string().trim().min(1),
  macros: macrosObjectSchema,
});

const modelItemSchema = z.object({
  name: z.string().min(1),
  amountText: z.string().min(1),
  quantity: z.number().finite().positive().default(1),
  macros: macrosObjectSchema,
  isEstimated: z.boolean().optional(),
  confidence: z.enum(['high', 'medium', 'low']).optional(),
  notes: z.string().optional(),
  matchedCatalogProduct: z
    .object({
      brandName: z.string().trim().min(1),
      productName: z.string().trim().min(1),
    })
    .nullable()
    .optional(),
  autoCatalogCandidate: autoCatalogCandidateSchema.nullable().optional(),
});

const modelResponseSchema = z.object({
  title: z.string().optional(),
  suggestedCategory: z.enum(MEAL_CATEGORIES).optional(),
  items: z.array(modelItemSchema).min(1),
  total: macrosObjectSchema.optional(),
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
            description: 'Kayıtlı ürünle birebir eşleşmediyse veya porsiyon tahmini yapıldıysa true.',
          },
          confidence: {
            type: 'string',
            enum: ['high', 'medium', 'low'],
          },
          notes: {
            type: 'string',
            description: 'Varsayım veya açıklama (örn: "Çiğ ağırlık varsayıldı", "Kayıtlı ürün makroları kullanıldı", "Kayıtlı ürün bulunamadı, AI tahmini kullanıldı").',
          },
          matchedCatalogProduct: {
            type: 'object',
            description: 'Yalnızca kayıtlı katalogdaki bir ürünle BİREBİR veya yüksek güvenle eşleştiyse doldur.',
            properties: {
              brandName: { type: 'string' },
              productName: { type: 'string' },
            },
            required: ['brandName', 'productName'],
          },
          autoCatalogCandidate: {
            type: 'object',
            description: 'Kayıtlı katalogda OLMAYAN markalı veya spesifik bir supplement/sporcu ürünü ise 1 servis bilgisiyle doldur; normal yiyeceklerde (tavuk, pilav, yumurta, muz vb.) veya kayıtlı üründe boş bırak.',
            properties: {
              brandName: { type: 'string', description: 'Marka adı (örn: "Proteinocean", "HIQ", "Bigjoy").' },
              productName: { type: 'string', description: 'Markasız spesifik ürün adı (örn: "Protein Fusion 80", "Kolajen").' },
              servingLabel: { type: 'string', description: '1 servis etiketi (örn: "1 ölçek (30g)", "1 ölçek (10g)").' },
              macros: {
                type: 'object',
                description: '1 servis başına makro değerleri (quantity=1 karşılığı).',
                properties: {
                  kcal: { type: 'number' },
                  protein: { type: 'number' },
                  carb: { type: 'number' },
                  fat: { type: 'number' },
                },
                required: ['kcal', 'protein', 'carb', 'fat'],
              },
            },
            required: ['brandName', 'productName', 'servingLabel', 'macros'],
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
1. KATI SUPPLEMENT EŞLEŞTİRME KURALI:
   - "Kullanıcının Kayıtlı Supplement ve Ürünleri" listesindeki bir ürünü YALNIZCA kullanıcının yazdığı spesifik ürün adı o ürünle birebir veya açıkça aynıysa (ör. "protein ocean" -> "Proteinocean", "kreatin" -> "Creatine Monohydrate", tek başına "whey" -> "Whey Protein") eşleştir.
   - Eşleştiğinde kayıtlı makroları miktar çarpanına göre ölçekle, confidence: "high", isEstimated: false, notes: "Kayıtlı ürün makroları kullanıldı" yaz, matchedCatalogProduct alanını doldur ve autoCatalogCandidate alanını boş bırak.
   - Kullanıcının yazdığı spesifik ürün adı (ör. "Protein Fusion 80", "Kolajen", "Isolate", "Hydro", "Casein", "BCAA", "Pre-Workout") kayıtlı listede yoksa, aynı markadan kayıtlı BAŞKA bir ürünü (ör. "Whey Protein") ASLA yerine kullanma ve ASLA "Kayıtlı ürün makroları kullanıldı" yazma!
   - Eşleşmeyen markalı/spesifik supplementlerde:
     * Kalemi kullanıcının yazdığı kendi ürün adıyla bırak.
     * isEstimated: true, confidence: "medium" (veya belirsizse "low"), notes: "Kayıtlı ürün bulunamadı, AI tahmini kullanıldı" yaz.
     * matchedCatalogProduct alanını boş bırak.
     * autoCatalogCandidate alanında marka adını, markasız ürün adını, tahmini 1 servis etiketini (örn: "1 ölçek (30g)") ve 1 SERVİS başına tahmini makrolarını doldur.
   - Normal ev/temel besinlerde (tavuk göğsü, pilav, yumurta, muz, yulaf vb.) autoCatalogCandidate alanını boş bırak.
2. Her kalemdeki "macros" alanı, o satırın quantity uygulanmış NET toplam makro değeridir (tekrar çarpılmayacaktır). autoCatalogCandidate.macros ise her zaman 1 servis başına değerdir.
3. Gramaj veya ölçü belirtilmemişse Türkiye standart porsiyonlarını (1 orta yumurta ~50-60g, 1 dilim tam buğday ekmek ~30g, 1 yemek kaşığı zeytinyağı ~10g, 1 orta muz ~120g, 1 kase yoğurt ~150g vb.) kullan; isEstimated: true ve notes alanında kısa Türkçe açıklama yaz.
4. Çıktı dili %100 doğal Türkçe olsun. Yalnızca istenen JSON şemasına uygun yanıt üret.`;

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

function macrosLookEqual(a: MacroValues, b: MacroValues): boolean {
  return (
    Math.abs(a.kcal - b.kcal) <= 2 &&
    Math.abs(a.protein - b.protein) <= 0.6 &&
    Math.abs(a.carb - b.carb) <= 0.6 &&
    Math.abs(a.fat - b.fat) <= 0.6
  );
}

async function callGeminiInteraction(
  ai: GoogleGenAI,
  model: string,
  userPrompt: string
): Promise<string | null> {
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
      return interaction.output_text ?? null;
    } catch (err) {
      lastError = err;
      const status = getHttpStatusFromError(err);
      const isTransient = status === 429 || (status !== null && status >= 500);
      if (attempt === 0 && isTransient) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        continue;
      }
      throw lastError;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Gemini call failed');
}

function parseModelResponse(rawOutput: string | null) {
  if (!rawOutput) return { ok: false as const, reason: 'empty' as const };

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(extractJsonText(rawOutput));
  } catch {
    return { ok: false as const, reason: 'invalid_json' as const };
  }

  const validated = modelResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    return { ok: false as const, reason: 'schema' as const };
  }

  return { ok: true as const, data: validated.data };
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

  const baseUserPrompt = [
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
  try {
    rawOutput = await callGeminiInteraction(ai, model, baseUserPrompt);
  } catch (err) {
    const status = getHttpStatusFromError(err);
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
      err instanceof Error &&
      (err.name === 'TimeoutError' || err.name === 'AbortError' || /timeout/i.test(err.message));
    return NextResponse.json(
      {
        error: isTimeout
          ? 'Öğün analizi zaman aşımına uğradı. Lütfen tekrar deneyin.'
          : 'Öğün analizi sırasında bir hata oluştu. Lütfen tekrar deneyin veya manuel ekleyin.',
      },
      { status: isTimeout ? 504 : 502 }
    );
  }

  let parsed = parseModelResponse(rawOutput);
  if (!parsed.ok) {
    if (parsed.reason === 'empty') {
      return NextResponse.json(
        { error: 'AI boş yanıt döndürdü. Lütfen öğünü biraz daha net yazıp tekrar deneyin.' },
        { status: 502 }
      );
    }
    if (parsed.reason === 'invalid_json') {
      return NextResponse.json(
        { error: 'AI yanıtı çözümlenemedi. Lütfen tekrar deneyin.' },
        { status: 502 }
      );
    }
    return NextResponse.json(
      { error: 'Öğündeki besinler ayrıştırılamadı. Miktarları ve isimleri daha açık yazın.' },
      { status: 422 }
    );
  }

  // Deterministic server-side false catalog match guard (single corrective re-call)
  const initialFalseMatches = parsed.data.items
    .map((item) => detectFalseCatalogMatch(text, item, brands))
    .filter((entry): entry is FalseCatalogMatchResult => entry !== null);

  if (initialFalseMatches.length > 0) {
    const warnings = initialFalseMatches
      .map(
        (m) =>
          `- Kullanıcının yazdığı "${m.userProductPhrase}" ürünü, kayıtlı "${m.matchedBrandName} / ${m.matchedProductName}" ile AYNI DEĞİL! "${m.matchedProductName}" makrolarını ASLA kullanma ve "Kayıtlı ürün makroları kullanıldı" yazma. Gerçek ürün adıyla AI tahmini üret (isEstimated: true) ve autoCatalogCandidate alanını 1 servis değerleriyle doldur.`
      )
      .join('\n');

    try {
      const retryOutput = await callGeminiInteraction(
        ai,
        model,
        `${baseUserPrompt}\n\nDÜZELTME UYARISI (Önceki yanıt hatalı ürün eşleştirmesi içerdi):\n${warnings}`
      );
      const retryParsed = parseModelResponse(retryOutput);
      if (retryParsed.ok) {
        parsed = retryParsed;
      }
    } catch {
      // Fall through to deterministic sanitization below
    }
  }

  const items: FoodItem[] = parsed.data.items.map((item) => {
    const quantity = roundMacro(item.quantity > 0 ? item.quantity : 1, 2);
    let macros = sanitizeMacros(item.macros);
    let name = item.name.trim();
    let isEstimated = item.isEstimated;
    let confidence = item.confidence;
    let notes = item.notes?.trim() || undefined;
    let matchedProductId: string | undefined;
    let autoCatalogCandidate: SupplementCatalogCandidate | undefined;

    const falseMatch = detectFalseCatalogMatch(text, item, brands);
    if (falseMatch) {
      const wrongCatalog = brands
        ? findExistingCatalogProduct(
            brands,
            falseMatch.matchedBrandName,
            falseMatch.matchedProductName
          )
        : null;

      if (
        wrongCatalog &&
        macrosLookEqual(macros, scaleMacros(wrongCatalog.product.macros, quantity))
      ) {
        macros = { kcal: 0, protein: 0, carb: 0, fat: 0 };
      }
      name =
        falseMatch.userProductPhrase &&
        falseMatch.userProductPhrase.length >= 2 &&
        !name.toLowerCase().includes(falseMatch.userProductPhrase.toLowerCase())
          ? `${falseMatch.matchedBrandName} ${falseMatch.userProductPhrase}`
          : name;
      isEstimated = true;
      confidence = 'low';
      notes = `Kayıtlı "${falseMatch.matchedProductName}" ürünüyle eşleşmedi — lütfen makroları kontrol edip güncelleyin`;
      matchedProductId = undefined;
    } else if (
      item.matchedCatalogProduct?.brandName &&
      item.matchedCatalogProduct?.productName &&
      brands
    ) {
      const found = findExistingCatalogProduct(
        brands,
        item.matchedCatalogProduct.brandName,
        item.matchedCatalogProduct.productName
      );
      if (found) {
        matchedProductId = found.product.id;
        autoCatalogCandidate = undefined;
      }
    } else if (brands && notes && /kay[ıi]tl[ıi]\s+(?:[üu]r[üu]n|supplement)/i.test(notes)) {
      for (const brand of brands) {
        const hit = findExistingCatalogProduct([brand], brand.name, name);
        if (hit) {
          matchedProductId = hit.product.id;
          break;
        }
      }
    }

    // Populate autoCatalogCandidate only when not already matched/present in catalog
    if (!matchedProductId && item.autoCatalogCandidate) {
      const cand = item.autoCatalogCandidate;
      const alreadyExists = brands
        ? findExistingCatalogProduct(brands, cand.brandName, cand.productName)
        : null;
      if (!alreadyExists) {
        autoCatalogCandidate = {
          brandName: cand.brandName.trim(),
          productName: cand.productName.trim(),
          servingLabel: cand.servingLabel.trim() || '1 servis',
          macros: sanitizeMacros(cand.macros),
        };
      }
    }

    const cleanItem: FoodItem = {
      id: createId('item'),
      name,
      amountText: item.amountText.trim(),
      quantity,
      macros,
      isEstimated,
      confidence,
      notes,
      ...(matchedProductId ? { matchedProductId } : {}),
      ...(autoCatalogCandidate ? { autoCatalogCandidate } : {}),
    };

    return cleanItem;
  });

  if (items.length === 0) {
    return NextResponse.json(
      { error: 'Metinde tanımlanabilir bir besin bulunamadı.' },
      { status: 422 }
    );
  }

  const total = calculateItemsTotal(items);
  const suggestedCategory: MealCategory =
    parsed.data.suggestedCategory ?? defaultCategory;
  const title = parsed.data.title?.trim() || items[0]?.name || 'Öğün';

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
