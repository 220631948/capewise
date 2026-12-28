/**
 * ============================================================
 * FILE: src/agent-core/tools/__tests__/spatialGeometryAndEvidence.unit.test.ts
 * PURPOSE:
 *   Offline unit tests for spatial_buffer, spatial_intersection, and
 *   evidence_compile in src/agent-core/tools/.
 *
 * RESPONSIBILITIES:
 *   - Test spatial_buffer Null-Island, non-finite, out-of-bounds, and radius guards
 *   - Test spatial_buffer Polygon output and Tier-0 computed evidence
 *   - Test spatial_intersection filtering, matchedIds fallback, empty partial result,
 *     non-mutation, and Tier-0 evidence
 *   - Test evidence_compile deduplication, ordering, verbatim sourceUrl/tier, and
 *     empty-items text omission
 *
 * ARCHITECTURE ROLE:
 *   CI-discovered offline unit test suite for local egress-free agent-core tools.
 *
 * KEY ELEMENTS:
 *   - spatialBufferTool, spatialIntersectionTool, evidenceCompileTool
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, geojson
 *   - ../spatialBuffer, ../spatialIntersection, ../evidenceCompile, ../../types
 *
 * DATA FLOW:
 *   Input: WGS84 coordinates, GeoJSON FeatureCollections, EvidenceItem arrays
 *   Output: ToolResult and EvidenceItem assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created offline unit tests for spatial_buffer, spatial_intersection, evidence_compile.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Feature, FeatureCollection, Polygon } from 'geojson';
import type { AgentToolContext, EvidenceItem } from '../../types';
import { spatialBufferTool, type SpatialBufferOutput } from '../spatialBuffer';
import { spatialIntersectionTool, type SpatialIntersectionSummary } from '../spatialIntersection';
import { evidenceCompileTool, type EvidenceCompileOutput } from '../evidenceCompile';

const CTX: AgentToolContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  sessionId: 'sess-1',
  traceId: 'trace-geom-001',
  budgetRemainingCent: 100,
};

describe('spatial_buffer tool', () => {
  it('rejects Null-Island [0,0], non-finite/out-of-bounds centers, and non-positive radii', () => {
    assert.throws(
      () => spatialBufferTool.handler({ center: [0, 0], radiusMeters: 250 }, CTX),
      /Null-Island/,
    );
    assert.throws(
      () => spatialBufferTool.handler({ center: [Number.NaN, -33.9], radiusMeters: 250 }, CTX),
      /finite numbers/,
    );
    assert.throws(
      () => spatialBufferTool.handler({ center: [18.4, -95], radiusMeters: 250 }, CTX),
      /out of range/,
    );
    assert.throws(
      () => spatialBufferTool.handler({ center: [18.4241, -33.9249], radiusMeters: 0 }, CTX),
      /positive finite number/,
    );
    assert.throws(
      () => spatialBufferTool.handler({ center: [18.4241, -33.9249], radiusMeters: -100 }, CTX),
      /positive finite number/,
    );
  });

  it('builds a radial GeoJSON Polygon and Tier-0 computed evidence with empty egress', async () => {
    assert.deepEqual(spatialBufferTool.egress, []);
    const res = await spatialBufferTool.handler({ center: [18.4241, -33.9249], radiusMeters: 500 }, CTX);
    const data = (res.content[0] as { type: 'json'; data: SpatialBufferOutput }).data;

    assert.equal(data.type, 'Feature');
    assert.equal(data.geometry.type, 'Polygon');
    assert.equal(data.properties.radiusMeters, 500);
    assert.deepEqual(data.properties.center, [18.4241, -33.9249]);
    assert.equal(res.evidence.length, 1);
    assert.equal(res.evidence[0].tier, 0);
    assert.equal(res.evidence[0].source, 'computed');
    assert.equal(res.evidence[0].id, 'trace-geom-001:buffer');
  });
});

describe('spatial_intersection tool', () => {
  const bufferFeature: Feature<Polygon> = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [18.420, -33.930],
          [18.430, -33.930],
          [18.430, -33.920],
          [18.420, -33.920],
          [18.420, -33.930],
        ],
      ],
    },
  };

  it('rejects non-FeatureCollection parcels input', () => {
    assert.throws(
      () =>
        spatialIntersectionTool.handler(
          { parcels: {} as unknown as FeatureCollection, buffer: bufferFeature },
          CTX,
        ),
      /FeatureCollection/,
    );
  });

  it('filters intersecting parcels, resolves matchedIds fallbacks, and preserves input immutability', async () => {
    const parcels: FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'feat-1',
          properties: {},
          geometry: { type: 'Point', coordinates: [18.425, -33.925] },
        },
        {
          type: 'Feature',
          properties: { PRTY_NMBR: '1420' },
          geometry: { type: 'Point', coordinates: [18.422, -33.922] },
        },
        {
          type: 'Feature',
          properties: { SL_LAND_PRCL_KEY: 'PRCL-99' },
          geometry: { type: 'Point', coordinates: [18.500, -34.050] }, // outside buffer
        },
      ],
    };

    const res = await spatialIntersectionTool.handler({ parcels, buffer: bufferFeature }, CTX);
    const summary = (res.content[0] as { type: 'json'; data: SpatialIntersectionSummary }).data;

    assert.equal(parcels.features.length, 3, 'input collection must not be mutated');
    assert.equal(summary.totalParcels, 3);
    assert.equal(summary.matched, 2);
    assert.deepEqual(summary.matchedIds, ['feat-1', '1420']);
    assert.ok(Array.isArray(summary.bbox) && summary.bbox.length === 4);
    assert.equal(res.evidence[0].tier, 0);
    assert.equal(res.evidence[0].source, 'computed');
  });

  it('returns empty partial result with null bbox when no parcels intersect', async () => {
    const disjointParcels: FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'far-1',
          properties: {},
          geometry: { type: 'Point', coordinates: [18.600, -34.100] },
        },
      ],
    };

    const res = await spatialIntersectionTool.handler({ parcels: disjointParcels, buffer: bufferFeature }, CTX);
    const summary = (res.content[0] as { type: 'json'; data: SpatialIntersectionSummary }).data;
    assert.equal(summary.matched, 0);
    assert.deepEqual(summary.matchedIds, []);
    assert.equal(summary.bbox, null);
    assert.equal((res.content[1] as { type: 'text'; text: string }).text, '0/1 parcels intersect the buffer');
  });
});

describe('evidence_compile tool', () => {
  const evA: EvidenceItem = {
    id: 'trace-1:buffer',
    source: 'computed',
    sourceUrl: '',
    toolName: 'spatial_buffer',
    capturedAt: '2026-12-28T00:00:00.000Z',
    geometryType: 'polygon',
    confidence: 'high',
    tier: 0,
    assertions: ['Computed 500m buffer'],
  };
  const evB: EvidenceItem = {
    id: 'trace-1:cct_parcels',
    source: 'cct-open-data',
    sourceUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0',
    toolName: 'cct_parcels',
    capturedAt: '2026-12-28T00:00:01.000Z',
    geometryType: 'polygon',
    confidence: 'high',
    tier: 1,
    assertions: ['Returned 4 parcels'],
  };

  it('deduplicates items by id while preserving arrival order, tier, and sourceUrl verbatim', async () => {
    const res = await evidenceCompileTool.handler(
      { items: [evA, evB, { ...evA, assertions: ['duplicate'] }], notes: 'compiled for test' },
      CTX,
    );
    const data = (res.content[0] as { type: 'json'; data: EvidenceCompileOutput }).data;

    assert.equal(data.count, 2);
    assert.deepEqual(
      data.items.map((i) => i.id),
      ['trace-1:buffer', 'trace-1:cct_parcels'],
    );
    assert.equal(data.items[1].sourceUrl, evB.sourceUrl);
    assert.equal(data.items[1].tier, 1);
    assert.equal(data.notes, 'compiled for test');
    assert.equal(res.content.length, 2);
    assert.equal((res.content[1] as { type: 'text'; text: string }).text, 'Compiled 2 evidence items');
    assert.equal(res.evidence.length, 2);
  });

  it('omits summary text line when items is empty', async () => {
    const res = await evidenceCompileTool.handler({ items: [] }, CTX);
    const data = (res.content[0] as { type: 'json'; data: EvidenceCompileOutput }).data;
    assert.equal(data.count, 0);
    assert.equal(res.content.length, 1);
    assert.equal(res.evidence.length, 0);
  });
});
