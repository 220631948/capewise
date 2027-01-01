/**
 * ============================================================
 * FILE: src/services/__tests__/cadastreTableNormalizer.unit.test.ts
 * PURPOSE:
 *   Unit & regression tests verifying live viewport/selection binding,
 *   priority order resolution, explicit null sentinels, post-Oct 2025
 *   CoCT residential zoning codes (R1/R2/GR/SR), Null-Island rejection,
 *   hydrated viewport cache queries, and truthful export provenance.
 *
 * RESPONSIBILITIES:
 *   - Verify priority order: import > buffer > selection > viewport (>=14) > empty
 *   - Verify zoom < 14 fail-closed empty state with zero synthetic fixtures
 *   - Verify buffer rows missing ZONING_CODE / Shape__Area emit null / polygon area
 *   - Verify R1/R2/GR/SR residential matching and non-residential exclusion
 *   - Verify provenance classification & export outputs (CSV, GeoJSON, PDF)
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for CadastreDataTableModal live binding.
 *
 * KEY ELEMENTS:
 *   - resolveCadastreTableDataset, normalizeGeoJsonFeatureToParcelRecord
 *   - isResidentialZoningCode, classifyDatasetProvenance
 *   - getOfflineRecordsInBBox
 *   - buildCadastreCsvContent, buildCadastreGeoJson, buildCadastreGisPdfBytes
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/cadastreTableNormalizer
 *   - @/services/offlineCadastreService
 *   - @/services/cadastreExportService
 *   - @/services/cadastreProvenance
 * ============================================================
 */

import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyDatasetProvenance,
  isResidentialZoningCode,
  normalizeGeoJsonFeatureToParcelRecord,
  resolveCadastreTableDataset,
} from '@/services/cadastreTableNormalizer';
import {
  clearOfflineCadastre,
  forceInMemoryFallback,
  getOfflineRecordsInBBox,
  hydrateLiveCadastreRecords,
} from '@/services/offlineCadastreService';
import {
  buildCadastreCsvContent,
  buildCadastreGeoJson,
  buildCadastreGisPdfBytes,
  type CadastreExportRecord,
} from '@/services/cadastreExportService';
import {
  CADASTRE_PARCELS_STORE_PROVENANCE,
  OfflineCadastreRecordProvenance,
} from '@/services/cadastreProvenance';

const SEA_POINT_POLYGON: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.3870, -33.9170],
      [18.3873, -33.9170],
      [18.3873, -33.9173],
      [18.3870, -33.9173],
      [18.3870, -33.9170],
    ],
  ],
};

