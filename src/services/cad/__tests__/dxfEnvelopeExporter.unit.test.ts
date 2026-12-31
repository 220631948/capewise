/**
 * ============================================================
 * FILE: src/services/cad/__tests__/dxfEnvelopeExporter.unit.test.ts
 * PURPOSE:
 *   Unit & route tests for the pure-TS 4-layer Architect DXF exporter and
 *   Express routes (/api/cad/dxf/preview and /api/cad/dxf/massing).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  DXF_LAYER_BOUNDARY,
  DXF_LAYER_DISCLAIMER,
  DXF_LAYER_MASSING,
  DXF_LAYER_SETBACKS,
  DXF_STATUTORY_DISCLAIMER,
  exportParcelDxfEnvelope,
  wgs84ToLo19Metric,
} from '../dxfEnvelopeExporter.ts';
import { wgs84ToLo19 } from '../../coordinateTransformService.ts';
import { CAD_DXF_STATUTORY_DISCLAIMER } from '../../dossierStatutoryConstants.ts';
import {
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
  it('emits 2D preview DXF with $INSUNITS=6, boundary, setbacks, canonical disclaimer, and NO massing layer', () => {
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

    assert.ok(out.dxf.includes('$INSUNITS\r\n70\r\n6'));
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
    assert.equal(out.previewSvgPaths.viewBox, '0 0 240 160');
    assert.ok(out.previewSvgPaths.boundary.startsWith('M'));
  });

  it('emits south-oriented EPSG:2048 Lo19 (+Westing Y, +Southing X) matching wgs84ToLo19 within 0.01m and keeps SVG preview upright', () => {
    const official = wgs84ToLo19(18.4241, -33.9249);
    const [westingY, southingX] = wgs84ToLo19Metric(18.4241, -33.9249);
    assert.ok(Math.abs(westingY - official.y) <= 0.01, `Expected Westing Y near ${official.y}, got ${westingY}`);
    assert.ok(Math.abs(southingX - official.x) <= 0.01, `Expected Southing X near ${official.x}, got ${southingX}`);
    assert.ok(Math.abs(westingY - 53251.51) <= 0.05, `Expected positive Westing Y near +53251.51, got ${westingY}`);
    assert.ok(Math.abs(southingX - 3755480.67) <= 0.05, `Expected positive Southing X near +3755480.67, got ${southingX}`);

    const local = exportParcelDxfEnvelope({
      ring: CAPE_TOWN_249M2_RING,
      zoningCode: 'SR1',
      coordinateMode: 'local_metric',
      includeMassing: false,
    });
    const lo19 = exportParcelDxfEnvelope({
      ring: CAPE_TOWN_249M2_RING,
      zoningCode: 'SR1',
      coordinateMode: 'georeferenced_lo19',
      includeMassing: true,
    });

    assert.equal(lo19.summary.epsg, 2048);
    assert.ok(lo19.dxf.includes(DXF_LAYER_MASSING));
    assert.ok(lo19.dxf.includes('3DFACE'));
    assert.ok(lo19.dxf.includes('EPSG:2048'));
    assert.ok(
      lo19.dxf.includes(`10\r\n${official.y.toFixed(4)}\r\n20\r\n${official.x.toFixed(4)}`),
      'Lo19 DXF boundary must emit positive Westing Y and positive Southing X matching wgs84ToLo19',
    );
    assert.equal(
      lo19.previewSvgPaths.boundary,
      local.previewSvgPaths.boundary,
      'SVG schematic preview must stay upright in Lo19 mode',
    );

    const utm = exportParcelDxfEnvelope({
      ring: RETREAT_ERF_RING,
      zoningCode: 'GR2',
      coordinateMode: 'utm_34s',
      includeMassing: true,
    });
    assert.equal(utm.summary.epsg, 32734);
    assert.ok(utm.dxf.includes('EPSG:32734'));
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

  it('rejects Null-Island [0, 0], degenerate rings, and unrecognized or empty zoning codes', () => {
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
      /zoningCode is required/i,
    );
  });
});

describe('cadDxfRoutes handlers', () => {
  it('POST /api/cad/dxf/preview strips massing even if requested and returns JSON', () => {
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

  it('POST /api/cad/dxf/preview and /massing reject AG_INVALID_ZONE and omitted zoningCode with HTTP 400', () => {
    for (const handler of [handleCadDxfPreview, handleCadDxfMassing]) {
      const invalidMock = createMockRes();
      handler(
        {
          body: {
            ring: RETREAT_ERF_RING,
            zoningCode: 'AG_INVALID_ZONE',
            coordinateMode: 'local_metric',
          },
        } as unknown as Request,
        invalidMock.res,
      );
      assert.equal(invalidMock.getStatus(), 400);
      assert.equal((invalidMock.getBody() as { code: string }).code, 'INVALID_ZONING_CODE');

      const omittedMock = createMockRes();
      handler(
        {
          body: {
            ring: RETREAT_ERF_RING,
            coordinateMode: 'local_metric',
          },
        } as unknown as Request,
        omittedMock.res,
      );
      assert.equal(omittedMock.getStatus(), 400);
      assert.equal((omittedMock.getBody() as { code: string }).code, 'INVALID_ZONING_CODE');
    }
  });
});
