/**
 * ============================================================
 * FILE: src/services/planning/__tests__/forestryBiodiversityAdapter.test.ts
 * PURPOSE:
 *   Unit and integration tests for live Western Cape BioNet and CoCT LiDAR
 *   Tree Canopies screening across forestryBiodiversityAdapter,
 *   DatasetAdapterService, ClimateResilienceService, PlanningScreeningService,
 *   and the biodiversity_canopy_lookup agent tool.
 *
 * RESPONSIBILITIES:
 *   - Verify EPSG:4326 [lng, lat] validation and Null Island [0, 0] rejection
 *   - Verify canopy polygon intersection, area/percentage math, and tree replacement
 *   - Verify Western Cape BioNet classification and deterministic offset ratios
 *   - Verify fail-closed UNKNOWN_COVERAGE on HTTP 500, timeout, and truncated payloads
 *   - Verify partial failure behavior, TTL caching, and single-flight coalescing
 *   - Verify DatasetAdapterService live BioNet query (no Rondevlei stub)
 *   - Verify ClimateResilienceService dynamic urban_heat_island scoring
 *   - Verify PlanningScreeningService BIONET-CANOPY-05 rule evaluation
 *   - Verify biodiversity_canopy_lookup agent tool registration & Tier-1 evidence
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI test suite under src/services/planning/__tests__/.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Polygon } from 'geojson';
import {
  COCT_TREE_CANOPIES_QUERY_URL,
  WCG_BIONET_QUERY_URL,
  calculateTreeReplacementCount,
  classifyBioNetCategory,
  clearForestryBiodiversityCache,
  evaluateForestryBiodiversityLive,
  fetchLiveBioNetFeaturesByBbox,
  getBioNetOffsetGuidance,
} from '../forestryBiodiversityAdapter';
import {
  BioNetDatasetUnavailableError,
  DatasetAdapterService,
} from '../DatasetAdapterService';
import {
  ClimateResilienceService,
  computeUrbanHeatIslandHazard,
} from '../ClimateResilienceService';
import { PlanningScreeningService } from '../PlanningScreeningService';
import {
  REGISTERED_TOOL_NAMES,
  TOOL_INPUT_SCHEMAS,
  createDefaultRegistry,
  findTool,
} from '../../../agent-core/tools/registry';
import type { ErfRecord } from '../../../types/spatial';

// Cape Town parcel polygon (~1000m² in Claremont / Newlands area, strictly [lng, lat])
const SAMPLE_PARCEL_POLY: Polygon = {
  type: 'Polygon',
  coordinates: [[
    [18.4600, -33.9800],
    [18.4604, -33.9800],
    [18.4604, -33.9797],
    [18.4600, -33.9797],
    [18.4600, -33.9800],
  ]],
};

// Canopy polygon covering roughly half of SAMPLE_PARCEL_POLY
const HALF_CANOPY_POLY: Polygon = {
  type: 'Polygon',
  coordinates: [[
    [18.4600, -33.9800],
    [18.4602, -33.9800],
    [18.4602, -33.9797],
    [18.4600, -33.9797],
    [18.4600, -33.9800],
  ]],
};

// BioNet polygon enveloping SAMPLE_PARCEL_POLY
const ENVELOPING_BIONET_POLY: Polygon = {
  type: 'Polygon',
  coordinates: [[
    [18.4590, -33.9810],
    [18.4620, -33.9810],
    [18.4620, -33.9790],
    [18.4590, -33.9790],
    [18.4590, -33.9810],
  ]],
};

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeMockFetch(options: {
  bioNetBody?: unknown;
  bioNetStatus?: number;
  bioNetError?: Error;
  canopyBody?: unknown;
  canopyStatus?: number;
  canopyError?: Error;
  onCall?: (url: string) => void;
}): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    options.onCall?.(url);
    if (url.includes('Conservation/MapServer/8')) {
      if (options.bioNetError) throw options.bioNetError;
      return makeJsonResponse(
        options.bioNetBody ?? { type: 'FeatureCollection', features: [] },
        options.bioNetStatus ?? 200
      );
    }
    if (url.includes('Tree_Canopies/FeatureServer/1')) {
      if (options.canopyError) throw options.canopyError;
      return makeJsonResponse(
        options.canopyBody ?? { type: 'FeatureCollection', features: [] },
        options.canopyStatus ?? 200
      );
    }
    return makeJsonResponse({ error: { message: 'Unexpected URL' } }, 404);
  }) as typeof fetch;
}

const SAMPLE_ERF: ErfRecord = {
  id: 'erf-claremont-42',
  erfNumber: '42',
  suburb: 'Claremont',
  municipality: 'City of Cape Town',
  zoning: 'SR1',
  zoningCategory: 'SR1',
  areaSqm: 1200,
  center: { lng: 18.4602, lat: -33.97985 },
  geometry: SAMPLE_PARCEL_POLY,
} as unknown as ErfRecord;

describe('forestryBiodiversityAdapter', () => {
  beforeEach(() => {
    clearForestryBiodiversityCache();
  });

  it('rejects Null Island [0, 0] and out-of-range coordinates with UNKNOWN_COVERAGE and zero fabricated metrics', async () => {
    let fetchCalled = false;
    const fetchImpl = makeMockFetch({
      onCall: () => {
        fetchCalled = true;
      },
    });

    const nullIsland = await evaluateForestryBiodiversityLive(
      { center: [0, 0] },
      { fetchImpl }
    );
    assert.equal(nullIsland.verdict, 'UNKNOWN_COVERAGE');
    assert.equal(nullIsland.canopy, null);
    assert.equal(nullIsland.bioNetCategory, null);
    assert.equal(nullIsland.offsetGuidance, null);
    assert.equal(fetchCalled, false);

    const outOfRange = await evaluateForestryBiodiversityLive(
      { center: [195, -34] },
      { fetchImpl }
    );
    assert.equal(outOfRange.verdict, 'UNKNOWN_COVERAGE');
    assert.equal(outOfRange.canopy, null);
    assert.equal(fetchCalled, false);
  });

  it('classifies Western Cape BioNet categories and deterministic offset ratios', () => {
    assert.equal(classifyBioNetCategory('CBA 1a'), 'CBA 1a');
    assert.equal(classifyBioNetCategory('CBA1b'), 'CBA 1b');
    assert.equal(classifyBioNetCategory('CBA_1C'), 'CBA 1c');
    assert.equal(classifyBioNetCategory('CBA2'), 'CBA 2');
    assert.equal(classifyBioNetCategory('ESA 1'), 'ESA 1');
    assert.equal(classifyBioNetCategory('ESA_2'), 'ESA 2');
    assert.equal(classifyBioNetCategory('Other Natural Area'), 'ONA');
    assert.equal(classifyBioNetCategory(''), 'NONE_MAPPED');

    assert.equal(getBioNetOffsetGuidance('CBA 1a').offsetRatio, '30:1');
    assert.equal(getBioNetOffsetGuidance('CBA 1b').offsetRatio, '20:1');
    assert.equal(getBioNetOffsetGuidance('CBA 1c').offsetRatio, '15:1');
    assert.equal(getBioNetOffsetGuidance('CBA 2').offsetRatio, '10:1');
    assert.equal(getBioNetOffsetGuidance('ESA 1').offsetRatio, '5:1');
    assert.equal(getBioNetOffsetGuidance('ESA 2').offsetRatio, '3:1');
    assert.equal(getBioNetOffsetGuidance('ONA').offsetRatio, '1:1');
    assert.equal(getBioNetOffsetGuidance('NONE_MAPPED').offsetRatio, null);
  });

  it('computes deterministic tree-replacement counts from proposed cleared canopy area', () => {
    const cba = calculateTreeReplacementCount(50, 'CBA 1a');
    assert.equal(cba.canopyUnitsCleared, 2);
    assert.equal(cba.ratio, 5);
    assert.equal(cba.replacementTrees, 10);

    const esa = calculateTreeReplacementCount(60, 'ESA 1');
    assert.equal(esa.canopyUnitsCleared, 3);
    assert.equal(esa.ratio, 3);
    assert.equal(esa.replacementTrees, 9);

    const ona = calculateTreeReplacementCount(20, 'ONA');
    assert.equal(ona.canopyUnitsCleared, 1);
    assert.equal(ona.ratio, 2);
    assert.equal(ona.replacementTrees, 2);

    const zero = calculateTreeReplacementCount(0, 'CBA 1a');
    assert.equal(zero.replacementTrees, 0);
  });

  it('computes live canopy intersection area, percentage, BioNet class, and offset ratio', async () => {
    const fetchImpl = makeMockFetch({
      bioNetBody: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 901,
            geometry: ENVELOPING_BIONET_POLY,
            properties: {
              OBJECTID: 901,
              CBA_CAT: 'CBA 1a',
              NAME: 'Kenilworth Racecourse Conservation Area',
              VEG_TYPE: 'Cape Flats Sand Fynbos',
            },
          },
        ],
      },
      canopyBody: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 5001,
            geometry: HALF_CANOPY_POLY,
            properties: {
              OBJECTID: 5001,
              Shape__Area: 615,
              Shape__Length: 105,
            },
          },
        ],
      },
    });

    const result = await evaluateForestryBiodiversityLive(
      {
        center: [18.4602, -33.97985],
        parcelGeometry: SAMPLE_PARCEL_POLY,
        proposedClearedCanopySqm: 75,
      },
      { fetchImpl }
    );

    assert.equal(result.verdict, 'BIONET_PROTECTED');
    assert.equal(result.partialFailure, false);
    assert.equal(result.bioNetCategory, 'CBA 1a');
    assert.equal(result.bioNetSiteName, 'Kenilworth Racecourse Conservation Area');
    assert.equal(result.offsetGuidance?.offsetRatio, '30:1');
    assert.ok(result.canopy !== null);
    assert.equal(result.canopy.canopyPolygonCount, 1);
    assert.ok(result.canopy.canopyCoveragePct > 40 && result.canopy.canopyCoveragePct < 60);
    assert.equal(result.canopy.indicativeReplacementTrees, 15); // ceil(75/25)*5 = 15
    assert.match(result.statutoryNotice, /not constitute NEMA/i);
  });

  it('fails closed with UNKNOWN_COVERAGE on HTTP 500, timeout, and truncated payloads', async () => {
    const http500 = await evaluateForestryBiodiversityLive(
      { center: [18.4602, -33.97985], parcelGeometry: SAMPLE_PARCEL_POLY },
      {
        fetchImpl: makeMockFetch({ bioNetStatus: 500, canopyStatus: 500 }),
      }
    );
    assert.equal(http500.verdict, 'UNKNOWN_COVERAGE');
    assert.equal(http500.partialFailure, false);
    assert.equal(http500.canopy, null);
    assert.equal(http500.bioNetCategory, null);

    const timeout = await evaluateForestryBiodiversityLive(
      { center: [18.4602, -33.97985], parcelGeometry: SAMPLE_PARCEL_POLY },
      {
        fetchImpl: makeMockFetch({
          bioNetError: new DOMException('Timed out', 'TimeoutError'),
          canopyError: new DOMException('Timed out', 'TimeoutError'),
        }),
      }
    );
    assert.equal(timeout.verdict, 'UNKNOWN_COVERAGE');
    assert.equal(timeout.canopy, null);

    const truncated = await evaluateForestryBiodiversityLive(
      { center: [18.4602, -33.97985], parcelGeometry: SAMPLE_PARCEL_POLY },
      {
        fetchImpl: makeMockFetch({
          bioNetBody: {
            type: 'FeatureCollection',
            exceededTransferLimit: true,
            features: [],
          },
          canopyBody: {
            type: 'FeatureCollection',
            features: [],
          },
        }),
      }
    );
    assert.equal(truncated.verdict, 'UNKNOWN_COVERAGE');
    assert.equal(truncated.partialFailure, true);
    assert.equal(truncated.sourceStatus.bioNet, 'unavailable');
    assert.equal(truncated.sourceStatus.treeCanopies, 'live');
    assert.equal(truncated.bioNetCategory, null);
    assert.ok(truncated.canopy !== null);
  });

  it('coalesces concurrent live BioNet fetches and serves TTL cache hits', async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return makeJsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 77,
            geometry: ENVELOPING_BIONET_POLY,
            properties: { OBJECTID: 77, CBA_CAT: 'ESA 1', NAME: 'Greenbelt Corridor' },
          },
        ],
      });
    }) as typeof fetch;

    try {
      const bbox: [number, number, number, number] = [18.459, -33.981, 18.462, -33.979];
      const [a, b] = await Promise.all([
        fetchLiveBioNetFeaturesByBbox(bbox),
        fetchLiveBioNetFeaturesByBbox(bbox),
      ]);
      assert.equal(calls, 1, 'concurrent identical bbox queries must coalesce');
      assert.equal(a.features.length, 1);
      assert.equal(b.features.length, 1);

      const c = await fetchLiveBioNetFeaturesByBbox(bbox);
      assert.equal(calls, 1, 'subsequent call within TTL must hit cache');
      assert.equal(c.features[0].properties.category, 'ESA 1');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('DatasetAdapterService live BioNet integration', () => {
  it('queries live WCG BioNet features without returning the hardcoded Rondevlei stub', async () => {
    const fetchImpl = makeMockFetch({
      bioNetBody: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 321,
            geometry: ENVELOPING_BIONET_POLY,
            properties: {
              OBJECTID: 321,
              CBA_CAT: 'CBA 2',
              NAME: 'Live WCG Claremont Remnant',
              VEG_TYPE: 'Peninsula Granite Fynbos',
            },
          },
        ],
      },
    });

    const rows = await DatasetAdapterService.queryFeatures(
      'coct_biodiversity_network',
      { minLng: 18.459, minLat: -33.981, maxLng: 18.462, maxLat: -33.979 },
      10,
      { fetchImpl }
    );
    assert.equal(rows.length, 1);
    assert.notEqual(rows[0].id, 'bio-rondevlei-cba');
    assert.equal(rows[0].properties.category, 'CBA 2');
    assert.equal(rows[0].provenance.source, WCG_BIONET_QUERY_URL);
  });

  it('throws BioNetDatasetUnavailableError when WCG BioNet upstream fails', async () => {
    await assert.rejects(
      () =>
        DatasetAdapterService.queryFeatures(
          'coct_biodiversity_network',
          { minLng: 18.459, minLat: -33.981, maxLng: 18.462, maxLat: -33.979 },
          10,
          { fetchImpl: makeMockFetch({ bioNetStatus: 503 }) }
        ),
      BioNetDatasetUnavailableError
    );
  });
});

describe('ClimateResilienceService dynamic urban heat island scoring', () => {
  it('varies urban_heat_island vulnerabilityScore based on measured canopy and NDVI', async () => {
    const highCanopy = computeUrbanHeatIslandHazard(
      {
        verdict: 'CANOPY_MEASURED_OUTSIDE_BIONET',
        status: 'outside_mapped_bionet',
        partialFailure: false,
        coordinates: [18.4602, -33.97985],
        bioNetCategory: 'NONE_MAPPED',
        bioNetSiteName: null,
        vegetationType: null,
        bioNetMatches: [],
        offsetGuidance: getBioNetOffsetGuidance('NONE_MAPPED'),
        canopy: {
          canopyAreaSqm: 540,
          parcelAreaSqm: 1200,
          canopyCoveragePct: 45,
          canopyPolygonCount: 4,
          proposedClearedCanopySqm: null,
          indicativeReplacementTrees: null,
          replacementRatioUsed: 2,
        },
        sourceStatus: { bioNet: 'live', treeCanopies: 'live' },
        sourceErrors: { bioNet: null, treeCanopies: null },
        endpoints: { bioNetUrl: WCG_BIONET_QUERY_URL, treeCanopiesUrl: COCT_TREE_CANOPIES_QUERY_URL },
        retrievedAt: new Date().toISOString(),
        statutoryNotice: 'Pre-screening aid only.',
        provenanceNote: 'Live',
      },
      0.55
    );

    const lowCanopy = computeUrbanHeatIslandHazard(
      {
        verdict: 'BIONET_PROTECTED',
        status: 'protected',
        partialFailure: false,
        coordinates: [18.4602, -33.97985],
        bioNetCategory: 'CBA 1a',
        bioNetSiteName: 'Fynbos Remnant',
        vegetationType: 'Cape Flats Sand Fynbos',
        bioNetMatches: [],
        offsetGuidance: getBioNetOffsetGuidance('CBA 1a'),
        canopy: {
          canopyAreaSqm: 24,
          parcelAreaSqm: 1200,
          canopyCoveragePct: 2,
          canopyPolygonCount: 1,
          proposedClearedCanopySqm: null,
          indicativeReplacementTrees: null,
          replacementRatioUsed: 5,
        },
        sourceStatus: { bioNet: 'live', treeCanopies: 'live' },
        sourceErrors: { bioNet: null, treeCanopies: null },
        endpoints: { bioNetUrl: WCG_BIONET_QUERY_URL, treeCanopiesUrl: COCT_TREE_CANOPIES_QUERY_URL },
        retrievedAt: new Date().toISOString(),
        statutoryNotice: 'Pre-screening aid only.',
        provenanceNote: 'Live',
      },
      0.08
    );

    assert.ok(
      lowCanopy.vulnerabilityScore > highCanopy.vulnerabilityScore + 40,
      `Expected low canopy (${lowCanopy.vulnerabilityScore}) to score much higher risk than high canopy (${highCanopy.vulnerabilityScore})`
    );
    assert.equal(highCanopy.exposureRating, 'Low');
    assert.equal(lowCanopy.exposureRating, 'Critical');

    const profile = await ClimateResilienceService.assessParcelResilience(SAMPLE_ERF, {
      adapterDeps: {
        fetchImpl: makeMockFetch({
          bioNetBody: { type: 'FeatureCollection', features: [] },
          canopyBody: {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 1,
                geometry: HALF_CANOPY_POLY,
                properties: { OBJECTID: 1, Shape__Area: 600, Shape__Length: 100 },
              },
            ],
          },
        }),
      },
      ndviMean: 0.5,
    });

    const heat = profile.hazards.find((h) => h.hazard === 'urban_heat_island');
    assert.ok(heat);
    assert.notEqual(heat.vulnerabilityScore, 45);
    assert.equal(profile.sourceDatasetVersions.tree_canopies, 'cct-tree-canopies-layer1');
    assert.equal(profile.sourceDatasetVersions.biodiversity_network, 'wcg-biodiversity-network-layer8');
  });
});

describe('PlanningScreeningService BIONET-CANOPY-05 & agent tool', () => {
  it('emits deterministic BioNet and canopy screening entries in evaluateProposalWithLiveEcology', async () => {
    const cbaAssessment = await PlanningScreeningService.evaluateProposalWithLiveEcology(
      SAMPLE_ERF,
      {
        proposedLandUse: 'Residential Dwelling',
        estimatedFloorAreaM2: 280,
        estimatedUnits: 1,
        proposedHeightM: 8,
        parkingBaysProvided: 2,
        hasTreesToFell: true,
        proposedClearedCanopySqm: 50,
      },
      'tenant-test',
      {
        fetchImpl: makeMockFetch({
          bioNetBody: {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 10,
                geometry: ENVELOPING_BIONET_POLY,
                properties: { OBJECTID: 10, CBA_CAT: 'CBA 1a', NAME: 'Core Fynbos Patch' },
              },
            ],
          },
          canopyBody: {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 20,
                geometry: HALF_CANOPY_POLY,
                properties: { OBJECTID: 20, Shape__Area: 600, Shape__Length: 100 },
              },
            ],
          },
        }),
      }
    );

    const bioRule = cbaAssessment.ruleEvaluations.find((r) => r.ruleId === 'BIONET-CANOPY-05');
    assert.ok(bioRule);
    assert.equal(bioRule.status, 'constraint_identified');
    assert.match(bioRule.message, /CBA 1a/);
    assert.match(bioRule.message, /10 indigenous trees/);
    assert.equal(cbaAssessment.overallStatus, 'constraint_identified');

    const failedAssessment = await PlanningScreeningService.evaluateProposalWithLiveEcology(
      SAMPLE_ERF,
      {
        proposedLandUse: 'Residential Dwelling',
        estimatedFloorAreaM2: 280,
        estimatedUnits: 1,
        proposedHeightM: 8,
        parkingBaysProvided: 2,
      },
      'tenant-test',
      {
        fetchImpl: makeMockFetch({ bioNetStatus: 500, canopyStatus: 500 }),
      }
    );
    const failedRule = failedAssessment.ruleEvaluations.find((r) => r.ruleId === 'BIONET-CANOPY-05');
    assert.equal(failedRule?.status, 'insufficient_data');
  });

  it('registers biodiversity_canopy_lookup in agent-core registry and returns Tier-1 evidence', async () => {
    assert.ok(REGISTERED_TOOL_NAMES.has('biodiversity_canopy_lookup'));
    assert.ok(TOOL_INPUT_SCHEMAS.biodiversity_canopy_lookup);

    const mockFetch = makeMockFetch({
      bioNetBody: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 55,
            geometry: ENVELOPING_BIONET_POLY,
            properties: { OBJECTID: 55, CBA_CAT: 'ESA 1', NAME: 'Southern Suburbs Corridor' },
          },
        ],
      },
      canopyBody: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 88,
            geometry: HALF_CANOPY_POLY,
            properties: { OBJECTID: 88, Shape__Area: 600, Shape__Length: 100 },
          },
        ],
      },
    });

    const registry = createDefaultRegistry({
      fetch: mockFetch,
      now: () => new Date('2027-01-01T12:00:00Z'),
      newId: () => 'test-id',
      resolveHost: async () => [{ address: '196.25.1.1', family: 4 }],
    });

    const tool = findTool(registry, 'biodiversity_canopy_lookup');
    assert.deepEqual(tool.egress, ['gis.westerncape.gov.za', 'services6.arcgis.com']);

    await assert.rejects(
      async () =>
        await tool.handler(
          { center: [0, 0] },
          { userId: 'u1', tenantId: 't1', sessionId: 's1', traceId: 'tr1', budgetRemainingCent: 100 }
        ),
      /Null-Island/i
    );

    const output = await tool.handler(
      { center: [18.4602, -33.97985], parcelGeometry: SAMPLE_PARCEL_POLY },
      { userId: 'u1', tenantId: 't1', sessionId: 's1', traceId: 'tr2', budgetRemainingCent: 100 }
    );
    assert.equal(output.evidence.length, 2);
    assert.equal(output.evidence[0].tier, 1);
    assert.equal(output.evidence[0].sourceUrl, WCG_BIONET_QUERY_URL);
    assert.equal(output.evidence[1].tier, 1);
    assert.equal(output.evidence[1].sourceUrl, COCT_TREE_CANOPIES_QUERY_URL);
  });
});
