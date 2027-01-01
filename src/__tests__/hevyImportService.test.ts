import { beforeEach, describe, expect, it } from 'vitest';
import {
  extractTimeFromRawDate,
  mergeBodyMeasurements,
  mergeWorkoutSessions,
  normalizeHeaderKey,
  normalizeImportDate,
  parseCsvMatrix,
  parseFlexibleNumber,
  parseMeasurementRows,
  parseMeasurementsFile,
  parseWorkoutRows,
  parseWorkoutsFile,
  parseXlsxSheets,
} from '@/services/hevyImportService';
import {
  LocalStorageNutritionService,
  STORAGE_KEYS,
} from '@/services/storageService';

class MockStorage implements Storage {
  private store = new Map<string, string>();
  get length(): number {
    return this.store.size;
  }
  clear(): void {
    this.store.clear();
  }
  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) ?? null) : null;
  }
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const exact = Uint8Array.from(data);
  const stream = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(exact);
      controller.close();
    },
  }).pipeThrough(new CompressionStream('deflate-raw'));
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

async function buildMinimalZip(
  files: Record<string, string>,
  options?: { useDataDescriptorFlag?: boolean }
): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  const entryNames = Object.keys(files);

  for (const name of entryNames) {
    const nameBytes = encoder.encode(name);
    const uncompressed = encoder.encode(files[name] ?? '');
    const compressed = await deflateRaw(uncompressed);
    const flags = options?.useDataDescriptorFlag ? 0x0008 : 0;

    // Local file header (30 bytes + name)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, 8, true); // deflate
    lv.setUint32(18, options?.useDataDescriptorFlag ? 0 : compressed.length, true);
    lv.setUint32(22, options?.useDataDescriptorFlag ? 0 : uncompressed.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lfh.set(nameBytes, 30);

    localParts.push(lfh, compressed);

    let descriptorBytes = new Uint8Array(0);
    if (options?.useDataDescriptorFlag) {
      descriptorBytes = new Uint8Array(16);
      const dv = new DataView(descriptorBytes.buffer);
      dv.setUint32(0, 0x08074b50, true);
      dv.setUint32(4, 0, true);
      dv.setUint32(8, compressed.length, true);
      dv.setUint32(12, uncompressed.length, true);
      localParts.push(descriptorBytes);
    }

    // Central directory header (46 bytes + name)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, uncompressed.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);
    centralParts.push(cdh);

    offset += lfh.length + compressed.length + descriptorBytes.length;
  }

  const cdSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entryNames.length, true);
  ev.setUint16(10, entryNames.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const allParts = [...localParts, ...centralParts, eocd];
  const totalLen = allParts.reduce((s, p) => s + p.length, 0);
  const result = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of allParts) {
    result.set(part, pos);
    pos += part.length;
  }
  return result;
}

