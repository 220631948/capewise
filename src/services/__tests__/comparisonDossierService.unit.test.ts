/**
 * ============================================================
 * FILE: src/services/__tests__/comparisonDossierService.unit.test.ts
 * PURPOSE:
 *   Unit tests for the unified ComparisonDossier domain model, live parcel
 *   hydration, DMS 2015 rules resolution, statutory municipal rates,
 *   geometry-stripping for storage, RFC 4180 CSV export, RFC 7946 GeoJSON
 *   FeatureCollection export, and multi-parcel PDF underwriting dossier bytes.
 *
 * HARNESS: node:test + assert/strict.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPARISON_DOSSIER_SCHEMA_VERSION,
  COCT_DMS_2015_STATUTORY_DISCLAIMER,
  assembleComparisonDossier,
  buildComparisonDossierCsv,
  buildComparisonDossierGeoJson,
  extractDmsZoningCode,
  hydrateComparisonDossierItem,
  normalizeParcelToDossierEntry,
  stripGeometryForStorage,
  type DossierSourceItem,
} from '@/services/comparisonDossierService';
import { buildComparisonDossierPdfBytes } from '@/utils/pdfGenerator';

const SAMPLE_POLYGON = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [18.4201, -33.9201],
      [18.4205, -33.9201],
      [18.4205, -33.9205],
      [18.4201, -33.9205],
      [18.4201, -33.9201],
    ],
  ],
};

function makeLiveRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'wcgp-1001',
    erfNumber: '1001',
    address: '12 Long St, "Cape Town" CBD',
    suburb: 'Cape Town City Centre',
    allotmentArea: 'Cape Town',
    municipality: 'City of Cape Town',
    center: { lng: 18.4203, lat: -33.9203 },
    zoning: 'General Business 1 (GB1)',
    zoningCategory: 'Commercial',
    zoningScheme: 'DMS 2015',
    marketValuation: 4_500_000,
    extentM2: 620,
    geometry: SAMPLE_POLYGON,
    provenance: {
      sourceId: 'cct-cadastre',
      sourceName: 'City of Cape Town Open Data',
      retrievalTimestamp: '2026-12-26T10:00:00.000Z',
      verificationStatus: 'verified-source-record',
      confidence: 1.0,
    },
    ...overrides,
  };
}

describe('ComparisonDossier normalization, hydration & exports', () => {
  it('extracts canonical DMS 2015 zoning codes from municipal descriptions', () => {
    assert.strictEqual(extractDmsZoningCode('Single Residential 1 (SR1)'), 'SR1');
    assert.strictEqual(extractDmsZoningCode('General Business 1 (GB1)'), 'GB1');
    assert.strictEqual(extractDmsZoningCode('mu2'), 'MU2');
    assert.strictEqual(extractDmsZoningCode('Unknown'), null);
    assert.strictEqual(extractDmsZoningCode(null), null);
  });

  it('normalizes live ODP record with DMS 2015 primary/consent uses, development controls, and CoCT monthly rates', () => {
    const stub: DossierSourceItem = {
      id: 'cct-1001',
      type: 'parcel',
      title: 'Erf 1001',
      projectId: null,
    };
    const entry = normalizeParcelToDossierEntry(stub, makeLiveRecord());

    assert.strictEqual(entry.erfNumber, '1001');
    assert.strictEqual(entry.extentM2, 620);
    assert.strictEqual(entry.valuationZar, 4_500_000);
    assert.ok(
      entry.monthlyRatesZar !== null && entry.monthlyRatesZar > 0,
      'must compute monthly municipal rates from marketValuation'
    );
    assert.ok(
      entry.totalMonthlyUtilityEstimateZar !== null &&
        entry.totalMonthlyUtilityEstimateZar >= entry.monthlyRatesZar!,
      'total utility estimate must include monthly rates'
    );
    assert.strictEqual(entry.zoningCode, 'GB1');
    assert.ok(entry.dmsRules, 'must resolve DMS 2015 rules for GB1');
    assert.ok(entry.dmsRules!.primaryUses.length > 0, 'must populate DMS 2015 primary uses');
    assert.strictEqual(entry.dmsRules!.maxFloorFactor, 1.5);
    assert.strictEqual(entry.dmsRules!.maxCoveragePct, 100);
    assert.strictEqual(entry.dmsRules!.maxHeightM, 15);
    assert.strictEqual(entry.provenance.verificationStatus, 'verified-source-record');
    assert.strictEqual(entry.provenance.retrievedAt, '2026-12-26T10:00:00.000Z');
  });

  it('hydrates stubs via injected fetcher and degrades gracefully on partial/failed lookups', async () => {
    const stubOk: DossierSourceItem = { id: 'cct-1001', type: 'parcel', title: 'Erf 1001', projectId: null };
    const stubPartial: DossierSourceItem = { id: 'cct-2002', type: 'parcel', title: 'Erf 2002', projectId: null };
    const stubErr: DossierSourceItem = { id: 'cct-3003', type: 'parcel', title: 'Erf 3003', projectId: null };

    const hydratedOk = await hydrateComparisonDossierItem(stubOk, {
      fetcher: async (id) => {
        assert.strictEqual(id, '1001', 'must strip cct- prefix before lookup');
        return makeLiveRecord();
      },
    });
    assert.strictEqual(hydratedOk.hydrationStatus, 'hydrated');
    assert.ok(hydratedOk.geometry, 'in-memory dossier entry retains polygon geometry');

    const hydratedPartial = await hydrateComparisonDossierItem(stubPartial, {
      fetcher: async () =>
        makeLiveRecord({
          erfNumber: '2002',
          geometry: null,
          marketValuation: null,
          center: { lng: 0, lat: 0 }, // Null Island must be rejected
        }),
    });
    assert.strictEqual(hydratedPartial.hydrationStatus, 'partial');
    assert.strictEqual(hydratedPartial.geometry, null);
    assert.strictEqual(hydratedPartial.center, null, 'Null Island [0,0] must be rejected');
    assert.strictEqual(hydratedPartial.valuationZar, null);
    assert.strictEqual(hydratedPartial.monthlyRatesZar, null);

    const hydratedErr = await hydrateComparisonDossierItem(stubErr, {
      fetcher: async () => {
        throw new Error('Upstream ODP timeout');
      },
    });
    assert.strictEqual(hydratedErr.hydrationStatus, 'error');
    assert.strictEqual(hydratedErr.hydrationError, 'Upstream ODP timeout');
  });

  it('strips raw GeoJSON polygon geometries before localStorage persistence', () => {
    const raw = {
      erfNumber: '1001',
      extentM2: 620,
      valuationZar: 4_500_000,
      geometry: SAMPLE_POLYGON,
      parcelFeature: { type: 'Feature', geometry: SAMPLE_POLYGON },
      zoningFeature: { type: 'Feature', geometry: SAMPLE_POLYGON },
      coordinates: SAMPLE_POLYGON.coordinates,
    };
    const slim = stripGeometryForStorage(raw);
    assert.ok(slim);
    assert.strictEqual(slim.erfNumber, '1001');
    assert.strictEqual(slim.extentM2, 620);
    assert.strictEqual('geometry' in slim, false);
    assert.strictEqual('parcelFeature' in slim, false);
    assert.strictEqual('zoningFeature' in slim, false);
    assert.strictEqual('coordinates' in slim, false);
  });

  it('exports full-attribute RFC 4180 CSV with BOM, proper escaping, rates, DMS uses, and statutory notice', () => {
    const entryA = normalizeParcelToDossierEntry(
      { id: '1001', type: 'parcel', title: 'Erf 1001', projectId: null },
      makeLiveRecord()
    );
    const entryB = normalizeParcelToDossierEntry(
      { id: '1002', type: 'parcel', title: 'Erf 1002', projectId: null },
      makeLiveRecord({
        id: 'wcgp-1002',
        erfNumber: '1002',
        address: '45 Main Rd, Rondebosch',
        suburb: 'Rondebosch',
        zoning: 'Single Residential 1 (SR1)',
        zoningCategory: 'Residential',
        marketValuation: 2_500_000,
        extentM2: 450,
      })
    );

    const dossier = assembleComparisonDossier(
      [
        { id: '1001', type: 'parcel', title: 'Erf 1001', projectId: null },
        { id: '1002', type: 'parcel', title: 'Erf 1002', projectId: null },
      ],
      { '1001': entryA, '1002': entryB },
      { extent: 4, affordability: 3, evidence: 3 },
      '2026-12-26T12:00:00.000Z'
    );

    assert.strictEqual(dossier.schemaVersion, COMPARISON_DOSSIER_SCHEMA_VERSION);
    assert.strictEqual(dossier.scores.length, 2);

    const csv = buildComparisonDossierCsv(dossier);
    assert.ok(csv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM for Excel');
    assert.ok(csv.includes('Monthly Municipal Rates (ZAR)'), 'CSV must include municipal rates column');
    assert.ok(csv.includes('DMS 2015 Primary Uses'), 'CSV must include DMS 2015 primary uses');
    assert.ok(csv.includes('Max Floor Factor'), 'CSV must include development controls');
    assert.ok(csv.includes('Retrieved At (ISO)'), 'CSV must include provenance timestamp');
    assert.ok(csv.includes('Verification Status'), 'CSV must include verification status');
    assert.ok(csv.includes('DMS 2015'), 'CSV must include statutory disclaimer');
    // RFC 4180 quote escaping for `"12 Long St, ""Cape Town"" CBD"`
    assert.ok(
      csv.includes('"12 Long St, ""Cape Town"" CBD"'),
      'CSV must RFC 4180-escape embedded quotes and commas'
    );
  });

  it('exports valid RFC 7946 GeoJSON FeatureCollection with polygon, point fallback, and null geometry', () => {
    const polyEntry = normalizeParcelToDossierEntry(
      { id: '1001', type: 'parcel', title: 'Erf 1001', projectId: null },
      makeLiveRecord()
    );
    const pointFallbackEntry = normalizeParcelToDossierEntry(
      { id: '1002', type: 'parcel', title: 'Erf 1002', projectId: null },
      makeLiveRecord({ id: 'wcgp-1002', erfNumber: '1002', geometry: null })
    );
    const noGeomEntry = normalizeParcelToDossierEntry(
      { id: '1003', type: 'parcel', title: 'Erf 1003', projectId: null },
      makeLiveRecord({ id: 'wcgp-1003', erfNumber: '1003', geometry: null, center: null })
    );

    const dossier = assembleComparisonDossier(
      [
        { id: '1001', type: 'parcel', title: 'Erf 1001', projectId: null },
        { id: '1002', type: 'parcel', title: 'Erf 1002', projectId: null },
        { id: '1003', type: 'parcel', title: 'Erf 1003', projectId: null },
      ],
      { '1001': polyEntry, '1002': pointFallbackEntry, '1003': noGeomEntry },
      { extent: 5, affordability: 2, evidence: 3 },
      '2026-12-26T12:00:00.000Z'
    );

    const fc = buildComparisonDossierGeoJson(dossier);
    assert.strictEqual(fc.type, 'FeatureCollection');
    assert.strictEqual(fc.metadata.crs, 'EPSG:4326');
    assert.strictEqual(fc.metadata.statutoryDisclaimer, COCT_DMS_2015_STATUTORY_DISCLAIMER);
    assert.strictEqual(fc.features.length, 3);

    assert.strictEqual(fc.features[0].geometry.type, 'Polygon');
    assert.strictEqual(fc.features[0].properties?.geometrySource, 'polygon');
    assert.strictEqual(fc.features[0].properties?.zoningCode, 'GB1');
    assert.ok(Array.isArray(fc.features[0].properties?.primaryUses));
    assert.strictEqual(fc.features[0].properties?.verificationStatus, 'verified-source-record');

    assert.strictEqual(fc.features[1].geometry.type, 'Point');
    assert.strictEqual(fc.features[1].properties?.geometrySource, 'centroid-point');

    assert.strictEqual(fc.features[2].geometry, null);
    assert.strictEqual(fc.features[2].properties?.geometrySource, 'missing');
  });

  it('generates valid multi-parcel PDF underwriting dossier bytes for up to 4 parcels', async () => {
    const entries = ['1001', '1002', '1003', '1004', '1005'].map((erf, idx) =>
      normalizeParcelToDossierEntry(
        { id: erf, type: 'parcel', title: `Erf ${erf}`, projectId: null },
        makeLiveRecord({
          id: `wcgp-${erf}`,
          erfNumber: erf,
          extentM2: 400 + idx * 150,
          marketValuation: idx === 3 ? null : 2_000_000 + idx * 900_000,
          zoning: idx % 2 === 0 ? 'General Business 1 (GB1)' : 'Single Residential 1 (SR1)',
        })
      )
    );

    const map = Object.fromEntries(entries.map((e) => [e.id, e]));
    const dossier = assembleComparisonDossier(
      entries.map((e) => ({ id: e.id, type: 'parcel' as const, title: e.title, projectId: null })),
      map,
      { extent: 5, affordability: 3, evidence: 2 },
      '2026-12-26T12:00:00.000Z'
    );

    // Enforces MAX_COMPARE_ITEMS (4)
    assert.strictEqual(dossier.entries.length, 4);

    const bytes = await buildComparisonDossierPdfBytes(dossier);
    assert.ok(bytes instanceof Uint8Array);
    assert.ok(bytes.byteLength > 1000, 'PDF must contain rendered content');
    const header = Buffer.from(bytes.slice(0, 5)).toString('ascii');
    assert.strictEqual(header, '%PDF-', 'Output must be a valid PDF document');
  });

  it('normalizes hydrated area compare items with GV2025 valuation roll metrics and verified provenance', () => {
    const areaItem: DossierSourceItem = {
      id: 'camps-bay-ext-2',
      type: 'area',
      title: 'CAMPS BAY EXT 2',
      projectId: null,
      data: {
        suburb: 'CAMPS BAY EXT 2',
        municipality: 'City of Cape Town',
        valuationZar: 14_250_000,
        zarPerSqm: 28_500,
        propertyCount: 312,
        valueChangePct: 12.4,
        provenance: {
          sourceId: 'coct-valuations-suburbs-gv2025',
          sourceName: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
          retrievalTimestamp: '2026-12-27T08:00:00.000Z',
          verificationStatus: 'verified-source-record',
        },
      },
    };

    const entry = normalizeParcelToDossierEntry(areaItem);
    assert.strictEqual(entry.title, 'CAMPS BAY EXT 2');
    assert.strictEqual(entry.suburb, 'CAMPS BAY EXT 2');
    assert.strictEqual(entry.municipality, 'City of Cape Town');
    assert.strictEqual(entry.valuationZar, 14_250_000);
    assert.strictEqual(entry.zarPerSqm, 28_500);
    assert.strictEqual(entry.propertyCount, 312);
    assert.strictEqual(entry.valueChangePct, 12.4);
    assert.strictEqual(entry.hydrationStatus, 'hydrated');
    assert.strictEqual(entry.provenance.sourceId, 'coct-valuations-suburbs-gv2025');
    assert.strictEqual(entry.provenance.verificationStatus, 'verified-source-record');
    assert.strictEqual(entry.provenance.retrievedAt, '2026-12-27T08:00:00.000Z');

    const slimWithGeom = stripGeometryForStorage({
      ...(areaItem.data as Record<string, unknown>),
      geometry: SAMPLE_POLYGON,
    });
    assert.ok(slimWithGeom);
    assert.strictEqual('geometry' in slimWithGeom, false, 'geometry must be stripped for storage');
    assert.strictEqual(slimWithGeom.suburb, 'CAMPS BAY EXT 2');
    assert.strictEqual(slimWithGeom.valuationZar, 14_250_000);
    assert.strictEqual(slimWithGeom.zarPerSqm, 28_500);
    assert.strictEqual(slimWithGeom.propertyCount, 312);
    assert.strictEqual(slimWithGeom.valueChangePct, 12.4);
  });
});
