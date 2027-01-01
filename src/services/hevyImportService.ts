import type {
  BodyMeasurement,
  UpsertSummary,
  WorkoutSession,
  WorkoutSet,
  WorkoutSetType,
} from '@/types/phase2';
import { isValidDateString } from '@/utils/date';
import { roundMacro } from '@/utils/macros';

const LBS_TO_KG = 0.45359237;
const IN_TO_CM = 2.54;

const MONTH_MAP: Record<string, number> = {
  // English
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
  // Turkish (normalized ASCII-folded)
  oca: 1,
  ocak: 1,
  sub: 2,
  subat: 2,
  mart: 3,
  nis: 4,
  nisan: 4,
  mayis: 5,
  haz: 6,
  haziran: 6,
  tem: 7,
  temmuz: 7,
  agu: 8,
  agustos: 8,
  eyl: 9,
  eylul: 9,
  eki: 10,
  ekim: 10,
  kas: 11,
  kasim: 11,
  ara: 12,
  aralik: 12,
};

const BUILTIN_DATE_NUM_FMT_IDS = new Set<number>([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46,
  47, 50, 51, 52, 53, 54, 55, 56, 57, 58, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81,
]);

export interface ParsedSheet {
  name: string;
  rows: string[][];
  date1904: boolean;
}

export function foldTurkish(raw: string): string {
  return raw
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .replace(/Ğ/g, 'g')
    .replace(/ğ/g, 'g')
    .replace(/Ü/g, 'u')
    .replace(/ü/g, 'u')
    .replace(/Ş/g, 's')
    .replace(/ş/g, 's')
    .replace(/Ö/g, 'o')
    .replace(/ö/g, 'o')
    .replace(/Ç/g, 'c')
    .replace(/ç/g, 'c')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function normalizeHeaderKey(raw: string): string {
  return foldTurkish(raw)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function slugifyIdPart(raw: string): string {
  const folded = foldTurkish(raw)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return folded.slice(0, 48) || 'item';
}

export function parseFlexibleNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== 'string') return null;

  let cleaned = raw
    .replace(/\uFEFF/g, '')
    .replace(/\u00A0/g, ' ')
    .trim();
  if (!cleaned) return null;

  // Remove common trailing/leading units while keeping sign & separators
  cleaned = cleaned
    .replace(/\s*(kg|kgs|lbs?|lb|cm|mm|in|inch|inches|%|dk|min|sn|sec)\.?$/i, '')
    .replace(/\s+/g, '');

  if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned === 'N/A' || cleaned === 'n/a') {
    return null;
  }

  // Only accept numeric strings with optional leading sign, digits, commas, dots
  if (!/^[+-]?[\d.,]+$/.test(cleaned)) {
    // Fallback: extract first numeric token if embedded (e.g. "82,5 kg (~)")
    const match = raw.match(/[+-]?\d+(?:[.,]\d+)*/);
    if (!match) return null;
    cleaned = match[0];
  }

  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');

  let normalized = cleaned;
  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) {
      // 1.250,50 -> 1250.50
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // 1,250.50 -> 1250.50
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    const parts = cleaned.split(',');
    if (parts.length > 2) {
      normalized = cleaned.replace(/,/g, '');
    } else if (parts[1] && parts[1].length === 3 && Number(parts[0]) !== 0) {
      // Ambiguous "1,250" -> thousands separator if 3 digits after comma and >= 1
      normalized = parts.join('');
    } else {
      normalized = cleaned.replace(',', '.');
    }
  } else if (lastDot !== -1) {
    const parts = cleaned.split('.');
    if (parts.length > 2) {
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, '0');
}

function toFullYear(rawYear: number): number {
  if (rawYear < 100) {
    return rawYear >= 70 ? 1900 + rawYear : 2000 + rawYear;
  }
  return rawYear;
}

function formatYmd(year: number, month: number, day: number): string | null {
  const fullYear = toFullYear(year);
  if (fullYear < 1970 || fullYear > 2100) return null;
  const candidate = `${fullYear}-${pad2(month)}-${pad2(day)}`;
  return isValidDateString(candidate) ? candidate : null;
}

function excelSerialToParts(
  serial: number,
  date1904 = false
): { date: string; time?: string } | null {
  if (!Number.isFinite(serial) || serial <= 20000 || serial >= 100000) {
    return null;
  }
  const baseMs = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const wholeDays = Math.floor(serial);
  const frac = serial - wholeDays;
  const totalMinutes = Math.round(frac * 24 * 60);
  const dayCarry = Math.floor(totalMinutes / (24 * 60));
  const remMinutes = totalMinutes % (24 * 60);

  const dt = new Date(baseMs + (wholeDays + dayCarry) * 86400000);
  const date = formatYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  if (!date) return null;

  if (remMinutes > 0 || frac > 1e-6) {
    const hh = Math.floor(remMinutes / 60);
    const mm = remMinutes % 60;
    return { date, time: `${pad2(hh)}:${pad2(mm)}` };
  }
  return { date };
}