describe('hevyImportService normalization helpers', () => {
  it('folds Turkish characters properly in headers', () => {
    expect(normalizeHeaderKey('İdman Tarihi')).toBe('idman tarihi');
    expect(normalizeHeaderKey('Ağırlık (kg)')).toBe('agirlik kg');
    expect(normalizeHeaderKey('BEL ÇEVRESİ (cm)')).toBe('bel cevresi cm');
    expect(normalizeHeaderKey('Vücut Yağ Oranı %')).toBe('vucut yag orani');
  });

  it('parses flexible TR/US numeric formats and units', () => {
    expect(parseFlexibleNumber('82,5 kg')).toBe(82.5);
    expect(parseFlexibleNumber('82.5')).toBe(82.5);
    expect(parseFlexibleNumber('1.250,5')).toBe(1250.5);
    expect(parseFlexibleNumber('1,250.5 lbs')).toBe(1250.5);
    expect(parseFlexibleNumber('N/A')).toBeNull();
    expect(parseFlexibleNumber('')).toBeNull();
  });

  it('normalizes ISO, TR, EN, Hevy, and Excel serial dates', () => {
    expect(normalizeImportDate('2026-12-28')).toBe('2026-12-28');
    expect(normalizeImportDate('2026-12-28T18:30:00Z')).toBe('2026-12-28');
    expect(normalizeImportDate('28.12.2026')).toBe('2026-12-28');
    expect(normalizeImportDate('12/28/2026', { preferMDY: true })).toBe('2026-12-28');
    expect(normalizeImportDate('01/05/2027', { preferMDY: true })).toBe('2027-01-05');
    expect(normalizeImportDate('01/05/2027', { preferMDY: false })).toBe('2027-05-01');
    expect(normalizeImportDate('24 Dec 2026, 18:30')).toBe('2026-12-24');
    expect(normalizeImportDate('Dec 24, 2026, 6:30 PM')).toBe('2026-12-24');
    expect(normalizeImportDate('5 Ocak 2027')).toBe('2027-01-05');
    expect(normalizeImportDate('15 Şub 2026')).toBe('2026-02-15');
    // 2026-12-30 Excel 1900 serial: days since 1899-12-30
    expect(normalizeImportDate(46386)).toBe('2026-12-30');
    expect(normalizeImportDate('2027-02-30')).toBeNull();

    expect(extractTimeFromRawDate('24 Dec 2026, 18:30')).toBe('18:30');
    expect(extractTimeFromRawDate('Dec 24, 2026, 6:30 PM')).toBe('18:30');
    expect(extractTimeFromRawDate(46386.75)).toBe('18:00');
  });
});

