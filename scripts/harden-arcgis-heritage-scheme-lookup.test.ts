/**
 * ============================================================
 * FILE: scripts/harden-arcgis-heritage-scheme-lookup.test.ts
 * PURPOSE:
 *   Contract and regression tests verifying hardening of:
 *     1. Live HPOZ adapter production host, env override, pagination, and
 *        spatial intersection recovery (hpozLiveAdapter.ts)
 *     2. Fail-closed heritage screening for UNKNOWN_COVERAGE, REVIEW_REQUIRED,
 *        and unavailable live coverage (PlanningScreeningService.ts)
 *     3. Durable tenant-scoped sectional title persistence across restarts
 *        (SectionalTitleStore.ts + sectionalTitleFilePersistence.ts)
 *     4. Cadastre point-in-polygon scheme resolution with strict tenant
 *        isolation and coordinate guards (GET /api/schemes/by-coordinate)
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:os, node:path
 *   - ../src/services/planning/hpozLiveAdapter.ts
 *   - ../src/services/planning/PlanningScreeningService.ts
 *   - ../src/services/property/SectionalTitleStore.ts
 *   - ../src/server/persistence/sectionalTitleFilePersistence.ts
 *   - ../src/server/routes/sectionalSchemeCoordinateResolver.ts
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  DEFAULT_PRODUCTION_HPOZ_URL,
  ODP_SPLIT_3_HPOZ_URL,
  clearLiveHpozCache,
  evaluateHeritageLive,
  fetchLiveHpozFeatures,
  getHpozEndpointUrl,
} from '../src/services/planning/hpozLiveAdapter.ts';
import { PlanningScreeningService } from '../src/services/planning/PlanningScreeningService.ts';
import {
  SEA_POINT_DEMO_ERF,
  SectionalTitleStore,
} from '../src/services/property/SectionalTitleStore.ts';
import { createFileSectionalTitlePersistence } from '../src/server/persistence/sectionalTitleFilePersistence.ts';
import { handleSchemeByCoordinateRequest } from '../src/server/routes/sectionalSchemeCoordinateResolver.ts';

function makeHpozFeature(id: number, name: string, ring: [number, number][]) {
  return {
    type: 'Feature',
    properties: {
      OBJECTID: id,
      CNSR_AREA: name,
      GZT_NMBR: String(4000 + id),
      GZT_DATE: 946684800000,
      STTS: 'Declared',
      GRD: 'Grade 2',
      ML: 'Local',
    },
    geometry: {
      type: 'Polygon',
      coordinates: [ring],
    },
  };
}

describe('Live HPOZ Adapter Hardening (Production Host, Pagination, Spatial Query)', () => {
  beforeEach(() => {
    clearLiveHpozCache();
    delete process.env.COCT_HPOZ_ENDPOINT_URL;
  });

  it('defaults to production citymaps.capetown.gov.za host and respects COCT_HPOZ_ENDPOINT_URL', () => {
    assert.ok(
      DEFAULT_PRODUCTION_HPOZ_URL.startsWith('https://citymaps.capetown.gov.za/'),
      'Default HPOZ URL must use production citymaps.capetown.gov.za host'
    );
    assert.ok(
      !ODP_SPLIT_3_HPOZ_URL.includes('esapqa.capetown.gov.za'),
      'ODP_SPLIT_3_HPOZ_URL must not default to QA host esapqa.capetown.gov.za'
    );
    assert.equal(getHpozEndpointUrl(), DEFAULT_PRODUCTION_HPOZ_URL);

    process.env.COCT_HPOZ_ENDPOINT_URL = 'https://gis.example.gov.za/hpoz/FeatureServer/3/query';
    assert.equal(getHpozEndpointUrl(), 'https://gis.example.gov.za/hpoz/FeatureServer/3/query');

    // Non-HTTPS overrides are ignored safely
    process.env.COCT_HPOZ_ENDPOINT_URL = 'http://insecure.example.test/query';
    assert.equal(getHpozEndpointUrl(), DEFAULT_PRODUCTION_HPOZ_URL);
  });

  it('paginates bulk HPOZ loads with resultOffset when exceededTransferLimit is true', async () => {
    const requestedOffsets: string[] = [];
    const page1Feature = makeHpozFeature(1, 'Page 1 Precinct', [
      [18.405, -33.913],
      [18.412, -33.913],
      [18.412, -33.908],
      [18.405, -33.908],
      [18.405, -33.913],
    ]);
    const page2Feature = makeHpozFeature(2, 'Page 2 Precinct', [
      [18.445, -34.130],
      [18.450, -34.130],
      [18.450, -34.126],
      [18.445, -34.126],
      [18.445, -34.130],
    ]);

    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const offset = url.searchParams.get('resultOffset') ?? '0';
      requestedOffsets.push(offset);

      if (offset === '0') {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            exceededTransferLimit: true,
            features: [page1Feature],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          exceededTransferLimit: false,
          features: [page2Feature],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const { features } = await fetchLiveHpozFeatures({
      fetchImpl: mockFetch,
      pageSize: 1,
      bypassCache: true,
    });

    assert.deepEqual(requestedOffsets, ['0', '1']);
    assert.equal(features.length, 2);
    assert.equal(features[1].properties.zoneName, 'Page 2 Precinct');
  });

  it('recovers via spatial intersection query when bulk response exceeds 3 MB budget', async () => {
    const seenUrls: URL[] = [];
    const targetFeature = makeHpozFeature(7, 'Sea Point Spatial Precinct', [
      [18.380, -33.922],
      [18.392, -33.922],
      [18.392, -33.914],
      [18.380, -33.914],
      [18.380, -33.922],
    ]);

    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      seenUrls.push(url);
      // Bulk query (no geometry param) returns oversized >3MB payload
      if (!url.searchParams.get('geometry')) {
        return new Response('x'.repeat(3_000_100), { status: 200 });
      }
      // Spatial intersection query returns compact matching polygon
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [targetFeature],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const result = await evaluateHeritageLive([18.386, -33.918], undefined, {
      fetchImpl: mockFetch,
      bypassCache: true,
    });

    assert.equal(result.dataSource, 'cct-odp-split3-live');
    assert.equal(result.verdict, 'INSIDE_MAPPED_HPOZ');
    assert.equal(result.zoneName, 'Sea Point Spatial Precinct');
    assert.equal(seenUrls.length, 2);
    assert.equal(seenUrls[1].searchParams.get('spatialRel'), 'esriSpatialRelIntersects');
    assert.equal(seenUrls[1].searchParams.get('geometryType'), 'esriGeometryEnvelope');
  });

  it('returns UNKNOWN_COVERAGE on Null Island [0, 0] without calling upstream', async () => {
    let calls = 0;
    const mockFetch = (async () => {
      calls++;
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    const result = await evaluateHeritageLive([0, 0], undefined, { fetchImpl: mockFetch });
    assert.equal(result.verdict, 'UNKNOWN_COVERAGE');
    assert.equal(calls, 0);
  });
});

describe('PlanningScreeningService Heritage Fail-Closed Hardening', () => {
  const baseProposal = {
    proposedLandUse: 'Residential Multi-Unit',
    estimatedFloorAreaM2: 250,
    estimatedUnits: 2,
    proposedHeightM: 8.0,
    parkingBaysProvided: 2,
  };

  beforeEach(() => {
    clearLiveHpozCache();
  });

  it('emits review_required on NHRA-HERITAGE-04 when coordinates are missing (UNKNOWN_COVERAGE)', () => {
    const assessment = PlanningScreeningService.evaluateProposal(
      {
        id: 'erf-no-coords',
        erfNumber: '4200',
        zoning: 'SR1',
        areaSqm: 600,
      } as any,
      baseProposal,
      'tenant-alpha'
    );

    const heritageRule = assessment.ruleEvaluations.find((r) => r.ruleId === 'NHRA-HERITAGE-04');
    assert.ok(heritageRule);
    assert.equal(heritageRule.status, 'review_required');
    assert.equal(assessment.overallStatus, 'review_required');
    assert.match(heritageRule.message, /Section 34|NHRA/i);
  });

  it('emits review_required on NHRA-HERITAGE-04 for Null Island [0, 0] coordinates', () => {
    const assessment = PlanningScreeningService.evaluateProposal(
      {
        id: 'erf-null-island',
        erfNumber: '4201',
        center: { lng: 0, lat: 0 },
        zoning: 'SR1',
        areaSqm: 600,
      } as any,
      baseProposal,
      'tenant-alpha'
    );

    const heritageRule = assessment.ruleEvaluations.find((r) => r.ruleId === 'NHRA-HERITAGE-04');
    assert.ok(heritageRule);
    assert.equal(heritageRule.status, 'review_required');
    assert.match(heritageRule.message, /Section 34|NHRA/i);
  });

  it('emits review_required on NHRA-HERITAGE-04 when live HPOZ coverage is unavailable', async () => {
    const failingFetch = (async () =>
      new Response('Service Unavailable', { status: 503 })) as unknown as typeof fetch;

    // Durbanville parcel (outside the 5 static bounding boxes)
    const assessment = await PlanningScreeningService.evaluateProposalLive(
      {
        id: 'wcgp-durbanville',
        erfNumber: '5001',
        center: { lng: 18.648, lat: -33.834 },
        zoning: 'SR1',
        areaSqm: 800,
      } as any,
      baseProposal,
      'tenant-alpha',
      { fetchImpl: failingFetch, bypassCache: true }
    );

    const heritageRule = assessment.ruleEvaluations.find((r) => r.ruleId === 'NHRA-HERITAGE-04');
    assert.ok(heritageRule);
    assert.equal(heritageRule.status, 'review_required');
    assert.notEqual(heritageRule.status, 'clear');
    assert.match(heritageRule.message, /Section 34|NHRA/i);
  });

  it('emits clear with Section 34 notice when live HPOZ succeeds and confirms outside mapped extent', async () => {
    const emptySpatialFetch = (async () =>
      new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
      })) as unknown as typeof fetch;

    const assessment = await PlanningScreeningService.evaluateProposalLive(
      {
        id: 'wcgp-durbanville',
        erfNumber: '5001',
        center: { lng: 18.648, lat: -33.834 },
        zoning: 'SR1',
        areaSqm: 800,
      } as any,
      baseProposal,
      'tenant-alpha',
      { fetchImpl: emptySpatialFetch, bypassCache: true }
    );

    const heritageRule = assessment.ruleEvaluations.find((r) => r.ruleId === 'NHRA-HERITAGE-04');
    assert.ok(heritageRule);
    assert.equal(heritageRule.status, 'clear');
    assert.equal(assessment.datasetVersions.heritage, 'DATA-022');
    assert.match(heritageRule.message, /Outside mapped overlay does not imply heritage-clear/);
    assert.match(heritageRule.message, /Section 34 NHRA/);
  });
});

describe('SectionalTitleStore Durable Persistence & Coordinate Resolution', () => {
  it('persists tenant-scoped sectional schemes and sections across simulated server restarts', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'capewise-st-persist-'));
    const storePath = join(tempDir, 'sectional-title-store.json');

    try {
      const store1 = new SectionalTitleStore({
        persistence: createFileSectionalTitlePersistence(storePath),
      });

      store1.upsertScheme(
        {
          id: 'scheme-persist-1',
          schemeNumber: 'SS 555/2024',
          name: 'ATLANTIC TERRACE',
          parentErfId: 'WCPTC016000000000930000111',
          totalSections: 2,
          totalFloorAreaSqm: 200,
          registrationDate: '2024-03-15',
          status: 'REGISTERED',
          tenantId: 'tenant-persist-a',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        'idem-persist-1'
      );
      store1.setSectionsForScheme('scheme-persist-1', [
        {
          id: 'sec-1',
          schemeId: 'scheme-persist-1',
          sectionNumber: 1,
          doorNumber: 'Unit 1',
          floorAreaM2: 100,
          participationQuota: 0.5,
          useType: 'residential',
          exclusiveUseAreas: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'sec-2',
          schemeId: 'scheme-persist-1',
          sectionNumber: 2,
          doorNumber: 'Unit 2',
          floorAreaM2: 100,
          participationQuota: 0.5,
          useType: 'residential',
          exclusiveUseAreas: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ]);

      // Simulate server restart with a brand-new store instance backed by the same file
      const store2 = new SectionalTitleStore({
        persistence: createFileSectionalTitlePersistence(storePath),
      });

      const hydrated = store2.getSchemeByParentErf('WCPTC016000000000930000111', 'tenant-persist-a');
      assert.ok(hydrated, 'Persisted tenant scheme must be hydrated after restart');
      assert.equal(hydrated.id, 'scheme-persist-1');
      assert.equal(hydrated.name, 'ATLANTIC TERRACE');
      assert.equal(store2.getSectionsBySchemeId('scheme-persist-1').length, 2);
      assert.equal(store2.getSchemeIdByIdempotencyKey('idem-persist-1'), 'scheme-persist-1');

      // Strict tenant isolation after restart
      assert.equal(
        store2.getSchemeByParentErf('WCPTC016000000000930000111', 'tenant-persist-b'),
        null
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('GET /api/schemes/by-coordinate resolves registered parent erf for matching tenant and isolates others', async () => {
    const store = new SectionalTitleStore();
    store.seedDemoForTenant('tenant-alpha');

    const makeRes = () => {
      const state: { status: number; body: any } = { status: 0, body: null };
      const res = {
        status(code: number) {
          state.status = code;
          return res;
        },
        json(payload: unknown) {
          state.body = payload;
          return res;
        },
      };
      return { res, state };
    };

    // Coordinate strictly inside Feature 1 (PRCL_KEY = SEA_POINT_DEMO_ERF) in wcg_provincial_cadastre_seed.json
    const insideLng = 18.3688;
    const insideLat = -34.1037;

    // 1. Matching tenant gets HTTP 200 with its scheme
    const hit = makeRes();
    await handleSchemeByCoordinateRequest(
      {
        query: { lng: String(insideLng), lat: String(insideLat) },
        auth: { identity: { tenantId: 'tenant-alpha', role: 'standard_user' } },
      },
      hit.res,
      { store, allowLiveCadastreFallback: false }
    );
    assert.equal(hit.state.status, 200);
    assert.equal(hit.state.body?.scheme?.tenantId, 'tenant-alpha');
    assert.equal(hit.state.body?.scheme?.parentErfId, SEA_POINT_DEMO_ERF);
    assert.equal(hit.state.body?.parentErfId, SEA_POINT_DEMO_ERF);

    // 2. Different tenant on the same coordinate gets HTTP 404 SCHEME_NOT_FOUND (no leak, no system seed)
    const otherTenant = makeRes();
    await handleSchemeByCoordinateRequest(
      {
        query: { lng: String(insideLng), lat: String(insideLat) },
        auth: { identity: { tenantId: 'tenant-beta', role: 'standard_user' } },
      },
      otherTenant.res,
      { store, allowLiveCadastreFallback: false }
    );
    assert.equal(otherTenant.state.status, 404);
    assert.equal(otherTenant.state.body?.code, 'SCHEME_NOT_FOUND');

    // 3. Coordinate with no scheme returns HTTP 404 SCHEME_NOT_FOUND (never SCHEME_RESOLVER_NOT_IMPLEMENTED)
    const emptyCoord = makeRes();
    await handleSchemeByCoordinateRequest(
      {
        query: { lng: '18.6500', lat: '-33.8300' },
        auth: { identity: { tenantId: 'tenant-alpha', role: 'standard_user' } },
      },
      emptyCoord.res,
      { store, allowLiveCadastreFallback: false }
    );
    assert.equal(emptyCoord.state.status, 404);
    assert.equal(emptyCoord.state.body?.code, 'SCHEME_NOT_FOUND');

    // 4. Null Island [0, 0] is rejected with HTTP 400
    const nullIsland = makeRes();
    await handleSchemeByCoordinateRequest(
      {
        query: { lng: '0', lat: '0' },
        auth: { identity: { tenantId: 'tenant-alpha', role: 'standard_user' } },
      },
      nullIsland.res,
      { store, allowLiveCadastreFallback: false }
    );
    assert.equal(nullIsland.state.status, 400);
    assert.equal(nullIsland.state.body?.code, 'NULL_ISLAND_REJECTED');

    // 5. Reserved 'system' tenant is rejected with HTTP 403
    const systemCaller = makeRes();
    await handleSchemeByCoordinateRequest(
      {
        query: { lng: String(insideLng), lat: String(insideLat) },
        auth: { identity: { tenantId: 'system', role: 'standard_user' } },
      },
      systemCaller.res,
      { store, allowLiveCadastreFallback: false }
    );
    assert.equal(systemCaller.state.status, 403);
    assert.equal(systemCaller.state.body?.code, 'TENANT_REQUIRED');
  });
});