function detectPreferMdy(rawDates: readonly string[]): boolean {
  let seenMdyProof = false;
  let seenDmyProof = false;
  const pattern = /^\s*(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/;

  for (const raw of rawDates) {
    const match = raw.match(pattern);
    if (!match) continue;
    const first = Number(match[1]);
    const second = Number(match[2]);
    if (second > 12 && first <= 12) seenMdyProof = true;
    if (first > 12 && second <= 12) seenDmyProof = true;
  }

  return seenMdyProof && !seenDmyProof;
}

export function normalizeImportDate(
  raw: unknown,
  options?: { date1904?: boolean; preferMDY?: boolean }
): string | null {
  if (raw === null || raw === undefined) return null;

  if (typeof raw === 'number') {
    return excelSerialToParts(raw, options?.date1904)?.date ?? null;
  }

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return formatYmd(raw.getFullYear(), raw.getMonth() + 1, raw.getDate());
  }

  if (typeof raw !== 'string') return null;
  const trimmed = raw.replace(/\uFEFF/g, '').trim();
  if (!trimmed) return null;

  // Numeric Excel serial passed as string
  if (/^\d{5}(?:[.,]\d+)?$/.test(trimmed)) {
    const serial = parseFlexibleNumber(trimmed);
    if (serial !== null) {
      return excelSerialToParts(serial, options?.date1904)?.date ?? null;
    }
  }

  // ISO: YYYY-MM-DD or YYYY/MM/DD (optionally with time)
  const isoMatch = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    return formatYmd(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // Numeric slash/dot/dash: DD.MM.YYYY, DD/MM/YYYY, MM/DD/YYYY, DD-MM-YYYY
  const dmyMatch = trimmed.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})(?:\D.*)?$/);
  if (dmyMatch) {
    const a = Number(dmyMatch[1]);
    const b = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (a > 12 && b <= 12) return formatYmd(y, b, a);
    if (b > 12 && a <= 12) return formatYmd(y, a, b);
    return options?.preferMDY ? formatYmd(y, a, b) : formatYmd(y, b, a);
  }

  const folded = foldTurkish(trimmed).replace(/,/g, ' ').replace(/\s+/g, ' ');

  // Day Month Year: "24 Dec 2026 18:30", "5 Ocak 2027", "15 sub 2026"
  const dayMonthMatch = folded.match(/^(\d{1,2})\s+([a-z]+)\s+(\d{2,4})(?:\s.*)?$/);
  if (dayMonthMatch) {
    const month = MONTH_MAP[dayMonthMatch[2] ?? ''];
    if (month) {
      return formatYmd(Number(dayMonthMatch[3]), month, Number(dayMonthMatch[1]));
    }
  }

  // Month Day Year: "Dec 24 2026 6:30 PM", "December 24 2026"
  const monthDayMatch = folded.match(/^([a-z]+)\s+(\d{1,2})\s+(\d{2,4})(?:\s.*)?$/);
  if (monthDayMatch) {
    const month = MONTH_MAP[monthDayMatch[1] ?? ''];
    if (month) {
      return formatYmd(Number(monthDayMatch[3]), month, Number(monthDayMatch[2]));
    }
  }

  return null;
}

export function extractTimeFromRawDate(raw: unknown): string | undefined {
  if (typeof raw === 'number') {
    return excelSerialToParts(raw)?.time;
  }
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (/^\d{5}(?:[.,]\d+)?$/.test(trimmed)) {
    const serial = parseFlexibleNumber(trimmed);
    if (serial !== null) return excelSerialToParts(serial)?.time;
  }

  // 12-hour AM/PM time e.g. "6:30 PM"
  const ampmMatch = trimmed.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)\b/i);
  if (ampmMatch) {
    let hh = Number(ampmMatch[1]);
    const mm = Number(ampmMatch[2]);
    const period = ampmMatch[3]?.toLowerCase();
    if (hh >= 1 && hh <= 12 && mm >= 0 && mm < 60) {
      if (period === 'pm' && hh !== 12) hh += 12;
      if (period === 'am' && hh === 12) hh = 0;
      return `${pad2(hh)}:${pad2(mm)}`;
    }
  }

  // 24-hour time e.g. "18:30" or "T18:30:00"
  const h24Match = trimmed.match(/(?:^|[T\s,])(\d{1,2}):(\d{2})(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?$/i);
  if (h24Match) {
    const hh = Number(h24Match[1]);
    const mm = Number(h24Match[2]);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm < 60) {
      return `${pad2(hh)}:${pad2(mm)}`;
    }
  }

  return undefined;
}

function detectDelimiter(text: string): ',' | ';' | '\t' {
  const sampleLines = text
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 5);

  const counts = { ',': 0, ';': 0, '\t': 0 };
  for (const line of sampleLines) {
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (!inQuotes && (ch === ',' || ch === ';' || ch === '\t')) {
        counts[ch] += 1;
      }
    }
  }

  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';';
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t';
  return ',';
}

export function parseCsvMatrix(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  if (!text.trim()) return [];

  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

// --- Zero-dependency XLSX (ZIP + OOXML) parser ---

interface ZipEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  localHeaderOffset: number;
}

function readUint16LE(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readUint32LE(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function readZipDirectory(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');

  // Find End of Central Directory signature 0x06054b50 from end
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
    if (readUint32LE(view, i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Geçersiz XLSX dosyası: ZIP dizini bulunamadı.');
  }

  const totalEntries = readUint16LE(view, eocdOffset + 10);
  const cdOffset = readUint32LE(view, eocdOffset + 16);
  const entries: ZipEntry[] = [];

  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > bytes.length || readUint32LE(view, cursor) !== 0x02014b50) {
      break;
    }
    const compressionMethod = readUint16LE(view, cursor + 10);
    const compressedSize = readUint32LE(view, cursor + 20);
    const fileNameLen = readUint16LE(view, cursor + 28);
    const extraLen = readUint16LE(view, cursor + 30);
    const commentLen = readUint16LE(view, cursor + 32);
    const localHeaderOffset = readUint32LE(view, cursor + 42);
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + fileNameLen);
    const name = decoder.decode(nameBytes);

    entries.push({
      name,
      compressionMethod,
      compressedSize,
      localHeaderOffset,
    });

    cursor += 46 + fileNameLen + extraLen + commentLen;
  }

  return entries;
}

async function inflateDeflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Tarayıcınız XLSX açma (DecompressionStream) özelliğini desteklemiyor. Lütfen CSV olarak dışa aktarın.');
  }

  const exactChunk = Uint8Array.from(compressed);
  const stream = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(exactChunk);
      controller.close();
    },
  }).pipeThrough(new DecompressionStream('deflate-raw'));

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function extractZipEntryBytes(
  zipBytes: Uint8Array,
  entry: ZipEntry
): Promise<Uint8Array> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const offset = entry.localHeaderOffset;
  if (offset + 30 > zipBytes.length || readUint32LE(view, offset) !== 0x04034b50) {
    throw new Error(`XLSX içeriği okunamadı: ${entry.name}`);
  }

  const fileNameLen = readUint16LE(view, offset + 26);
  const extraLen = readUint16LE(view, offset + 28);
  const dataStart = offset + 30 + fileNameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > zipBytes.length) {
    throw new Error(`XLSX dosya boyutu bozuk: ${entry.name}`);
  }

  const payload = zipBytes.subarray(dataStart, dataEnd);
  if (entry.compressionMethod === 0) {
    return Uint8Array.from(payload);
  }
  if (entry.compressionMethod === 8) {
    return inflateDeflateRaw(payload);
  }
  throw new Error(`Desteklenmeyen XLSX sıkıştırma yöntemi (${entry.compressionMethod}).`);
}

function decodeXmlEntities(raw: string): string {
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity: string) => {
    switch (entity) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default: {
        if (entity.startsWith('#x')) {
          const code = Number.parseInt(entity.slice(2), 16);
          return Number.isFinite(code) ? String.fromCodePoint(code) : match;
        }
        if (entity.startsWith('#')) {
          const code = Number.parseInt(entity.slice(1), 10);
          return Number.isFinite(code) ? String.fromCodePoint(code) : match;
        }
        return match;
      }
    }
  });
}