describe('hevyImportService CSV & row parsing', () => {
  it('parses Hevy CSV with warmup exclusion, lbs->kg conversion, and deduplication', () => {
    const csv = [
      'title,start_time,exercise_title,set_index,set_type,weight_lbs,reps',
      '"Push, A","28 Dec 2026, 18:30",Bench Press,0,warmup,100,10',
      '"Push, A","28 Dec 2026, 18:30",Bench Press,1,normal,200,8',
      '"Push, A","28 Dec 2026, 18:30",Bench Press,2,normal,200,6',
      '"Legs","30 Dec 2026, 19:00",Squat,1,normal,220,5',
    ].join('\n');

    const matrix = parseCsvMatrix(csv);
    const sessions = parseWorkoutRows(matrix, { sourceFile: 'hevy.csv' });

    expect(sessions).toHaveLength(2);
    expect(sessions[0]?.date).toBe('2026-12-30');
    expect(sessions[1]?.date).toBe('2026-12-28');
    expect(sessions[1]?.title).toBe('Push, A');
    expect(sessions[1]?.startTime).toBe('18:30');
    // Warmup excluded from totalSets & totalVolumeKg
    expect(sessions[1]?.sets).toHaveLength(3);
    expect(sessions[1]?.totalSets).toBe(2);
    // 200 lbs ≈ 90.7 kg -> 90.7 * 8 + 90.7 * 6 = 1269.8 kg
    expect(sessions[1]?.totalVolumeKg).toBeCloseTo(1269.8, 1);

    // Re-import identical sessions -> 0 added, 0 updated, 2 unchanged
    const repeat = mergeWorkoutSessions(sessions, sessions);
    expect(repeat.added).toBe(0);
    expect(repeat.updated).toBe(0);
    expect(repeat.unchanged).toBe(2);
    expect(repeat.items).toHaveLength(2);
  });

  it('parses Turkish semicolon CSV with decimal commas and exercise-summary rows', () => {
    const csv = [
      '\uFEFFTarih;Antrenman Adı;Hareket;Set Sayısı;Ağırlık (kg);Tekrar',
      '29.12.2026;Üst Vücut;Incline Dumbbell Press;3;32,5;10',
      '31.12.2026;Koşu / Esneme;;;',
    ].join('\r\n');

    const sessions = parseWorkoutRows(parseCsvMatrix(csv));
    expect(sessions).toHaveLength(2);
    const upper = sessions.find((s) => s.date === '2026-12-29')!;
    expect(upper.totalSets).toBe(3);
    expect(upper.totalVolumeKg).toBeCloseTo(975, 1);
    const dayOnly = sessions.find((s) => s.date === '2026-12-31')!;
    expect(dayOnly.title).toBe('Koşu / Esneme');
    expect(dayOnly.sets).toHaveLength(0);
  });

  it('parses wide and long/tall measurement rows and merges same-date fields', () => {
    const wideRows = [
      ['Tarih', 'Kilo (kg)', 'Bel (cm)', 'Yağ Oranı %', 'Notlar'],
      ['28.12.2026', '82,4', '86,5', '15,2', 'Sabah aç'],
      ['29.12.2026', '', '', '', 'Boş satır'],
    ];
    const wide = parseMeasurementRows(wideRows);
    expect(wide).toHaveLength(1);
    expect(wide[0]).toMatchObject({
      id: 'meas_2026-12-28',
      date: '2026-12-28',
      weightKg: 82.4,
      waistCm: 86.5,
      bodyFatPercent: 15.2,
      notes: 'Sabah aç',
    });

    const tallRows = [
      ['Date', 'Metric', 'Value'],
      ['2026-12-28', 'Arm (cm)', '39,5'],
      ['2026-12-29', 'Waist (in)', '34'],
    ];
    const tall = parseMeasurementRows(tallRows);
    expect(tall).toHaveLength(2);

    const merged = mergeBodyMeasurements(wide, tall);
    expect(merged.added).toBe(1);
    expect(merged.updated).toBe(1);
    expect(merged.unchanged).toBe(0);
    const dec28 = merged.items.find((m) => m.date === '2026-12-28')!;
    // Preserved weight & waist while merging new armCm
    expect(dec28.weightKg).toBe(82.4);
    expect(dec28.waistCm).toBe(86.5);
    expect(dec28.armCm).toBe(39.5);
    const dec29 = merged.items.find((m) => m.date === '2026-12-29')!;
    expect(dec29.waistCm).toBeCloseTo(86.4, 1);

    // Repeating same merge produces 0 changes
    const repeat = mergeBodyMeasurements(merged.items, tall);
    expect(repeat.added).toBe(0);
    expect(repeat.updated).toBe(0);
    expect(repeat.unchanged).toBe(2);
  });
});

