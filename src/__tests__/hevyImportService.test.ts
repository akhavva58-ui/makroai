import { beforeEach, describe, expect, it } from 'vitest';
import {
  expandCsvInXlsxRows,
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
  realignShiftedMeasurementRow,
  repairMojibake,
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

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildSingleColumnSheetXml(lines: readonly string[]): string {
  const rowsXml = lines
    .map(
      (line, idx) =>
        `<row r="${idx + 1}"><c r="A${idx + 1}" t="inlineStr"><is><t>${escapeXml(line)}</t></is></c></row>`
    )
    .join('');
  return `<worksheet><sheetData>${rowsXml}</sheetData></worksheet>`;
}

describe('hevyImportService mojibake, Turkish dates, and CSV-in-XLSX', () => {
  it('repairs CP1252/Latin-1 mojibake and stripped-C1 bytes without corrupting clean text', () => {
    expect(repairMojibake('Ä°dmanlar')).toBe('İdmanlar');
    expect(repairMojibake('ÅÄ±nav')).toBe('Şınav');
    expect(repairMojibake('GÃ¶ÄŸÃ¼s')).toBe('Göğüs');
    expect(repairMojibake('Åžubat')).toBe('Şubat');
    expect(repairMojibake('Ã‡arÅŸamba')).toBe('Çarşamba');
    expect(repairMojibake('Ã–lÃ§Ã¼mler')).toBe('Ölçümler');
    expect(repairMojibake('15 Åub 2024, 00:00')).toBe('15 Şub 2024, 00:00');
    expect(repairMojibake('12 AÄu 2024, 00:00')).toBe('12 Ağu 2024, 00:00');
    expect(repairMojibake('Bench Press 80 kg — Şınav & Göğüs')).toBe(
      'Bench Press 80 kg — Şınav & Göğüs'
    );
  });

  it('normalizes all 12 Turkish month abbreviations including timed and mojibake strings', () => {
    const cases: Array<[string, string]> = [
      ['22 Oca 2024, 00:00', '2024-01-22'],
      ['22 Oca. 2024, 00:00', '2024-01-22'],
      ['15 Åub 2024, 00:00', '2024-02-15'],
      ['03 Mar 2025, 09:15', '2025-03-03'],
      ['10 Nis 2025, 14:20', '2025-04-10'],
      ['19 May 2025, 18:00', '2025-05-19'],
      ['07 Haz 2025, 07:30', '2025-06-07'],
      ['21 Tem 2025, 12:00', '2025-07-21'],
      ['12 AÄŸu 2024, 00:00', '2024-08-12'],
      ['05 Eyl 2025, 16:45', '2025-09-05'],
      ['18 Eki 2025, 20:10', '2025-10-18'],
      ['29 Kas 2026, 11:05', '2026-11-29'],
      ['30 Ara 2026, 17:39', '2026-12-30'],
    ];

    for (const [raw, expected] of cases) {
      expect(normalizeImportDate(raw)).toBe(expected);
    }

    expect(extractTimeFromRawDate('22 Oca 2024, 00:00')).toBe('00:00');
    expect(extractTimeFromRawDate('30 Ara 2026, 17:39')).toBe('17:39');
  });

  it('keeps normal multi-column and single-column note sheets unchanged in expandCsvInXlsxRows', () => {
    const multiCol = [
      ['Tarih', 'Kilo'],
      ['2026-12-30', '82.1'],
    ];
    expect(expandCsvInXlsxRows(multiCol)).toEqual(multiCol);

    const singleNote = [['Alışveriş notu'], ['Yulaf al']];
    expect(expandCsvInXlsxRows(singleNote)).toEqual(singleNote);
  });

  it('parses single-column CSV-in-XLSX ölçümler.xlsx (in sheet), strips 00:00, averages bilateral arms/thighs, ignores forearms, and dedupes', async () => {
    const csvLines = [
      'date,"weight_kg","body_fat_percent","neck_cm","shoulder_cm","chest_cm","left_bicep_cm","right_bicep_cm","left_forearm_cm","right_forearm_cm","abdomen_cm","waist_cm","hips_cm","left_thigh_cm","right_thigh_cm","left_calf_cm","right_calf_cm"',
      '"22 Oca 2024, 00:00",84.5,16.2,39,120,104,38.0,39.0,30.5,31.0,89,87.5,99,59.0,60.0,38,38.5',
      '"15 Åub 2024, 00:00",82.0,15.0,38.5,119,103,38.5,,30.0,30.0,87,85.0,98,,59.5,38,38',
    ];

    const zipBytes = await buildMinimalZip({
      'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8"?>
        <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
                  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <sheets><sheet name="in" sheetId="1" r:id="rId1"/></sheets>
        </workbook>`,
      'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
        </Relationships>`,
      'xl/worksheets/sheet1.xml': buildSingleColumnSheetXml(csvLines),
    });

    const measFile = new File([Uint8Array.from(zipBytes)], 'ölçümler.xlsx');
    const measurements = await parseMeasurementsFile(measFile);

    expect(measurements).toHaveLength(2);
    const feb15 = measurements.find((m) => m.date === '2024-02-15')!;
    expect(feb15).toMatchObject({
      id: 'meas_2024-02-15',
      date: '2024-02-15',
      weightKg: 82,
      waistCm: 85,
      bodyFatPercent: 15,
      neckCm: 38.5,
      chestCm: 103,
      hipCm: 98,
      armCm: 38.5,
      thighCm: 59.5,
    });

    const jan22 = measurements.find((m) => m.date === '2024-01-22')!;
    expect(jan22).toMatchObject({
      id: 'meas_2024-01-22',
      date: '2024-01-22',
      weightKg: 84.5,
      waistCm: 87.5,
      armCm: 38.5, // avg of 38.0 and 39.0, NOT overwritten by forearm 30.5/31.0
      thighCm: 59.5, // avg of 59.0 and 60.0
    });

    const repeat = mergeBodyMeasurements(measurements, measurements);
    expect(repeat.added).toBe(0);
    expect(repeat.updated).toBe(0);
    expect(repeat.unchanged).toBe(2);
  });

  it('parses single-column CSV-in-XLSX idmanlar.xlsx with mojibake TR text and timed TR dates, and separates multi-sheet workbooks', async () => {
    const workoutLines = [
      'title,"start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_kg","reps","distance_km","duration_seconds","rpe"',
      '"GÃ¶ÄŸÃ¼s","30 Ara 2026, 17:39","30 Ara 2026, 18:30","","ÅÄ±nav","","",0,"normal",20,15,,,8',
      '"GÃ¶ÄŸÃ¼s","30 Ara 2026, 17:39","30 Ara 2026, 18:30","","ÅÄ±nav","","",1,"normal",20,12,,,8.5',
    ];
    const measurementLines = [
      'date,"weight_kg","waist_cm"',
      '"22 Oca 2024, 00:00",83.4,86.1',
    ];

    const multiZip = await buildMinimalZip({
      'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8"?>
        <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
                  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <sheets>
            <sheet name="in" sheetId="1" r:id="rId1"/>
            <sheet name="Ölçümler" sheetId="2" r:id="rId2"/>
          </sheets>
        </workbook>`,
      'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
          <Relationship Id="rId2" Target="worksheets/sheet2.xml"/>
        </Relationships>`,
      'xl/worksheets/sheet1.xml': buildSingleColumnSheetXml(workoutLines),
      'xl/worksheets/sheet2.xml': buildSingleColumnSheetXml(measurementLines),
    });

    const workouts = await parseWorkoutsFile(
      new File([Uint8Array.from(multiZip)], 'idmanlar.xlsx')
    );
    expect(workouts).toHaveLength(1);
    expect(workouts[0]?.date).toBe('2026-12-30');
    expect(workouts[0]?.startTime).toBe('17:39');
    expect(workouts[0]?.title).toBe('Göğüs');
    expect(workouts[0]?.sets[0]?.exerciseName).toBe('Şınav');
    expect(workouts[0]?.totalSets).toBe(2);
    expect(workouts[0]?.totalVolumeKg).toBe(540);

    const repeatW = mergeWorkoutSessions(workouts, workouts);
    expect(repeatW.added).toBe(0);
    expect(repeatW.updated).toBe(0);
    expect(repeatW.unchanged).toBe(1);

    // Ensure workout sheet is NOT mistakenly parsed as measurements
    const measurements = await parseMeasurementsFile(
      new File([Uint8Array.from(multiZip)], 'ölçümler.xlsx')
    );
    expect(measurements).toHaveLength(1);
    expect(measurements[0]).toMatchObject({
      id: 'meas_2024-01-22',
      date: '2024-01-22',
      weightKg: 83.4,
      waistCm: 86.1,
    });
  });
});

describe('hevyImportService shifted measurement rows & abdomen/waist separation', () => {
  it('realigns unquoted DD Mon YYYY, HH:MM and Mon DD, YYYY, HH:MM rows directly via realignShiftedMeasurementRow', () => {
    const headers = ['date', 'weight_kg', 'body_fat_percent', 'waist_cm'];
    expect(
      realignShiftedMeasurementRow(
        ['2 Oca 2027', ' 00:00', '87.65', '17.89', '86.0'],
        headers,
        0
      )
    ).toEqual(['2 Oca 2027, 00:00', '87.65', '17.89', '86.0']);

    expect(
      realignShiftedMeasurementRow(
        ['Dec 24', ' 2026', ' 00:00', '85.0', '16.5', '84.0'],
        headers,
        0,
        { preferMDY: true }
      )
    ).toEqual(['Dec 24, 2026, 00:00', '85.0', '16.5', '84.0']);

    // Sparse row (trailing empty columns omitted by Excel) still realigns
    expect(
      realignShiftedMeasurementRow(
        ['2 Oca 2027', '00:00', '87.65'],
        ['date', 'weight_kg', 'body_fat_percent', 'neck_cm', 'waist_cm'],
        0
      )
    ).toEqual(['2 Oca 2027, 00:00', '87.65']);

    // Legitimate Tarih, Saat, Kilo table must NOT shift
    const timeTableHeaders = ['Tarih', 'Saat', 'Kilo (kg)'];
    expect(
      realignShiftedMeasurementRow(['02.01.2027', '08:30', '87.65'], timeTableHeaders, 0)
    ).toEqual(['02.01.2027', '08:30', '87.65']);
  });

  it('parses unquoted shifted CSV measurement rows with 18 cells for 17 headers, preserving exact bodyFatPercent, abdomen vs waist, shoulder, and bilateral fields', () => {
    const csv = [
      'date,"weight_kg","body_fat_percent","neck_cm","shoulder_cm","chest_cm","left_bicep_cm","right_bicep_cm","left_forearm_cm","right_forearm_cm","abdomen_cm","waist_cm","hips_cm","left_thigh_cm","right_thigh_cm","left_calf_cm","right_calf_cm"',
      '2 Oca 2027, 00:00,87.65,17.89,39.5,124,106,38.0,39.0,30.5,31.0,91.5,86.0,101.0,59.0,61.0,38.5,39.0',
    ].join('\n');

    const rows = parseMeasurementRows(parseCsvMatrix(csv));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'meas_2027-01-02',
      date: '2027-01-02',
      source: 'import',
      weightKg: 87.65,
      bodyFatPercent: 17.89,
      neckCm: 39.5,
      shoulderCm: 124,
      chestCm: 106,
      leftArmCm: 38,
      rightArmCm: 39,
      armCm: 38.5,
      abdomenCm: 91.5,
      waistCm: 86,
      hipCm: 101,
      leftThighCm: 59,
      rightThighCm: 61,
      thighCm: 60,
    });
  });

  it('repairs unquoted shifted rows mixed with quoted rows and mojibake Turkish months in CSV-in-XLSX', async () => {
    const csvLines = [
      'date,"weight_kg","body_fat_percent","neck_cm","shoulder_cm","chest_cm","left_bicep_cm","right_bicep_cm","left_forearm_cm","right_forearm_cm","abdomen_cm","waist_cm","hips_cm","left_thigh_cm","right_thigh_cm","left_calf_cm","right_calf_cm"',
      '2 Oca 2027, 00:00,87.65,17.89,39.5,124,106,38.0,39.0,30.5,31.0,91.5,86.0,101.0,59.0,61.0,38.5,39.0',
      '"22 Oca 2024, 00:00",84.5,16.2,39,120,104,38.0,39.0,30.5,31.0,89,87.5,99,59.0,60.0,38,38.5',
      '15 Åub 2024, 00:00,82.0,15.0,38.5,119,103,38.5,,30.0,30.0,87,85.0,98,,59.5,38,38',
    ];

    const zipBytes = await buildMinimalZip({
      'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8"?>
        <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
                  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <sheets><sheet name="in" sheetId="1" r:id="rId1"/></sheets>
        </workbook>`,
      'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
        </Relationships>`,
      'xl/worksheets/sheet1.xml': buildSingleColumnSheetXml(csvLines),
    });

    const measurements = await parseMeasurementsFile(
      new File([Uint8Array.from(zipBytes)], 'ölçümler.xlsx')
    );

    expect(measurements).toHaveLength(3);
    const jan2027 = measurements.find((m) => m.date === '2027-01-02')!;
    expect(jan2027.weightKg).toBe(87.65);
    expect(jan2027.bodyFatPercent).toBe(17.89);
    expect(jan2027.abdomenCm).toBe(91.5);
    expect(jan2027.waistCm).toBe(86);
    expect(jan2027.shoulderCm).toBe(124);

    const feb2024 = measurements.find((m) => m.date === '2024-02-15')!;
    expect(feb2024.weightKg).toBe(82);
    expect(feb2024.abdomenCm).toBe(87);
    expect(feb2024.waistCm).toBe(85);
    expect(feb2024.leftArmCm).toBe(38.5);
    expect(feb2024.rightArmCm).toBeUndefined();
    expect(feb2024.armCm).toBe(38.5);
    expect(feb2024.rightThighCm).toBe(59.5);
    expect(feb2024.thighCm).toBe(59.5);
  });

  it('realigns unquoted English Mon DD, YYYY, HH:MM rows with 2 extra cells', () => {
    const csv = [
      'date,weight_kg,body_fat_percent,abdomen_cm,waist_cm',
      'Dec 24, 2026, 00:00,85.0,16.5,90.2,84.0',
    ].join('\n');

    const rows = parseMeasurementRows(parseCsvMatrix(csv));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'meas_2026-12-24',
      date: '2026-12-24',
      weightKg: 85,
      bodyFatPercent: 16.5,
      abdomenCm: 90.2,
      waistCm: 84,
    });
  });

  it('keeps abdomen_cm and waist_cm strictly separate when only one is populated', () => {
    const csv = [
      'date,abdomen_cm,waist_cm,weight_kg',
      '2027-01-01,92.0,,86.0',
      '2027-01-02,,85.5,85.8',
    ].join('\n');

    const rows = parseMeasurementRows(parseCsvMatrix(csv));
    const day1 = rows.find((m) => m.date === '2027-01-01')!;
    const day2 = rows.find((m) => m.date === '2027-01-02')!;

    expect(day1.abdomenCm).toBe(92);
    expect(day1.waistCm).toBeUndefined();
    expect(day2.waistCm).toBe(85.5);
    expect(day2.abdomenCm).toBeUndefined();
  });

  it('does not shift a legitimate Tarih, Saat, Kilo (kg) table', () => {
    const csv = [
      'Tarih,Saat,Kilo (kg)',
      '02.01.2027,08:30,87.65',
    ].join('\n');

    const rows = parseMeasurementRows(parseCsvMatrix(csv));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'meas_2027-01-02',
      date: '2027-01-02',
      weightKg: 87.65,
    });
  });

  it('averages bilateral arm and thigh sides when merging same-date measurement records', () => {
    const merged = mergeBodyMeasurements(
      [{ id: 'meas_2027-01-02', date: '2027-01-02', leftArmCm: 38, leftThighCm: 58 }],
      [{ id: 'meas_2027-01-02', date: '2027-01-02', rightArmCm: 40, rightThighCm: 60 }]
    );
    expect(merged.updated).toBe(1);
    expect(merged.items[0]).toMatchObject({
      leftArmCm: 38,
      rightArmCm: 40,
      armCm: 39,
      leftThighCm: 58,
      rightThighCm: 60,
      thighCm: 59,
      source: 'import',
    });
  });
});