function getXmlAttr(attrString: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = attrString.match(new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  if (!match) return undefined;
  return decodeXmlEntities(match[1] ?? match[2] ?? '');
}

function colRefToIndex(cellRef: string): number {
  const letters = cellRef.match(/^[A-Za-z]+/)?.[0];
  if (!letters) return -1;
  let index = 0;
  for (let i = 0; i < letters.length; i += 1) {
    index = index * 26 + (letters.toUpperCase().charCodeAt(i) - 64);
  }
  return index - 1;
}

function isCustomDateFormatCode(formatCode: string): boolean {
  const cleaned = formatCode
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '')
    .toLowerCase();
  if (!/[ymdhisg]/.test(cleaned)) return false;
  // Exclude pure elapsed/percentage/numeric codes
  if (/^[0#.,%\s+-]+$/.test(cleaned)) return false;
  return /(yy|yyyy|mm|dd|ddd|mmm|hh|ss|d\/m|m\/d|d\.m|y-m)/.test(cleaned);
}

function parseSharedStringsXml(xml: string): string[] {
  const result: string[] = [];
  const siRegex = /<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>/g;
  let siMatch: RegExpExecArray | null;

  while ((siMatch = siRegex.exec(xml)) !== null) {
    const inner = (siMatch[1] ?? '').replace(
      /<(?:\w+:)?rPh(?:\s[^>]*)?>[\s\S]*?<\/(?:\w+:)?rPh>/g,
      ''
    );
    const tRegex = /<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g;
    let text = '';
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      text += decodeXmlEntities(tMatch[1] ?? '');
    }
    result.push(text);
  }

  return result;
}

function parseDateStyleIndices(stylesXml: string | null): Set<number> {
  const dateStyleIndices = new Set<number>();
  if (!stylesXml) return dateStyleIndices;

  const customDateFmtIds = new Set<number>();
  const numFmtRegex = /<(?:\w+:)?numFmt\b([^>]*?)\/?>/g;
  let nfMatch: RegExpExecArray | null;
  while ((nfMatch = numFmtRegex.exec(stylesXml)) !== null) {
    const attrs = nfMatch[1] ?? '';
    const id = Number(getXmlAttr(attrs, 'numFmtId'));
    const code = getXmlAttr(attrs, 'formatCode') ?? '';
    if (Number.isFinite(id) && isCustomDateFormatCode(code)) {
      customDateFmtIds.add(id);
    }
  }

  const cellXfsMatch = stylesXml.match(
    /<(?:\w+:)?cellXfs(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?cellXfs>/
  );
  if (!cellXfsMatch) return dateStyleIndices;

  const xfRegex = /<(?:\w+:)?xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/(?:\w+:)?xf>)/g;
  let xfIndex = 0;
  let xfMatch: RegExpExecArray | null;
  const xfsBody = cellXfsMatch[1] ?? '';
  while ((xfMatch = xfRegex.exec(xfsBody)) !== null) {
    const attrs = xfMatch[1] ?? '';
    const numFmtId = Number(getXmlAttr(attrs, 'numFmtId'));
    if (
      Number.isFinite(numFmtId) &&
      (BUILTIN_DATE_NUM_FMT_IDS.has(numFmtId) || customDateFmtIds.has(numFmtId))
    ) {
      dateStyleIndices.add(xfIndex);
    }
    xfIndex += 1;
  }

  return dateStyleIndices;
}

function resolveZipTarget(basePath: string, target: string): string {
  const normalized = target.replace(/\\/g, '/');
  if (normalized.startsWith('/')) {
    return normalized.replace(/^\/+/, '');
  }
  const baseParts = basePath.split('/').slice(0, -1);
  for (const part of normalized.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') baseParts.pop();
    else baseParts.push(part);
  }
  return baseParts.join('/');
}

function parseWorksheetXml(
  xml: string,
  sharedStrings: readonly string[],
  dateStyleIndices: ReadonlySet<number>,
  date1904: boolean
): string[][] {
  const rows: string[][] = [];
  const rowRegex = /<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowRegex.exec(xml)) !== null) {
    const rowBody = rowMatch[1] ?? '';
    const cells: string[] = [];
    let fallbackCol = 0;
    const cellRegex = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
    let cellMatch: RegExpExecArray | null;

    while ((cellMatch = cellRegex.exec(rowBody)) !== null) {
      const attrs = cellMatch[1] ?? '';
      const inner = cellMatch[2] ?? '';
      const ref = getXmlAttr(attrs, 'r');
      const colIdx = ref ? colRefToIndex(ref) : fallbackCol;
      const targetIdx = colIdx >= 0 ? colIdx : fallbackCol;
      fallbackCol = targetIdx + 1;

      const cellType = getXmlAttr(attrs, 't') ?? '';
      const styleIdx = Number(getXmlAttr(attrs, 's'));

      let value = '';
      if (cellType === 'inlineStr') {
        const tRegex = /<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g;
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tRegex.exec(inner)) !== null) {
          value += decodeXmlEntities(tMatch[1] ?? '');
        }
      } else {
        const vMatch = inner.match(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/);
        const rawVal = vMatch ? decodeXmlEntities(vMatch[1] ?? '') : '';

        if (cellType === 's') {
          const strIdx = Number(rawVal);
          value = Number.isInteger(strIdx) ? (sharedStrings[strIdx] ?? '') : rawVal;
        } else if (cellType === 'b') {
          value = rawVal === '1' ? 'TRUE' : 'FALSE';
        } else if (
          cellType !== 'str' &&
          cellType !== 'e' &&
          rawVal !== '' &&
          Number.isFinite(styleIdx) &&
          dateStyleIndices.has(styleIdx)
        ) {
          const serial = Number(rawVal);
          const parsed = excelSerialToParts(serial, date1904);
          value = parsed ? (parsed.time ? `${parsed.date} ${parsed.time}` : parsed.date) : rawVal;
        } else {
          value = rawVal;
        }
      }

      while (cells.length <= targetIdx) cells.push('');
      cells[targetIdx] = value.trim();
    }

    if (cells.some((c) => c.length > 0)) {
      rows.push(cells);
    }
  }

  return rows;
}