describe('cadastreTableNormalizer — live viewport & selection binding', () => {
  beforeEach(async () => {
    forceInMemoryFallback(true);
    await clearOfflineCadastre();
  });

  test('1. Zoom < 14 with no import, buffer, or selection returns fail-closed empty state with zero synthetic rows', () => {
    const renderedFeature: GeoJSON.Feature = {
      type: 'Feature',
      id: 'rendered-1',
      geometry: SEA_POINT_POLYGON,
      properties: { ERF_NO: '9001', SUBURB: 'Sea Point', ZONING_CODE: 'R1' },
    };

    const resolved = resolveCadastreTableDataset({
      renderedViewportFeatures: [renderedFeature],
      zoom: 12.5,
    });

    assert.equal(resolved.scope, 'empty');
    assert.equal(resolved.parcels.length, 0);
    assert.equal(resolved.provenance.isOfficialVerified, false);
    assert.equal(resolved.provenance.isSyntheticDemo, false);
  });

  test('2. Priority order resolves import > buffer > selection > live viewport (>= zoom 14)', () => {
    const importParcel = normalizeGeoJsonFeatureToParcelRecord(
      {
        type: 'Feature',
        id: 'imp-1',
        geometry: { type: 'Point', coordinates: [18.42, -33.92] },
        properties: { ERF_NO: 'IMP-1', SUBURB: 'Gardens', ZONING_CODE: 'R2' },
      },
      { sourceScope: 'import' }
    )!;
    const bufferFeature: GeoJSON.Feature = {
      type: 'Feature',
      id: 'buf-1',
      geometry: SEA_POINT_POLYGON,
      properties: { ERF_NO: 'BUF-1', SUBURB: 'Sea Point' },
    };
    const selectedFeature: GeoJSON.Feature = {
      type: 'Feature',
      id: 'sel-1',
      geometry: { type: 'Point', coordinates: [18.43, -33.93] },
      properties: { ERF_NO: 'SEL-1', SUBURB: 'Oranjezicht', ZONING_CODE: 'R1' },
    };
    const viewportFeature: GeoJSON.Feature = {
      type: 'Feature',
      id: 'vp-1',
      geometry: { type: 'Point', coordinates: [18.44, -33.94] },
      properties: { ERF_NO: 'VP-1', SUBURB: 'Woodstock', ZONING_CODE: 'MU2' },
    };

    // 1. Import wins over everything
    const r1 = resolveCadastreTableDataset({
      importParcels: [importParcel],
      bufferFeatures: [bufferFeature],
      selectedFeatures: [selectedFeature],
      renderedViewportFeatures: [viewportFeature],
      zoom: 16,
    });
    assert.equal(r1.scope, 'import');
    assert.equal(r1.parcels[0].erfNumber, 'IMP-1');

    // 2. Buffer wins over selection and viewport
    const r2 = resolveCadastreTableDataset({
      bufferFeatures: [bufferFeature],
      selectedFeatures: [selectedFeature],
      renderedViewportFeatures: [viewportFeature],
      zoom: 16,
    });
    assert.equal(r2.scope, 'buffer');
    assert.equal(r2.parcels[0].erfNumber, 'BUF-1');

    // 3. Selection wins over viewport
    const r3 = resolveCadastreTableDataset({
      selectedFeatures: [selectedFeature],
      renderedViewportFeatures: [viewportFeature],
      zoom: 16,
    });
    assert.equal(r3.scope, 'selection');
    assert.equal(r3.parcels[0].erfNumber, 'SEL-1');

    // 4. Live viewport resolves at zoom >= 14
    const r4 = resolveCadastreTableDataset({
      renderedViewportFeatures: [viewportFeature],
      zoom: 14,
    });
    assert.equal(r4.scope, 'viewport');
    assert.equal(r4.parcels[0].erfNumber, 'VP-1');
  });

  test('3. Buffer features missing ZONING_CODE and Shape__Area never default to SR1 or 0 and compute polygon area', () => {
    const polygonWithoutArea = normalizeGeoJsonFeatureToParcelRecord(
      {
        type: 'Feature',
        id: 'buf-poly',
        geometry: SEA_POINT_POLYGON,
        properties: { ERF_NO: '4401', SUBURB: 'Sea Point' },
      },
      { sourceScope: 'buffer' }
    );
    assert.ok(polygonWithoutArea);
    assert.equal(polygonWithoutArea.zoningCode, null, 'Missing zoning must be null, never SR1');
    assert.equal(polygonWithoutArea.valuationZar, null, 'Missing valuation must be null, never 0');
    assert.equal(polygonWithoutArea.monthlyRatesZar, null, 'Missing rates must be null when valuation/zoning absent');
    assert.ok(
      typeof polygonWithoutArea.extentM2 === 'number' && polygonWithoutArea.extentM2 > 500,
      'Polygon geometry without Shape__Area should compute finite area via Turf'
    );

    const pointWithoutArea = normalizeGeoJsonFeatureToParcelRecord(
      {
        type: 'Feature',
        id: 'buf-pt',
        geometry: { type: 'Point', coordinates: [18.42, -33.92] },
        properties: { ERF_NO: '4402', SUBURB: 'Gardens' },
      },
      { sourceScope: 'buffer' }
    );
    assert.ok(pointWithoutArea);
    assert.equal(pointWithoutArea.extentM2, null, 'Point geometry without area must be null, not 0 or NaN');
    assert.equal(pointWithoutArea.zoningCode, null);
  });

  test('4. Rejects Null-Island [0, 0] and out-of-range coordinates', () => {
    const nullIsland = normalizeGeoJsonFeatureToParcelRecord(
      {
        type: 'Feature',
        id: 'bad-0',
        geometry: { type: 'Point', coordinates: [0, 0] },
        properties: { ERF_NO: '0000' },
      },
      { sourceScope: 'viewport' }
    );
    assert.equal(nullIsland, null);

    const outOfRange = normalizeGeoJsonFeatureToParcelRecord(
      {
        type: 'Feature',
        id: 'bad-lat',
        geometry: { type: 'Point', coordinates: [18.4, 95.0] },
        properties: { ERF_NO: '9999' },
      },
      { sourceScope: 'viewport' }
    );
    assert.equal(outOfRange, null);
  });

  test('5. Hydrated viewport cache records merge at zoom >= 14 with verified_live provenance and reject synthetic records', async () => {
    await hydrateLiveCadastreRecords(
      [
        {
          id: 'cct-88001',
          objectId: 88001,
          erfNumber: '88001',
          suburb: 'Sea Point',
          address: '10 Beach Road, Sea Point',
          zoningCode: 'R1',
          extentM2: 612,
          valuationZar: 5_400_000,
          center: { lng: 18.3871, lat: -33.9171 },
          recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
          syncedAt: Date.now(),
        },
      ],
      { shardKey: 'viewport:test', useWorker: false }
    );

    const cached = getOfflineRecordsInBBox([18.38, -33.92, 18.39, -33.91]);
    assert.equal(cached.length, 1);

    const syntheticFeature: GeoJSON.Feature = {
      type: 'Feature',
      id: 'wcgp-1029',
      geometry: { type: 'Point', coordinates: [18.472, -34.058] },
      properties: {
        ERF_NO: '1029',
        isDemoFixture: true,
        dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
      },
    };

    const resolved = resolveCadastreTableDataset({
      renderedViewportFeatures: [syntheticFeature],
      hydratedCacheRecords: cached,
      zoom: 15,
    });

    assert.equal(resolved.scope, 'viewport');
    assert.equal(resolved.parcels.length, 1);
    assert.equal(resolved.parcels[0].erfNumber, '88001');
    assert.equal(resolved.provenance.status, 'verified_live');
    assert.equal(resolved.provenance.isOfficialVerified, true);
    assert.equal(resolved.provenance.isSyntheticDemo, false);
  });

  test('6. isResidentialZoningCode matches post-Oct 2025 R1/R2 alongside GR and legacy SR', () => {
    assert.equal(isResidentialZoningCode('R1'), true);
    assert.equal(isResidentialZoningCode('R2'), true);
    assert.equal(isResidentialZoningCode('GR1'), true);
    assert.equal(isResidentialZoningCode('GR4'), true);
    assert.equal(isResidentialZoningCode('SR1'), true);
    assert.equal(isResidentialZoningCode('SR2'), true);
    assert.equal(isResidentialZoningCode('GB1'), false);
    assert.equal(isResidentialZoningCode('MU2'), false);
    assert.equal(isResidentialZoningCode('OS2'), false);
    assert.equal(isResidentialZoningCode('RU'), false);
    assert.equal(isResidentialZoningCode(null), false);
    assert.equal(isResidentialZoningCode(undefined), false);
  });

  test('7. Provenance classification and CSV/GeoJSON/PDF exports reflect actual metadata and preserve null sentinels', async () => {
    const nullableBufferRow: CadastreExportRecord = {
      id: 'buf-null-1',
      erfNumber: '7712',
      address: 'Erf 7712, Claremont',
      suburb: 'Claremont',
      municipality: 'City of Cape Town',
      allotmentArea: 'Claremont',
      zoningCode: null,
      zoningDescription: null,
      extentM2: null,
      valuationZar: null,
      monthlyRatesZar: null,
      utilityEstimateZar: null,
      center: { lng: 18.465, lat: -33.984 },
      sourceScope: 'buffer',
      isDemoFixture: false,
      verifiedLive: false,
    };

    const csv = buildCadastreCsvContent([nullableBufferRow]);
    assert.ok(!csv.includes('SR1'), 'CSV must never default missing zoning to SR1');
    assert.ok(!csv.includes('NaN'), 'CSV must never contain NaN');
    assert.ok(!csv.includes('Verified Live'), 'Unverified row must not claim verified live provenance');

    const geojson = buildCadastreGeoJson([nullableBufferRow], { mode: 'full' });
    const props = geojson.features[0].properties as Record<string, unknown>;
    assert.equal(props.zoningCode, null);
    assert.equal(props.extentM2, null);
    assert.equal(props.valuationZar, null);
    assert.equal(props.monthlyRatesZar, null);
    assert.ok(!String(props.provenance).includes('GV2025'), 'Unverified GeoJSON feature must not claim GV2025');

    const pdfBytes = await buildCadastreGisPdfBytes([nullableBufferRow], {
      mode: 'full',
      dateStr: '2026-12-31',
    });
    assert.ok(pdfBytes instanceof Uint8Array && pdfBytes.length > 500, 'PDF must build cleanly with null attributes');

    const demoProv = classifyDatasetProvenance(
      [
        {
          ...nullableBufferRow,
          id: 'wcgp-1029',
          sourceScope: 'import',
          isDemoFixture: true,
          dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
          monthlyRatesZar: null,
        },
      ],
      'import'
    );
    assert.equal(demoProv.status, 'synthetic_demo');
    assert.equal(demoProv.isOfficialVerified, false);
    assert.equal(demoProv.isSyntheticDemo, true);
    assert.ok(demoProv.badgeLabel.includes(CADASTRE_PARCELS_STORE_PROVENANCE));
  });
});
