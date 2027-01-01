import type { BrandProduct, MacroValues, SupplementBrand } from '@/types/nutrition';

export interface CatalogBrandLike {
  id?: string;
  name: string;
  products: Array<{
    id?: string;
    name: string;
    servingLabel: string;
    macros: MacroValues;
  }>;
}

const GENERIC_OMITTABLE_TOKENS = new Set(['protein', 'monohydrate']);

const DISTINCTIVE_SUPPLEMENT_TOKENS = new Set([
  'fusion',
  'isolate',
  'hydro',
  'casein',
  'collagen',
  'bcaa',
  'eaa',
  'glutamin',
  'glutamine',
  'citrulline',
  'pre',
  'preworkout',
  'gainer',
  'vegan',
  'plant',
  'hcl',
  'pro',
  'gold',
  'plus',
  'zero',
  'creatine',
  'omega3',
  'zma',
  'carnitine',
  'karnitin',
  'beta',
  'alanine',
  'alanin',
  'magnesium',
  'magnezyum',
  'vitamin',
]);

export function normalizeTurkishText(raw: string): string {
  return raw
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeBrandKey(brandName: string): string {
  return normalizeTurkishText(brandName).replace(/\s+/g, '');
}

function canonicalizeProductText(normalized: string): string {
  return normalized
    .replace(/\bkreatin\b/g, 'creatine')
    .replace(/\bmonohidrat\b/g, 'monohydrate')
    .replace(/\bpirinc unu\b/g, 'rice flour')
    .replace(/\bomega\s*3\b/g, 'omega3')
    .replace(/\bkolajen\b/g, 'collagen')
    .replace(/\bizole\b/g, 'isolate')
    .replace(/\bhidrolize\b/g, 'hydro')
    .replace(/\bkazein\b/g, 'casein')
    .replace(/\bsitrulin\b/g, 'citrulline')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripLeadingBrand(normalizedProduct: string, brandName?: string): string {
  if (!brandName) return normalizedProduct;
  const brandWords = normalizeTurkishText(brandName);
  const brandCompact = brandWords.replace(/\s+/g, '');

  if (brandWords && normalizedProduct === brandWords) return '';
  if (brandCompact && normalizedProduct === brandCompact) return '';
  if (brandWords && normalizedProduct.startsWith(`${brandWords} `)) {
    return normalizedProduct.slice(brandWords.length + 1).trim();
  }
  if (brandCompact && normalizedProduct.startsWith(`${brandCompact} `)) {
    return normalizedProduct.slice(brandCompact.length + 1).trim();
  }
  return normalizedProduct;
}

export function normalizeProductKey(productName: string, brandName?: string): string {
  const base = normalizeTurkishText(productName);
  const stripped = stripLeadingBrand(base, brandName);
  return canonicalizeProductText(stripped);
}

/**
 * Strictly compares a user/query product name against a catalog product name.
 * Never allows substituting one product for another (e.g. "Protein Fusion 80",
 * "Isolate", or "Kolajen" MUST NOT match "Whey Protein").
 */
export function isStrictProductMatch(
  queryProduct: string,
  catalogProductName: string,
  brandName?: string
): boolean {
  const qKey = normalizeProductKey(queryProduct, brandName);
  const cKey = normalizeProductKey(catalogProductName, brandName);

  if (!qKey || !cKey) return false;
  if (qKey === cKey) return true;

  const qTokens = qKey.split(' ').filter(Boolean);
  const cTokens = cKey.split(' ').filter(Boolean);
  const qSet = new Set(qTokens);
  const cSet = new Set(cTokens);

  // Reject if query contains ANY token (including numbers like 80/90/100 or product differentiators)
  // that does not exist in the catalog product name.
  for (const token of qTokens) {
    if (!cSet.has(token)) {
      return false;
    }
  }

  // Allow omitting ONLY generic suffix tokens ("protein", "monohydrate").
  for (const token of cTokens) {
    if (!qSet.has(token) && !GENERIC_OMITTABLE_TOKENS.has(token)) {
      return false;
    }
  }

  return true;
}

export function findExistingCatalogProduct<
  TBrand extends CatalogBrandLike,
  TProduct extends TBrand['products'][number] = TBrand['products'][number],
>(
  brands: readonly TBrand[],
  brandName: string,
  productName: string
): { brand: TBrand; product: TProduct } | null {
  const targetBrandKey = normalizeBrandKey(brandName);
  if (!targetBrandKey) return null;

  const brand = brands.find((b) => normalizeBrandKey(b.name) === targetBrandKey);
  if (!brand) return null;

  for (const product of brand.products) {
    if (isStrictProductMatch(productName, product.name, brand.name)) {
      return { brand, product: product as TProduct };
    }
  }

  return null;
}

function stripServingPhrases(segment: string): string {
  return segment
    .replace(
      /\b\d+(?:[.,]\d+)?\s*(?:olcek|scoop|servis|porsiyon|kapsul|tablet|adet|gram|gr|g|ml|mg|kg|yemek kasigi|tatli kasigi|kasik)\b/gi,
      ' '
    )
    .replace(/\b(?:bir|iki|uc|yarim)\s+(?:olcek|scoop|servis|porsiyon|kapsul|tablet|adet|kasik)\b/gi, ' ')
    .replace(/\b(?:ictim|aldim|kullandim|yedim|ekledim|karistirdim)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractBrandProductPhrases(rawUserText: string, brandName: string): string[] {
  const normalizedBrandWords = normalizeTurkishText(brandName);
  const normalizedBrandCompact = normalizedBrandWords.replace(/\s+/g, '');
  if (!normalizedBrandCompact) return [];

  const clauses = rawUserText
    .split(/[,;\n+]+|\s+(?:ve|ile|veya)\s+/i)
    .map((part) => normalizeTurkishText(part))
    .filter(Boolean);

  const phrases: string[] = [];
  for (const clause of clauses) {
    let remainder: string | null = null;
    const wordsIdx = normalizedBrandWords ? clause.indexOf(normalizedBrandWords) : -1;
    const compactIdx = clause.indexOf(normalizedBrandCompact);

    if (wordsIdx >= 0) {
      remainder = clause.slice(wordsIdx + normalizedBrandWords.length).trim();
    } else if (compactIdx >= 0) {
      remainder = clause.slice(compactIdx + normalizedBrandCompact.length).trim();
    }

    if (remainder !== null) {
      const cleaned = stripServingPhrases(remainder);
      if (cleaned) {
        phrases.push(cleaned);
      }
    }
  }

  return phrases;
}

function hasDistinctiveMismatch(
  userPhrase: string,
  catalogProductName: string,
  brandName: string
): boolean {
  const qKey = normalizeProductKey(userPhrase, brandName);
  const cKey = normalizeProductKey(catalogProductName, brandName);
  if (!qKey || !cKey) return false;
  if (isStrictProductMatch(userPhrase, catalogProductName, brandName)) return false;

  const qTokens = qKey.split(' ').filter(Boolean);
  const cSet = new Set(cKey.split(' ').filter(Boolean));
  return qTokens.some(
    (token) =>
      !cSet.has(token) &&
      (/^\d+$/.test(token) || DISTINCTIVE_SUPPLEMENT_TOKENS.has(token) || token.length >= 3)
  );
}

export interface FalseCatalogMatchResult {
  matchedBrandName: string;
  matchedProductName: string;
  userProductPhrase: string;
}

/**
 * Detects when an AI-returned item falsely borrowed a registered catalog product's
 * identity/macros even though the user asked for a different specific product under
 * the same brand (e.g. "Proteinocean Protein Fusion 80" falsely mapped to "Whey Protein").
 */
export function detectFalseCatalogMatch(
  rawUserText: string,
  item: {
    name: string;
    notes?: string;
    matchedCatalogProduct?: { brandName: string; productName: string } | null;
  },
  brands: readonly CatalogBrandLike[] | undefined
): FalseCatalogMatchResult | null {
  if (!brands || brands.length === 0) return null;

  let matchedBrand: CatalogBrandLike | null = null;
  let matchedProduct: CatalogBrandLike['products'][number] | null = null;

  if (item.matchedCatalogProduct?.brandName && item.matchedCatalogProduct?.productName) {
    const found = findExistingCatalogProduct(
      brands,
      item.matchedCatalogProduct.brandName,
      item.matchedCatalogProduct.productName
    );
    if (found) {
      matchedBrand = found.brand;
      matchedProduct = found.product;
    }
  } else if (item.notes && /kay[ıi]tl[ıi]\s+(?:[üu]r[üu]n|supplement)/i.test(item.notes)) {
    for (const brand of brands) {
      const normalizedItem = normalizeTurkishText(item.name);
      const bWords = normalizeTurkishText(brand.name);
      const bCompact = normalizeBrandKey(brand.name);
      if (
        (bWords && normalizedItem.includes(bWords)) ||
        (bCompact && normalizedItem.includes(bCompact))
      ) {
        const hit = brand.products.find((p) =>
          isStrictProductMatch(item.name, p.name, brand.name)
        );
        if (hit) {
          matchedBrand = brand;
          matchedProduct = hit;
          break;
        }
      }
    }
  }

  if (!matchedBrand || !matchedProduct) return null;

  // Check if item.name itself carries extra product tokens not matching the catalog product
  if (hasDistinctiveMismatch(item.name, matchedProduct.name, matchedBrand.name)) {
    return {
      matchedBrandName: matchedBrand.name,
      matchedProductName: matchedProduct.name,
      userProductPhrase: item.name,
    };
  }

  // Check user's raw text clauses mentioning this brand
  const phrases = extractBrandProductPhrases(rawUserText, matchedBrand.name);
  const anyStrictMatchInUserText = phrases.some((phrase) =>
    isStrictProductMatch(phrase, matchedProduct!.name, matchedBrand!.name)
  );
  if (anyStrictMatchInUserText) {
    return null;
  }

  const mismatchedPhrase = phrases.find((phrase) =>
    hasDistinctiveMismatch(phrase, matchedProduct!.name, matchedBrand!.name)
  );
  if (mismatchedPhrase) {
    return {
      matchedBrandName: matchedBrand.name,
      matchedProductName: matchedProduct.name,
      userProductPhrase: mismatchedPhrase,
    };
  }

  return null;
}

export function buildBrandShortTag(brandName: string): string {
  const words = brandName.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return words
      .map((w) => w[0] ?? '')
      .join('')
      .slice(0, 2)
      .toUpperCase();
  }
  return brandName.trim().slice(0, 2).toUpperCase();
}

export type CatalogedBrandProductResult = {
  brand: SupplementBrand;
  product: BrandProduct;
  created: boolean;
};