export async function parseXlsxSheets(
  buffer: ArrayBuffer | Uint8Array
): Promise<ParsedSheet[]> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 4) {
    throw new Error('Seçilen XLSX dosyası boş veya bozuk.');
  }

  // Legacy OLE2 .xls signature
  if (
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  ) {
    throw new Error(
      'Eski .xls formatı desteklenmiyor. Lütfen dosyayı .xlsx veya .csv olarak kaydedin.'
    );
  }

  // ZIP local header signature check (PK..)
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error('Seçilen dosya geçerli bir .xlsx arşivi değil.');
  }

  const entries = readZipDirectory(bytes);
  const entryMap = new Map<string, ZipEntry>();
  for (const entry of entries) {
    entryMap.set(entry.name.toLowerCase(), entry);
  }

  const decoder = new TextDecoder('utf-8');
  const readEntryText = async (path: string): Promise<string | null> => {
    const found = entryMap.get(path.toLowerCase());
    if (!found) return null;
    const raw = await extractZipEntryBytes(bytes, found);
    return decoder.decode(raw);
  };

  const sharedStringsXml = await readEntryText('xl/sharedStrings.xml');
  const sharedStrings = sharedStringsXml ? parseSharedStringsXml(sharedStringsXml) : [];

  const stylesXml = await readEntryText('xl/styles.xml');
  const dateStyleIndices = parseDateStyleIndices(stylesXml);

  const workbookXml = await readEntryText('xl/workbook.xml');
  const date1904 = Boolean(
    workbookXml && /date1904\s*=\s*(?:"1"|"true"|'1'|'true')/i.test(workbookXml)
  );

  const relsXml = await readEntryText('xl/_rels/workbook.xml.rels');
  const relTargets = new Map<string, string>();
  if (relsXml) {
    const relRegex = /<(?:\w+:)?Relationship\b([^>]*?)\/?>/g;
    let relMatch: RegExpExecArray | null;
    while ((relMatch = relRegex.exec(relsXml)) !== null) {
      const attrs = relMatch[1] ?? '';
      const id = getXmlAttr(attrs, 'Id');
      const target = getXmlAttr(attrs, 'Target');
      if (id && target) {
        relTargets.set(id, resolveZipTarget('xl/workbook.xml', target));
      }
    }
  }

  const sheetDefs: Array<{ name: string; path: string }> = [];
  if (workbookXml) {
    const sheetRegex = /<(?:\w+:)?sheet\b([^>]*?)\/?>/g;
    let sheetMatch: RegExpExecArray | null;
    while ((sheetMatch = sheetRegex.exec(workbookXml)) !== null) {
      const attrs = sheetMatch[1] ?? '';
      const name = getXmlAttr(attrs, 'name') ?? `Sayfa ${sheetDefs.length + 1}`;
      const rId = getXmlAttr(attrs, 'r:id') ?? getXmlAttr(attrs, 'id');
      const mappedPath = rId ? relTargets.get(rId) : undefined;
      if (mappedPath) {
        sheetDefs.push({ name, path: mappedPath });
      }
    }
  }

  if (sheetDefs.length === 0) {
    const fallbackSheets = entries
      .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of fallbackSheets) {
      sheetDefs.push({
        name: entry.name.split('/').pop() ?? entry.name,
        path: entry.name,
      });
    }
  }

  const sheets: ParsedSheet[] = [];
  for (const def of sheetDefs) {
    const xml = await readEntryText(def.path);
    if (!xml) continue;
    const rows = parseWorksheetXml(xml, sharedStrings, dateStyleIndices, date1904);
    if (rows.length > 0) {
      sheets.push({ name: def.name, rows, date1904 });
    }
  }

  return sheets;
}

// --- Workout row parser ---

type WorkoutField =
  | 'date'
  | 'title'
  | 'exercise'
  | 'setIndex'
  | 'setsCount'
  | 'setType'
  | 'weightKg'
  | 'weightLbs'
  | 'reps'
  | 'volume'
  | 'duration'
  | 'rpe';

const WORKOUT_HEADER_ALIASES: Record<WorkoutField, string[]> = {
  date: [
    'start time',
    'starttime',
    'date',
    'workout date',
    'tarih',
    'idman tarihi',
    'antrenman tarihi',
    'baslangic',
    'baslangic zamani',
    'gun',
  ],
  title: [
    'title',
    'workout title',
    'workout name',
    'workout',
    'program',
    'rutin',
    'baslik',
    'idman',
    'antrenman',
    'antrenman adi',
    'idman adi',
    'session',
  ],
  exercise: [
    'exercise title',
    'exercise name',
    'exercise',
    'hareket',
    'hareket adi',
    'egzersiz',
    'egzersiz adi',
  ],
  setIndex: ['set index', 'set order', 'set no', 'set number', 'set sirasi', 'sira'],
  setsCount: ['sets', 'set count', 'set sayisi', 'toplam set'],
  setType: ['set type', 'set tipi', 'set turu', 'type', 'tip', 'tur'],
  weightKg: [
    'weight kg',
    'agirlik kg',
    'kilo kg',
    'weight',
    'agirlik',
    'kilo',
    'yuk',
    'yuk kg',
  ],
  weightLbs: ['weight lbs', 'weight lb', 'agirlik lbs', 'agirlik lb'],
  reps: ['reps', 'rep', 'tekrar', 'tekrar sayisi'],
  volume: ['volume kg', 'volume', 'hacim kg', 'hacim', 'total volume', 'toplam hacim'],
  duration: ['duration', 'duration min', 'duration minutes', 'sure', 'sure dk', 'dakika'],
  rpe: ['rpe', 'zorluk'],
};

function matchWorkoutField(headerCell: string): WorkoutField | null {
  const key = normalizeHeaderKey(headerCell);
  if (!key) return null;

  const exactOrder: WorkoutField[] = [
    'weightLbs',
    'weightKg',
    'setIndex',
    'setsCount',
    'setType',
    'exercise',
    'title',
    'date',
    'reps',
    'volume',
    'duration',
    'rpe',
  ];

  for (const field of exactOrder) {
    if (WORKOUT_HEADER_ALIASES[field].includes(key)) {
      return field;
    }
  }

  // Fuzzy prefix/substring checks for annotated headers like "Weight (kg)" or "Tarih / Gün"
  if (key.includes('lbs') || /\blb\b/.test(key)) return 'weightLbs';
  if (key.includes('weight') || key.includes('agirlik') || key.includes('yuk')) return 'weightKg';
  if (key.includes('exercise') || key.includes('hareket') || key.includes('egzersiz')) {
    return 'exercise';
  }
  if (key.includes('set index') || key.includes('set order') || key.includes('set no')) {
    return 'setIndex';
  }
  if (key.includes('set type') || key.includes('set tipi') || key.includes('set turu')) {
    return 'setType';
  }
  if (key === 'set' || key.includes('set sayisi')) return 'setsCount';
  if (key.includes('rep') || key.includes('tekrar')) return 'reps';
  if (key.includes('volume') || key.includes('hacim')) return 'volume';
  if (key.includes('duration') || key.includes('sure')) return 'duration';
  if (key.includes('rpe')) return 'rpe';
  if (key.includes('start time') || key.includes('tarih') || key.includes('date')) return 'date';
  if (key.includes('title') || key.includes('antrenman') || key.includes('idman')) return 'title';

  return null;
}

