/**
 * ============================================================
 * FILE: src/services/cad/__tests__/dxfEnvelopeExporter.unit.test.ts
 * PURPOSE:
 *   Unit & route tests for the pure-TS 4-layer AutoCAD R12 (AC1009) Architect
 *   DXF exporter and Express routes (/api/cad/dxf/preview and
 *   /api/cad/dxf/massing).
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

interface DxfPair {
  code: string;
  value: string;
}

function parseDxfPairs(dxf: string): DxfPair[] {
  const raw = dxf.trim().split(/\r?\n/);
  assert.equal(raw.length % 2, 0, 'DXF file must consist of code/value pairs');
  const pairs: DxfPair[] = [];
  for (let i = 0; i < raw.length; i += 2) {
    pairs.push({ code: raw[i].trim(), value: raw[i + 1].trim() });
  }
  return pairs;
}

interface ParsedPolyline {
  layer: string;
  hasVerticesFollowFlag: boolean;
  closedFlag: number;
  elevation: number;
  vertices: Array<{ x: number; y: number; z: number }>;
  closedWithSeqend: boolean;
}

function parseR12Polylines(pairs: DxfPair[]): ParsedPolyline[] {
  const result: ParsedPolyline[] = [];
  let i = 0;
  while (i < pairs.length) {
    if (pairs[i].code === '0' && pairs[i].value === 'POLYLINE') {
      const poly: ParsedPolyline = {
        layer: '',
        hasVerticesFollowFlag: false,
        closedFlag: 0,
        elevation: 0,
        vertices: [],
        closedWithSeqend: false,
      };
      i += 1;
      while (i < pairs.length && pairs[i].code !== '0') {
        if (pairs[i].code === '8') poly.layer = pairs[i].value;
        if (pairs[i].code === '66' && pairs[i].value === '1') poly.hasVerticesFollowFlag = true;
        if (pairs[i].code === '70') poly.closedFlag = Number(pairs[i].value);
        if (pairs[i].code === '30') poly.elevation = Number(pairs[i].value);
        i += 1;
      }
      while (i < pairs.length && pairs[i].code === '0' && pairs[i].value === 'VERTEX') {
        let vx = 0;
        let vy = 0;
        let vz = 0;
        i += 1;
        while (i < pairs.length && pairs[i].code !== '0') {
          if (pairs[i].code === '10') vx = Number(pairs[i].value);
          if (pairs[i].code === '20') vy = Number(pairs[i].value);
          if (pairs[i].code === '30') vz = Number(pairs[i].value);
          i += 1;
        }
        poly.vertices.push({ x: vx, y: vy, z: vz });
      }
      if (i < pairs.length && pairs[i].code === '0' && pairs[i].value === 'SEQEND') {
        poly.closedWithSeqend = true;
        i += 1;
      }
      result.push(poly);
    } else {
      i += 1;
    }
  }
  return result;
}

interface Parsed3DFace {
  layer: string;
  pts: Array<[number, number, number]>;
}

function parse3DFaces(pairs: DxfPair[]): Parsed3DFace[] {
  const faces: Parsed3DFace[] = [];
  let i = 0;
  while (i < pairs.length) {
    if (pairs[i].code === '0' && pairs[i].value === '3DFACE') {
      let layer = '';
      const coords = new Map<string, number>();
      i += 1;
      while (i < pairs.length && pairs[i].code !== '0') {
        if (pairs[i].code === '8') layer = pairs[i].value;
        else coords.set(pairs[i].code, Number(pairs[i].value));
        i += 1;
      }
      faces.push({
        layer,
        pts: [
          [coords.get('10') ?? 0, coords.get('20') ?? 0, coords.get('30') ?? 0],
          [coords.get('11') ?? 0, coords.get('21') ?? 0, coords.get('31') ?? 0],
          [coords.get('12') ?? 0, coords.get('22') ?? 0, coords.get('32') ?? 0],
          [coords.get('13') ?? 0, coords.get('23') ?? 0, coords.get('33') ?? 0],
        ],
      });
    } else {
      i += 1;
    }
  }
  return faces;
}

function getHeaderVar(pairs: DxfPair[], varName: string): Record<string, string> | null {
  for (let i = 0; i < pairs.length; i += 1) {
    if (pairs[i].code === '9' && pairs[i].value === varName) {
      const values: Record<string, string> = {};
      let j = i + 1;
      while (j < pairs.length && pairs[j].code !== '9' && pairs[j].code !== '0') {
        values[pairs[j].code] = pairs[j].value;
        j += 1;
      }
      return values;
    }
  }
  return null;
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
  it('emits AutoCAD R12 (AC1009) 2D preview DXF with $MEASUREMENT=1, zero LWPOLYLINE or 100 subclass markers, closed POLYLINE/VERTEX/SEQEND, and canonical disclaimer', () => {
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

    const pairs = parseDxfPairs(out.dxf);

    // Header checks: AC1009, $MEASUREMENT=1, no $INSUNITS, $EXTMAX Z = 0
    assert.deepEqual(getHeaderVar(pairs, '$ACADVER'), { '1': 'AC1009' });
    assert.deepEqual(getHeaderVar(pairs, '$MEASUREMENT'), { '70': '1' });
    assert.equal(getHeaderVar(pairs, '$INSUNITS'), null, 'R12 DXF must not emit $INSUNITS');
    assert.equal(getHeaderVar(pairs, '$EXTMAX')?.['30'], '0.0000');

    // Zero R2000-only LWPOLYLINE or group code 100 subclass markers
    assert.ok(!out.dxf.includes('LWPOLYLINE'), 'R12 DXF must not emit LWPOLYLINE');
    const subclassMarkers = pairs.filter((p) => p.code === '100');
    assert.equal(subclassMarkers.length, 0, 'R12 DXF must not contain any group code 100 subclass markers');

    // Every POLYLINE has 66=1, 70=1, VERTEX records, and closes with SEQEND
    const polylines = parseR12Polylines(pairs);
    assert.ok(polylines.length >= 2, 'Expected boundary and setback POLYLINE entities');
    for (const poly of polylines) {
      assert.equal(poly.hasVerticesFollowFlag, true, `POLYLINE on ${poly.layer} must set 66=1`);
      assert.equal(poly.closedFlag, 1, `POLYLINE on ${poly.layer} must set 70=1`);
      assert.ok(poly.vertices.length >= 3, `POLYLINE on ${poly.layer} must have >=3 VERTEX records`);
      assert.equal(poly.closedWithSeqend, true, `POLYLINE on ${poly.layer} must close with SEQEND`);
    }

    // Local metric is right-handed: moving East increases X, moving North increases Y
    const boundaryPoly = polylines.find((p) => p.layer === DXF_LAYER_BOUNDARY);
    assert.ok(boundaryPoly, 'Expected boundary POLYLINE');
    assert.ok(boundaryPoly.vertices[1].x > boundaryPoly.vertices[0].x, 'Local metric +East must increase X');
    assert.ok(boundaryPoly.vertices[0].y > boundaryPoly.vertices[3].y, 'Local metric +North must increase Y');

    // Metric unit 999 comment + title block unit label + statutory disclaimer
    const comments999 = pairs.filter((p) => p.code === '999').map((p) => p.value);
    assert.ok(comments999.some((c) => c.includes('$MEASUREMENT=1') && c.includes('Metric')));
    assert.ok(out.dxf.includes('Units: Metric (m)'));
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
    assert.equal(out.summary.dxfVersion, 'AC1009');
    assert.equal(out.summary.measurement, 1);
    assert.equal(out.summary.setbackMethod, 'uniform-conservative-fallback');
    assert.ok(out.summary.parcelAreaM2 > 500 && out.summary.parcelAreaM2 < 1500);
    assert.equal(out.summary.epsg, null);
    assert.equal(out.previewSvgPaths.viewBox, '0 0 240 160');
    assert.ok(out.previewSvgPaths.boundary.startsWith('M'));
  });

  it('outputs true South-Oriented EPSG:2048 coordinates matching wgs84ToLo19 within 0.01m for Cape Town City Hall, includes 999 CRS comment, and keeps SVG preview upright', () => {
    const official = wgs84ToLo19(18.4241, -33.9249);
    const [westingY, southingX] = wgs84ToLo19Metric(18.4241, -33.9249);
    assert.ok(Math.abs(westingY - official.y) <= 0.01, `Expected Westing Y near ${official.y}, got ${westingY}`);
    assert.ok(Math.abs(southingX - official.x) <= 0.01, `Expected Southing X near ${official.x}, got ${southingX}`);

    const local = exportParcelDxfEnvelope({
      ring: CITY_HALL_L_RING,
      zoningCode: 'GB7',
      coordinateMode: 'local_metric',
      includeMassing: false,
    });
    const lo19 = exportParcelDxfEnvelope({
      ring: CITY_HALL_L_RING,
      zoningCode: 'GB7',
      coordinateMode: 'georeferenced_lo19',
      includeMassing: false,
    });

    assert.equal(
      lo19.previewSvgPaths.boundary,
      local.previewSvgPaths.boundary,
      'SVG schematic preview must stay upright in Lo19 mode',
    );

    assert.equal(lo19.summary.epsg, 2048);
    const pairs = parseDxfPairs(lo19.dxf);

    const comments999 = pairs.filter((p) => p.code === '999').map((p) => p.value);
    assert.ok(
      comments999.some((c) => c.includes('EPSG:2048') && c.includes('South-Oriented')),
      'Lo19 DXF must include a 999 South-Oriented EPSG:2048 comment',
    );

    const polylines = parseR12Polylines(pairs);
    const boundary = polylines.find((p) => p.layer === DXF_LAYER_BOUNDARY);
    assert.ok(boundary, 'Expected boundary POLYLINE in Lo19 export');

    // First vertex is Cape Town City Hall (18.4241, -33.9249)
    const cityHall = boundary.vertices[0];
    assert.ok(
      Math.abs(cityHall.x - 53251.515) <= 0.01,
      `Expected Lo19 +Y Westing ~ +53251.515 within 0.01m, got ${cityHall.x}`,
    );
    assert.ok(
      Math.abs(cityHall.y - 3755480.588) <= 0.01,
      `Expected Lo19 +X Southing ~ +3755480.588 within 0.01m, got ${cityHall.y}`,
    );
  });

  it('emits 3D massing with $EXTMAX Z = maxHeightM and closed floor (z=0) and roof (z=maxHeightM) 3DFACE cap triangles', () => {
    const massing = exportParcelDxfEnvelope({
      ring: CITY_HALL_L_RING,
      zoningCode: 'GR2',
      coordinateMode: 'utm_34s',
      includeMassing: true,
      proposedHeightM: 18.5,
    });

    assert.equal(massing.summary.epsg, 32734);
    assert.equal(massing.summary.maxHeightM, 18.5);
    assert.ok(massing.dxf.includes('EPSG:32734'));

    const pairs = parseDxfPairs(massing.dxf);
    assert.equal(
      getHeaderVar(pairs, '$EXTMAX')?.['30'],
      '18.5000',
      '$EXTMAX Z must equal maxHeightM when includeMassing is true',
    );

    // Zero R2000-only markers even in 3D massing mode
    assert.equal(pairs.filter((p) => p.code === '100').length, 0);
    assert.ok(!massing.dxf.includes('LWPOLYLINE'));

    const faces = parse3DFaces(pairs).filter((f) => f.layer === DXF_LAYER_MASSING);
    assert.ok(faces.length > 0, 'Expected 3DFACE entities on 03_MASSING_ENVELOPE');

    const floorCaps = faces.filter((f) => f.pts.every((p) => Math.abs(p[2]) < 1e-4));
    const roofCaps = faces.filter((f) => f.pts.every((p) => Math.abs(p[2] - 18.5) < 1e-4));
    const wallQuads = faces.filter(
      (f) => f.pts.some((p) => Math.abs(p[2]) < 1e-4) && f.pts.some((p) => Math.abs(p[2] - 18.5) < 1e-4),
    );

    assert.ok(wallQuads.length >= 4, 'Expected vertical perimeter wall 3DFACE quads');
    assert.ok(floorCaps.length >= 2, 'Expected triangulated floor cap 3DFACE entities at z = 0');
    assert.ok(roofCaps.length >= 2, 'Expected triangulated roof cap 3DFACE entities at z = maxHeightM');
    assert.equal(floorCaps.length, roofCaps.length, 'Floor and roof cap triangle counts should match');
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

  it('rejects missing/unknown zoning codes, Null-Island [0, 0], and degenerate rings', () => {
    assert.throws(
      () =>
        exportParcelDxfEnvelope({
          ring: RETREAT_ERF_RING,
          zoningCode: '',
        }),
      /Zoning code is required/i,
    );
    assert.throws(
      () =>
        exportParcelDxfEnvelope({
          ring: RETREAT_ERF_RING,
          zoningCode: 'UNKNOWN_ZONE_99',
        }),
      /Unrecognized DMS 2015 zoning code/i,
    );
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
  it('POST /api/cad/dxf/preview strips massing and returns JSON with R12 DXF', () => {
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
    assert.ok(payload.data.dxf.includes('AC1009'));
  });

  it('POST /api/cad/dxf/massing returns application/dxf attachment with 3DFACE massing', () => {
    const mock = createMockRes();
    const req = {
      body: {
        ring: RETREAT_ERF_RING,
        zoningCode: 'GB1',
        erfNumber: '2048/RE',
        coordinateMode: 'utm_34s',
      },
    } as unknown as Request;

    handleCadDxfMassing(req, mock.res);
    assert.equal(mock.getStatus(), 200);
    assert.equal(mock.getHeader('content-type'), 'application/dxf; charset=utf-8');
    assert.ok(mock.getHeader('content-disposition')?.includes('capewise-erf-2048-RE-massing.dxf'));
    const dxf = String(mock.getBody());
    assert.ok(dxf.includes(DXF_LAYER_MASSING));
    assert.ok(dxf.includes('3DFACE'));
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
    for (const zoningCode of [undefined, '', '   ', 'ZZ99', 'AG_INVALID_ZONE', 'Unmapped Special Zone']) {
      const previewMock = createMockRes();
      const body: Record<string, unknown> = { ring: RETREAT_ERF_RING };
      if (zoningCode !== undefined) body.zoningCode = zoningCode;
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

  it('accepts valid rings up to 5,000 vertices and rejects rings exceeding 5,000 vertices', () => {
    // Build a valid 5,000-vertex circular polygon in Cape Town
    const count = 4999;
    const centerLng = 18.472;
    const centerLat = -34.058;
    const radiusDeg = 0.0005;
    const ring5000: [number, number][] = [];
    for (let i = 0; i < count; i += 1) {
      const angle = (2 * Math.PI * i) / count;
      ring5000.push([
        centerLng + radiusDeg * Math.cos(angle),
        centerLat + radiusDeg * Math.sin(angle),
      ]);
    }
    ring5000.push([ring5000[0][0], ring5000[0][1]]);
    assert.equal(ring5000.length, 5000);

    const okMock = createMockRes();
    handleCadDxfPreview(
      {
        body: {
          ring: ring5000,
          zoningCode: 'SR1',
          coordinateMode: 'local_metric',
        },
      } as unknown as Request,
      okMock.res,
    );
    assert.equal(okMock.getStatus(), 200, '5,000-vertex ring must succeed');

    const ring5001 = [...ring5000, ring5000[0]];
    const tooLargeMock = createMockRes();
    handleCadDxfPreview(
      {
        body: {
          ring: ring5001,
          zoningCode: 'SR1',
          coordinateMode: 'local_metric',
        },
      } as unknown as Request,
      tooLargeMock.res,
    );
    assert.equal(tooLargeMock.getStatus(), 400, '5,001-vertex ring must be rejected with 400');
  });

  it('exportCorridorDxfAlignment emits AutoCAD R12 open POLYLINE trench, closed corridor reserve, conflict callouts, and wayleave disclaimer across CRS modes', () => {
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

    const pairs = parseDxfPairs(local.dxf);
    assert.deepEqual(getHeaderVar(pairs, '$ACADVER'), { '1': 'AC1009' });
    assert.deepEqual(getHeaderVar(pairs, '$MEASUREMENT'), { '70': '1' });
    assert.equal(getHeaderVar(pairs, '$INSUNITS'), null, 'R12 corridor DXF must not emit $INSUNITS');
    assert.ok(!local.dxf.includes('LWPOLYLINE'), 'R12 corridor DXF must not emit LWPOLYLINE');
    assert.equal(pairs.filter((p) => p.code === '100').length, 0, 'R12 corridor DXF must not emit 100 subclass markers');

    const polylines = parseR12Polylines(pairs);
    const trenchPoly = polylines.find((p) => p.layer === DXF_LAYER_TRENCH_CENTERLINE);
    assert.ok(trenchPoly, 'Expected trench centerline POLYLINE');
    assert.equal(trenchPoly.closedFlag, 0, 'Trench centerline must be emitted as open POLYLINE (70=0)');
    assert.equal(trenchPoly.vertices.length, 3);
    assert.equal(trenchPoly.closedWithSeqend, true);

    const reservePoly = polylines.find((p) => p.layer === DXF_LAYER_CORRIDOR_RESERVE);
    assert.ok(reservePoly, 'Expected corridor reserve POLYLINE');
    assert.equal(reservePoly.closedFlag, 1, 'Corridor reserve must be emitted as closed POLYLINE (70=1)');
    assert.equal(reservePoly.closedWithSeqend, true);

    assert.ok(local.dxf.includes(DXF_LAYER_CONFLICT_MARKERS));
    assert.ok(local.dxf.includes(DXF_LAYER_DISCLAIMER));
    assert.ok(local.dxf.includes('CIRCLE'), 'Conflict marker must emit CIRCLE entity');
    assert.ok(local.dxf.includes('Southern Line Crossing'));
    assert.ok(local.dxf.includes('Wayleave Management System'));
    assert.ok(!local.dxf.includes('zoning_dms'));
    assert.equal(local.summary.dxfVersion, 'AC1009');
    assert.equal(local.summary.measurement, 1);
    assert.equal(local.summary.epsg, null);
    assert.equal(local.summary.conflictMarkerCount, 1);

    const lo19 = exportCorridorDxfAlignment({
      coordinates: line,
      halfWidthMeters: 15,
      coordinateMode: 'georeferenced_lo19',
    });
    assert.equal(lo19.summary.epsg, 2048);
    assert.ok(lo19.dxf.includes('EPSG:2048'));

    const utm = exportCorridorDxfAlignment({
      coordinates: line,
      halfWidthMeters: 15,
      coordinateMode: 'utm_34s',
    });
    assert.equal(utm.summary.epsg, 32734);
    assert.ok(utm.dxf.includes('EPSG:32734'));
  });

  it('POST /api/cad/dxf/corridor/preview and /api/cad/dxf/corridor validate with Zod and reject Null-Island', () => {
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
        },
      } as unknown as Request,
      dlMock.res,
    );
    assert.equal(dlMock.getStatus(), 200);
    assert.equal(dlMock.getHeader('content-type'), 'application/dxf; charset=utf-8');
    assert.ok(dlMock.getHeader('content-disposition')?.includes('capewise-corridor-Claremont-Fibre.dxf'));
    assert.ok(String(dlMock.getBody()).includes(DXF_LAYER_TRENCH_CENTERLINE));
  });
});
