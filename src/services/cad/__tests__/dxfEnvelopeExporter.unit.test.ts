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
  DXF_LAYER_CONFLICT_MARKERS,
  DXF_LAYER_CORRIDOR_RESERVE,
  DXF_LAYER_DISCLAIMER,
  DXF_LAYER_MASSING,
  DXF_LAYER_SETBACKS,
  DXF_LAYER_TRENCH_CENTERLINE,
  exportCorridorDxfAlignment,
  exportParcelDxfEnvelope,
} from '../dxfEnvelopeExporter.ts';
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
  it('emits 2D preview DXF with $INSUNITS=6, boundary, setbacks, disclaimer, and NO massing layer', () => {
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
    assert.ok(out.dxf.includes('Planning Profession Act Section 41'), 'Disclaimer layer must include Planning Profession Act Section 41 advisory notice');
    assert.equal(out.summary.setbackMethod, 'uniform-conservative-fallback');
    assert.ok(out.summary.parcelAreaM2 > 500 && out.summary.parcelAreaM2 < 1500);
    assert.equal(out.summary.epsg, null);
    assert.equal(out.previewSvgPaths.viewBox, '0 0 240 160');
    assert.ok(out.previewSvgPaths.boundary.startsWith('M'));
  });

  it('emits full 4-layer 3D massing DXF in Lo19 (EPSG:2048) and UTM 34S (EPSG:32734)', () => {
    const lo19 = exportParcelDxfEnvelope({
      ring: RETREAT_ERF_RING,
      zoningCode: 'GR2',
      coordinateMode: 'georeferenced_lo19',
      includeMassing: true,
    });
    assert.equal(lo19.summary.epsg, 2048);
    assert.ok(lo19.dxf.includes(DXF_LAYER_MASSING));
    assert.ok(lo19.dxf.includes('3DFACE'));
    assert.ok(lo19.dxf.includes('EPSG:2048'));

    const utm = exportParcelDxfEnvelope({
      ring: RETREAT_ERF_RING,
      zoningCode: 'GR2',
      coordinateMode: 'utm_34s',
      includeMassing: true,
    });
    assert.equal(utm.summary.epsg, 32734);
    assert.ok(utm.dxf.includes('EPSG:32734'));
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

  it('exportCorridorDxfAlignment emits open LWPOLYLINE trench, corridor reserve, conflict callouts, and wayleave disclaimer across CRS modes', () => {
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

    assert.ok(local.dxf.includes('$INSUNITS\r\n70\r\n6'));
    assert.ok(local.dxf.includes(DXF_LAYER_TRENCH_CENTERLINE));
    assert.ok(local.dxf.includes(DXF_LAYER_CORRIDOR_RESERVE));
    assert.ok(local.dxf.includes(DXF_LAYER_CONFLICT_MARKERS));
    assert.ok(local.dxf.includes(DXF_LAYER_DISCLAIMER));
    assert.ok(local.dxf.includes('90\r\n3\r\n70\r\n0'), 'Trench centerline must be emitted as open LWPOLYLINE (70=0)');
    assert.ok(local.dxf.includes('CIRCLE'), 'Conflict marker must emit CIRCLE entity');
    assert.ok(local.dxf.includes('Southern Line Crossing'));
    assert.ok(local.dxf.includes('Wayleave Management System'));
    assert.ok(!local.dxf.includes('zoning_dms'));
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