function parseSetType(raw: string): WorkoutSetType {
  const key = normalizeHeaderKey(raw);
  if (key.includes('warm') || key.includes('isin')) return 'warmup';
  if (key.includes('drop')) return 'dropset';
  if (key.includes('fail') || key.includes('tuken')) return 'failure';
  return 'normal';
}

function parseDurationMinutes(raw: string): number | undefined {
  if (!raw.trim()) return undefined;
  const hMatch = raw.match(/(\d+)\s*(?:h|sa|saat)/i);
  const mMatch = raw.match(/(\d+)\s*(?:m|min|dk|dakika)/i);
  if (hMatch || mMatch) {
    const mins = (hMatch ? Number(hMatch[1]) * 60 : 0) + (mMatch ? Number(mMatch[1]) : 0);
    return mins > 0 ? mins : undefined;
  }
  const num = parseFlexibleNumber(raw);
  if (num === null || num <= 0) return undefined;
  return num > 600 ? Math.round(num / 60) : Math.round(num);
}

function recalculateSessionTotals(session: WorkoutSession): WorkoutSession {
  const workingSets = session.sets.filter((s) => s.setType !== 'warmup');
  const activeSets = workingSets.length > 0 ? workingSets : session.sets;
  const totalVolumeKg = roundMacro(
    activeSets.reduce((sum, s) => sum + Math.max(0, s.volumeKg), 0),
    1
  );
  const uniqueExercises = new Set(
    session.sets.map((s) => normalizeHeaderKey(s.exerciseName)).filter(Boolean)
  );
  return {
    ...session,
    totalVolumeKg,
    totalSets: activeSets.length,
    exerciseCount: uniqueExercises.size,
  };
}

export function parseWorkoutRows(
  rows: readonly (readonly string[])[],
  options?: { sourceFile?: string; date1904?: boolean }
): WorkoutSession[] {
  if (rows.length < 2) return [];

  let bestHeaderIdx = -1;
  let bestScore = -1;
  let bestColMap = new Map<WorkoutField, number>();

  const scanLimit = Math.min(10, rows.length);
  for (let r = 0; r < scanLimit; r += 1) {
    const row = rows[r] ?? [];
    const colMap = new Map<WorkoutField, number>();
    row.forEach((cell, idx) => {
      const field = matchWorkoutField(cell);
      if (field && !colMap.has(field)) {
        colMap.set(field, idx);
      }
    });

    if (!colMap.has('date')) continue;
    const hasWorkoutSpecificCol =
      colMap.has('exercise') ||
      colMap.has('title') ||
      colMap.has('reps') ||
      colMap.has('setsCount') ||
      colMap.has('setIndex') ||
      colMap.has('setType') ||
      colMap.has('volume') ||
      colMap.has('duration') ||
      colMap.has('rpe');
    if (!hasWorkoutSpecificCol) continue;

    const score =
      colMap.size +
      (colMap.has('exercise') ? 3 : 0) +
      (colMap.has('weightKg') || colMap.has('weightLbs') ? 2 : 0) +
      (colMap.has('reps') ? 2 : 0) +
      (colMap.has('title') ? 1 : 0);

    if (score > bestScore) {
      bestScore = score;
      bestHeaderIdx = r;
      bestColMap = colMap;
    }
  }

  if (bestHeaderIdx === -1) return [];

  const dateCol = bestColMap.get('date')!;
  const rawDateSamples = rows
    .slice(bestHeaderIdx + 1)
    .map((r) => r[dateCol] ?? '')
    .filter(Boolean);
  const preferMDY = detectPreferMdy(rawDateSamples);

  const sessionsMap = new Map<string, WorkoutSession>();
  const exerciseSeqCounter = new Map<string, number>();

  const readCell = (row: readonly string[], field: WorkoutField): string => {
    const idx = bestColMap.get(field);
    return idx === undefined ? '' : (row[idx] ?? '').trim();
  };

  for (let r = bestHeaderIdx + 1; r < rows.length; r += 1) {
    const row = rows[r] ?? [];
    const rawDate = readCell(row, 'date');
    const date = normalizeImportDate(rawDate, { date1904: options?.date1904, preferMDY });
    if (!date) continue;

    const startTime = extractTimeFromRawDate(rawDate);
    const title = readCell(row, 'title') || 'Antrenman';
    const durationMinutes = parseDurationMinutes(readCell(row, 'duration'));

    const sessionKeyParts = [date, slugifyIdPart(title)];
    if (startTime) {
      sessionKeyParts.push(startTime.replace(':', ''));
    }
    const sessionId = `wk_${sessionKeyParts.join('_')}`;

    let session = sessionsMap.get(sessionId);
    if (!session) {
      session = {
        id: sessionId,
        date,
        title,
        startTime,
        durationMinutes,
        sets: [],
        totalVolumeKg: 0,
        totalSets: 0,
        exerciseCount: 0,
        sourceFile: options?.sourceFile,
      };
      sessionsMap.set(sessionId, session);
    } else if (durationMinutes && !session.durationMinutes) {
      session.durationMinutes = durationMinutes;
    }

    const exerciseName = readCell(row, 'exercise');
    if (!exerciseName) {
      // Day-only workout entry still marks the date as a training day
      continue;
    }

    const setType = parseSetType(readCell(row, 'setType'));
    const weightKgRaw = parseFlexibleNumber(readCell(row, 'weightKg'));
    const weightLbsRaw = parseFlexibleNumber(readCell(row, 'weightLbs'));
    let weightKg = 0;
    if (weightKgRaw !== null && weightKgRaw >= 0) {
      weightKg = roundMacro(weightKgRaw, 1);
    } else if (weightLbsRaw !== null && weightLbsRaw >= 0) {
      weightKg = roundMacro(weightLbsRaw * LBS_TO_KG, 1);
    }

    const repsRaw = parseFlexibleNumber(readCell(row, 'reps'));
    const reps = repsRaw !== null && repsRaw > 0 ? Math.round(repsRaw) : 0;

    const volumeRaw = parseFlexibleNumber(readCell(row, 'volume'));
    const setsCountRaw = parseFlexibleNumber(readCell(row, 'setsCount'));
    const hasExplicitSetIndex = Boolean(readCell(row, 'setIndex'));
    const rpeRaw = parseFlexibleNumber(readCell(row, 'rpe'));
    const rpe = rpeRaw !== null && rpeRaw > 0 && rpeRaw <= 10 ? roundMacro(rpeRaw, 1) : undefined;

    const normExercise = slugifyIdPart(exerciseName);
    const seqKey = `${sessionId}::${normExercise}`;
    const explicitSetIndex = hasExplicitSetIndex
      ? parseFlexibleNumber(readCell(row, 'setIndex'))
      : null;

    const expandedCount =
      !hasExplicitSetIndex && setsCountRaw !== null && setsCountRaw > 1 && setsCountRaw <= 30
        ? Math.round(setsCountRaw)
        : 1;

    for (let k = 0; k < expandedCount; k += 1) {
      const nextSeq = (exerciseSeqCounter.get(seqKey) ?? 0) + 1;
      const setIndex =
        expandedCount === 1 && explicitSetIndex !== null && explicitSetIndex >= 0
          ? Math.round(explicitSetIndex) + (explicitSetIndex === 0 ? 1 : 0)
          : nextSeq;
      exerciseSeqCounter.set(seqKey, Math.max(nextSeq, setIndex));

      const baseVolume =
        volumeRaw !== null && volumeRaw >= 0
          ? roundMacro(expandedCount > 1 ? volumeRaw / expandedCount : volumeRaw, 1)
          : roundMacro(weightKg * reps, 1);

      const setId = `${sessionId}::${normExercise}::${setIndex}::${setType}`;
      const existingIdx = session.sets.findIndex((s) => s.id === setId);
      const setRecord: WorkoutSet = {
        id: setId,
        exerciseName,
        setIndex,
        setType,
        weightKg,
        reps,
        volumeKg: baseVolume,
        ...(rpe !== undefined ? { rpe } : {}),
      };

      if (existingIdx >= 0) {
        session.sets[existingIdx] = setRecord;
      } else {
        session.sets.push(setRecord);
      }
    }
  }

  return Array.from(sessionsMap.values())
    .map(recalculateSessionTotals)
    .sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return (b.startTime ?? '').localeCompare(a.startTime ?? '');
    });
}