describe('hevyImportService pure-TS XLSX parser & storage integration', () => {
  beforeEach(() => {
    const mockStorage = new MockStorage();
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: mockStorage },
      configurable: true,
    });
  });

  it('parses compressed multi-sheet XLSX with sharedStrings (<rPh> skipped), date styles, and data descriptors', async () => {
    const zipBytes = await buildMinimalZip(
      {
        'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8"?>
          <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
                    xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
            <sheets>
              <sheet name="Özet" sheetId="1" r:id="rId1"/>
              <sheet name="İdmanlar" sheetId="2" r:id="rId2"/>
              <sheet name="Ölçümler" sheetId="3" r:id="rId3"/>
            </sheets>
          </workbook>`,
        'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
          <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
            <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
            <Relationship Id="rId2" Target="worksheets/sheet2.xml"/>
            <Relationship Id="rId3" Target="worksheets/sheet3.xml"/>
          </Relationships>`,
        'xl/styles.xml': `<?xml version="1.0" encoding="UTF-8"?>
          <styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
            <cellXfs count="2">
              <xf numFmtId="0"/>
              <xf numFmtId="14"/>
            </cellXfs>
          </styleSheet>`,
        'xl/sharedStrings.xml': `<?xml version="1.0" encoding="UTF-8"?>
          <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
            <si><t>Tarih</t></si>
            <si><t>Antrenman</t></si>
            <si><t>Hareket</t></si>
            <si><t>Ağırlık (kg)</t></si>
            <si><t>Tekrar</t></si>
            <si><r><t>Sırt</t></r><r><t> &amp; Biceps</t></r><rPh><t>IGNORED</t></rPh></si>
            <si><t>Barbell Row</t></si>
            <si><t>Kilo (kg)</t></si>
            <si><t>Bel (cm)</t></si>
          </sst>`,
        'xl/worksheets/sheet1.xml': `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Not</t></is></c></row></sheetData></worksheet>`,
        'xl/worksheets/sheet2.xml': `<worksheet><sheetData>
          <row r="1">
            <c r="A1" t="s"><v>0</v></c>
            <c r="B1" t="s"><v>1</v></c>
            <c r="C1" t="s"><v>2</v></c>
            <c r="D1" t="s"><v>3</v></c>
            <c r="E1" t="s"><v>4</v></c>
          </row>
          <row r="2">
            <c r="A2" s="1"><v>46386</v></c>
            <c r="B2" t="s"><v>5</v></c>
            <c r="C2" t="s"><v>6</v></c>
            <c r="D2"><v>80</v></c>
            <c r="E2"><v>10</v></c>
          </row>
        </sheetData></worksheet>`,
        'xl/worksheets/sheet3.xml': `<worksheet><sheetData>
          <row r="1">
            <c r="A1" t="s"><v>0</v></c>
            <c r="B1" t="s"><v>7</v></c>
            <c r="D1" t="s"><v>8</v></c>
          </row>
          <row r="2">
            <c r="A2" s="1"><v>46386</v></c>
            <c r="B2"><v>81.2</v></c>
            <c r="D2"><v>85.0</v></c>
          </row>
        </sheetData></worksheet>`,
      },
      { useDataDescriptorFlag: true }
    );

    const sheets = await parseXlsxSheets(zipBytes);
    expect(sheets).toHaveLength(3);

    const workoutFile = new File([Uint8Array.from(zipBytes)], 'idmanlar.xlsx');
    const workouts = await parseWorkoutsFile(workoutFile);
    expect(workouts).toHaveLength(1);
    expect(workouts[0]?.date).toBe('2026-12-30');
    expect(workouts[0]?.title).toBe('Sırt & Biceps');
    expect(workouts[0]?.totalVolumeKg).toBe(800);

    const measFile = new File([Uint8Array.from(zipBytes)], 'ölçümler.xlsx');
    const measurements = await parseMeasurementsFile(measFile);
    expect(measurements).toHaveLength(1);
    expect(measurements[0]?.date).toBe('2026-12-30');
    expect(measurements[0]?.weightKg).toBe(81.2);
    expect(measurements[0]?.waistCm).toBe(85);

    // Verify separate nutri_v2_* storage keys & upsert idempotency
    const service = new LocalStorageNutritionService();
    const firstW = await service.upsertWorkouts(workouts, 'idmanlar.xlsx');
    expect(firstW.added).toBe(1);
    const secondW = await service.upsertWorkouts(workouts, 'idmanlar.xlsx');
    expect(secondW.added).toBe(0);
    expect(secondW.unchanged).toBe(1);
    expect(window.localStorage.getItem(STORAGE_KEYS.workouts)).not.toBeNull();

    const firstM = await service.upsertMeasurements(measurements, 'ölçümler.xlsx');
    expect(firstM.added).toBe(1);
    expect(window.localStorage.getItem(STORAGE_KEYS.measurements)).not.toBeNull();

    const meta = await service.getImportMeta();
    expect(meta.workouts.recordCount).toBe(1);
    expect(meta.workouts.setCount).toBe(1);
    expect(meta.measurements.recordCount).toBe(1);
  });

  it('rejects legacy OLE2 .xls files with a clear Turkish message', async () => {
    const ole2 = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    await expect(parseXlsxSheets(ole2)).rejects.toThrow(/\.xls/i);
  });
});
