import type {
  AnalyticsRecommendation,
  BiologicalSex,
  BodyMeasurement,
  BodyProfile,
  ManualMeasurementInput,
} from '@/types/phase2';
import { isValidDateString } from '@/utils/date';
import { parseDecimalInput } from '@/utils/productEditor';

export const DEFAULT_HEIGHT_CM = 170;
export const TARGET_SHOULDER_WAIST_RATIO = 1.6;
export const FFMI_NORMALIZE_REF_HEIGHT_M = 1.8;
export const FFMI_NORMALIZE_SLOPE = 6.1;

export const FFMI_UPPER_REVIEW_NOTE =
  '25+ normalize FFMI üst/inceleme eşiğidir; bu değer tek başına kesin yargı üretmez. Mezura ölçüm toleransı (özellikle boyun/bel/karın), glikojen ve su tutulumu ile boy düzeltme formülü (+6,1 × (1,80 − boy_m)) özellikle 1,80 m altı veya üstü boylarda sonucu belirgin etkileyebilir.';

export type FfmiBandId =
  | 'below_average'
  | 'average'
  | 'athletic'
  | 'muscular'
  | 'upper_review';

export interface FfmiScaleBand {
  id: Exclude<FfmiBandId, 'below_average'>;
  rangeLabel: string;
  label: string;
  min: number;
  max: number | null;
}

export const FFMI_SCALE_BANDS: readonly FfmiScaleBand[] = [
  { id: 'average', rangeLabel: '18–20', label: 'Ortalama', min: 18, max: 20 },
  { id: 'athletic', rangeLabel: '20–22', label: 'Atletik', min: 20, max: 22 },
  { id: 'muscular', rangeLabel: '22–25', label: 'Kaslı', min: 22, max: 25 },
  {
    id: 'upper_review',
    rangeLabel: '25+',
    label: 'Üst / İnceleme Eşiği',
    min: 25,
    max: null,
  },
] as const;

export interface FfmiBandClassification {
  id: FfmiBandId;
  rangeLabel: string;
  label: string;
  note?: string;
}

export type BodyFatSourceMode = 'auto' | 'us_navy' | 'entered';
export type MaleCircumferenceSource = 'waist' | 'abdomen';

export interface UsNavyBodyFatInput {
  sex: BiologicalSex;
  heightCm?: number;
  neckCm?: number;
  waistCm?: number;
  abdomenCm?: number;
  hipCm?: number;
  maleCircumferenceSource?: MaleCircumferenceSource;
}

export interface UsNavyBodyFatResult {
  value: number | null;
  circumferenceUsed: 'waist' | 'abdomen' | null;
  unavailableReason?: string;
}

export interface BodyCompositionInput extends UsNavyBodyFatInput {
  weightKg?: number;
  bodyFatPercent?: number;
  shoulderCm?: number;
  chestCm?: number;
  leftArmCm?: number;
  rightArmCm?: number;
  leftThighCm?: number;
  rightThighCm?: number;
  bodyFatSourceMode?: BodyFatSourceMode;
}

export interface BodyCompositionResult {
  usNavy: UsNavyBodyFatResult;
  enteredBodyFatPercent: number | null;
  bodyFatDiffPercent: number | null; // usNavy - entered (signed)
  activeBodyFatPercent: number | null;
  activeBodyFatSource: 'us_navy' | 'entered' | null;
  weightKg: number | null;
  heightCm: number | null;
  fatMassKg: number | null;
  lbmKg: number | null;
  rawFfmi: number | null;
  ffmiHeightAdjustment: number | null;
  normalizedFfmi: number | null;
  ffmiBand: FfmiBandClassification | null;
  shoulderWaistRatio: number | null;
  shoulderWaistDelta: number | null; // ratio - 1.60 (signed)
  targetWaistForRatioCm: number | null;
  targetShoulderForRatioCm: number | null;
  leftRightArmDiffCm: number | null; // right - left (signed)
  leftRightThighDiffCm: number | null; // right - left (signed)
  recommendations: AnalyticsRecommendation[];
}

export interface CompositionFormDraft {
  date: string;
  heightCm: string;
  weightKg: string;
  bodyFatPercent: string;
  neckCm: string;
  shoulderCm: string;
  chestCm: string;
  waistCm: string;
  abdomenCm: string;
  hipCm: string;
  leftArmCm: string;
  rightArmCm: string;
  leftThighCm: string;
  rightThighCm: string;
  notes: string;
}