// --- Measurement row parser ---

type MeasurementMetricField =
  | 'weightKg'
  | 'waistCm'
  | 'bodyFatPercent'
  | 'chestCm'
  | 'hipCm'
  | 'neckCm'
  | 'armCm'
  | 'thighCm';

type MeasurementHeaderField =
  | 'date'
  | 'metricName'
  | 'metricValue'
  | 'weightLbs'
  | 'waistIn'
  | 'notes'
  | MeasurementMetricField;

const MEASUREMENT_HEADER_ALIASES: Record<MeasurementHeaderField, string[]> = {
  date: ['date', 'tarih', 'olcum tarihi', 'gun', 'day', 'time', 'zaman'],
  metricName: ['metric', 'olcum', 'olcum tipi', 'olcum adi', 'parametre', 'tip', 'tur', 'alan', 'name'],
  metricValue: ['value', 'deger', 'sonuc', 'olcum degeri', 'val'],
  weightKg: [
    'weight kg',
    'body weight kg',
    'bodyweight kg',
    'weight',
    'body weight',
    'bodyweight',
    'kilo kg',
    'kilo',
    'agirlik',
    'vucut agirligi',
  ],
  weightLbs: ['weight lbs', 'weight lb', 'kilo lbs', 'kilo lb'],
  waistCm: ['waist cm', 'waist', 'bel cm', 'bel', 'bel cevresi', 'bel cevresi cm'],
  waistIn: ['waist in', 'waist inch', 'bel in'],
  bodyFatPercent: [
    'body fat',
    'body fat percent',
    'body fat %',
    'fat %',
    'yag orani',
    'yag orani %',
    'vucut yag orani',
    'vucut yagi',
    'yag yuzdesi',
  ],
  chestCm: ['chest cm', 'chest', 'gogus cm', 'gogus', 'gogus cevresi'],
  hipCm: ['hip cm', 'hip', 'hips cm', 'hips', 'kalca cm', 'kalca', 'kalca cevresi'],
  neckCm: ['neck cm', 'neck', 'boyun cm', 'boyun', 'boyun cevresi'],
  armCm: ['arm cm', 'arm', 'biceps cm', 'biceps', 'kol cm', 'kol', 'kol cevresi'],
  thighCm: ['thigh cm', 'thigh', 'bacak cm', 'bacak', 'uyluk cm', 'uyluk'],
  notes: ['notes', 'note', 'not', 'notlar', 'aciklama'],
};

function matchMeasurementField(headerCell: string): MeasurementHeaderField | null {
  const key = normalizeHeaderKey(headerCell);
  if (!key) return null;

  const order: MeasurementHeaderField[] = [
    'weightLbs',
    'waistIn',
    'weightKg',
    'waistCm',
    'bodyFatPercent',
    'chestCm',
    'hipCm',
    'neckCm',
    'armCm',
    'thighCm',
    'metricName',
    'metricValue',
    'notes',
    'date',
  ];

  for (const field of order) {
    if (MEASUREMENT_HEADER_ALIASES[field].includes(key)) {
      return field;
    }
  }

  if (key.includes('lbs') || /\blb\b/.test(key)) return 'weightLbs';
  if (key.includes('waist') || key.includes('bel')) {
    return key.includes('inch') || /\bin\b/.test(key) ? 'waistIn' : 'waistCm';
  }
  if (key.includes('weight') || key.includes('kilo') || key.includes('agirlik')) return 'weightKg';
  if (key.includes('yag') || key.includes('body fat') || key.includes('fat pct')) {
    return 'bodyFatPercent';
  }
  if (key.includes('gogus') || key.includes('chest')) return 'chestCm';
  if (key.includes('kalca') || key.includes('hip')) return 'hipCm';
  if (key.includes('boyun') || key.includes('neck')) return 'neckCm';
  if (key.includes('biceps') || key.includes('kol') || key.includes('arm')) return 'armCm';
  if (key.includes('bacak') || key.includes('uyluk') || key.includes('thigh')) return 'thighCm';
  if (key.includes('tarih') || key.includes('date')) return 'date';
  if (key.includes('not') || key.includes('aciklama')) return 'notes';
  if (key.includes('deger') || key.includes('value')) return 'metricValue';
  if (key.includes('olcum') || key.includes('parametre') || key.includes('metric')) {
    return 'metricName';
  }

  return null;
}

