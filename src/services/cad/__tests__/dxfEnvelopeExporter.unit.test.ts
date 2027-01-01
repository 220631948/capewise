/**
 * ============================================================
 * FILE: src/services/cad/__tests__/dxfEnvelopeExporter.unit.test.ts
 * PURPOSE:
 *   Unit & route tests for the pure-TS 4-layer Architect AutoCAD R2000 DXF
 *   exporter and Express routes (/api/cad/dxf/preview and /api/cad/dxf/massing).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  CadDxfInputError,
  DXF_LAYER_BOUNDARY,
  DXF_LAYER_CONFLICT_MARKERS,
  DXF_LAYER_CORRIDOR_RESERVE,
  DXF_LAYER_DISCLAIMER,
  DXF_LAYER_MASSING,
  DXF_LAYER_SETBACKS,
  DXF_LAYER_TRENCH_CENTERLINE,
  DXF_STATUTORY_DISCLAIMER,
  exportCorridorDxfAlignment,
  exportParcelDxfEnvelope,
  wgs84ToLo19Metric,
} from '../dxfEnvelopeExporter.ts';
import { wgs84ToLo19 } from '../../coordinateTransformService.ts';
import { CAD_DXF_STATUTORY_DISCLAIMER } from '../../dossierStatutoryConstants.ts';
import {
  handleCadCorridorDxfDownload,
  handleCadCorridorDxfPreview,
  handleCadDxfMassing,
  handleCadDxfPreview,
} from '../../../server/routes/cadDxfRoutes.ts';

const RETREAT_ERF_RING: ReadonlyArray<readonly [number, number]> = [
  [18.4718, -34.0578],
  [18.4721, -34.0578],
  [18.4721, -34.0581],
  [18.4718, -34.0581],
  [18.4718, -34.0578],
];

// Cape Town CBD parcel anchored at 18.4241E, -33.9249S (~248.92 m2)
const CAPE_TOWN_249M2_RING: ReadonlyArray<readonly [number, number]> = [
  [18.4241, -33.9249],
  [18.424271, -33.9249],
  [18.424271, -33.925042],
  [18.4241, -33.925042],
  [18.4241, -33.9249],
];

// Compact SR1 parcel <=200 m2 (~150 m2)
const SMALL_SR1_150M2_RING: ReadonlyArray<readonly [number, number]> = [
  [18.4241, -33.9249],
  [18.42423, -33.9249],
  [18.42423, -33.925012],
  [18.4241, -33.925012],
  [18.4241, -33.9249],
];

// Large SR1 parcel >1000 m2 (~1250 m2)
const LARGE_SR1_1250M2_RING: ReadonlyArray<readonly [number, number]> = [
  [18.4241, -33.9249],
  [18.42448, -33.9249],
  [18.42448, -33.92522],
  [18.4241, -33.92522],
  [18.4241, -33.9249],
];

// Concave L-shaped parcel ring around Cape Town City Hall (18.4241, -33.9249)
const CITY_HALL_L_RING: ReadonlyArray<readonly [number, number]> = [
  [18.4241, -33.9249],
  [18.4247, -33.9249],
  [18.4247, -33.9252],
  [18.4244, -33.9252],
  [18.4244, -33.9255],
  [18.4241, -33.9255],
  [18.4241, -33.9249],
];

// Concave L-shaped Cape Town parcel (~60m x 60m with a 30m x 30m notch)
const CONCAVE_L_RING: ReadonlyArray<readonly [number, number]> = [
  [18.4710, -34.0570],
  [18.4716, -34.0570],
  [18.4716, -34.0573],
  [18.4713, -34.0573],
  [18.4713, -34.0576],
  [18.4710, -34.0576],
  [18.4710, -34.0570],
];

interface DxfPair {
  code: number;
  value: string;
}

function parseDxfPairs(dxf: string): DxfPair[] {
  const lines = dxf.replace(/\r\n/g, '\n').trimEnd().split('\n');
  assert.equal(lines.length % 2, 0, 'DXF must have an even number of group-code/value lines');
  const pairs: DxfPair[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    pairs.push({ code: Number(lines[i].trim()), value: lines[i + 1] });
  }
  return pairs;
}

function getHeaderVar(pairs: DxfPair[], varName: string): DxfPair[] {
  const idx = pairs.findIndex((p) => p.code === 9 && p.value === varName);
  if (idx === -1) return [];
  const result: DxfPair[] = [];
  for (let i = idx + 1; i < pairs.length; i += 1) {
    if (pairs[i].code === 9 || pairs[i].code === 0) break;
    result.push(pairs[i]);
  }
  return result;
}

function assertValidR2000Structure(dxf: string): void {
  const pairs = parseDxfPairs(dxf);

  // Verify required sections in order
  const sections: string[] = [];
  for (let i = 0; i < pairs.length - 1; i += 1) {
    if (pairs[i].code === 0 && pairs[i].value === 'SECTION' && pairs[i + 1].code === 2) {
      sections.push(pairs[i + 1].value);
    }
  }
  assert.deepEqual(
    sections,
    ['HEADER', 'TABLES', 'BLOCKS', 'ENTITIES', 'OBJECTS'],
    'R2000 DXF must emit HEADER, TABLES, BLOCKS, ENTITIES, and OBJECTS sections in order',
  );

  // Header variables
  const acadVer = getHeaderVar(pairs, '$ACADVER');
  assert.equal(acadVer[0]?.value, 'AC1015');
  const insunits = getHeaderVar(pairs, '$INSUNITS');
  assert.equal(insunits[0]?.value, '6');
  const measurement = getHeaderVar(pairs, '$MEASUREMENT');
  assert.equal(measurement[0]?.value, '1');
  const handseed = getHeaderVar(pairs, '$HANDSEED');
  assert.equal(handseed[0]?.code, 5, '$HANDSEED must use group code 5');
  const handseedInt = parseInt(handseed[0].value, 16);
  assert.ok(Number.isFinite(handseedInt) && handseedInt > 1, '$HANDSEED must be a valid hex handle');

  // Verify required tables
  const tables: string[] = [];
  for (let i = 0; i < pairs.length - 1; i += 1) {
    if (pairs[i].code === 0 && pairs[i].value === 'TABLE' && pairs[i + 1].code === 2) {
      tables.push(pairs[i + 1].value);
    }
  }
  for (const requiredTable of ['LTYPE', 'LAYER', 'STYLE', 'BLOCK_RECORD']) {
    assert.ok(tables.includes(requiredTable), `TABLES must include ${requiredTable}`);
  }

  // Verify AcDbSymbolTable & AcDbSymbolTableRecord markers
  assert.ok(pairs.some((p) => p.code === 100 && p.value === 'AcDbSymbolTable'));
  assert.ok(pairs.some((p) => p.code === 100 && p.value === 'AcDbSymbolTableRecord'));

  // Verify *Model_Space and *Paper_Space in BLOCKS
  assert.ok(dxf.includes('*Model_Space'));
  assert.ok(dxf.includes('*Paper_Space'));

  // Verify OBJECTS DICTIONARY
  assert.ok(pairs.some((p) => p.code === 0 && p.value === 'DICTIONARY'));
  assert.ok(pairs.some((p) => p.code === 100 && p.value === 'AcDbDictionary'));

  // Verify all handles (code 5 outside HEADER) are unique, monotonic hex, and < $HANDSEED
  const usedHandles = new Set<number>();
  let inHeader = false;
  let lastHandle = 0;
  let ownerHandleCount = 0;
  for (let i = 0; i < pairs.length; i += 1) {
    const p = pairs[i];
    if (p.code === 0 && p.value === 'SECTION' && pairs[i + 1]?.value === 'HEADER') {
      inHeader = true;
    } else if (p.code === 0 && p.value === 'ENDSEC') {
      inHeader = false;
    }
    if (!inHeader && p.code === 5) {
      const h = parseInt(p.value, 16);
      assert.ok(Number.isFinite(h) && h > 0, `Invalid hex handle "${p.value}"`);
      assert.ok(!usedHandles.has(h), `Duplicate DXF handle "${p.value}"`);
      assert.ok(h < handseedInt, `Handle ${p.value} must be less than $HANDSEED ${handseed[0].value}`);
      usedHandles.add(h);
      if (h > lastHandle) lastHandle = h;
    }
    if (!inHeader && p.code === 330) {
      ownerHandleCount += 1;
    }
  }
  assert.ok(usedHandles.size >= 15, 'Expected handles on tables, records, blocks, entities, and objects');
  assert.ok(ownerHandleCount >= 15, 'Expected owner handles (330) across tables, blocks, entities, and objects');
  assert.ok(handseedInt > lastHandle, '$HANDSEED must exceed the highest allocated handle');
}

function extract3DFaces(dxf: string): Array<{
  layer: string;
  zs: [number, number, number, number];
}> {
  const pairs = parseDxfPairs(dxf);
  const faces: Array<{ layer: string; zs: [number, number, number, number] }> = [];
  for (let i = 0; i < pairs.length; i += 1) {
    if (pairs[i].code === 0 && pairs[i].value === '3DFACE') {
      let layer = '';
      const zMap = new Map<number, number>();
      for (let j = i + 1; j < pairs.length && pairs[j].code !== 0; j += 1) {
        if (pairs[j].code === 8) layer = pairs[j].value;
        if (pairs[j].code === 30 || pairs[j].code === 31 || pairs[j].code === 32 || pairs[j].code === 33) {
          zMap.set(pairs[j].code, Number(pairs[j].value));
        }
      }
      faces.push({
        layer,
        zs: [
          zMap.get(30) ?? NaN,
          zMap.get(31) ?? NaN,
          zMap.get(32) ?? NaN,
          zMap.get(33) ?? NaN,
        ],
      });
    }
  }
  return faces;
}

function buildPolygonRing(vertexCount: number): Array<[number, number]> {
  const cx = 18.472;
  const cy = -34.058;
  const r = 0.0005;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < vertexCount; i += 1) {
    const angle = (2 * Math.PI * i) / vertexCount;
    pts.push([
      Number((cx + r * Math.cos(angle)).toFixed(7)),
      Number((cy + r * Math.sin(angle)).toFixed(7)),
    ]);
  }
  return pts;
}

function createMockRes() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    setHeader(key: string, val: string) {
      headers.set(key.toLowerCase(), val);
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
    send(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as Response;
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
    getHeader: (key: string) => headers.get(key.toLowerCase()),
  };
}

describe('exportParcelDxfEnvelope', () => {
  it('emits compliant AutoCAD R2000 2D preview DXF with $INSUNITS=6, handles, sections, canonical disclaimer, and NO massing layer', () => {
    const out = exportParcelDxfEnvelope({
      ring: RETREAT_ERF_RING,
      zoningCode: 'SR1',
      erfNumber: '1029',
      sg26Code: 'C01600070000102900000',
      suburb: 'Cafda Village',
      coordinateMode: 'local_metric',
      includeMassing: false,
      retrievedAt: '2026-12-30T12:00:00Z',
    });

    assertValidR2000Structure(out.dxf);
    const pairs = parseDxfPairs(out.dxf);
    const extMax = getHeaderVar(pairs, '$EXTMAX');
    const extMaxZ = extMax.find((p) => p.code === 30)?.value;
    assert.equal(extMaxZ, '0.0000', '2D preview $EXTMAX Z must be 0.0000');

    assert.ok(out.dxf.includes('100\r\nAcDbPolyline'), 'LWPOLYLINE must carry AcDbPolyline subclass marker');
    assert.ok(out.dxf.includes('100\r\nAcDbText'), 'TEXT must carry AcDbText subclass marker');
    assert.ok(out.dxf.includes(DXF_LAYER_BOUNDARY));
    assert.ok(out.dxf.includes(DXF_LAYER_SETBACKS));
    assert.ok(out.dxf.includes(DXF_LAYER_DISCLAIMER));
    assert.ok(!out.dxf.includes(DXF_LAYER_MASSING), '2D preview must omit 03_MASSING_ENVELOPE');
    assert.ok(!out.dxf.includes('3DFACE'), '2D preview must omit 3DFACE entities');
    assert.equal(DXF_STATUTORY_DISCLAIMER, CAD_DXF_STATUTORY_DISCLAIMER);
    assert.ok(out.dxf.includes(CAD_DXF_STATUTORY_DISCLAIMER), 'Disclaimer layer must include canonical statutory disclaimer');
    assert.ok(out.dxf.includes('Geomatics Profession Act 19 of 2013'));
    assert.ok(out.dxf.includes('Land Survey Act 8 of 1997'));
    assert.ok(out.dxf.includes('Planning Profession Act 36 of 2002 Section 16'));
    assert.ok(out.dxf.includes('Consumer Protection Act 68 of 2008 Section 41'));
    assert.ok(!out.dxf.includes('Planning Profession Act Section 41'), 'Must not cite nonexistent Planning Profession Act Section 41');
    assert.equal(out.summary.setbackMethod, 'uniform-conservative-fallback');
    assert.ok(out.summary.parcelAreaM2 > 500 && out.summary.parcelAreaM2 < 1500);
    assert.equal(out.summary.epsg, null);
    assert.equal(out.summary.lo19AxisOrientation, null);
    assert.equal(out.previewSvgPaths.viewBox, '0 0 240 160');
    assert.ok(out.previewSvgPaths.boundary.startsWith('M'));
  });

  it('maps Cape Town City Hall (18.4241, -33.9249) to South-Oriented EPSG:2048 [+53251.515, +3755480.588] matching wgs84ToLo19 within 0.01m, discloses right-handed CAD axes, and keeps SVG preview upright', () => {
    const official = wgs84ToLo19(18.4241, -33.9249);
    const [southY, southX] = wgs84ToLo19Metric(18.4241, -33.9249, 'south_oriented');
    assert.ok(Math.abs(southY - official.y) <= 0.01, `Expected Westing Y near ${official.y}, got ${southY}`);
    assert.ok(Math.abs(southX - official.x) <= 0.01, `Expected Southing X near ${official.x}, got ${southX}`);
    assert.ok(
      Math.abs(southY - 53251.515) <= 0.01,
      `Expected Westing +53251.515 ±0.01m, got ${southY}`,
    );
    assert.ok(
      Math.abs(southX - 3755480.588) <= 0.01,
      `Expected Southing +3755480.588 ±0.01m, got ${southX}`,
    );

    const [cadEasting, cadNorthing] = wgs84ToLo19Metric(18.4241, -33.9249, 'cad_right_handed');
    assert.ok(Math.abs(cadEasting + 53251.515) <= 0.01);
    assert.ok(Math.abs(cadNorthing + 3755480.588) <= 0.01);

    const localOut = exportParcelDxfEnvelope({
      ring: CITY_HALL_L_RING,
      zoningCode: 'GB7',
      coordinateMode: 'local_metric',
      includeMassing: false,
    });

    const southOut = exportParcelDxfEnvelope({
      ring: CITY_HALL_L_RING,
      zoningCode: 'GB7',
      coordinateMode: 'georeferenced_lo19',
      lo19AxisOrientation: 'south_oriented',
      includeMassing: false,
    });
    assertValidR2000Structure(southOut.dxf);
    assert.equal(southOut.summary.epsg, 2048);
    assert.equal(southOut.summary.lo19AxisOrientation, 'south_oriented');
    assert.ok(southOut.summary.crsConvention.includes('South-Oriented'));
    assert.ok(southOut.dxf.includes('Westing=+Y, Southing=+X'));
    assert.ok(southOut.dxf.includes('53251.5'));
    assert.ok(southOut.dxf.includes('3755480.5'));
    assert.equal(
      southOut.previewSvgPaths.boundary,
      localOut.previewSvgPaths.boundary,
      'SVG schematic preview must stay upright in Lo19 south-oriented mode',
    );

    const cadOut = exportParcelDxfEnvelope({
      ring: CITY_HALL_L_RING,
      zoningCode: 'GB7',
      coordinateMode: 'georeferenced_lo19',
      lo19AxisOrientation: 'cad_right_handed',
      includeMassing: false,
    });
    assertValidR2000Structure(cadOut.dxf);
    assert.equal(cadOut.summary.epsg, 2048);
    assert.equal(cadOut.summary.lo19AxisOrientation, 'cad_right_handed');
    assert.ok(
      cadOut.summary.crsConvention.includes('-Y') && cadOut.summary.crsConvention.includes('-X'),
      'Summary must explicitly disclose -Y/-X right-handed CAD axes',
    );
    assert.ok(
      cadOut.dxf.includes('999\r\nCRS: EPSG:2048 Hartebeesthoek94 Lo19 (Metres) - CAD Easting=-Y(Westing), Northing=-X(Southing)'),
      '999 comment must explicitly disclose CAD Easting=-Y(Westing), Northing=-X(Southing)',
    );
    assert.ok(
      cadOut.dxf.includes('Lo19 CAD North-Up (EPSG:2048 negated -Y/-X, m)'),
      'Title-block text must explicitly disclose negated -Y/-X axes',
    );
    assert.equal(
      cadOut.previewSvgPaths.boundary,
      localOut.previewSvgPaths.boundary,
      'SVG schematic preview must stay upright in Lo19 CAD right-handed mode',
    );
  });

  it('applies DMS Item 22 SR1 area-band setbacks instead of flat static defaults', () => {
    const band249 = exportParcelDxfEnvelope({
      ring: CAPE_TOWN_249M2_RING,
      zoningCode: 'SR1',
      coordinateMode: 'local_metric',
    });
    assert.ok(
      band249.summary.parcelAreaM2 > 200 && band249.summary.parcelAreaM2 <= 350,
      `Expected >200-350 m2 parcel, got ${band249.summary.parcelAreaM2}`,
    );
    assert.equal(band249.summary.streetSetbackM, 1.5);
    assert.equal(band249.summary.commonBoundarySetbackM, 0);
    assert.equal(band249.summary.rearSetbackM, 0);
    assert.equal(band249.summary.appliedUniformInsetM, 1.5);

    const bandSmall = exportParcelDxfEnvelope({
      ring: SMALL_SR1_150M2_RING,
      zoningCode: 'SR1',
      coordinateMode: 'local_metric',
    });
    assert.ok(bandSmall.summary.parcelAreaM2 <= 200);
    assert.equal(bandSmall.summary.streetSetbackM, 1.0);
    assert.equal(bandSmall.summary.commonBoundarySetbackM, 0);
    assert.equal(bandSmall.summary.rearSetbackM, 0);

    const bandLarge = exportParcelDxfEnvelope({
      ring: LARGE_SR1_1250M2_RING,
      zoningCode: 'SR1',
      coordinateMode: 'local_metric',
    });
    assert.ok(bandLarge.summary.parcelAreaM2 > 1000 && bandLarge.summary.parcelAreaM2 <= 2000);
    assert.equal(bandLarge.summary.streetSetbackM, 4.5);
    assert.equal(bandLarge.summary.commonBoundarySetbackM, 3.0);
    assert.equal(bandLarge.summary.rearSetbackM, 3.0);
  });

  it('emits closed 3D massing with $EXTMAX Z = maxHeightM and floor/roof cap 3DFACE triangles for convex and concave polygons', () => {
    for (const [label, ring] of [
      ['convex', RETREAT_ERF_RING],
      ['concave', CONCAVE_L_RING],
    ] as const) {
      const out = exportParcelDxfEnvelope({
        ring,
        zoningCode: 'GR2',
        coordinateMode: 'utm_34s',
        includeMassing: true,
        proposedHeightM: 15,
      });

      assertValidR2000Structure(out.dxf);
      assert.equal(out.summary.epsg, 32734);
      assert.ok(out.dxf.includes(DXF_LAYER_MASSING));

      const pairs = parseDxfPairs(out.dxf);
      const extMax = getHeaderVar(pairs, '$EXTMAX');
      const extMaxZ = Number(extMax.find((p) => p.code === 30)?.value);
      assert.equal(extMaxZ, 15, `${label}: $EXTMAX Z must equal maxHeightM (15)`);

      const faces = extract3DFaces(out.dxf).filter((f) => f.layer === DXF_LAYER_MASSING);
      const floorCaps = faces.filter((f) => f.zs.every((z) => Math.abs(z) < 1e-6));
      const roofCaps = faces.filter((f) => f.zs.every((z) => Math.abs(z - 15) < 1e-6));
      const walls = faces.filter(
        (f) => f.zs.some((z) => Math.abs(z) < 1e-6) && f.zs.some((z) => Math.abs(z - 15) < 1e-6),
      );

      assert.ok(walls.length >= 4, `${label}: expected vertical perimeter wall 3DFACE quads`);
      assert.ok(floorCaps.length >= 2, `${label}: expected floor cap 3DFACE triangles at z=0`);
      assert.ok(roofCaps.length >= 2, `${label}: expected roof cap 3DFACE triangles at z=maxHeightM`);
      assert.equal(
        floorCaps.length,
        roofCaps.length,
        `${label}: floor and roof cap triangle counts must match`,
      );
    }
  });

  it('rejects missing or unrecognized zoningCode instead of falling back to SR1', () => {
    for (const invalidZoning of ['', '   ', 'UNKNOWN', 'N/A', 'NOT_A_ZONE', 'XYZ99', 'AG_INVALID_ZONE', 'UNKNOWN_ZONE_99']) {
      assert.throws(
        () =>
          exportParcelDxfEnvelope({
            ring: RETREAT_ERF_RING,
            zoningCode: invalidZoning,
          }),
        /zoning code/i,
        `Expected zoningCode "${invalidZoning}" to be rejected`,
      );
    }
  });

  it('rejects Null-Island [0, 0] and degenerate rings', () => {
    assert.throws(
      () =>
        exportParcelDxfEnvelope({
          ring: [
            [0, 0],
            [0.00001, 0],
            [0.00001, 0.00001],
          ],
          zoningCode: 'SR1',
        }),
      /Null-Island|invalid/i,
    );
    assert.throws(
      () =>
        exportParcelDxfEnvelope({
          ring: [
            [18.47, -34.05],
            [18.48, -34.05],
          ],
          zoningCode: 'SR1',
        }),
      /at least 3 vertices/,
    );
    assert.throws(
      () =>
        exportParcelDxfEnvelope({
          ring: RETREAT_ERF_RING,
          zoningCode: 'AG_INVALID_ZONE',
        }),
      /Unrecognized DMS 2015 zoning code/i,
    );
    assert.throws(
      () =>
        exportParcelDxfEnvelope({
          ring: RETREAT_ERF_RING,
          zoningCode: '   ',
        }),
      /Zoning code is required/i,
    );
  });

  it('throws typed CadDxfInputError for geometry and zero-area rejections', () => {
    assert.throws(
      () =>
        exportParcelDxfEnvelope({
          ring: [
            [0, 0],
            [0.00001, 0],
            [0.00001, 0.00001],
          ],
          zoningCode: 'SR1',
        }),
      (err: unknown) => err instanceof CadDxfInputError && err.code === 'CAD_GEOMETRY_ERROR',
    );
    assert.throws(
      () =>
        exportParcelDxfEnvelope({
          ring: [
            [18.4718, -34.0578],
            [18.4718, -34.0578],
            [18.4718, -34.0578],
            [18.4718, -34.0578],
          ],
          zoningCode: 'SR1',
        }),
      (err: unknown) =>
        err instanceof CadDxfInputError &&
        err.code === 'CAD_GEOMETRY_ERROR' &&
        /positive geodesic area/i.test(err.message),
    );
  });

  it('rejects unmapped and empty zoning codes with CadDxfInputError instead of falling back to SR1', () => {
    for (const badCode of ['INVALID_ZONE_XYZ', 'Transport 1 (TR1)', 'AG', '', '   ']) {
      assert.throws(
        () =>
          exportParcelDxfEnvelope({
            ring: RETREAT_ERF_RING,
            zoningCode: badCode,
          }),
        (err: unknown) =>
          err instanceof CadDxfInputError && err.code === 'UNSUPPORTED_ZONING_CODE',
        `Expected CadDxfInputError for zoningCode "${badCode}"`,
      );
    }
  });

  it('accepts valid codified zoning labels and emits canonical zoningCode', () => {
    const out = exportParcelDxfEnvelope({
      ring: RETREAT_ERF_RING,
      zoningCode: 'Single Residential 1 (SR1)',
      coordinateMode: 'local_metric',
      includeMassing: false,
    });
    assert.equal(out.summary.zoningCode, 'SR1');
    assert.equal(out.summary.streetSetbackM, 3.5);
  });
});

describe('cadDxfRoutes handlers', () => {
  it('POST /api/cad/dxf/preview strips massing and returns JSON with R2000 DXF', () => {
    const mock = createMockRes();
    const req = {
      body: {
        ring: RETREAT_ERF_RING,
        zoningCode: 'SR1',
        erfNumber: '1029',
        coordinateMode: 'local_metric',
      },
    } as unknown as Request;

    handleCadDxfPreview(req, mock.res);
    assert.equal(mock.getStatus(), 200);
    const payload = mock.getBody() as { data: { dxf: string; summary: { includeMassing: boolean } } };
    assert.equal(payload.data.summary.includeMassing, false);
    assert.ok(!payload.data.dxf.includes(DXF_LAYER_MASSING));
    assertValidR2000Structure(payload.data.dxf);
  });

  it('POST /api/cad/dxf/massing returns application/dxf attachment with 3DFACE massing and forwards lo19AxisOrientation', () => {
    const mock = createMockRes();
    const req = {
      body: {
        ring: RETREAT_ERF_RING,
        zoningCode: 'GB1',
        erfNumber: '2048/RE',
        coordinateMode: 'georeferenced_lo19',
        lo19AxisOrientation: 'cad_right_handed',
      },
    } as unknown as Request;

    handleCadDxfMassing(req, mock.res);
    assert.equal(mock.getStatus(), 200);
    assert.equal(mock.getHeader('content-type'), 'application/dxf; charset=utf-8');
    assert.ok(mock.getHeader('content-disposition')?.includes('capewise-erf-2048-RE-massing.dxf'));
    const dxf = String(mock.getBody());
    assertValidR2000Structure(dxf);
    assert.ok(dxf.includes(DXF_LAYER_MASSING));
    assert.ok(dxf.includes('3DFACE'));
    assert.ok(dxf.includes('CAD Easting=-Y(Westing), Northing=-X(Southing)'));
  });

  it('rejects missing zoningCode with HTTP 400 on both preview and massing routes', () => {
    for (const handler of [handleCadDxfPreview, handleCadDxfMassing]) {
      const mock = createMockRes();
      const req = {
        body: {
          ring: RETREAT_ERF_RING,
          coordinateMode: 'local_metric',
        },
      } as unknown as Request;

      handler(req, mock.res);
      assert.equal(mock.getStatus(), 400);
      const payload = mock.getBody() as {
        code: string;
        message: string;
        issues: Array<{ path: string; message: string }>;
      };
      assert.equal(payload.code, 'INVALID_CAD_REQUEST');
      assert.ok(payload.issues.some((i) => i.path === 'zoningCode'));
    }
  });

  it('rejects unmapped zoning codes (INVALID_ZONE_XYZ, Transport 1 (TR1), AG) with HTTP 400', () => {
    for (const zoningCode of ['INVALID_ZONE_XYZ', 'Transport 1 (TR1)', 'AG']) {
      for (const handler of [handleCadDxfPreview, handleCadDxfMassing]) {
        const mock = createMockRes();
        const req = {
          body: {
            ring: RETREAT_ERF_RING,
            zoningCode,
            coordinateMode: 'local_metric',
          },
        } as unknown as Request;

        handler(req, mock.res);
        assert.equal(mock.getStatus(), 400, `Expected 400 for ${zoningCode}`);
        const payload = mock.getBody() as {
          code: string;
          message: string;
          issues: Array<{ path: string; message: string }>;
        };
        assert.equal(payload.code, 'INVALID_CAD_REQUEST');
        assert.ok(
          payload.issues.some((i) => i.path === 'zoningCode' && /Unsupported or unmapped/i.test(i.message)),
        );
      }
    }
  });

  it('accepts valid codified zoning labels such as Single Residential 1 (SR1)', () => {
    const mock = createMockRes();
    const req = {
      body: {
        ring: RETREAT_ERF_RING,
        zoningCode: 'Single Residential 1 (SR1)',
        coordinateMode: 'local_metric',
      },
    } as unknown as Request;

    handleCadDxfPreview(req, mock.res);
    assert.equal(mock.getStatus(), 200);
    const payload = mock.getBody() as { data: { summary: { zoningCode: string } } };
    assert.equal(payload.data.summary.zoningCode, 'SR1');
  });

  it('returns HTTP 400 with typed code and message for CadDxfInputError geometry rejections', () => {
    for (const handler of [handleCadDxfPreview, handleCadDxfMassing]) {
      const mock = createMockRes();
      const req = {
        body: {
          ring: [
            [0, 0],
            [0.00001, 0],
            [0.00001, 0.00001],
          ],
          zoningCode: 'SR1',
          coordinateMode: 'local_metric',
        },
      } as unknown as Request;

      handler(req, mock.res);
      assert.equal(mock.getStatus(), 400);
      const payload = mock.getBody() as { code: string; message: string };
      assert.equal(payload.code, 'CAD_GEOMETRY_ERROR');
      assert.match(payload.message, /Null-Island|invalid/i);
    }
  });

  it('returns HTTP 500 via sendSafeError for unexpected runtime errors and redacts details in production', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const origConsoleError = console.error;
    const loggedCalls: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      loggedCalls.push(args);
    };

    try {
      process.env.NODE_ENV = 'production';
      const boom = () => {
        throw new Error('sensitive internal stack detail: pg://10.0.0.5');
      };

      const previewMock = createMockRes();
      handleCadDxfPreview(
        {
          body: { ring: RETREAT_ERF_RING, zoningCode: 'SR1', coordinateMode: 'local_metric' },
        } as unknown as Request,
        previewMock.res,
        boom,
      );
      assert.equal(previewMock.getStatus(), 500);
      const previewPayload = previewMock.getBody() as { code: string; error: string };
      assert.equal(previewPayload.code, 'CAD_DXF_PREVIEW_ERROR');
      assert.equal(previewPayload.error, 'DXF preview could not be generated.');
      assert.ok(!previewPayload.error.includes('sensitive internal'));

      const massingMock = createMockRes();
      handleCadDxfMassing(
        {
          body: { ring: RETREAT_ERF_RING, zoningCode: 'GB1', coordinateMode: 'utm_34s' },
        } as unknown as Request,
        massingMock.res,
        boom,
      );
      assert.equal(massingMock.getStatus(), 500);
      const massingPayload = massingMock.getBody() as { code: string; error: string };
      assert.equal(massingPayload.code, 'CAD_DXF_MASSING_ERROR');
      assert.equal(massingPayload.error, '3D DXF massing export failed.');
      assert.ok(!massingPayload.error.includes('sensitive internal'));

      assert.equal(loggedCalls.length, 2);
    } finally {
      console.error = origConsoleError;
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
    }
  });

  it('rejects missing or unknown zoningCode with HTTP 400 on both preview and massing routes', () => {
    for (const zoningCode of [undefined, '', '   ', 'ZZ99', 'AG_INVALID_ZONE', 'Unmapped Special Zone', 'UNKNOWN_ZONE_99']) {
      const body =
        zoningCode === undefined
          ? { ring: RETREAT_ERF_RING, coordinateMode: 'local_metric' }
          : { ring: RETREAT_ERF_RING, zoningCode, coordinateMode: 'local_metric' };
      const previewMock = createMockRes();
      handleCadDxfPreview({ body } as unknown as Request, previewMock.res);
      assert.equal(
        previewMock.getStatus(),
        400,
        `Preview route must return 400 for zoningCode=${String(zoningCode)}`,
      );
      assert.equal((previewMock.getBody() as { code: string }).code, 'INVALID_CAD_REQUEST');

      const massingMock = createMockRes();
      handleCadDxfMassing({ body } as unknown as Request, massingMock.res);
      assert.equal(
        massingMock.getStatus(),
        400,
        `Massing route must return 400 for zoningCode=${String(zoningCode)}`,
      );
      assert.equal((massingMock.getBody() as { code: string }).code, 'INVALID_CAD_REQUEST');
    }
  });

  it('accepts valid rings with >500 vertices up to 5,000 vertices and rejects >5,000 vertices', () => {
    const ring600 = buildPolygonRing(600);
    const preview600 = createMockRes();
    handleCadDxfPreview(
      {
        body: {
          ring: ring600,
          zoningCode: 'SR1',
          coordinateMode: 'local_metric',
        },
      } as unknown as Request,
      preview600.res,
    );
    assert.equal(preview600.getStatus(), 200);

    const ring5000 = buildPolygonRing(5000);
    const preview5000 = createMockRes();
    handleCadDxfPreview(
      {
        body: {
          ring: ring5000,
          zoningCode: 'SR1',
          coordinateMode: 'local_metric',
        },
      } as unknown as Request,
      preview5000.res,
    );
    assert.equal(preview5000.getStatus(), 200);

    const ring5001 = buildPolygonRing(5001);
    const preview5001 = createMockRes();
    handleCadDxfPreview(
      {
        body: {
          ring: ring5001,
          zoningCode: 'SR1',
          coordinateMode: 'local_metric',
        },
      } as unknown as Request,
      preview5001.res,
    );
    assert.equal(preview5001.getStatus(), 400);
  });

  it('exportCorridorDxfAlignment emits AutoCAD R2000 open LWPOLYLINE trench, closed corridor reserve, conflict callouts, and wayleave disclaimer across CRS modes', () => {
    const line: ReadonlyArray<readonly [number, number]> = [
      [18.4700, -33.9600],
      [18.4700, -33.9650],
      [18.4720, -33.9650],
    ];
    const local = exportCorridorDxfAlignment({
      coordinates: line,
      halfWidthMeters: 15,
      corridorName: 'Main Rd FTTH',
      coordinateMode: 'local_metric',
      homesPassedCount: 42,
      homesPassedPerKm: 56.2,
      conflicts: [
        {
          layer: 'Railway Reserve',
          label: 'Southern Line Crossing',
          coordinates: [18.4700, -33.9625],
          distanceMeters: 0,
        },
      ],
      retrievedAt: '2026-12-30T12:00:00Z',
    });

    assertValidR2000Structure(local.dxf);

    const pairs = parseDxfPairs(local.dxf);
    const lwPolylines: Array<{ layer: string; closedFlag: number; vertexCount: number }> = [];
    for (let i = 0; i < pairs.length; i += 1) {
      if (pairs[i].code === 0 && pairs[i].value === 'LWPOLYLINE') {
        let layer = '';
        let closedFlag = -1;
        let vertexCount = 0;
        for (let j = i + 1; j < pairs.length; j += 1) {
          if (pairs[j].code === 0) break;
          if (pairs[j].code === 8) layer = pairs[j].value;
          if (pairs[j].code === 70) closedFlag = Number(pairs[j].value);
          if (pairs[j].code === 10) vertexCount += 1;
        }
        lwPolylines.push({ layer, closedFlag, vertexCount });
      }
    }

    const trenchPoly = lwPolylines.find((p) => p.layer === DXF_LAYER_TRENCH_CENTERLINE);
    assert.ok(trenchPoly, 'Expected trench centerline LWPOLYLINE');
    assert.equal(trenchPoly.closedFlag, 0, 'Trench centerline must be emitted as open LWPOLYLINE (70=0)');
    assert.equal(trenchPoly.vertexCount, 3);

    const reservePoly = lwPolylines.find((p) => p.layer === DXF_LAYER_CORRIDOR_RESERVE);
    assert.ok(reservePoly, 'Expected corridor reserve LWPOLYLINE');
    assert.equal(reservePoly.closedFlag, 1, 'Corridor reserve must be emitted as closed LWPOLYLINE (70=1)');

    assert.ok(local.dxf.includes(DXF_LAYER_CONFLICT_MARKERS));
    assert.ok(local.dxf.includes(DXF_LAYER_DISCLAIMER));
    assert.ok(local.dxf.includes('CIRCLE'), 'Conflict marker must emit CIRCLE entity');
    assert.ok(local.dxf.includes('Southern Line Crossing'));
    assert.ok(local.dxf.includes('Wayleave Management System'));
    assert.ok(!local.dxf.includes('zoning_dms'));
    assert.equal(local.summary.dxfVersion, 'AC1015');
    assert.equal(local.summary.measurement, 1);
    assert.equal(local.summary.epsg, null);
    assert.equal(local.summary.conflictMarkerCount, 1);

    const lo19 = exportCorridorDxfAlignment({
      coordinates: line,
      halfWidthMeters: 15,
      coordinateMode: 'georeferenced_lo19',
    });
    assertValidR2000Structure(lo19.dxf);
    assert.equal(lo19.summary.epsg, 2048);
    assert.equal(lo19.summary.lo19AxisOrientation, 'south_oriented');
    assert.match(lo19.summary.crsConvention, /EPSG:2048.*South-Oriented/i);
    assert.ok(lo19.dxf.includes('EPSG:2048'));

    const lo19NorthUp = exportCorridorDxfAlignment({
      coordinates: line,
      halfWidthMeters: 15,
      coordinateMode: 'georeferenced_lo19',
      lo19AxisOrientation: 'cad_right_handed',
    });
    assertValidR2000Structure(lo19NorthUp.dxf);
    assert.equal(lo19NorthUp.summary.epsg, 2048);
    assert.equal(lo19NorthUp.summary.lo19AxisOrientation, 'cad_right_handed');
    assert.match(lo19NorthUp.summary.crsConvention, /CAD North-Up/i);
    assert.ok(lo19NorthUp.dxf.includes('CAD Easting=-Y(Westing), Northing=-X(Southing)'));

    // Verify negated Lo19 coordinates between south_oriented and cad_right_handed
    const extractFirstCenterlineVertex = (dxf: string): [number, number] => {
      const p = parseDxfPairs(dxf);
      for (let i = 0; i < p.length; i += 1) {
        if (p[i].code === 0 && p[i].value === 'LWPOLYLINE') {
          let isCenterline = false;
          let x: number | null = null;
          let y: number | null = null;
          for (let j = i + 1; j < p.length; j += 1) {
            if (p[j].code === 0) break;
            if (p[j].code === 8 && p[j].value === DXF_LAYER_TRENCH_CENTERLINE) isCenterline = true;
            if (isCenterline && p[j].code === 10 && x === null) x = Number(p[j].value);
            if (isCenterline && p[j].code === 20 && y === null) y = Number(p[j].value);
          }
          if (isCenterline && x !== null && y !== null) return [x, y];
        }
      }
      throw new Error('Centerline vertex not found');
    };
    const [southX, southY] = extractFirstCenterlineVertex(lo19.dxf);
    const [northUpX, northUpY] = extractFirstCenterlineVertex(lo19NorthUp.dxf);
    assert.ok(Math.abs(southX + northUpX) < 0.01, `Expected negated X: ${southX} vs ${northUpX}`);
    assert.ok(Math.abs(southY + northUpY) < 0.01, `Expected negated Y: ${southY} vs ${northUpY}`);

    assert.equal(local.summary.lo19AxisOrientation, null);
    assert.match(local.summary.crsConvention, /Local Metric/i);

    const utm = exportCorridorDxfAlignment({
      coordinates: line,
      halfWidthMeters: 15,
      coordinateMode: 'utm_34s',
    });
    assertValidR2000Structure(utm.dxf);
    assert.equal(utm.summary.epsg, 32734);
    assert.equal(utm.summary.lo19AxisOrientation, null);
    assert.match(utm.summary.crsConvention, /EPSG:32734/i);
    assert.ok(utm.dxf.includes('EPSG:32734'));
  });

  it('POST /api/cad/dxf/corridor/preview and /api/cad/dxf/corridor validate with Zod, reject Null-Island, and forward lo19AxisOrientation', () => {
    const badMock = createMockRes();
    handleCadCorridorDxfPreview(
      { body: { coordinates: [[18.47, -33.96]], halfWidthMeters: 15 } } as unknown as Request,
      badMock.res,
    );
    assert.equal(badMock.getStatus(), 400);

    const nullIslandMock = createMockRes();
    handleCadCorridorDxfPreview(
      {
        body: {
          coordinates: [
            [18.47, -33.96],
            [0, 0],
          ],
          halfWidthMeters: 15,
        },
      } as unknown as Request,
      nullIslandMock.res,
    );
    assert.equal(nullIslandMock.getStatus(), 400);

    const previewNorthUpMock = createMockRes();
    handleCadCorridorDxfPreview(
      {
        body: {
          coordinates: [
            [18.4700, -33.9600],
            [18.4700, -33.9650],
          ],
          halfWidthMeters: 20,
          corridorName: 'Claremont Fibre',
          coordinateMode: 'georeferenced_lo19',
          lo19AxisOrientation: 'cad_right_handed',
        },
      } as unknown as Request,
      previewNorthUpMock.res,
    );
    assert.equal(previewNorthUpMock.getStatus(), 200);
    const previewBody = previewNorthUpMock.getBody() as {
      data: {
        dxf: string;
        summary: { lo19AxisOrientation: string | null; crsConvention: string };
      };
    };
    assert.equal(previewBody.data.summary.lo19AxisOrientation, 'cad_right_handed');
    assert.match(previewBody.data.summary.crsConvention, /CAD North-Up/i);
    assert.ok(previewBody.data.dxf.includes('CAD Easting=-Y(Westing), Northing=-X(Southing)'));

    const dlMock = createMockRes();
    handleCadCorridorDxfDownload(
      {
        body: {
          coordinates: [
            [18.4700, -33.9600],
            [18.4700, -33.9650],
          ],
          halfWidthMeters: 20,
          corridorName: 'Claremont Fibre',
          coordinateMode: 'georeferenced_lo19',
          lo19AxisOrientation: 'cad_right_handed',
        },
      } as unknown as Request,
      dlMock.res,
    );
    assert.equal(dlMock.getStatus(), 200);
    assert.equal(dlMock.getHeader('content-type'), 'application/dxf; charset=utf-8');
    assert.ok(dlMock.getHeader('content-disposition')?.includes('capewise-corridor-Claremont-Fibre.dxf'));
    assert.ok(String(dlMock.getBody()).includes(DXF_LAYER_TRENCH_CENTERLINE));
    assert.ok(String(dlMock.getBody()).includes('CAD Easting=-Y(Westing), Northing=-X(Southing)'));
  });
});
