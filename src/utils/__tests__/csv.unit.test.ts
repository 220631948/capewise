/**
 * ============================================================
 * FILE: src/utils/__tests__/csv.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared CSV dialect catalog (`CSV_DIALECTS`), cell/row/document
 *   serializers, Symbol-branded per-cell quoting overrides, and `sanitizeCsvCell`.
 *
 * RESPONSIBILITIES:
 *   - Verify immutability and exact contract of every preset in `CSV_DIALECTS`
 *   - Verify per-cell overrides (`quotedCell`, `unquotedCell`, `csvCell`) on mixed-column rows
 *   - Verify plain JS objects with a `value` property are serialized as JSON, not treated as overrides
 *   - Verify `sanitizeCsvCell` formula neutralization and quote escaping
 *   - Verify `buildCadastreCsvContent`, `buildDealsCsvContent`, and `convertGeoJsonToCsv` equivalence
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CSV_DIALECTS,
  csvCell,
  escapeCsvCell,
  quotedCell,
  sanitizeCsvCell,
  serializeCsv,
  serializeCsvRow,
  unquotedCell,
} from '../csv';
import {
  buildCadastreCsvContent,
  buildDealsCsvContent,
  type CadastreExportRecord,
  type DealExportRecord,
} from '../../services/cadastreExportService';
import { convertGeoJsonToCsv } from '../geoExport';

describe('CSV_DIALECTS immutability and presets', () => {
  test('CSV_DIALECTS catalog and each preset are frozen plain objects', () => {
    assert.ok(Object.isFrozen(CSV_DIALECTS));
    for (const [name, preset] of Object.entries(CSV_DIALECTS)) {
      assert.ok(Object.isFrozen(preset), `${name} must be frozen`);
      assert.strictEqual(Object.getPrototypeOf(preset), Object.prototype, `${name} must be a plain object`);
    }
  });

  test('EXCEL_BOM_CRLF emits UTF-8 BOM, CRLF, conditional quoting, and empty nulls', () => {
    const csv = serializeCsv(
      ['Name', 'Note, "Quoted"', 'Count'],
      [
        ['Erf 101', 'Hello, "World"', 42],
        [null, undefined, 'line1\nline2'],
      ],
      CSV_DIALECTS.EXCEL_BOM_CRLF,
    );

    assert.ok(csv.startsWith('\uFEFF'));
    assert.strictEqual(
      csv.slice(1),
      'Name,"Note, ""Quoted""",Count\r\nErf 101,"Hello, ""World""",42\r\n,,"line1\nline2"',
    );
  });

  test('EXCEL_BOM_QUOTED_CRLF emits UTF-8 BOM, CRLF, raw headers, quoted non-null cells, and blank nulls', () => {
    const csv = serializeCsv(
      ['ERF_NO', 'OWNER', 'NOTE'],
      [
        ['101', 'A "B"', null],
        [undefined, '', 500],
      ],
      CSV_DIALECTS.EXCEL_BOM_QUOTED_CRLF,
    );

    assert.strictEqual(
      csv,
      '\uFEFFERF_NO,OWNER,NOTE\r\n"101","A ""B""",\r\n,"","500"',
    );
  });

  test('RFC4180_LF emits no BOM, LF, conditional quoting, and empty nulls', () => {
    const csv = serializeCsv(
      ['A', 'B', 'C'],
      [['plain', 'a,b', null], ['x"y', 'line1\nline2', 12]],
      CSV_DIALECTS.RFC4180_LF,
    );

    assert.ok(!csv.startsWith('\uFEFF'));
    assert.strictEqual(csv, 'A,B,C\nplain,"a,b",\n"x""y","line1\nline2",12');
  });

  test('RFC4180_CRLF emits no BOM, CRLF, and conditional quoting', () => {
    const csv = serializeCsv(
      ['Erf Number', 'Address', 'Extent (m²)'],
      [[quotedCell('101'), quotedCell('42 "Main" Rd'), 750]],
      CSV_DIALECTS.RFC4180_CRLF,
    );

    assert.ok(!csv.startsWith('\uFEFF'));
    assert.strictEqual(csv, 'Erf Number,Address,Extent (m²)\r\n"101","42 ""Main"" Rd",750');
  });

  test('QUOTED_DATA_LF quotes non-null cells, stringifies objects, blanks nulls, and uses LF', () => {
    const csv = serializeCsv(
      ['id', 'meta', 'valueObj', 'empty'],
      [
        [
          unquotedCell('feat-1'),
          { zone: 'GR4' },
          { value: 'not-an-override', quoteMode: 'none' },
          null,
        ],
      ],
      CSV_DIALECTS.QUOTED_DATA_LF,
    );

    assert.strictEqual(
      csv,
      'id,meta,valueObj,empty\nfeat-1,"{""zone"":""GR4""}","{""value"":""not-an-override"",""quoteMode"":""none""}",',
    );
  });

  test('FORMULA_SAFE_AUDIT_LF and sanitizeCsvCell neutralize formulas and always quote', () => {
    assert.strictEqual(sanitizeCsvCell('=SUM(A1:A2)'), '"\'=SUM(A1:A2)"');
    assert.strictEqual(sanitizeCsvCell('+cmd'), '"\'+cmd"');
    assert.strictEqual(sanitizeCsvCell('-1+1'), '"\'-1+1"');
    assert.strictEqual(sanitizeCsvCell('@HYPERLINK'), '"\'@HYPERLINK"');
    assert.strictEqual(sanitizeCsvCell('\tpayload'), '"\'\tpayload"');
    assert.strictEqual(sanitizeCsvCell('\rpayload'), '"\'\rpayload"');
    assert.strictEqual(sanitizeCsvCell('say "hi"'), '"say ""hi"""');
    assert.strictEqual(sanitizeCsvCell(null), '""');
    assert.strictEqual(sanitizeCsvCell(undefined), '""');
    assert.strictEqual(sanitizeCsvCell(''), '""');
    assert.strictEqual(sanitizeCsvCell('normal'), '"normal"');
    assert.strictEqual(
      sanitizeCsvCell('=1+"2"'),
      escapeCsvCell('=1+"2"', CSV_DIALECTS.FORMULA_SAFE_AUDIT_LF),
    );
  });

  test('trailingNewlineOnEmpty preserves header + trailing delimiter when rows are empty', () => {
    const withTrailing = serializeCsv(
      ['rank', 'label'],
      [],
      CSV_DIALECTS.RFC4180_LF,
      { trailingNewlineOnEmpty: true },
    );
    const withoutTrailing = serializeCsv(['rank', 'label'], [], CSV_DIALECTS.RFC4180_LF);

    assert.strictEqual(withTrailing, 'rank,label\n');
    assert.strictEqual(withoutTrailing, 'rank,label');
  });
});

describe('Per-cell overrides on mixed-column exports', () => {
  test('serializeCsvRow combines quotedCell, unquotedCell, and custom csvCell overrides', () => {
    const row = serializeCsvRow(
      [
        quotedCell('Erf "12"'),
        quotedCell(null),
        quotedCell(null, 'empty'),
        unquotedCell('18.4241'),
        csvCell('=1+1', { neutralizeFormulas: true, quoteMode: 'always' }),
        12345,
      ],
      CSV_DIALECTS.EXCEL_BOM_CRLF,
    );

    assert.strictEqual(row, '"Erf ""12""","",,18.4241,"\'=1+1",12345');
  });

  test('buildCadastreCsvContent preserves BOM, CRLF, quoted text columns, and unquoted numerics', () => {
    const record: CadastreExportRecord = {
      id: 'p-1',
      erfNumber: '2045',
      address: '42 "Somerset" Rd, Green Point',
      suburb: 'Green Point',
      municipality: 'City of Cape Town',
      allotmentArea: 'Cape Town',
      zoningCode: 'GR4',
      zoningDescription: 'General Residential 4',
      extentM2: 750,
      valuationZar: 4500000,
      monthlyRatesZar: 2100,
      utilityEstimateZar: 950,
      center: { lng: 18.411, lat: -33.908 },
    };

    const csv = buildCadastreCsvContent([record]);
    assert.ok(csv.startsWith('\uFEFF'));
    const lines = csv.slice(1).split('\r\n');
    assert.strictEqual(lines.length, 2);
    assert.strictEqual(
      lines[1],
      '"2045","42 ""Somerset"" Rd, Green Point","Green Point","City of Cape Town","Cape Town","GR4","General Residential 4",750,0.0750,4500000,2100,950,18.411,-33.908,"City of Cape Town / WCG Surveyor-General"',
    );
  });

  test('buildDealsCsvContent preserves mixed quoted and conditionally quoted columns with BOM and CRLF', () => {
    const deal: DealExportRecord = {
      id: 'd-1',
      projectName: 'Sea Point "Tower"',
      parcelId: 'ERF-101',
      address: '10 Main Rd, Sea Point',
      stage: 'Underwriting',
      priority: 'High',
      value: 12000000,
      monthlyRatesZar: 4500,
      netAnnualYield: 8.5,
      ownerUid: 'uid-1',
      assignedTo: ['alice', 'bob'],
      createdAt: '2026-12-01',
      updatedAt: '2026-12-15',
      expectedCloseDate: '2027-01-31',
      notes: 'Requires "heritage" review',
      zoning: 'MU2',
      floorFactor: 2.5,
    };

    const csv = buildDealsCsvContent([deal]);
    assert.ok(csv.startsWith('\uFEFF'));
    const lines = csv.slice(1).split('\r\n');
    assert.strictEqual(lines.length, 2);
    assert.strictEqual(
      lines[1],
      '"Sea Point ""Tower""",ERF-101,"10 Main Rd, Sea Point",Underwriting,High,12000000,4500,8.5,uid-1,"alice;bob",2026-12-01,2026-12-15,2027-01-31,"Requires ""heritage"" review",MU2,2.5',
    );
  });

  test('convertGeoJsonToCsv keeps id/lat/lng unquoted while quoting properties and stringifying objects', () => {
    const csv = convertGeoJsonToCsv({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'f-1',
          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
          properties: {
            name: 'Bo-Kaap "A"',
            tags: { heritage: true },
            emptyProp: null,
          },
        },
      ],
    });

    assert.strictEqual(
      csv,
      'id,latitude,longitude,name,tags,emptyProp\nf-1,-33.9249,18.4241,"Bo-Kaap ""A""","{""heritage"":true}",',
    );
  });
});
