/**
 * ============================================================
 * FILE: src/utils/__tests__/geoExport3d.unit.test.ts
 * PURPOSE:
 *   Unit tests for 3D DXF, glTF 2.0, and Wavefront OBJ client-side exporters
 *   and cadastreExportService 3D builders. Verifies architectural DXF layers,
 *   3D POLYLINE + 3DFACE extrusion, $EXTMIN/$EXTMAX Z extents, glTF 2.0
 *   schema & base64 buffer decoding, OBJ face winding & unit normals,
 *   DMS_STATUTORY_DISCLAIMER inclusion, and Null Island / out-of-bounds
 *   WGS84 rejection.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  convertGeoJsonToDxf,
  convertGeoJsonToGltf,
  convertGeoJsonToObj,
  DXF_LAYERS,
  type GltfDocument,
} from '../geoExport';
import {
  getExportFilename,
  buildCadastre3dDxfContent,
  buildCadastreGltfContent,
  buildCadastreObjContent,
  type CadastreExportRecord,
} from '@/services/cadastreExportService';
import { DMS_STATUTORY_DISCLAIMER } from '@/services/ZoningEnvelopeMassingService';
import { wgs84ToLo19 } from '@/services/coordinateTransformService';

const CAPE_TOWN_ERF_RING: [number, number][] = [
  [18.4235, -33.9245],
  [18.4240, -33.9245],
  [18.4240, -33.9250],
  [18.4235, -33.9250],
  [18.4235, -33.9245],
];

const CAPE_TOWN_SETBACK_RING: [number, number][] = [
  [18.4236, -33.9246],
  [18.4239, -33.9246],
  [18.4239, -33.9249],
  [18.4236, -33.9249],
  [18.4236, -33.9246],
];

const SITE_PACKAGE_3D = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'erf-1029-boundary',
      properties: {
        dxfLayer: 'ERF_BOUNDARY',
        erfNumber: '1029',
        baseHeight: 0,
        height: 0,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [CAPE_TOWN_ERF_RING],
      },
    },
    {
      type: 'Feature',
      id: 'erf-1029-setback',
      properties: {
        dxfLayer: 'SETBACK_LINE',
        erfNumber: '1029',
        baseHeight: 0,
        height: 0,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [CAPE_TOWN_SETBACK_RING],
      },
    },
    {
      type: 'Feature',
      id: 'erf-1029-buildable',
      properties: {
        dxfLayer: 'BUILDABLE_FOOTPRINT',
        erfNumber: '1029',
        baseHeight: 0,
        height: 0,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [CAPE_TOWN_SETBACK_RING],
      },
    },
    {
      type: 'Feature',
      id: 'erf-1029-massing',
      properties: {
        dxfLayer: 'MASSING_ENVELOPE_3D',
        erfNumber: '1029',
        zoningCode: 'GR4',
        baseHeight: 0,
        height: 24,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [CAPE_TOWN_SETBACK_RING],
      },
    },
    {
      type: 'Feature',
      id: 'contour-15m',
      properties: {
        dxfLayer: 'CONTOURS',
        elevation: 15,
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.4235, -33.9247],
          [18.4240, -33.9247],
        ],
      },
    },
  ],
};

const SINGLE_MASSING_FC = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'erf-1029',
      properties: {
        erfNumber: '1029',
        zoningCode: 'GR4',
        baseHeight: 0,
        height: 18,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [CAPE_TOWN_ERF_RING],
      },
    },
  ],
};

function parseDxfHeaderExtentZ(dxf: string, key: '$EXTMIN' | '$EXTMAX'): number {
  const lines = dxf.trim().split('\n');
  for (let i = 0; i < lines.length - 7; i += 2) {
    if (lines[i].trim() === '9' && lines[i + 1].trim() === key) {
      for (let j = i + 2; j < i + 10 && j < lines.length - 1; j += 2) {
        if (lines[j].trim() === '30') {
          return Number(lines[j + 1].trim());
        }
      }
    }
  }
  return NaN;
}

describe('3D DXF, glTF 2.0, and Wavefront OBJ Exporter Unit Tests', () => {
  test('1. DXF_LAYERS preserves all 10 existing 2D layers and adds 4 architectural 3D layers', () => {
    const names = DXF_LAYERS.map((l) => l.name);
    for (const required of [
      'ERF_BOUNDARY',
      'DRAWINGS',
      'ANNOTATIONS',
      'LABELS',
      'ZONING_OVERLAY',
      'INFRASTRUCTURE',
      'ENVIRONMENT',
      'RISK_HAZARD',
      'LAND_USE',
      'TRANSPORT',
      'SETBACK_LINE',
      'BUILDABLE_FOOTPRINT',
      'MASSING_ENVELOPE_3D',
      'CONTOURS',
    ]) {
      assert.ok(names.includes(required as typeof names[number]), `Missing DXF layer ${required}`);
    }
    assert.strictEqual(DXF_LAYERS.length, 14);
  });

  test('2. convertGeoJsonToDxf with mode=3d emits 3DFACE, elevated 3D POLYLINE, architectural layers, $EXTMAX Z, and disclaimer', () => {
    const dxf = convertGeoJsonToDxf(SITE_PACKAGE_3D, { mode: '3d', crs: 'lo19' });

    assert.ok(dxf.includes(`999\n${DMS_STATUTORY_DISCLAIMER}\n`), 'DXF 999 header must include DMS_STATUTORY_DISCLAIMER');
    assert.ok(dxf.includes('0\n3DFACE\n'), '3D DXF must emit 3DFACE wall and roof entities');
    assert.ok(dxf.includes('0\nPOLYLINE\n'), '3D DXF must emit 3D POLYLINE entities');
    assert.ok(dxf.includes('0\nVERTEX\n'), '3D DXF must emit VERTEX records');
    assert.ok(dxf.includes('0\nSEQEND\n'), '3D DXF must emit SEQEND records');
    assert.ok(dxf.includes('100\nAcDb3dPolyline\n'), 'Must declare AcDb3dPolyline subclass');
    assert.ok(dxf.includes('100\nAcDbFace\n'), 'Must declare AcDbFace subclass');

    assert.ok(dxf.includes('8\nMASSING_ENVELOPE_3D\n'), 'Must emit entities on MASSING_ENVELOPE_3D');
    assert.ok(dxf.includes('8\nSETBACK_LINE\n'), 'Must emit entities on SETBACK_LINE');
    assert.ok(dxf.includes('8\nBUILDABLE_FOOTPRINT\n'), 'Must emit entities on BUILDABLE_FOOTPRINT');
    assert.ok(dxf.includes('8\nCONTOURS\n'), 'Must emit entities on CONTOURS');

    const minZ = parseDxfHeaderExtentZ(dxf, '$EXTMIN');
    const maxZ = parseDxfHeaderExtentZ(dxf, '$EXTMAX');
    assert.strictEqual(minZ, 0, '$EXTMIN Z must equal 0');
    assert.strictEqual(maxZ, 24, '$EXTMAX Z must equal maximum building height (24m)');
  });

  test('3. convertGeoJsonToGltf produces valid glTF 2.0 JSON with embedded base64 POSITION/NORMAL buffers in Y-up meters', () => {
    const gltfStr = convertGeoJsonToGltf(SINGLE_MASSING_FC);
    const doc = JSON.parse(gltfStr) as GltfDocument;

    assert.strictEqual(doc.asset.version, '2.0');
    assert.strictEqual(doc.asset.extras.statutoryDisclaimer, DMS_STATUTORY_DISCLAIMER);
    assert.strictEqual(doc.asset.extras.crs, 'local', 'glTF must default to local-origin [0, 0] meters');
    assert.strictEqual(doc.nodes.length, 1);
    assert.strictEqual(doc.nodes[0].name, 'ERF_1029');
    assert.strictEqual(doc.meshes.length, 1);
    assert.strictEqual(doc.buffers.length, 1);
    assert.ok(doc.buffers[0].uri.startsWith('data:application/octet-stream;base64,'));

    // Decode embedded base64 buffer and verify Float32 POSITION and NORMAL arrays
    const b64 = doc.buffers[0].uri.replace('data:application/octet-stream;base64,', '');
    const raw = Buffer.from(b64, 'base64');
    assert.strictEqual(raw.byteLength, doc.buffers[0].byteLength);

    const prim = doc.meshes[0].primitives[0];
    const posAcc = doc.accessors[prim.attributes.POSITION];
    const normAcc = doc.accessors[prim.attributes.NORMAL];
    const idxAcc = doc.accessors[prim.indices];

    assert.strictEqual(posAcc.type, 'VEC3');
    assert.strictEqual(posAcc.componentType, 5126);
    assert.ok(posAcc.count > 0, 'POSITION accessor must be non-empty');
    assert.ok(Array.isArray(posAcc.min) && Array.isArray(posAcc.max), 'POSITION accessor must declare min/max');
    // Y-up elevation bounds: min Y = 0, max Y = 18
    assert.ok(Math.abs(posAcc.min[1] - 0) <= 1e-4, `Expected min Y=0, got ${posAcc.min[1]}`);
    assert.ok(Math.abs(posAcc.max[1] - 18) <= 1e-4, `Expected max Y=18, got ${posAcc.max[1]}`);
    // Local origin X starts at 0, Z = -Northing so max Z = 0
    assert.ok(Math.abs(posAcc.min[0] - 0) <= 1e-3, `Expected local min X=0, got ${posAcc.min[0]}`);
    assert.ok(Math.abs(posAcc.max[2] - 0) <= 1e-3, `Expected local max Z=0, got ${posAcc.max[2]}`);

    // Verify unit-length normals
    const normView = doc.bufferViews[normAcc.bufferView];
    const normSlice = raw.subarray(normView.byteOffset, normView.byteOffset + normView.byteLength);
    const normals = new Float32Array(normSlice.buffer, normSlice.byteOffset, normSlice.byteLength / 4);
    assert.strictEqual(normals.length, normAcc.count * 3);
    for (let i = 0; i < normals.length; i += 3) {
      const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
      assert.ok(Math.abs(len - 1) <= 1e-3, `Normal at vertex ${i / 3} must be unit length, got ${len}`);
    }

    assert.ok(idxAcc.count >= 36, 'Rectangular prism extrusion must emit at least 12 triangles (36 indices)');

    // Verify Lo19 mode preserves true projected Easting / -Northing
    const gltfLo19 = JSON.parse(convertGeoJsonToGltf(SINGLE_MASSING_FC, { crs: 'lo19' })) as GltfDocument;
    assert.strictEqual(gltfLo19.asset.extras.crs, 'lo19');
    const lo = wgs84ToLo19(CAPE_TOWN_ERF_RING[0][0], CAPE_TOWN_ERF_RING[0][1]);
    const loPosMin = gltfLo19.accessors[gltfLo19.meshes[0].primitives[0].attributes.POSITION].min!;
    assert.ok(Math.abs(loPosMin[0] - (-lo.y)) < 100, 'Lo19 glTF X must match Lo19 Easting (-Y)');
  });

  test('4. convertGeoJsonToObj produces valid Wavefront OBJ with disclaimer, vertices, unit normals, and outward CCW faces', () => {
    const obj = convertGeoJsonToObj(SINGLE_MASSING_FC);

    assert.ok(obj.includes(`# ${DMS_STATUTORY_DISCLAIMER}`), 'OBJ header must include DMS_STATUTORY_DISCLAIMER');
    assert.ok(obj.includes('o ERF_1029\n'), 'OBJ must declare named object group');

    const lines = obj.split('\n');
    const vertices: Array<[number, number, number]> = [];
    const normals: Array<[number, number, number]> = [];
    const faces: Array<[number, number, number]> = [];

    for (const line of lines) {
      if (line.startsWith('v ')) {
        const [, x, y, z] = line.trim().split(/\s+/);
        vertices.push([Number(x), Number(y), Number(z)]);
      } else if (line.startsWith('vn ')) {
        const [, x, y, z] = line.trim().split(/\s+/);
        normals.push([Number(x), Number(y), Number(z)]);
      } else if (line.startsWith('f ')) {
        const parts = line.trim().split(/\s+/).slice(1);
        assert.strictEqual(parts.length, 3, 'Each OBJ face must be a triangle');
        const tri = parts.map((p) => Number(p.split('//')[0]) - 1) as [number, number, number];
        faces.push(tri);
      }
    }

    assert.ok(vertices.length > 0, 'OBJ must have non-empty vertices');
    assert.strictEqual(normals.length, vertices.length, 'OBJ must emit matching vertex normals');
    assert.ok(faces.length >= 12, 'Rectangular prism must have at least 12 triangular faces');

    // Verify every face winding matches its stored outward normal
    for (const [i0, i1, i2] of faces) {
      const a = vertices[i0];
      const b = vertices[i1];
      const c = vertices[i2];
      const ux = b[0] - a[0];
      const uy = b[1] - a[1];
      const uz = b[2] - a[2];
      const vx = c[0] - a[0];
      const vy = c[1] - a[1];
      const vz = c[2] - a[2];
      const cx = uy * vz - uz * vy;
      const cy = uz * vx - ux * vz;
      const cz = ux * vy - uy * vx;
      const n = normals[i0];
      const dot = cx * n[0] + cy * n[1] + cz * n[2];
      assert.ok(dot > 0, 'OBJ triangle winding cross product must align with outward normal');
    }
  });

  test('5. Rejects Null Island [0, 0] and out-of-bounds WGS84 coordinates across 3D DXF, glTF, and OBJ', () => {
    const nullIslandFc = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { erfNumber: 'BAD', height: 10 },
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

    const outOfBoundsFc = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { erfNumber: 'OOB', height: 10 },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [195.0, -33.9],
                [195.1, -33.9],
                [195.1, -33.8],
                [195.0, -33.9],
              ],
            ],
          },
        },
      ],
    };

    assert.throws(() => convertGeoJsonToDxf(nullIslandFc, { mode: '3d', crs: 'lo19' }), /Null Island \[0, 0\]/i);
    assert.throws(() => convertGeoJsonToGltf(nullIslandFc), /Null Island \[0, 0\]/i);
    assert.throws(() => convertGeoJsonToObj(nullIslandFc), /Null Island \[0, 0\]/i);

    assert.throws(() => convertGeoJsonToDxf(outOfBoundsFc, { mode: '3d', crs: 'lo19' }), /WGS84 bounds/i);
    assert.throws(() => convertGeoJsonToGltf(outOfBoundsFc), /WGS84 bounds/i);
    assert.throws(() => convertGeoJsonToObj(outOfBoundsFc), /WGS84 bounds/i);
  });

  test('6. cadastreExportService builds predictable filenames and 3D DXF/glTF/OBJ payloads', () => {
    assert.strictEqual(getExportFilename('dxf3d', 'full', '2026-12-28'), 'capewise_export_2026-12-28_3d.dxf');
    assert.strictEqual(getExportFilename('dxf3d', 'selected', '2026-12-28'), 'capewise_export_2026-12-28_selected_3d.dxf');
    assert.strictEqual(getExportFilename('gltf', 'filtered', '2026-12-28'), 'capewise_export_2026-12-28_filtered.gltf');
    assert.strictEqual(getExportFilename('obj', 'selected', '2026-12-28'), 'capewise_export_2026-12-28_selected.obj');

    const records: CadastreExportRecord[] = [
      {
        id: 'erf-1029',
        erfNumber: '1029',
        address: '14 Main Road, Observatory',
        suburb: 'Observatory',
        municipality: 'City of Cape Town',
        allotmentArea: 'Cape Town',
        zoningCode: 'GR4',
        zoningDescription: 'General Residential 4',
        extentM2: 650,
        valuationZar: 4500000,
        center: { lng: 18.4237, lat: -33.9247 },
        coordinates: [CAPE_TOWN_ERF_RING],
      },
    ];

    const dxf3d = buildCadastre3dDxfContent(records, { crs: 'lo19', mode: 'selected' });
    assert.ok(dxf3d.includes('0\n3DFACE\n'));
    assert.ok(dxf3d.includes('8\nMASSING_ENVELOPE_3D\n'));

    const gltf = JSON.parse(buildCadastreGltfContent(records, { crs: 'local', mode: 'selected' })) as GltfDocument;
    assert.strictEqual(gltf.asset.version, '2.0');
    assert.strictEqual(gltf.nodes[0].name, 'ERF_1029');

    const obj = buildCadastreObjContent(records, { crs: 'local', mode: 'selected' });
    assert.ok(obj.includes('o ERF_1029\n'));
    assert.ok(obj.includes('f '));
  });
});