function assignMeasurementMetric(
  target: BodyMeasurement,
  field: MeasurementHeaderField,
  rawValue: string
): boolean {
  const num = parseFlexibleNumber(rawValue);
  if (num === null || num <= 0) return false;

  switch (field) {
    case 'weightKg':
      target.weightKg = roundMacro(num, 2);
      return true;
    case 'weightLbs':
      target.weightKg = roundMacro(num * LBS_TO_KG, 2);
      return true;
    case 'waistCm':
      target.waistCm = roundMacro(num, 1);
      return true;
    case 'waistIn':
      target.waistCm = roundMacro(num * IN_TO_CM, 1);
      return true;
    case 'bodyFatPercent':
      if (num > 75) return false;
      target.bodyFatPercent = roundMacro(num, 1);
      return true;
    case 'chestCm':
      target.chestCm = roundMacro(num, 1);
      return true;
    case 'hipCm':
      target.hipCm = roundMacro(num, 1);
      return true;
    case 'neckCm':
      target.neckCm = roundMacro(num, 1);
      return true;
    case 'armCm':
      target.armCm = roundMacro(num, 1);
      return true;
    case 'thighCm':
      target.thighCm = roundMacro(num, 1);
      return true;
    default:
      return false;
  }
}

const METRIC_FIELDS: readonly MeasurementMetricField[] = [
  'weightKg',
  'waistCm',
  'bodyFatPercent',
  'chestCm',
  'hipCm',
  'neckCm',
  'armCm',
  'thighCm',
];

function hasAnyMeasurementValue(record: BodyMeasurement): boolean {
  return METRIC_FIELDS.some((field) => record[field] !== undefined);
}

export function parseMeasurementRows(
  rows: readonly (readonly string[])[],
  options?: { date1904?: boolean }
): BodyMeasurement[] {
  if (rows.length < 2) return [];

  let bestHeaderIdx = -1;
  let bestScore = -1;
  let bestColMap = new Map<MeasurementHeaderField, number>();

  const scanLimit = Math.min(10, rows.length);
  for (let r = 0; r < scanLimit; r += 1) {
    const row = rows[r] ?? [];
    const colMap = new Map<MeasurementHeaderField, number>();
    row.forEach((cell, idx) => {
      const field = matchMeasurementField(cell);
      if (field && !colMap.has(field)) {
        colMap.set(field, idx);
      }
    });

    if (!colMap.has('date')) continue;
    const isTall = colMap.has('metricName') && colMap.has('metricValue');
    const wideMetricCount = Array.from(colMap.keys()).filter(
      (k) =>
        k !== 'date' && k !== 'notes' && k !== 'metricName' && k !== 'metricValue'
    ).length;

    if (!isTall && wideMetricCount === 0) continue;

    const score = wideMetricCount * 2 + (isTall ? 4 : 0) + colMap.size;
    if (score > bestScore) {
      bestScore = score;
      bestHeaderIdx = r;
      bestColMap = colMap;
    }
  }

  if (bestHeaderIdx === -1) return [];

  const dateCol = bestColMap.get('date')!;
  const rawDateSamples = rows
    .slice(bestHeaderIdx + 1)
    .map((r) => r[dateCol] ?? '')
    .filter(Boolean);
  const preferMDY = detectPreferMdy(rawDateSamples);

  const byDate = new Map<string, BodyMeasurement>();

  for (let r = bestHeaderIdx + 1; r < rows.length; r += 1) {
    const row = rows[r] ?? [];
    const rawDate = row[dateCol] ?? '';
    const date = normalizeImportDate(rawDate, { date1904: options?.date1904, preferMDY });
    if (!date) continue;

    let record = byDate.get(date);
    if (!record) {
      record = { id: `meas_${date}`, date };
    }

    let updatedAny = false;

    const metricNameIdx = bestColMap.get('metricName');
    const metricValIdx = bestColMap.get('metricValue');
    if (metricNameIdx !== undefined && metricValIdx !== undefined) {
      const metricLabel = row[metricNameIdx] ?? '';
      const rawVal = row[metricValIdx] ?? '';
      const resolvedField = matchMeasurementField(metricLabel);
      if (resolvedField && assignMeasurementMetric(record, resolvedField, rawVal)) {
        updatedAny = true;
      }
    }

    for (const [field, colIdx] of bestColMap.entries()) {
      if (field === 'date' || field === 'metricName' || field === 'metricValue') {
        continue;
      }
      const cell = (row[colIdx] ?? '').trim();
      if (!cell) continue;
      if (field === 'notes') {
        record.notes = cell;
      } else if (assignMeasurementMetric(record, field, cell)) {
        updatedAny = true;
      }
    }

    if (updatedAny || hasAnyMeasurementValue(record)) {
      if (hasAnyMeasurementValue(record)) {
        byDate.set(date, record);
      }
    }
  }

  return Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
}

// --- Dedupe / Upsert merge helpers ---

function areSetsEqual(a: readonly WorkoutSet[], b: readonly WorkoutSet[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const sa = a[i]!;
    const sb = b[i]!;
    if (
      sa.id !== sb.id ||
      sa.exerciseName !== sb.exerciseName ||
      sa.setIndex !== sb.setIndex ||
      sa.setType !== sb.setType ||
      sa.weightKg !== sb.weightKg ||
      sa.reps !== sb.reps ||
      sa.volumeKg !== sb.volumeKg ||
      sa.rpe !== sb.rpe
    ) {
      return false;
    }
  }
  return true;
}

function areSessionsEqual(a: WorkoutSession, b: WorkoutSession): boolean {
  return (
    a.id === b.id &&
    a.date === b.date &&
    a.title === b.title &&
    a.startTime === b.startTime &&
    a.durationMinutes === b.durationMinutes &&
    a.totalVolumeKg === b.totalVolumeKg &&
    a.totalSets === b.totalSets &&
    a.exerciseCount === b.exerciseCount &&
    areSetsEqual(a.sets, b.sets)
  );
}