/** Rounds a number while preserving negative signs and eliminating -0. */
export function roundSigned(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Formats a signed number using Turkish locale conventions with explicit +/- prefix. */
export function formatSignedNumber(
  value: number,
  decimals = 2,
  showPlus = true
): string {
  if (!Number.isFinite(value)) return '—';
  const rounded = roundSigned(value, decimals);
  const absFormatted = new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(Math.abs(rounded));

  if (rounded < 0) return `−${absFormatted}`;
  if (rounded > 0 && showPlus) return `+${absFormatted}`;
  return absFormatted;
}

export function formatTrNumber(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return '—';
  const rounded = roundSigned(value, decimals);
  return new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(rounded);
}

function isPositiveFinite(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0;
}

export function computeUsNavyBodyFatPercent(
  input: UsNavyBodyFatInput
): UsNavyBodyFatResult {
  const { sex, heightCm, neckCm, waistCm, abdomenCm, hipCm } = input;
  const preferred = input.maleCircumferenceSource ?? 'waist';

  if (!isPositiveFinite(heightCm) || !isPositiveFinite(neckCm)) {
    return {
      value: null,
      circumferenceUsed: null,
      unavailableReason:
        'US Navy yağ % hesabı için boy ve boyun ölçümleri girilmelidir.',
    };
  }

  let circ: number | undefined;
  let circumferenceUsed: 'waist' | 'abdomen' | null = null;

  if (sex === 'male') {
    if (preferred === 'abdomen') {
      if (isPositiveFinite(abdomenCm)) {
        circ = abdomenCm;
        circumferenceUsed = 'abdomen';
      } else if (isPositiveFinite(waistCm)) {
        circ = waistCm;
        circumferenceUsed = 'waist';
      }
    } else if (isPositiveFinite(waistCm)) {
      circ = waistCm;
      circumferenceUsed = 'waist';
    } else if (isPositiveFinite(abdomenCm)) {
      circ = abdomenCm;
      circumferenceUsed = 'abdomen';
    }

    if (!isPositiveFinite(circ) || !circumferenceUsed) {
      return {
        value: null,
        circumferenceUsed: null,
        unavailableReason:
          'Erkek US Navy formülü için boy, boyun ve bel (veya karın) ölçüsü gerekir.',
      };
    }

    const diff = circ - neckCm;
    if (diff <= 0) {
      return {
        value: null,
        circumferenceUsed,
        unavailableReason: 'Bel/karın ölçüsü boyun ölçüsünden büyük olmalıdır.',
      };
    }

    const denom = 1.0324 - 0.19077 * Math.log10(diff) + 0.15456 * Math.log10(heightCm);
    if (!Number.isFinite(denom) || denom <= 0) {
      return {
        value: null,
        circumferenceUsed,
        unavailableReason:
          'Hesaplanan değer fizyolojik aralık dışında; ölçümleri kontrol edin.',
      };
    }

    const raw = 495 / denom - 450;
    if (!Number.isFinite(raw) || raw <= 0 || raw >= 75) {
      return {
        value: null,
        circumferenceUsed,
        unavailableReason:
          'Hesaplanan değer fizyolojik aralık dışında; ölçümleri kontrol edin.',
      };
    }

    return {
      value: roundSigned(raw, 2),
      circumferenceUsed,
    };
  }

  // Female formula requires waist (or abdomen fallback), hip, neck, and height
  if (isPositiveFinite(waistCm)) {
    circ = waistCm;
    circumferenceUsed = 'waist';
  } else if (isPositiveFinite(abdomenCm)) {
    circ = abdomenCm;
    circumferenceUsed = 'abdomen';
  }

  if (!isPositiveFinite(circ) || !circumferenceUsed || !isPositiveFinite(hipCm)) {
    return {
      value: null,
      circumferenceUsed,
      unavailableReason:
        'Kadın US Navy formülü için boy, boyun, bel ve kalça ölçümleri gerekir.',
    };
  }

  const diff = circ + hipCm - neckCm;
  if (diff <= 0) {
    return {
      value: null,
      circumferenceUsed,
      unavailableReason:
        'Bel ve kalça toplamı boyun ölçüsünden büyük olmalıdır.',
    };
  }

  const denom = 1.29579 - 0.35004 * Math.log10(diff) + 0.221 * Math.log10(heightCm);
  if (!Number.isFinite(denom) || denom <= 0) {
    return {
      value: null,
      circumferenceUsed,
      unavailableReason:
        'Hesaplanan değer fizyolojik aralık dışında; ölçümleri kontrol edin.',
    };
  }

  const raw = 495 / denom - 450;
  if (!Number.isFinite(raw) || raw <= 0 || raw >= 75) {
    return {
      value: null,
      circumferenceUsed,
      unavailableReason:
        'Hesaplanan değer fizyolojik aralık dışında; ölçümleri kontrol edin.',
    };
  }

  return {
    value: roundSigned(raw, 2),
    circumferenceUsed,
  };
}

export function classifyFfmiBand(normalizedFfmi: number): FfmiBandClassification {
  if (normalizedFfmi < 18) {
    return {
      id: 'below_average',
      rangeLabel: '< 18',
      label: 'Düşük / Başlangıç',
    };
  }
  if (normalizedFfmi < 20) {
    return {
      id: 'average',
      rangeLabel: '18–20',
      label: 'Ortalama',
    };
  }
  if (normalizedFfmi < 22) {
    return {
      id: 'athletic',
      rangeLabel: '20–22',
      label: 'Atletik',
    };
  }
  if (normalizedFfmi < 25) {
    return {
      id: 'muscular',
      rangeLabel: '22–25',
      label: 'Kaslı',
    };
  }
  return {
    id: 'upper_review',
    rangeLabel: '25+',
    label: 'Üst / İnceleme Eşiği',
    note: FFMI_UPPER_REVIEW_NOTE,
  };
}

export function buildBodyCompositionRecommendations(
  input: BodyCompositionInput,
  metrics: Omit<BodyCompositionResult, 'recommendations'>
): AnalyticsRecommendation[] {
  const recs: AnalyticsRecommendation[] = [];

  if (
    metrics.weightKg === null ||
    metrics.heightCm === null ||
    metrics.activeBodyFatPercent === null
  ) {
    recs.push({
      id: 'missing_inputs',
      severity: 'info',
      title: 'Kompozisyon hesabı için temel veriler eksik',
      body: 'LBM, yağ kütlesi ve normalize FFMI hesabı için boy, kilo ve yağ oranı (girilen veya US Navy için boyun/bel ölçümleri) girin.',
    });
  }

  if (metrics.usNavy.value !== null && metrics.enteredBodyFatPercent !== null && metrics.bodyFatDiffPercent !== null) {
    const absDiff = Math.abs(metrics.bodyFatDiffPercent);
    const signedDiffText = `${formatSignedNumber(metrics.bodyFatDiffPercent, 2)} puan`;
    if (absDiff >= 2.5) {
      recs.push({
        id: 'bf_divergence',
        severity: 'warning',
        title: `US Navy ve girilen yağ % arasında fark var (${signedDiffText})`,
        body: `US Navy %${formatTrNumber(metrics.usNavy.value, 2)}, girilen değer %${formatTrNumber(metrics.enteredBodyFatPercent, 2)}. Mezura gerginliğini, sabah aç ölçümü ve tartı/BIA hidrasyon farkını kontrol edin.`,
      });
    } else {
      recs.push({
        id: 'bf_divergence',
        severity: 'positive',
        title: `US Navy ve girilen yağ % tutarlı (${signedDiffText})`,
        body: `İki yöntem arasındaki fark %2,5 eşiğin altında. Ölçüm rutininizdeki tutarlılık güvenilir takip sağlar.`,
      });
    }
  }

  if (metrics.ffmiBand && metrics.normalizedFfmi !== null && metrics.heightCm !== null) {
    const heightM = metrics.heightCm / 100;
    const heightSq = heightM * heightM;
    const adj = FFMI_NORMALIZE_SLOPE * (FFMI_NORMALIZE_REF_HEIGHT_M - heightM);
    const femaleNote =
      input.sex === 'female'
        ? ' (Not: Klasik 18–25 FFMI skalası erkek referanslıdır; kadınlarda tipik aralık yaklaşık 3–4 puan daha düşüktür.)'
        : '';

    if (metrics.ffmiBand.id === 'upper_review') {
      recs.push({
        id: 'ffmi_upper_review',
        severity: 'warning',
        title: `Normalize FFMI ${formatTrNumber(metrics.normalizedFfmi, 2)} — Üst / İnceleme Eşiği (25+)`,
        body: `${FFMI_UPPER_REVIEW_NOTE}${femaleNote}`,
      });
    } else if (metrics.ffmiBand.id === 'muscular') {
      recs.push({
        id: 'ffmi_muscular',
        severity: 'positive',
        title: `Normalize FFMI ${formatTrNumber(metrics.normalizedFfmi, 2)} — Kaslı aralık (22–25)`,
        body: `Kas kütleniz güçlü seviyede. Yağsız kütleyi koruyarak yağ oranını optimize etmek ve progresif yüklenmeyi sürdürmek idealdir.${femaleNote}`,
      });
    } else if (metrics.ffmiBand.id === 'athletic') {
      recs.push({
        id: 'ffmi_athletic',
        severity: 'positive',
        title: `Normalize FFMI ${formatTrNumber(metrics.normalizedFfmi, 2)} — Atletik aralık (20–22)`,
        body: `Dengeli ve atletik kas kütlesi. 22+ bandına ilerlemek için protein hedefini sabit tutup kademeli kalori dengesi/hafif fazla ve direnç artışı planlanabilir.${femaleNote}`,
      });
    } else if (metrics.ffmiBand.id === 'average') {
      const targetRawFfmi = 20 - adj;
      const neededLbm = Math.max(0, roundSigned(targetRawFfmi * heightSq - (metrics.lbmKg ?? 0), 1));
      recs.push({
        id: 'ffmi_average',
        severity: 'info',
        title: `Normalize FFMI ${formatTrNumber(metrics.normalizedFfmi, 2)} — Ortalama aralık (18–20)`,
        body: `Atletik banda (20) ulaşmak için bu boyda yaklaşık +${formatTrNumber(neededLbm, 1)} kg ek yağsız kütle (LBM) gerekir. Yüksek protein ve düzenli direnç antrenmanına odaklanın.${femaleNote}`,
      });
    } else {
      const targetRawFfmi = 18 - adj;
      const neededLbm = Math.max(0, roundSigned(targetRawFfmi * heightSq - (metrics.lbmKg ?? 0), 1));
      recs.push({
        id: 'ffmi_low',
        severity: 'info',
        title: `Normalize FFMI ${formatTrNumber(metrics.normalizedFfmi, 2)} — Başlangıç bandı (< 18)`,
        body: `18–20 ortalama bandına çıkmak için yaklaşık +${formatTrNumber(neededLbm, 1)} kg ek yağsız kütle hedeflenebilir. Temel bileşik hareketler ve sürdürülebilir protein alımı önceliklidir.${femaleNote}`,
      });
    }
  }

  if (metrics.activeBodyFatPercent !== null && metrics.weightKg !== null) {
    const bf = metrics.activeBodyFatPercent;
    const lbm = metrics.lbmKg ?? metrics.weightKg * (1 - bf / 100);
    const ranges =
      input.sex === 'female'
        ? { veryLow: 15, athleticMin: 18, athleticMax: 24, recompMax: 30 }
        : { veryLow: 8, athleticMin: 10, athleticMax: 15, recompMax: 20 };

    if (bf < ranges.veryLow) {
      recs.push({
        id: 'bf_range',
        severity: 'warning',
        title: `Yağ oranı oldukça düşük (%${formatTrNumber(bf, 1)})`,
        body: `Sağlık ve performans sürdürülebilirliği için ${ranges.athleticMin}–${ranges.athleticMax}% aralığına göre kalori açığını durdurup bakım/hafif fazla dönemine geçmeyi değerlendirin.`,
      });
    } else if (bf <= ranges.athleticMax && bf >= ranges.athleticMin) {
      recs.push({
        id: 'bf_range',
        severity: 'positive',
        title: `Yağ oranı ideal atletik aralıkta (%${formatTrNumber(bf, 1)})`,
        body: `Hedef aralık (${ranges.athleticMin}–${ranges.athleticMax}%) içindesiniz. Kontrollü hacim veya bakım ile kas kütlesini artırabilirsiniz.`,
      });
    } else if (bf < ranges.athleticMin) {
      recs.push({
        id: 'bf_range',
        severity: 'info',
        title: `Yağ oranı atletik alt sınırın altında (%${formatTrNumber(bf, 1)})`,
        body: `Toparlanma ve güç artışı için bakım kalorisi veya hafif fazla ile ${ranges.athleticMin}–${ranges.athleticMax}% bandı korunabilir.`,
      });
    } else if (bf <= ranges.recompMax) {
      const targetWeightAtMax = lbm / (1 - ranges.athleticMax / 100);
      const fatToLose = Math.max(0, roundSigned(metrics.weightKg - targetWeightAtMax, 1));
      recs.push({
        id: 'bf_range',
        severity: 'info',
        title: `Recomposition / hafif açık bölgesi (%${formatTrNumber(bf, 1)})`,
        body: `%${ranges.athleticMax} üst atletik sınırına inmek için mevcut LBM sabit kaldığında yaklaşık ${formatTrNumber(fatToLose, 1)} kg yağ kaybı gerekir. Ilımlı açık (-250 / -400 kcal) uygundur.`,
      });
    } else {
      const targetWeightAtMax = lbm / (1 - ranges.athleticMax / 100);
      const fatToLose = Math.max(0, roundSigned(metrics.weightKg - targetWeightAtMax, 1));
      recs.push({
        id: 'bf_range',
        severity: 'warning',
        title: `Yağ oranı yüksek (%${formatTrNumber(bf, 1)}) — kademeli açık önerilir`,
        body: `%${ranges.athleticMax} seviyesine yaklaşmak için mevcut LBM korunursa yaklaşık ${formatTrNumber(fatToLose, 1)} kg yağ kaybı hedeflenir. Proteini koruyarak haftalık %0,5–0,8 vücut ağırlığı temposu izleyin.`,
      });
    }
  }

  if (metrics.shoulderWaistRatio !== null && metrics.shoulderWaistDelta !== null) {
    const ratioText = formatTrNumber(metrics.shoulderWaistRatio, 2);
    if (metrics.shoulderWaistRatio >= 1.55 && metrics.shoulderWaistRatio <= 1.68) {
      recs.push({
        id: 'ratio_on_target',
        severity: 'positive',
        title: `Omuz / Bel oranı hedefe yakın (${ratioText})`,
        body: `İdeal 1,60 oran bandı (1,55–1,68) içindesiniz. Üst sırt/omuz hacmi ve bel çevresi kontrolü dengeli.`,
      });
    } else if (metrics.shoulderWaistRatio < 1.55) {
      const waistDrop =
        isPositiveFinite(input.waistCm) && metrics.targetWaistForRatioCm !== null
          ? Math.max(0, roundSigned(input.waistCm - metrics.targetWaistForRatioCm, 1))
          : 0;
      const shoulderGain =
        isPositiveFinite(input.shoulderCm) && metrics.targetShoulderForRatioCm !== null
          ? Math.max(0, roundSigned(metrics.targetShoulderForRatioCm - input.shoulderCm, 1))
          : 0;
      recs.push({
        id: 'ratio_below_target',
        severity: 'info',
        title: `Omuz / Bel oranı hedefin altında (${ratioText} / hedef 1,60)`,
        body: `1,60 oranına ulaşmak için tek başına yaklaşık ${formatTrNumber(waistDrop, 1)} cm bel incelmesi veya +${formatTrNumber(shoulderGain, 1)} cm omuz çevresi artışı (ya da ikisinin dengeli kombinasyonu) gerekir.`,
      });
    } else {
      recs.push({
        id: 'ratio_above_target',
        severity: 'positive',
        title: `Omuz / Bel oranı hedefin üzerinde (${ratioText})`,
        body: `V-taper oranınız 1,60 hedefinin üstünde. Bel ve omuz ölçümlerini aynı mezura noktasından tekrarlayarak dengeyi izleyebilirsiniz.`,
      });
    }
  } else {
    recs.push({
      id: 'ratio_missing',
      severity: 'info',
      title: 'Omuz / Bel oranı hesaplanamadı',
      body: '1,60 hedefine göre V-taper oranını görmek için hem Omuz (cm) hem Bel (cm) ölçüsünü girin. Karın çevresi bel yerine kullanılmaz.',
    });
  }

  const asymParts: string[] = [];
  if (
    metrics.leftRightArmDiffCm !== null &&
    Math.abs(metrics.leftRightArmDiffCm) >= 1.5
  ) {
    const larger = metrics.leftRightArmDiffCm > 0 ? 'sağ kol' : 'sol kol';
    asymParts.push(
      `kol farkı ${formatTrNumber(Math.abs(metrics.leftRightArmDiffCm), 1)} cm (${larger} daha büyük)`
    );
  }
  if (
    metrics.leftRightThighDiffCm !== null &&
    Math.abs(metrics.leftRightThighDiffCm) >= 1.5
  ) {
    const larger = metrics.leftRightThighDiffCm > 0 ? 'sağ bacak' : 'sol bacak';
    asymParts.push(
      `bacak farkı ${formatTrNumber(Math.abs(metrics.leftRightThighDiffCm), 1)} cm (${larger} daha büyük)`
    );
  }
  if (asymParts.length > 0) {
    recs.push({
      id: 'bilateral_asymmetry',
      severity: 'warning',
      title: 'Sağ / sol çevre asimetrisi dikkat çekiyor',
      body: `${asymParts.join(' · ')}. Tek taraflı (unilateral) hareketlerle zayıf taraftan başlayıp aynı tekrarı diğer tarafta eşitlemeyi deneyin.`,
    });
  }

  if (
    isPositiveFinite(input.abdomenCm) &&
    isPositiveFinite(input.waistCm) &&
    input.abdomenCm - input.waistCm >= 4
  ) {
    recs.push({
      id: 'abdomen_waist_gap',
      severity: 'info',
      title: `Karın ve bel çevresi farkı ${formatTrNumber(input.abdomenCm - input.waistCm, 1)} cm`,
      body: 'Karın (göbek hizası) ve bel (en ince nokta) ayrı kaydedildi. US Navy erkek hesabında hangi ölçüyü kullandığınızı üstteki Bel / Karın anahtarından değiştirebilirsiniz.',
    });
  }

  return recs;
}

export function computeBodyComposition(
  input: BodyCompositionInput
): BodyCompositionResult {
  const weightKg = isPositiveFinite(input.weightKg)
    ? roundSigned(input.weightKg, 2)
    : null;
  const heightCm = isPositiveFinite(input.heightCm)
    ? roundSigned(input.heightCm, 1)
    : null;
  const enteredBodyFatPercent =
    isPositiveFinite(input.bodyFatPercent) && input.bodyFatPercent <= 75
      ? roundSigned(input.bodyFatPercent, 2)
      : null;

  const usNavy = computeUsNavyBodyFatPercent({
    sex: input.sex,
    heightCm: input.heightCm,
    neckCm: input.neckCm,
    waistCm: input.waistCm,
    abdomenCm: input.abdomenCm,
    hipCm: input.hipCm,
    maleCircumferenceSource: input.maleCircumferenceSource,
  });

  const bodyFatDiffPercent =
    usNavy.value !== null && enteredBodyFatPercent !== null
      ? roundSigned(usNavy.value - enteredBodyFatPercent, 2)
      : null;

  const mode = input.bodyFatSourceMode ?? 'auto';
  let activeBodyFatPercent: number | null = null;
  let activeBodyFatSource: 'us_navy' | 'entered' | null = null;

  if (mode === 'us_navy') {
    if (usNavy.value !== null) {
      activeBodyFatPercent = usNavy.value;
      activeBodyFatSource = 'us_navy';
    }
  } else if (mode === 'entered') {
    if (enteredBodyFatPercent !== null) {
      activeBodyFatPercent = enteredBodyFatPercent;
      activeBodyFatSource = 'entered';
    }
  } else if (usNavy.value !== null) {
    activeBodyFatPercent = usNavy.value;
    activeBodyFatSource = 'us_navy';
  } else if (enteredBodyFatPercent !== null) {
    activeBodyFatPercent = enteredBodyFatPercent;
    activeBodyFatSource = 'entered';
  }

  let fatMassKg: number | null = null;
  let lbmKg: number | null = null;
  let rawFfmi: number | null = null;
  let ffmiHeightAdjustment: number | null = null;
  let normalizedFfmi: number | null = null;
  let ffmiBand: FfmiBandClassification | null = null;

  if (weightKg !== null && activeBodyFatPercent !== null) {
    const rawFatMass = weightKg * (activeBodyFatPercent / 100);
    const rawLbm = weightKg - rawFatMass;
    fatMassKg = roundSigned(rawFatMass, 2);
    lbmKg = roundSigned(rawLbm, 2);

    if (heightCm !== null) {
      const heightM = heightCm / 100;
      const rawFfmiExact = rawLbm / (heightM * heightM);
      const heightAdjExact =
        FFMI_NORMALIZE_SLOPE * (FFMI_NORMALIZE_REF_HEIGHT_M - heightM);
      rawFfmi = roundSigned(rawFfmiExact, 2);
      ffmiHeightAdjustment = roundSigned(heightAdjExact, 2);
      normalizedFfmi = roundSigned(rawFfmiExact + heightAdjExact, 2);
      ffmiBand = classifyFfmiBand(normalizedFfmi);
    }
  }

  // Shoulder/Waist strictly uses shoulderCm and waistCm (NEVER abdomenCm)
  let shoulderWaistRatio: number | null = null;
  let shoulderWaistDelta: number | null = null;
  let targetWaistForRatioCm: number | null = null;
  let targetShoulderForRatioCm: number | null = null;

  if (isPositiveFinite(input.shoulderCm) && isPositiveFinite(input.waistCm)) {
    shoulderWaistRatio = roundSigned(input.shoulderCm / input.waistCm, 2);
    shoulderWaistDelta = roundSigned(
      shoulderWaistRatio - TARGET_SHOULDER_WAIST_RATIO,
      2
    );
    targetWaistForRatioCm = roundSigned(
      input.shoulderCm / TARGET_SHOULDER_WAIST_RATIO,
      1
    );
    targetShoulderForRatioCm = roundSigned(
      input.waistCm * TARGET_SHOULDER_WAIST_RATIO,
      1
    );
  }

  const leftRightArmDiffCm =
    isPositiveFinite(input.leftArmCm) && isPositiveFinite(input.rightArmCm)
      ? roundSigned(input.rightArmCm - input.leftArmCm, 1)
      : null;

  const leftRightThighDiffCm =
    isPositiveFinite(input.leftThighCm) && isPositiveFinite(input.rightThighCm)
      ? roundSigned(input.rightThighCm - input.leftThighCm, 1)
      : null;

  const baseMetrics: Omit<BodyCompositionResult, 'recommendations'> = {
    usNavy,
    enteredBodyFatPercent,
    bodyFatDiffPercent,
    activeBodyFatPercent,
    activeBodyFatSource,
    weightKg,
    heightCm,
    fatMassKg,
    lbmKg,
    rawFfmi,
    ffmiHeightAdjustment,
    normalizedFfmi,
    ffmiBand,
    shoulderWaistRatio,
    shoulderWaistDelta,
    targetWaistForRatioCm,
    targetShoulderForRatioCm,
    leftRightArmDiffCm,
    leftRightThighDiffCm,
  };

  return {
    ...baseMetrics,
    recommendations: buildBodyCompositionRecommendations(input, baseMetrics),
  };
}

function numToDraft(value?: number): string {
  return isPositiveFinite(value) ? String(value) : '';
}

export function measurementToCompositionDraft(
  measurement: BodyMeasurement | null,
  profile: BodyProfile,
  fallbackDate: string
): CompositionFormDraft {
  const safeHeight =
    isPositiveFinite(measurement?.heightCm) && measurement.heightCm >= 100 && measurement.heightCm <= 250
      ? measurement.heightCm
      : isPositiveFinite(profile.heightCm) && profile.heightCm >= 100 && profile.heightCm <= 250
        ? profile.heightCm
        : DEFAULT_HEIGHT_CM;

  const leftArm = measurement?.leftArmCm ?? measurement?.armCm;
  const rightArm = measurement?.rightArmCm ?? measurement?.armCm;
  const leftThigh = measurement?.leftThighCm ?? measurement?.thighCm;
  const rightThigh = measurement?.rightThighCm ?? measurement?.thighCm;

  return {
    date: measurement?.date && isValidDateString(measurement.date) ? measurement.date : fallbackDate,
    heightCm: String(safeHeight),
    weightKg: numToDraft(measurement?.weightKg),
    bodyFatPercent: numToDraft(measurement?.bodyFatPercent),
    neckCm: numToDraft(measurement?.neckCm),
    shoulderCm: numToDraft(measurement?.shoulderCm),
    chestCm: numToDraft(measurement?.chestCm),
    waistCm: numToDraft(measurement?.waistCm),
    abdomenCm: numToDraft(measurement?.abdomenCm),
    hipCm: numToDraft(measurement?.hipCm),
    leftArmCm: numToDraft(leftArm),
    rightArmCm: numToDraft(rightArm),
    leftThighCm: numToDraft(leftThigh),
    rightThighCm: numToDraft(rightThigh),
    notes: measurement?.notes ?? '',
  };
}

function parseOptionalDraftNumber(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const res = parseDecimalInput(trimmed, { allowEmpty: true });
  if (!res.ok || res.value <= 0) return undefined;
  return res.value;
}

export function draftToCompositionInput(
  draft: CompositionFormDraft,
  sex: BiologicalSex,
  options?: {
    maleCircumferenceSource?: MaleCircumferenceSource;
    bodyFatSourceMode?: BodyFatSourceMode;
  }
): BodyCompositionInput {
  return {
    sex,
    heightCm: parseOptionalDraftNumber(draft.heightCm),
    weightKg: parseOptionalDraftNumber(draft.weightKg),
    bodyFatPercent: parseOptionalDraftNumber(draft.bodyFatPercent),
    neckCm: parseOptionalDraftNumber(draft.neckCm),
    shoulderCm: parseOptionalDraftNumber(draft.shoulderCm),
    chestCm: parseOptionalDraftNumber(draft.chestCm),
    waistCm: parseOptionalDraftNumber(draft.waistCm),
    abdomenCm: parseOptionalDraftNumber(draft.abdomenCm),
    hipCm: parseOptionalDraftNumber(draft.hipCm),
    leftArmCm: parseOptionalDraftNumber(draft.leftArmCm),
    rightArmCm: parseOptionalDraftNumber(draft.rightArmCm),
    leftThighCm: parseOptionalDraftNumber(draft.leftThighCm),
    rightThighCm: parseOptionalDraftNumber(draft.rightThighCm),
    maleCircumferenceSource: options?.maleCircumferenceSource,
    bodyFatSourceMode: options?.bodyFatSourceMode,
  };
}

export function validateCompositionDraftForSave(
  draft: CompositionFormDraft
):
  | { ok: true; data: ManualMeasurementInput; heightCm?: number }
  | { ok: false; error: string } {
  const date = draft.date.trim();
  if (!isValidDateString(date)) {
    return { ok: false, error: 'Geçerli bir tarih seçin (YYYY-AA-GG).' };
  }

  const parseField = (
    raw: string,
    label: string,
    bounds?: { min?: number; max?: number }
  ): { ok: true; value?: number } | { ok: false; error: string } => {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: true, value: undefined };
    const parsed = parseDecimalInput(trimmed, { allowEmpty: false });
    if (!parsed.ok || parsed.value <= 0) {
      return {
        ok: false,
        error: `${label} için 0’dan büyük geçerli bir sayı girin.`,
      };
    }
    if (bounds?.min !== undefined && parsed.value < bounds.min) {
      return {
        ok: false,
        error: `${label} en az ${bounds.min} olmalıdır.`,
      };
    }
    if (bounds?.max !== undefined && parsed.value > bounds.max) {
      return {
        ok: false,
        error: `${label} en fazla ${bounds.max} olabilir.`,
      };
    }
    return { ok: true, value: parsed.value };
  };

  const fieldDefs: Array<{
    key: keyof Omit<CompositionFormDraft, 'date' | 'notes'>;
    label: string;
    bounds?: { min?: number; max?: number };
  }> = [
    { key: 'heightCm', label: 'Boy (cm)', bounds: { min: 100, max: 250 } },
    { key: 'weightKg', label: 'Kilo (kg)', bounds: { min: 20, max: 350 } },
    { key: 'bodyFatPercent', label: 'Girilen Yağ (%)', bounds: { min: 1, max: 75 } },
    { key: 'neckCm', label: 'Boyun (cm)', bounds: { min: 15, max: 80 } },
    { key: 'shoulderCm', label: 'Omuz (cm)', bounds: { min: 40, max: 200 } },
    { key: 'chestCm', label: 'Göğüs (cm)', bounds: { min: 40, max: 200 } },
    { key: 'waistCm', label: 'Bel (cm)', bounds: { min: 30, max: 220 } },
    { key: 'abdomenCm', label: 'Karın (cm)', bounds: { min: 30, max: 220 } },
    { key: 'hipCm', label: 'Kalça (cm)', bounds: { min: 40, max: 220 } },
    { key: 'leftArmCm', label: 'Sol Kol (cm)', bounds: { min: 10, max: 80 } },
    { key: 'rightArmCm', label: 'Sağ Kol (cm)', bounds: { min: 10, max: 80 } },
    { key: 'leftThighCm', label: 'Sol Bacak (cm)', bounds: { min: 20, max: 120 } },
    { key: 'rightThighCm', label: 'Sağ Bacak (cm)', bounds: { min: 20, max: 120 } },
  ];

  const values: Partial<Record<(typeof fieldDefs)[number]['key'], number>> = {};
  for (const def of fieldDefs) {
    const res = parseField(draft[def.key], def.label, def.bounds);
    if (!res.ok) return res;
    if (res.value !== undefined) {
      values[def.key] = res.value;
    }
  }

  const metricKeys: Array<keyof typeof values> = [
    'weightKg',
    'bodyFatPercent',
    'neckCm',
    'shoulderCm',
    'chestCm',
    'waistCm',
    'abdomenCm',
    'hipCm',
    'leftArmCm',
    'rightArmCm',
    'leftThighCm',
    'rightThighCm',
  ];

  const hasAnyMetric = metricKeys.some((k) => values[k] !== undefined);
  if (!hasAnyMetric) {
    return { ok: false, error: 'Kaydetmek için en az bir ölçüm değeri girin.' };
  }

  const data: ManualMeasurementInput = {
    date,
    ...(values.heightCm !== undefined ? { heightCm: roundSigned(values.heightCm, 1) } : {}),
    ...(values.weightKg !== undefined ? { weightKg: roundSigned(values.weightKg, 2) } : {}),
    ...(values.bodyFatPercent !== undefined
      ? { bodyFatPercent: roundSigned(values.bodyFatPercent, 2) }
      : {}),
    ...(values.neckCm !== undefined ? { neckCm: roundSigned(values.neckCm, 1) } : {}),
    ...(values.shoulderCm !== undefined ? { shoulderCm: roundSigned(values.shoulderCm, 1) } : {}),
    ...(values.chestCm !== undefined ? { chestCm: roundSigned(values.chestCm, 1) } : {}),
    ...(values.waistCm !== undefined ? { waistCm: roundSigned(values.waistCm, 1) } : {}),
    ...(values.abdomenCm !== undefined ? { abdomenCm: roundSigned(values.abdomenCm, 1) } : {}),
    ...(values.hipCm !== undefined ? { hipCm: roundSigned(values.hipCm, 1) } : {}),
    ...(values.leftArmCm !== undefined ? { leftArmCm: roundSigned(values.leftArmCm, 1) } : {}),
    ...(values.rightArmCm !== undefined ? { rightArmCm: roundSigned(values.rightArmCm, 1) } : {}),
    ...(values.leftThighCm !== undefined ? { leftThighCm: roundSigned(values.leftThighCm, 1) } : {}),
    ...(values.rightThighCm !== undefined ? { rightThighCm: roundSigned(values.rightThighCm, 1) } : {}),
    ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}),
  };

  return { ok: true, data, heightCm: data.heightCm };
}
