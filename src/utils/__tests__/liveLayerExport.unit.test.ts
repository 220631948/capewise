/**
 * ============================================================
 * FILE: src/utils/__tests__/liveLayerExport.unit.test.ts
 * PURPOSE:
 *   Unit tests for live rendered MapLibre layer extraction, deduplication,
 *   internal helper exclusion, restricted-rights gating, zoom/raster empty
 *   diagnostics, multi-parcel spatialSelection export, and end-to-end
 *   GeoJSON/KML/CSV/DXF serialization.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildActiveLayersExportCollection,
  buildDrawingsExportCollection,
  buildParcelExportCollection,
  extractRenderedLayerSnapshots,
  hasValidExportGeometry,
  isInternalHelperFeature,
  type QueryableMapFeature,
  type QueryableMapLike,
} from '../liveLayerExport';
import {
  convertGeoJsonToCsv,
  convertGeoJsonToDxf,
  convertGeoJsonToKml,
  DXF_LAYERS,
} from '../geoExport';
import type { SelectedFeature } from '@/hooks/useSpatialSelection';

const RING_A: [number, number][] = [
  [18.4235, -33.9245],
  [18.4240, -33.9245],
  [18.4240, -33.9250],
  [18.4235, -33.9250],
  [18.4235, -33.9245],
];

const RING_B: [number, number][] = [
  [18.4245, -33.9245],
  [18.4250, -33.9245],
  [18.4250, -33.9250],
  [18.4245, -33.9250],
  [18.4245, -33.9245],
];

function createMockMap(
  featuresByLayer: Record<string, QueryableMapFeature[]>,
  zoom = 16,
): QueryableMapLike {
  const existingLayerIds = new Set(Object.keys(featuresByLayer));
  return {
    getZoom: () => zoom,
    getLayer: (id: string) => (existingLayerIds.has(id) ? { id } : undefined),
    getStyle: () => ({
      layers: Array.from(existingLayerIds).map((id) => ({ id })),
    }),
    queryRenderedFeatures: (options?: { layers?: string[] }) => {
      const targetLayers = options?.layers ?? Array.from(existingLayerIds);
      const out: QueryableMapFeature[] = [];
      for (const layerId of targetLayers) {
        const list = featuresByLayer[layerId] ?? [];
        for (const f of list) {
          out.push({ ...f, layer: f.layer ?? { id: layerId } });
        }
      }
      return out;
    },
  };
}

describe('liveLayerExport Unit Tests', () => {
  test('1. Extracts live rendered features across registry layers and maps distinct CAD categories', () => {
    const mockMap = createMockMap({
      'layer-erf_boundaries-fill': [
        {
          type: 'Feature',
          id: 'erf-101',
          properties: { ERF_NO: '101', SG26_CODE: 'C01600070000010100000' },
          geometry: { type: 'Polygon', coordinates: [RING_A] },
        },
      ],
      'layer-heritage_protection-fill': [
        {
          type: 'Feature',
          id: 'hpo-1',
          properties: { HPO_NAME: 'Bo-Kaap HPOZ' },
          geometry: { type: 'Polygon', coordinates: [RING_B] },
        },
      ],
      'layer-odp_libraries-unclustered-point': [
        {
          type: 'Feature',
          id: 'lib-1',
          properties: { NAME: 'Central Library' },
          geometry: { type: 'Point', coordinates: [18.4237, -33.9247] },
        },
      ],
      'layer-odp_myciti_stops': [
        {
          type: 'Feature',
          id: 'stop-1',
          properties: { STOP_NAME: 'Civic Centre' },
          geometry: { type: 'Point', coordinates: [18.4290, -33.9210] },
        },
      ],
      'layer-odp_parks-fill': [
        {
          type: 'Feature',
          id: 'park-1',
          properties: { PARK_NAME: 'Green Point Park' },
          geometry: { type: 'Polygon', coordinates: [RING_B] },
        },
      ],
      'layer-split_zoning-fill': [
        {
          type: 'Feature',
          id: 'sz-1',
          properties: { ZONE_CODE: 'MU2' },
          geometry: { type: 'Polygon', coordinates: [RING_A] },
        },
      ],
    });

    const snapshots = extractRenderedLayerSnapshots(mockMap, {
      activeLayerIds: [
        'erf_boundaries',
        'heritage_protection',
        'odp_libraries',
        'odp_myciti_stops',
        'odp_parks',
        'split_zoning',
      ],
      currentZoom: 16,
    });

    assert.strictEqual(snapshots.length, 6);
    const byId = new Map(snapshots.map((s) => [s.id, s]));

    assert.strictEqual(byId.get('erf_boundaries')?.dxfLayer, 'ERF_BOUNDARY');
    assert.strictEqual(byId.get('heritage_protection')?.dxfLayer, 'LAND_USE');
    assert.strictEqual(byId.get('odp_parks')?.dxfLayer, 'ENVIRONMENT');
    assert.strictEqual(byId.get('odp_libraries')?.dxfLayer, 'INFRASTRUCTURE');
    assert.strictEqual(byId.get('odp_myciti_stops')?.dxfLayer, 'TRANSPORT');
    assert.strictEqual(byId.get('split_zoning')?.dxfLayer, 'ZONING_OVERLAY');

    const built = buildActiveLayersExportCollection(
      snapshots,
      snapshots.map((s) => s.id),
    );
    // Only rights:'approved' layers (erf_boundaries, split_zoning) may export;
    // unverified layers (heritage_protection, odp_libraries, odp_myciti_stops, odp_parks) are locked.
    assert.strictEqual(built.exportedLayerCount, 2);
    assert.strictEqual(built.totalFeatureCount, 2);
    assert.strictEqual(built.skippedRestrictedLayers.length, 4);

    // Verify all 4 output formats include approved features plus attribution and license
    const geojsonStr = JSON.stringify(built.featureCollection);
    assert.ok(geojsonStr.includes('MU2'));
    assert.ok(!geojsonStr.includes('Bo-Kaap HPOZ'), 'Unverified layer must be excluded from GeoJSON export');
    assert.ok(geojsonStr.includes('attribution'));
    assert.ok(geojsonStr.includes('license'));

    const kml = convertGeoJsonToKml(built.featureCollection);
    assert.ok(kml.includes('<kml '));
    assert.ok(kml.includes('Attribution:'));
    assert.ok(kml.includes('License:'));
    assert.ok(kml.includes('MU2'));
    assert.ok(!kml.includes('Bo-Kaap HPOZ'));

    const csv = convertGeoJsonToCsv(built.featureCollection);
    assert.ok(csv.includes('layerName'));
    assert.ok(csv.includes('attribution'));
    assert.ok(csv.includes('license'));
    assert.ok(csv.includes('MU2'));
    assert.ok(!csv.includes('Bo-Kaap HPOZ'));

    for (const crs of ['lo19', 'local', 'wgs84'] as const) {
      const dxf = convertGeoJsonToDxf(built.featureCollection, { crs });
      for (const layer of DXF_LAYERS) {
        assert.ok(dxf.includes(`2\n${layer.name}\n`), `DXF LAYER table must declare ${layer.name}`);
      }
      assert.ok(dxf.includes('999\nAttribution: '), 'DXF 999 header must embed Attribution');
      assert.ok(dxf.includes('999\nLicense: '), 'DXF 999 header must embed License');
      assert.ok(dxf.includes('8\nERF_BOUNDARY\n'));
      assert.ok(dxf.includes('8\nZONING_OVERLAY\n'));
    }
  });

  test('2. Deduplicates tile-boundary and fill/line pairs and prefers Polygon over LineString', () => {
    const mockMap = createMockMap({
      'layer-erf_boundaries-line': [
        {
          type: 'Feature',
          id: 'erf-555',
          properties: { ERF_NO: '555' },
          geometry: { type: 'LineString', coordinates: RING_A },
        },
      ],
      'layer-erf_boundaries-fill': [
        {
          type: 'Feature',
          id: 'erf-555',
          properties: { ERF_NO: '555' },
          geometry: { type: 'Polygon', coordinates: [RING_A] },
        },
        // Duplicate tile copy with same ID
        {
          type: 'Feature',
          id: 'erf-555',
          properties: { ERF_NO: '555' },
          geometry: { type: 'Polygon', coordinates: [RING_A] },
        },
        // ID-less feature duplicated across tiles (deduped by geometry key)
        {
          type: 'Feature',
          properties: { NOTE: 'tile-1' },
          geometry: { type: 'Polygon', coordinates: [RING_B] },
        },
        {
          type: 'Feature',
          properties: { NOTE: 'tile-2' },
          geometry: { type: 'Polygon', coordinates: [RING_B] },
        },
      ],
    });

    const [snap] = extractRenderedLayerSnapshots(mockMap, {
      activeLayerIds: ['erf_boundaries'],
      currentZoom: 16,
    });

    assert.strictEqual(snap.featureCount, 2, 'Expected 2 deduplicated features');
    const erf555 = snap.features.find((f) => f.id === 'erf-555');
    assert.strictEqual(erf555?.geometry.type, 'Polygon', 'Polygon from fill layer must win over LineString');
  });

  test('3. Excludes cluster summaries, ghost points, override lines, and invalid/Null-Island coordinates', () => {
    assert.strictEqual(
      isInternalHelperFeature({ properties: { cluster: true, point_count: 14 } }),
      true,
    );
    assert.strictEqual(isInternalHelperFeature({ properties: { isGhostPoint: true } }), true);
    assert.strictEqual(isInternalHelperFeature({ properties: { isOverrideLine: true } }), true);
    assert.strictEqual(hasValidExportGeometry({ type: 'Point', coordinates: [0, 0] }), false);
    assert.strictEqual(hasValidExportGeometry({ type: 'Point', coordinates: [Number.NaN, -33.9] }), false);
    assert.strictEqual(hasValidExportGeometry({ type: 'Point', coordinates: [18.42, -33.92] }), true);

    const mockMap = createMockMap({
      'layer-odp_libraries': [
        {
          type: 'Feature',
          id: 'cluster-1',
          properties: { cluster: true, point_count: 22 },
          geometry: { type: 'Point', coordinates: [18.42, -33.92] },
        },
        {
          type: 'Feature',
          id: 'ghost-1',
          properties: { isGhostPoint: true },
          geometry: { type: 'Point', coordinates: [18.421, -33.921] },
        },
        {
          type: 'Feature',
          id: 'override-1',
          properties: { isOverrideLine: true },
          geometry: { type: 'LineString', coordinates: [[18.42, -33.92], [18.43, -33.93]] },
        },
        {
          type: 'Feature',
          id: 'null-island',
          properties: { NAME: 'Bad Point' },
          geometry: { type: 'Point', coordinates: [0, 0] },
        },
        {
          type: 'Feature',
          id: 'valid-lib',
          properties: { NAME: 'Sea Point Library' },
          geometry: { type: 'Point', coordinates: [18.388, -33.916] },
        },
      ],
    });

    const [snap] = extractRenderedLayerSnapshots(mockMap, {
      activeLayerIds: ['odp_libraries'],
      currentZoom: 15,
    });

    assert.strictEqual(snap.featureCount, 1);
    assert.strictEqual(snap.skippedInvalidCount, 1);
    assert.strictEqual((snap.features[0].properties as Record<string, unknown>).NAME, 'Sea Point Library');
  });

  test('4. Fails closed on restricted (zoning_dms) and unverified (heritage_protection) layers with no override', () => {
    const mockMap = createMockMap({
      'layer-zoning_dms-fill': [
        {
          type: 'Feature',
          id: 'z-1',
          properties: { ZONING: 'GR4' },
          geometry: { type: 'Polygon', coordinates: [RING_A] },
        },
      ],
      'layer-heritage_protection-fill': [
        {
          type: 'Feature',
          id: 'h-1',
          properties: { NAME: 'Heritage Zone' },
          geometry: { type: 'Polygon', coordinates: [RING_B] },
        },
      ],
      'layer-erf_boundaries-fill': [
        {
          type: 'Feature',
          id: 'erf-99',
          properties: { ERF_NO: '99' },
          geometry: { type: 'Polygon', coordinates: [RING_A] },
        },
      ],
    });

    const snapshots = extractRenderedLayerSnapshots(mockMap, {
      activeLayerIds: ['zoning_dms', 'heritage_protection', 'erf_boundaries'],
      currentZoom: 15,
    });

    const zoningSnap = snapshots.find((s) => s.id === 'zoning_dms');
    const heritageSnap = snapshots.find((s) => s.id === 'heritage_protection');
    const erfSnap = snapshots.find((s) => s.id === 'erf_boundaries');
    assert.ok(zoningSnap && heritageSnap && erfSnap);
    assert.strictEqual(zoningSnap.rights, 'restricted');
    assert.strictEqual(zoningSnap.isRestricted, true);
    assert.strictEqual(heritageSnap.rights, 'unverified');
    assert.strictEqual(heritageSnap.isRestricted, true);
    assert.strictEqual(erfSnap.rights, 'approved');
    assert.strictEqual(erfSnap.isRestricted, false);

    // Only approved layers export; restricted and unverified layers are blocked with no override
    const built = buildActiveLayersExportCollection(
      snapshots,
      ['zoning_dms', 'heritage_protection', 'erf_boundaries'],
    );
    assert.strictEqual(built.exportedLayerCount, 1);
    assert.strictEqual(built.totalFeatureCount, 1);
    assert.strictEqual(built.skippedRestrictedLayers.length, 2);
    assert.deepStrictEqual(
      built.skippedRestrictedLayers.map((s) => s.id).sort(),
      ['heritage_protection', 'zoning_dms'],
    );
  });

  test('5. Reports zoom-gated and raster-only layers accurately', () => {
    const mockMap = createMockMap({}, 10);
    const snapshots = extractRenderedLayerSnapshots(mockMap, {
      activeLayerIds: ['erf_boundaries', 'ee_flood_indicator'],
      currentZoom: 10,
    });

    const erfSnap = snapshots.find((s) => s.id === 'erf_boundaries');
    assert.ok(erfSnap);
    assert.strictEqual(erfSnap.isBelowMinZoom, true);
    assert.strictEqual(erfSnap.minZoom, 13);
    assert.strictEqual(erfSnap.featureCount, 0);
    assert.strictEqual(erfSnap.isVectorTileLayer, true);

    const floodSnap = snapshots.find((s) => s.id === 'ee_flood_indicator');
    assert.ok(floodSnap);
    assert.strictEqual(floodSnap.isRasterOnly, true);
    assert.strictEqual(floodSnap.featureCount, 0);
  });

  test('6. Exports multi-parcel spatialSelection and falls back to single selectedErf', () => {
    const multiSelection: SelectedFeature[] = [
      {
        id: 'erf-1001',
        sourceId: 'layer-erf_boundaries-fill',
        feature: {
          type: 'Feature',
          id: 'erf-1001',
          properties: {
            ERF_NO: '1001',
            SG26_CODE: 'C01600070000100100000',
            SUBURB: 'Gardens',
            ownerUid: 'uid-secret-1',
            ownerName: 'Jane Doe',
            notes: 'Private seller note',
          },
          geometry: { type: 'Polygon', coordinates: [RING_A] },
        },
        properties: {
          ERF_NO: '1001',
          SG26_CODE: 'C01600070000100100000',
          SUBURB: 'Gardens',
          ownerUid: 'uid-secret-1',
          assignedTo: ['agent-1'],
        },
        geometry: { type: 'Polygon', coordinates: [RING_A] },
      },
      {
        id: 'erf-1002',
        sourceId: 'layer-erf_boundaries-fill',
        feature: {
          type: 'Feature',
          id: 'erf-1002',
          properties: { ERF_NO: '1002', SG26_CODE: 'C01600070000100200000', SUBURB: 'Gardens' },
          geometry: { type: 'Polygon', coordinates: [RING_B] },
        },
        properties: { ERF_NO: '1002', SG26_CODE: 'C01600070000100200000', SUBURB: 'Gardens' },
        geometry: { type: 'Polygon', coordinates: [RING_B] },
      },
      // Restricted source layer must be skipped
      {
        id: 'zoning-restricted-1',
        sourceId: 'layer-zoning_dms-fill',
        feature: {
          type: 'Feature',
          id: 'zoning-restricted-1',
          properties: { ERF_NO: '9999' },
          geometry: { type: 'Polygon', coordinates: [RING_B] },
        },
        properties: { ERF_NO: '9999' },
        geometry: { type: 'Polygon', coordinates: [RING_B] },
      },
      // Invalid Null Island parcel should be skipped cleanly
      {
        id: 'erf-bad',
        sourceId: 'layer-erf_boundaries-fill',
        feature: {
          type: 'Feature',
          id: 'erf-bad',
          properties: { ERF_NO: 'BAD' },
          geometry: { type: 'Point', coordinates: [0, 0] },
        },
        properties: { ERF_NO: 'BAD' },
        geometry: { type: 'Point', coordinates: [0, 0] },
      },
    ];

    const multiBuilt = buildParcelExportCollection(multiSelection, null);
    assert.strictEqual(multiBuilt.source, 'multi-selection');
    assert.strictEqual(multiBuilt.parcelCount, 2);
    assert.strictEqual(multiBuilt.skippedInvalidCount, 1);
    assert.strictEqual(multiBuilt.skippedRestrictedCount, 1);
    assert.strictEqual(multiBuilt.suggestedFilename, 'selected_parcels_2');

    // Verify PII / unallowlisted raw properties are stripped and attribution/license attached
    const firstProps = multiBuilt.featureCollection.features[0].properties as Record<string, unknown>;
    assert.strictEqual(firstProps.ownerUid, undefined);
    assert.strictEqual(firstProps.ownerName, undefined);
    assert.strictEqual(firstProps.notes, undefined);
    assert.strictEqual(firstProps.assignedTo, undefined);
    assert.ok(typeof firstProps.attribution === 'string' && firstProps.attribution.length > 0);
    assert.ok(typeof firstProps.license === 'string' && firstProps.license.length > 0);

    // Serialize multi-parcel selection to DXF, KML, CSV, GeoJSON
    const dxf = convertGeoJsonToDxf(multiBuilt.featureCollection, { crs: 'lo19' });
    assert.ok(dxf.includes('1\nERF 1001\n'));
    assert.ok(dxf.includes('1\nERF 1002\n'));
    assert.ok(!dxf.includes('ERF BAD'));

    const kml = convertGeoJsonToKml(multiBuilt.featureCollection);
    assert.ok(kml.includes('1001'));
    assert.ok(kml.includes('1002'));

    const csv = convertGeoJsonToCsv(multiBuilt.featureCollection);
    assert.ok(csv.includes('1001'));
    assert.ok(csv.includes('1002'));

    // Fallback to single selectedErf when spatialSelection is empty
    const singleBuilt = buildParcelExportCollection([], {
      id: 'erf-2001',
      erfNumber: '2001',
      sg26Code: 'C01600070000200100000',
      areaSqm: 450,
      geometry: { type: 'Polygon', coordinates: [RING_A] },
    });
    assert.strictEqual(singleBuilt.source, 'single-erf');
    assert.strictEqual(singleBuilt.parcelCount, 1);
    assert.strictEqual(singleBuilt.suggestedFilename, 'erf_2001');
  });

  test('7. Drawings export skips Null Island and geometry-less entries', () => {
    const built = buildDrawingsExportCollection(
      [
        {
          id: 'd-ok',
          title: 'Site Footprint',
          geometryType: 'polygon',
          geometry: { type: 'Polygon', coordinates: [RING_A] },
        } as any,
        {
          id: 'd-bad',
          title: 'Broken',
          geometryType: 'point',
          geometry: { type: 'Point', coordinates: [0, 0] },
        } as any,
      ],
      [
        {
          id: 'a-empty',
          title: 'No geom',
          body: 'Missing coordinates',
        } as any,
      ],
    );
    assert.strictEqual(built.featureCount, 1);
    assert.strictEqual(built.skippedInvalidCount, 2);
  });

  test('8. ExportDataModal removes restricted override, contains zero synthetic stubs, and audits data_export', () => {
    const modalSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/map/ExportDataModal.tsx'),
      'utf8',
    );
    assert.ok(!modalSource.includes('land_use_overlay'), 'land_use_overlay stub must be removed');
    assert.ok(!modalSource.includes('infrastructure_overlay'), 'infrastructure_overlay stub must be removed');
    assert.ok(!modalSource.includes('Green Point Commercial'), 'Hardcoded synthetic feature must be removed');
    assert.ok(!modalSource.includes('Roggebaai Station'), 'Hardcoded synthetic feature must be removed');
    assert.ok(!modalSource.includes('allowRestrictedOverride'), 'allowRestrictedOverride must be removed');
    assert.ok(!modalSource.includes('Rights override'), 'Rights override checkbox copy must be removed');
    assert.match(modalSource, /await\s+auditService\.logAction\(\s*\{[\s\S]*?action:\s*['"]data_export['"]/);
  });
});
