/**
 * ============================================================
 * FILE: src/utils/__tests__/geoExportDxf.unit.test.ts
 * PURPOSE:
 *   Unit tests for convertGeoJsonToDxf verifying AutoCAD R2000 ASCII DXF
 *   section structure, named CAD layers, Hartebeesthoek94 Lo19 right-handed
 *   coordinate projection, local metric origin [0,0], WGS84 mode, TEXT
 *   annotations, Null Island rejection, and geometry-less record skipping.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { convertGeoJsonToDxf, DXF_LAYERS } from '../geoExport';
import { wgs84ToLo19 } from '@/services/coordinateTransformService';

const CAPE_TOWN_ERF_RING: [number, number][] = [
  [18.4235, -33.9245],
  [18.424, -33.9245],
  [18.424, -33.925],
  [18.4235, -33.925],
  [18.4235, -33.9245],
];

const CAPE_TOWN_ERF_COLLECTION = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'erf-1029',
      properties: {
        erfNumber: '1029',
        sg26Code: 'C01600070000102900000',
        areaSqm: 500,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [CAPE_TOWN_ERF_RING],
      },
    },
  ],
};

function parseLwPolylineVertices(dxf: string): Array<{ x: number; y: number }> {
  const lines = dxf.trim().split('\n');
  const vertices: Array<{ x: number; y: number }> = [];
  let inPoly = false;
  let pendingX: number | null = null;
  for (let i = 0; i < lines.length - 1; i += 2) {
    const code = lines[i].trim();
    const val = lines[i + 1].trim();
    if (code === '0') {
      inPoly = val === 'LWPOLYLINE';
      pendingX = null;
    } else if (inPoly && code === '10') {
      pendingX = Number(val);
    } else if (inPoly && code === '20' && pendingX !== null) {
      vertices.push({ x: pendingX, y: Number(val) });
      pendingX = null;
    }
  }
  return vertices;
}

describe('convertGeoJsonToDxf Unit Tests', () => {
  test('1. Emits valid AutoCAD R2000 sections (HEADER, TABLES, ENTITIES, EOF) and all 5 named CAD layers', () => {
    const dxf = convertGeoJsonToDxf(CAPE_TOWN_ERF_COLLECTION, { crs: 'lo19' });

    assert.ok(dxf.includes('0\nSECTION\n2\nHEADER\n'), 'DXF must contain HEADER section');
    assert.ok(dxf.includes('9\n$ACADVER\n1\nAC1015\n'), 'DXF must declare AutoCAD R2000 AC1015');
    assert.ok(dxf.includes('0\nSECTION\n2\nTABLES\n'), 'DXF must contain TABLES section');
    assert.ok(dxf.includes('0\nSECTION\n2\nENTITIES\n'), 'DXF must contain ENTITIES section');
    assert.ok(dxf.trimEnd().endsWith('0\nEOF'), 'DXF must terminate with EOF');

    for (const layer of DXF_LAYERS) {
      assert.ok(dxf.includes(`2\n${layer.name}\n`), `LAYER table must define ${layer.name}`);
    }
  });

  test('2. Projects Cape Town erf polygon to right-handed Lo19 metres matching wgs84ToLo19 within 0.01m', () => {
    const dxf = convertGeoJsonToDxf(CAPE_TOWN_ERF_COLLECTION, { crs: 'lo19' });

    assert.ok(
      dxf.includes('999\nCRS: EPSG:2048 Hartebeesthoek94 Lo19'),
      'DXF comment header must declare EPSG:2048 Lo19'
    );
    assert.ok(dxf.includes('0\nLWPOLYLINE\n'), 'Polygon must emit LWPOLYLINE');
    assert.ok(
      dxf.includes('90\n4\n70\n1\n'),
      'Closed 4-corner polygon must strip duplicate closing vertex and set flag 70=1'
    );

    const vertices = parseLwPolylineVertices(dxf);
    assert.strictEqual(vertices.length, 4, 'Expected 4 unique vertices for rectangular erf');

    for (let i = 0; i < 4; i++) {
      const [lng, lat] = CAPE_TOWN_ERF_RING[i];
      const expectedLo = wgs84ToLo19(lng, lat);
      const expectedEasting = -expectedLo.y;
      const expectedNorthing = -expectedLo.x;
      assert.ok(
        Math.abs(vertices[i].x - expectedEasting) <= 0.01,
        `Vertex ${i} Easting mismatch: got ${vertices[i].x}, expected ${expectedEasting}`
      );
      assert.ok(
        Math.abs(vertices[i].y - expectedNorthing) <= 0.01,
        `Vertex ${i} Northing mismatch: got ${vertices[i].y}, expected ${expectedNorthing}`
      );
    }

    // Verify TEXT labels on LABELS layer
    assert.ok(dxf.includes('0\nTEXT\n'), 'DXF must emit TEXT annotations');
    assert.ok(dxf.includes('8\nLABELS\n'), 'TEXT annotations must be placed on LABELS layer');
    assert.ok(dxf.includes('1\nERF 1029\n'), 'Must include ERF number label');
    assert.ok(dxf.includes('1\nSG: C01600070000102900000\n'), 'Must include SG26 code label');
    assert.ok(dxf.includes('1\n500 m2\n'), 'Must include area label');
  });

  test('3. Shifts local metric origin to [0, 0] while preserving metric parcel dimensions', () => {
    const dxfLo19 = convertGeoJsonToDxf(CAPE_TOWN_ERF_COLLECTION, { crs: 'lo19' });
    const dxfLocal = convertGeoJsonToDxf(CAPE_TOWN_ERF_COLLECTION, { crs: 'local' });

    assert.ok(
      dxfLocal.includes('999\nCRS: Local Metric Origin [0, 0]'),
      'Local DXF must record shifted origin in 999 header'
    );
    assert.ok(
      dxfLocal.includes('9\n$EXTMIN\n10\n0.000\n20\n0.000\n'),
      'Local DXF $EXTMIN must be [0.000, 0.000]'
    );

    const loVerts = parseLwPolylineVertices(dxfLo19);
    const localVerts = parseLwPolylineVertices(dxfLocal);
    assert.strictEqual(localVerts.length, 4);

    const minLocalX = Math.min(...localVerts.map((v) => v.x));
    const minLocalY = Math.min(...localVerts.map((v) => v.y));
    assert.ok(Math.abs(minLocalX) <= 0.001, `Expected minLocalX=0, got ${minLocalX}`);
    assert.ok(Math.abs(minLocalY) <= 0.001, `Expected minLocalY=0, got ${minLocalY}`);

    const loSpanX = Math.max(...loVerts.map((v) => v.x)) - Math.min(...loVerts.map((v) => v.x));
    const localSpanX = Math.max(...localVerts.map((v) => v.x)) - minLocalX;
    assert.ok(Math.abs(loSpanX - localSpanX) <= 0.01, 'Local metric width must match Lo19 width');
  });

  test('4. Supports Point, LineString, MultiPolygon, WGS84 mode, and distinct CAD layers', () => {
    const mixed = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { dxfLayer: 'DRAWINGS', title: 'Setback Line' },
          geometry: {
            type: 'LineString',
            coordinates: [
              [18.4235, -33.9245],
              [18.424, -33.9245],
            ],
          },
        },
        {
          type: 'Feature',
          properties: { dxfLayer: 'ANNOTATIONS', title: 'Gate Pin', text: 'Main entrance' },
          geometry: {
            type: 'Point',
            coordinates: [18.4237, -33.9247],
          },
        },
        {
          type: 'Feature',
          properties: { dxfLayer: 'ZONING_OVERLAY', layer: 'Land Use', class: 'GR4' },
          geometry: {
            type: 'MultiPolygon',
            coordinates: [[CAPE_TOWN_ERF_RING]],
          },
        },
      ],
    };

    const dxf = convertGeoJsonToDxf(mixed, { crs: 'wgs84' });
    assert.ok(dxf.includes('999\nCRS: EPSG:4326 WGS84'), 'WGS84 DXF must declare EPSG:4326');
    assert.ok(dxf.includes('8\nDRAWINGS\n'), 'LineString must be on DRAWINGS layer');
    assert.ok(dxf.includes('8\nANNOTATIONS\n'), 'Point must be on ANNOTATIONS layer');
    assert.ok(dxf.includes('8\nZONING_OVERLAY\n'), 'MultiPolygon must be on ZONING_OVERLAY layer');
    assert.ok(dxf.includes('0\nPOINT\n'), 'Must emit POINT entity');
    assert.ok(
      dxf.includes('10\n18.423700\n20\n-33.924700\n'),
      'WGS84 coordinates must match [lng, lat]'
    );
  });

  test('5. Rejects Null Island [0, 0] coordinates across all CRS modes', () => {
    const nullIslandFeature = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { erfNumber: 'BAD' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [0, 0],
                [0.001, 0],
                [0.001, 0.001],
                [0, 0],
              ],
            ],
          },
        },
      ],
    };

    for (const crs of ['lo19', 'local', 'wgs84'] as const) {
      assert.throws(
        () => convertGeoJsonToDxf(nullIslandFeature, { crs }),
        /Null Island \[0, 0\]/i,
        `Null Island must be rejected in ${crs} mode`
      );
    }
  });

  test('6. Skips geometry-less features safely and throws if no valid geometry remains', () => {
    const withEmpty = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { title: 'Note without geometry' }, geometry: null },
        ...CAPE_TOWN_ERF_COLLECTION.features,
      ],
    };
    const dxf = convertGeoJsonToDxf(withEmpty, { crs: 'lo19' });
    assert.ok(
      dxf.includes('0\nLWPOLYLINE\n'),
      'Valid feature must still export when geometry-less record is skipped'
    );

    const onlyEmpty = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { title: 'Empty' }, geometry: null }],
    };
    assert.throws(
      () => convertGeoJsonToDxf(onlyEmpty, { crs: 'lo19' }),
      /No valid spatial geometry/i
    );
  });

  test('7. Routes registry categories to distinct named CAD layers declared in the LAYER table', () => {
    const categorized = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { layerCategory: 'infrastructure', name: 'Substation A' },
          geometry: { type: 'Point', coordinates: [18.4237, -33.9247] },
        },
        {
          type: 'Feature',
          properties: { layerCategory: 'environment', name: 'Heritage Zone' },
          geometry: { type: 'Polygon', coordinates: [CAPE_TOWN_ERF_RING] },
        },
        {
          type: 'Feature',
          properties: { layerCategory: 'risk', name: 'Floodplain' },
          geometry: { type: 'Polygon', coordinates: [CAPE_TOWN_ERF_RING] },
        },
        {
          type: 'Feature',
          properties: { layerCategory: 'landuse', name: 'Mixed Land Use' },
          geometry: { type: 'Polygon', coordinates: [CAPE_TOWN_ERF_RING] },
        },
        {
          type: 'Feature',
          properties: { layerCategory: 'transport', name: 'MyCiTi Route' },
          geometry: {
            type: 'LineString',
            coordinates: [
              [18.4235, -33.9245],
              [18.424, -33.925],
            ],
          },
        },
      ],
    };

    const dxf = convertGeoJsonToDxf(categorized, { crs: 'lo19' });
    assert.ok(
      dxf.includes('8\nINFRASTRUCTURE\n'),
      'infrastructure category must route to INFRASTRUCTURE'
    );
    assert.ok(dxf.includes('8\nENVIRONMENT\n'), 'environment category must route to ENVIRONMENT');
    assert.ok(dxf.includes('8\nRISK_HAZARD\n'), 'risk category must route to RISK_HAZARD');
    assert.ok(dxf.includes('8\nLAND_USE\n'), 'landuse category must route to LAND_USE');
    assert.ok(dxf.includes('8\nTRANSPORT\n'), 'transport category must route to TRANSPORT');
  });
});