export function mergeWorkoutSessions(
  existing: readonly WorkoutSession[],
  incoming: readonly WorkoutSession[]
): UpsertSummary<WorkoutSession> {
  const map = new Map<string, WorkoutSession>();
  for (const session of existing) {
    map.set(session.id, session);
  }

  let added = 0;
  let updated = 0;
  let unchanged = 0;

  for (const raw of incoming) {
    const normalized = recalculateSessionTotals({
      ...raw,
      sets: [...raw.sets].sort((a, b) => a.id.localeCompare(b.id)),
    });
    const prev = map.get(normalized.id);
    if (!prev) {
      map.set(normalized.id, normalized);
      added += 1;
    } else {
      const prevNormalized = recalculateSessionTotals({
        ...prev,
        sets: [...prev.sets].sort((a, b) => a.id.localeCompare(b.id)),
      });
      if (areSessionsEqual(prevNormalized, normalized)) {
        unchanged += 1;
      } else {
        map.set(normalized.id, {
          ...normalized,
          sourceFile: normalized.sourceFile ?? prev.sourceFile,
        });
        updated += 1;
      }
    }
  }

  const items = Array.from(map.values()).sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.startTime ?? '').localeCompare(a.startTime ?? '');
  });

  return { items, added, updated, unchanged };
}

function areMeasurementsEqual(a: BodyMeasurement, b: BodyMeasurement): boolean {
  return (
    a.id === b.id &&
    a.date === b.date &&
    a.weightKg === b.weightKg &&
    a.waistCm === b.waistCm &&
    a.bodyFatPercent === b.bodyFatPercent &&
    a.chestCm === b.chestCm &&
    a.hipCm === b.hipCm &&
    a.neckCm === b.neckCm &&
    a.armCm === b.armCm &&
    a.thighCm === b.thighCm &&
    a.notes === b.notes
  );
}

export function mergeBodyMeasurements(
  existing: readonly BodyMeasurement[],
  incoming: readonly BodyMeasurement[]
): UpsertSummary<BodyMeasurement> {
  const map = new Map<string, BodyMeasurement>();
  for (const record of existing) {
    map.set(record.date, { ...record, id: `meas_${record.date}` });
  }

  let added = 0;
  let updated = 0;
  let unchanged = 0;

  for (const rec of incoming) {
    const normalized: BodyMeasurement = { ...rec, id: `meas_${rec.date}` };
    const prev = map.get(normalized.date);
    if (!prev) {
      map.set(normalized.date, normalized);
      added += 1;
      continue;
    }

    const merged: BodyMeasurement = {
      id: `meas_${normalized.date}`,
      date: normalized.date,
      weightKg: normalized.weightKg ?? prev.weightKg,
      waistCm: normalized.waistCm ?? prev.waistCm,
      bodyFatPercent: normalized.bodyFatPercent ?? prev.bodyFatPercent,
      chestCm: normalized.chestCm ?? prev.chestCm,
      hipCm: normalized.hipCm ?? prev.hipCm,
      neckCm: normalized.neckCm ?? prev.neckCm,
      armCm: normalized.armCm ?? prev.armCm,
      thighCm: normalized.thighCm ?? prev.thighCm,
      notes: normalized.notes ?? prev.notes,
    };

    if (areMeasurementsEqual(prev, merged)) {
      unchanged += 1;
    } else {
      map.set(normalized.date, merged);
      updated += 1;
    }
  }

  const items = Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  return { items, added, updated, unchanged };
}

// --- Browser File entrypoints ---

function isZipMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function isOle2Magic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  );
}

export async function parseWorkoutsFile(file: File): Promise<WorkoutSession[]> {
  const lowerName = file.name.toLowerCase();
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  if (isOle2Magic(bytes) || lowerName.endsWith('.xls')) {
    throw new Error(
      'Eski .xls formatı desteklenmiyor. Lütfen dosyayı .xlsx veya Hevy .csv olarak dışa aktarın.'
    );
  }

  if (isZipMagic(bytes) || lowerName.endsWith('.xlsx')) {
    const sheets = await parseXlsxSheets(bytes);
    const collected: WorkoutSession[] = [];
    for (const sheet of sheets) {
      const parsed = parseWorkoutRows(sheet.rows, {
        sourceFile: file.name,
        date1904: sheet.date1904,
      });
      collected.push(...parsed);
    }
    const merged = mergeWorkoutSessions([], collected);
    if (merged.items.length === 0) {
      throw new Error(
        'Dosyada geçerli antrenman satırı bulunamadı. Tarih ve hareket sütunlarını kontrol edin.'
      );
    }
    return merged.items;
  }

  const text = new TextDecoder('utf-8').decode(bytes);
  const matrix = parseCsvMatrix(text);
  const parsed = parseWorkoutRows(matrix, { sourceFile: file.name });
  if (parsed.length === 0) {
    throw new Error(
      'CSV dosyasında geçerli antrenman satırı bulunamadı. Hevy CSV veya TR/EN başlıklı tablo kullanın.'
    );
  }
  return parsed;
}

export async function parseMeasurementsFile(file: File): Promise<BodyMeasurement[]> {
  const lowerName = file.name.toLowerCase();
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  if (isOle2Magic(bytes) || lowerName.endsWith('.xls')) {
    throw new Error(
      'Eski .xls formatı desteklenmiyor. Lütfen dosyayı .xlsx veya .csv olarak dışa aktarın.'
    );
  }

  if (isZipMagic(bytes) || lowerName.endsWith('.xlsx')) {
    const sheets = await parseXlsxSheets(bytes);
    const collected: BodyMeasurement[] = [];
    for (const sheet of sheets) {
      const parsed = parseMeasurementRows(sheet.rows, {
        date1904: sheet.date1904,
      });
      collected.push(...parsed);
    }
    const merged = mergeBodyMeasurements([], collected);
    if (merged.items.length === 0) {
      throw new Error(
        'Dosyada geçerli ölçüm satırı bulunamadı. Tarih ve kilo/bel sütunlarını kontrol edin.'
      );
    }
    return merged.items;
  }

  const text = new TextDecoder('utf-8').decode(bytes);
  const matrix = parseCsvMatrix(text);
  const parsed = parseMeasurementRows(matrix);
  if (parsed.length === 0) {
    throw new Error(
      'CSV dosyasında geçerli ölçüm satırı bulunamadı. Tarih ve kilo/bel sütunlarını kontrol edin.'
    );
  }
  return parsed;
}
