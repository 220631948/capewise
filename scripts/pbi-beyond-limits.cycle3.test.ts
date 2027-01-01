/**
 * ============================================================
 * FILE: scripts/pbi-beyond-limits.cycle3.test.ts
 * PURPOSE:
 *   End-to-end TDD & contract verification for Beyond Limits Cycle 3:
 *     1. DATA-031 (BDM/LUM pipeline) & DATA-032 (electrical grid capacity)
 *        licence-registry and mapLayerRegistry parity
 *     2. Live-contract Development Pipeline & Grid Capacity services + routes
 *     3. Pure-TS WGS84 -> UTM projection + Sentinel-2 COG spectral sampler
 *        (NDVI, NDWI, NBR, SCL cloud masking, SSRF gate, fail-closed)
 *     4. GeoAI agent-core 21-tool parity, intent disambiguation, and
 *        MAX_STEPS=8 composite parcel_due_diligence DAG
 *     5. Client-bundle isolation guard (zero geotiff / sentinelCogSampler in dist/assets)
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:path
 *   - @/registry/mapLayerRegistry
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Phase 1 RED scaffold (expanded across Phases 2-5).
 *   - 2026-12-31: Added regression tests for degraded cache bypass, bounded
 *                 pagination/truncation disclosure, and exact-parcel merge handling.
 *   - 2026-12-31: Aliased Express Response type import to ExpressResponse to avoid
 *                 shadowing global Fetch Response in CodeQL static analysis.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MAP_LAYER_REGISTRY } from '@/registry/mapLayerRegistry';

describe('Beyond Limits Cycle 3 — Phase 1: DATA-031 / DATA-032 Registry & Layer Parity', () => {
  it('registers DATA-031 and DATA-032 as city-owned while keeping DATA-030 in REVIEW', () => {
    const raw = readFileSync(resolve(process.cwd(), 'docs/planning/08-licence-registry.json'), 'utf8');
    const registry = JSON.parse(raw) as { datasets: Record<string, Record<string, unknown>> };

    const data031 = registry.datasets['DATA-031'];
    assert.ok(data031, 'DATA-031 must exist in 08-licence-registry.json');
    assert.equal(data031.status, 'city-owned');
    assert.equal(data031.licence, 'city-owned');
    assert.equal(data031.reviewRequired, false);
    assert.equal(data031.commercialUse, 'permitted-with-attribution');

    const data032 = registry.datasets['DATA-032'];
    assert.ok(data032, 'DATA-032 must exist in 08-licence-registry.json');
    assert.equal(data032.status, 'city-owned');
    assert.equal(data032.licence, 'city-owned');
    assert.equal(data032.reviewRequired, false);
    assert.equal(data032.commercialUse, 'permitted-with-attribution');

    const data030 = registry.datasets['DATA-030'];
    assert.ok(data030, 'DATA-030 must remain in 08-licence-registry.json');
    assert.equal(data030.status, 'REVIEW', 'DATA-030 status must stay REVIEW (notes-only update)');
    assert.equal(data030.reviewRequired, true, 'DATA-030 reviewRequired must stay true');
  });

  it('registers 4 default-off approved CoCT pipeline & grid layers using valid categories', () => {
    const expected = [
      { id: 'bdm_submitted_cases', category: 'zoning', dataset: 'DATA-031', geom: 'Point' },
      { id: 'lum_submitted_cases', category: 'zoning', dataset: 'DATA-031', geom: 'Point' },
      { id: 'electricity_transmission_capacity', category: 'infrastructure', dataset: 'DATA-032', geom: 'Polygon' },
      { id: 'electricity_distribution_capacity', category: 'infrastructure', dataset: 'DATA-032', geom: 'Polygon' },
    ] as const;

    for (const spec of expected) {
      const layer = MAP_LAYER_REGISTRY.find((l) => l.id === spec.id);
      assert.ok(layer, `MAP_LAYER_REGISTRY missing "${spec.id}"`);
      assert.equal(layer.category, spec.category);
      assert.equal(layer.geometryType, spec.geom);
      assert.equal(layer.defaultVisible, false);
      assert.equal(layer.visible, false);
      assert.equal(layer.rights, 'approved');
      assert.equal(layer.licenceDatasetId, spec.dataset);
      assert.match(layer.url ?? '', /^https:\/\/citymaps\.capetown\.gov\.za\/agsext\/rest\/services\/Theme_Based\/ODP_SPLIT_1[12]\/FeatureServer\//);
    }
  });

  it('passes licence-gate.mjs with exit 0 across DATA-013..032', () => {
    const res = spawnSync('node', ['scripts/quality/licence-gate.mjs'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `licence-gate.mjs failed:\n${res.stdout}\n${res.stderr}`);
  });
});

// ============================================================
// Phase 2 — Vertical 1: Development Pipeline & Grid Capacity
// ============================================================

import {
  DevelopmentPipelineInputError,
  clearDevelopmentPipelineCache,
  queryDevelopmentPipeline,
} from '@/services/planning/developmentPipelineService';
import {
  GridCapacityInputError,
  clearGridCapacityCache,
  parseVoltageField,
  queryGridCapacity,
} from '@/services/infrastructure/gridCapacityService';
import { handleDevelopmentPipelineRequest } from '@/server/routes/developmentPipelineRoutes';
import { handleGridCapacityRequest } from '@/server/routes/gridCapacityRoutes';
import type { Request, Response as ExpressResponse } from 'express';

function makeMockRes() {
  const out = { statusCode: 0, body: undefined as unknown, headers: {} as Record<string, string> };
  const res = {
    status(code: number) {
      out.statusCode = code;
      return this;
    },
    json(data: unknown) {
      out.body = data;
      return this;
    },
    setHeader(name: string, val: string) {
      out.headers[name.toLowerCase()] = val;
      return this;
    },
  };
  return { out, res: res as unknown as ExpressResponse };
}

describe('Beyond Limits Cycle 3 — Phase 2: Development Pipeline (DATA-031)', () => {
  it('rejects [0,0] and out-of-range coordinates', async () => {
    clearDevelopmentPipelineCache();
    await assert.rejects(
      () => queryDevelopmentPipeline({ center: [0, 0] }),
      DevelopmentPipelineInputError,
    );
    await assert.rejects(
      () => queryDevelopmentPipeline({ center: [18.4, -95] }),
      DevelopmentPipelineInputError,
    );
  });

  it('separates exact SL_LAND_PRCL_SG_KEY parcel cases from nearby context and caches hits', async () => {
    clearDevelopmentPipelineCache();
    let calls = 0;
    const mockFetch = (async (input: RequestInfo | URL) => {
      calls++;
      const url = String(input);
      if (url.includes('FeatureServer/1')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.408, -33.910] },
                properties: {
                  OBJECTID: 1,
                  SL_PSRM_CASE_KEY: 70432035,
                  CASE_CAT: 'BDM',
                  CASE_TYPE: 'Building Plan > 500m2',
                  CASE_STS: 'In Circulation',
                  UPD_DATE: 1762905600000,
                  SL_LAND_PRCL_SG_KEY: 9243,
                },
              },
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4092, -33.9108] },
                properties: {
                  OBJECTID: 2,
                  SL_PSRM_CASE_KEY: 70499999,
                  CASE_CAT: 'BDM',
                  CASE_TYPE: 'Minor Works',
                  CASE_STS: 'Submitted',
                  UPD_DATE: '2026-10-15T00:00:00Z',
                  SL_LAND_PRCL_SG_KEY: 55555,
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4085, -33.9104] },
              properties: {
                OBJECTID: 3,
                SL_PSRM_CASE_KEY: 70445196,
                CASE_CAT: 'LUM',
                CASE_TYPE: 'Multiple Applications',
                CASE_STS: 'Assess Application',
                UPD_DATE: 1760000000000,
                SL_LAND_PRCL_SG_KEY: '229938',
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const first = await queryDevelopmentPipeline(
      { center: [18.408, -33.910], parcelKey: 9243, radiusMeters: 250, parcelSg26: 'SG26TEST' },
      { fetchImpl: mockFetch },
    );
    assert.equal(first.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
    assert.equal(first.parcelCases.length, 1);
    assert.equal(first.parcelCases[0].caseKey, '70432035');
    assert.equal(first.parcelCases[0].matchScope, 'PARCEL_EXACT');
    assert.equal(first.nearbyCases.length, 2);
    assert.ok(
      (first.nearbyCases[0].distanceMeters ?? 0) <= (first.nearbyCases[1].distanceMeters ?? 0),
      'nearbyCases must be sorted by distance',
    );
    assert.equal(first.summary.parcelBdmCount, 1);
    assert.equal(first.summary.nearbyLumCount, 1);
    assert.equal(first.summary.inCirculationCount, 1);

    const callsAfterFirst = calls;
    const second = await queryDevelopmentPipeline(
      { center: [18.408, -33.910], parcelKey: 9243, radiusMeters: 250, parcelSg26: 'SG26TEST' },
      { fetchImpl: mockFetch },
    );
    assert.equal(second.parcelCases.length, 1);
    assert.equal(calls, callsAfterFirst, 'TTL cache must prevent duplicate upstream requests');
  });

  it('detects HTTP-200 Esri error payloads and fails over from citymaps to esapqa', async () => {
    clearDevelopmentPipelineCache();
    const hostsSeen: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      hostsSeen.push(new URL(url).hostname);
      if (url.includes('citymaps.capetown.gov.za')) {
        return new Response(JSON.stringify({ error: { code: 500, message: 'Server busy' } }), { status: 200 });
      }
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const result = await queryDevelopmentPipeline(
      { center: [18.42, -33.92], radiusMeters: 250 },
      { fetchImpl: mockFetch },
    );
    assert.equal(result.evidenceTier, 'NO_ACTIVE_CASES_RECORDED');
    assert.ok(hostsSeen.includes('citymaps.capetown.gov.za'));
    assert.ok(hostsSeen.includes('esapqa.capetown.gov.za'));
  });

  it('reports UPSTREAM_UNAVAILABLE when both hosts fail and partialWarning when one layer fails', async () => {
    clearDevelopmentPipelineCache();
    const allFail = (async () => new Response('down', { status: 503 })) as unknown as typeof fetch;
    const down = await queryDevelopmentPipeline(
      { center: [18.43, -33.93] },
      { fetchImpl: allFail },
    );
    assert.equal(down.evidenceTier, 'UPSTREAM_UNAVAILABLE');

    clearDevelopmentPipelineCache();
    const partialFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('FeatureServer/1')) {
        return new Response('down', { status: 503 });
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.44, -33.94] },
              properties: { SL_PSRM_CASE_KEY: 111, CASE_CAT: 'LUM', CASE_STS: 'Submitted', SL_LAND_PRCL_SG_KEY: 999 },
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const partial = await queryDevelopmentPipeline(
      { center: [18.44, -33.94] },
      { fetchImpl: partialFetch },
    );
    assert.equal(partial.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
    assert.equal(partial.parcelCases.length, 1);
    assert.ok(partial.provenance.partialWarning, 'partialWarning must be recorded when one layer fails');
  });

  it('enforces 401/400/502/200 route matrix on handleDevelopmentPipelineRequest', async () => {
    clearDevelopmentPipelineCache();
    const unauth = makeMockRes();
    await handleDevelopmentPipelineRequest(
      { params: { sg26: 'X' }, query: { lng: '18.4', lat: '-33.9' } } as unknown as Request,
      unauth.res,
    );
    assert.equal(unauth.out.statusCode, 401);

    const bad = makeMockRes();
    await handleDevelopmentPipelineRequest(
      { params: { sg26: 'X' }, query: { lng: '0', lat: '0' }, auth: { uid: 'u1' } } as unknown as Request,
      bad.res,
    );
    assert.equal(bad.out.statusCode, 400);

    const fail = makeMockRes();
    await handleDevelopmentPipelineRequest(
      { params: { sg26: 'X' }, query: { lng: '18.45', lat: '-33.95' }, auth: { uid: 'u1' } } as unknown as Request,
      fail.res,
      { fetchImpl: (async () => new Response('down', { status: 503 })) as unknown as typeof fetch },
    );
    assert.equal(fail.out.statusCode, 502);

    clearDevelopmentPipelineCache();
    const ok = makeMockRes();
    await handleDevelopmentPipelineRequest(
      { params: { sg26: 'X' }, query: { lng: '18.45', lat: '-33.95', radiusMeters: '100' }, auth: { uid: 'u1' } } as unknown as Request,
      ok.res,
      { fetchImpl: (async () => new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 })) as unknown as typeof fetch },
    );
    assert.equal(ok.out.statusCode, 200);
    assert.equal((ok.out.body as { data: { evidenceTier: string } }).data.evidenceTier, 'NO_ACTIVE_CASES_RECORDED');
  });
});

describe('Beyond Limits Cycle 3 — Phase 2: Electrical Grid Capacity (DATA-032)', () => {
  it('parses numeric and ratio voltage labels cleanly', () => {
    assert.deepEqual(parseVoltageField(132), { voltageKv: 132, voltageLabel: '132 kV' });
    assert.deepEqual(parseVoltageField('132/11'), { voltageKv: 132, voltageLabel: '132/11' });
    assert.deepEqual(parseVoltageField('66/11kV'), { voltageKv: 66, voltageLabel: '66/11kV' });
    assert.deepEqual(parseVoltageField(null), { voltageKv: null, voltageLabel: null });
  });

  it('rejects [0,0] and returns Eskom caveat on NO_MAPPED_CAPACITY_ZONE', async () => {
    clearGridCapacityCache();
    await assert.rejects(() => queryGridCapacity({ coordinates: [0, 0] }), GridCapacityInputError);

    const mockEmpty = (async () => new Response(JSON.stringify({ features: [] }), { status: 200 })) as unknown as typeof fetch;
    const unmapped = await queryGridCapacity({ coordinates: [18.42, -33.92] }, { fetchImpl: mockEmpty });
    assert.equal(unmapped.evidenceTier, 'NO_MAPPED_CAPACITY_ZONE');
    assert.match(unmapped.supplyAreaNote, /Eskom/);
  });

  it('parses Tx/Dx capacity attributes, detects HTTP-200 Esri errors, and caches hits', async () => {
    clearGridCapacityCache();
    let calls = 0;
    const mockFetch = (async (input: RequestInfo | URL) => {
      calls++;
      const url = String(input);
      if (url.includes('citymaps.capetown.gov.za') && url.includes('FeatureServer/36')) {
        return new Response(JSON.stringify({ error: { code: 503, message: 'busy' } }), { status: 200 });
      }
      if (url.includes('FeatureServer/36')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  OBJECTID: 1,
                  Substation: 'Maitland',
                  Status: 'CO',
                  Voltage_kV: 132,
                  Instld_MVA: 0,
                  NumSpreBkr: 2,
                  Year: 2024,
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                OBJECTID: 14,
                MAINSUBSTATION: 'Maitland Main',
                VOLTAGE: '132/11',
                Instld_MVA: 80,
                Firm_MVA: 40,
                Firm: 40,
                Spare: 1,
                Trfr: 2,
                NumSpreBkr: 3,
                TX_DX: 'DX',
                I3ph_kA1: 18.5,
                I3ph_kA2: 21.2,
                Year: 2024,
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const first = await queryGridCapacity({ coordinates: [18.48, -33.92] }, { fetchImpl: mockFetch });
    assert.equal(first.evidenceTier, 'TIER_1_OFFICIAL_GRID_CAPACITY');
    assert.equal(first.transmissionZones[0].substation, 'Maitland');
    assert.equal(first.distributionZones[0].mainSubstation, 'Maitland Main');
    assert.equal(first.distributionZones[0].voltageKv, 132);
    assert.equal(first.distributionZones[0].voltageLabel, '132/11');
    assert.equal(first.distributionZones[0].installedMva, 80);
    assert.equal(first.distributionZones[0].firmMva, 40);

    const callsAfter = calls;
    await queryGridCapacity({ coordinates: [18.48, -33.92] }, { fetchImpl: mockFetch });
    assert.equal(calls, callsAfter, 'TTL cache must reuse grid capacity result');
  });

  it('enforces 401/400/502/200 route matrix on handleGridCapacityRequest', async () => {
    clearGridCapacityCache();
    const unauth = makeMockRes();
    await handleGridCapacityRequest(
      { query: { lng: '18.4', lat: '-33.9' } } as unknown as Request,
      unauth.res,
    );
    assert.equal(unauth.out.statusCode, 401);

    const bad = makeMockRes();
    await handleGridCapacityRequest(
      { query: { lng: '0', lat: '0' }, auth: { uid: 'u1' } } as unknown as Request,
      bad.res,
    );
    assert.equal(bad.out.statusCode, 400);

    const fail = makeMockRes();
    await handleGridCapacityRequest(
      { query: { lng: '18.51', lat: '-33.96' }, auth: { uid: 'u1' } } as unknown as Request,
      fail.res,
      { fetchImpl: (async () => new Response('down', { status: 503 })) as unknown as typeof fetch },
    );
    assert.equal(fail.out.statusCode, 502);

    clearGridCapacityCache();
    const ok = makeMockRes();
    await handleGridCapacityRequest(
      { query: { lng: '18.51', lat: '-33.96', sg26: 'SG26' }, auth: { uid: 'u1' } } as unknown as Request,
      ok.res,
      { fetchImpl: (async () => new Response(JSON.stringify({ features: [] }), { status: 200 })) as unknown as typeof fetch },
    );
    assert.equal(ok.out.statusCode, 200);
    assert.equal((ok.out.body as { data: { evidenceTier: string } }).data.evidenceTier, 'NO_MAPPED_CAPACITY_ZONE');
  });
});

// ============================================================
// Phase 3 — Vertical 2: UTM Projection & Sentinel-2 COG Sampler
// ============================================================

import {
  bbox4326ToUtm,
  parseUtmEpsg,
  utmBboxToPixelWindow,
  wgs84ToUtm,
} from '@/services/earthObservation/utmProjection';
import {
  calibrateReflectance,
  clearSentinelCogCache,
  sampleSentinelCogParcel,
  searchAndSampleSentinelCog,
  type BandWindowReader,
} from '@/services/earthObservation/sentinelCogSampler';
import { validateSpectralSampleQuery } from '@/services/earthObservation/ndviService';
import { createSpectralSampleHandler } from '@/server/routes/ndviRoutes';

describe('Beyond Limits Cycle 3 — Phase 3: UTM Projection & Window Snapping', () => {
  it('projects Cape Town reference [18.4241, -33.9249] accurately into UTM 34S (EPSG:32734)', () => {
    // Verified against gdaltransform -s_srs EPSG:4326 -t_srs EPSG:32734: 261881.5985 6243182.3545
    const [easting, northing] = wgs84ToUtm(18.4241, -33.9249, 32734);
    assert.ok(Math.abs(easting - 261881.60) < 0.05, `unexpected easting: ${easting}`);
    assert.ok(Math.abs(northing - 6243182.35) < 0.05, `unexpected northing: ${northing}`);
  });

  it('rejects [0,0], out-of-bounds WGS84, and non-UTM EPSG codes', () => {
    assert.throws(() => wgs84ToUtm(0, 0, 32734));
    assert.throws(() => wgs84ToUtm(200, -33.9, 32734));
    assert.throws(() => wgs84ToUtm(18.4, -33.9, 4326));
    assert.equal(parseUtmEpsg({ 'proj:code': 'EPSG:32734' }), 32734);
    assert.equal(parseUtmEpsg({ 'proj:epsg': 32734 }), 32734);
    assert.equal(parseUtmEpsg({}), null);
  });

  it('snaps 10m windows to even 20m-aligned offsets and center-clamps above maxWindowDim', () => {
    const utmBbox = bbox4326ToUtm([18.407, -33.912, 18.409, -33.910], 32734);
    const win = utmBboxToPixelWindow(utmBbox, [199980, 6300040], [10, -10], 10980, 10980, {
      alignTo: 2,
      maxWindowDim: 64,
    });
    assert.ok(win, 'window must overlap Sentinel-2 tile');
    assert.equal(win[0] % 2, 0, 'col0 must be even for 20m alignment');
    assert.equal(win[1] % 2, 0, 'row0 must be even for 20m alignment');
    assert.equal((win[2] - win[0]) % 2, 0, 'width must be even');
    assert.equal((win[3] - win[1]) % 2, 0, 'height must be even');
    assert.ok(win[2] - win[0] <= 64);
    assert.ok(win[3] - win[1] <= 64);

    // Huge bbox (> 2km) center-clamps to <= 64px.
    const huge = utmBboxToPixelWindow([250000, 6240000, 260000, 6250000], [199980, 6300040], [10, -10], 10980, 10980, {
      alignTo: 2,
      maxWindowDim: 64,
    });
    assert.ok(huge);
    assert.ok(huge[2] - huge[0] <= 64);
    assert.ok(huge[3] - huge[1] <= 64);

    // Non-overlapping extent returns null.
    const outside = utmBboxToPixelWindow([0, 0, 100, 100], [199980, 6300040], [10, -10], 10980, 10980);
    assert.equal(outside, null);
  });
});

describe('Beyond Limits Cycle 3 — Phase 3: Sentinel-2 COG Spectral Sampler', () => {
  const ALLOWED_BASE = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/34/H/BH/2026/12/S2B_TEST';
  const TEST_SCENE = {
    id: 'S2B_34HBH_20261225_0_L2A',
    acquisitionDate: '2026-12-25T08:49:55Z',
    cloudCoverPercent: 0.02,
    projEpsg: 32734,
    processingBaseline: '05.11',
    assets: {
      red: `${ALLOWED_BASE}/B04.tif`,
      nir: `${ALLOWED_BASE}/B08.tif`,
      green: `${ALLOWED_BASE}/B03.tif`,
      swir22: `${ALLOWED_BASE}/B12.tif`,
      scl: `${ALLOWED_BASE}/SCL.tif`,
    },
    rasterBands: {
      red: { scale: 0.0001, offset: -0.1, nodata: 0 },
      nir: { scale: 0.0001, offset: -0.1, nodata: 0 },
      green: { scale: 0.0001, offset: -0.1, nodata: 0 },
      swir22: { scale: 0.0001, offset: -0.1, nodata: 0 },
      scl: { nodata: 0 },
    },
  };

  it('calibrates reflectance with scale + offset and clamps dark pixels to [0,1]', () => {
    assert.equal(calibrateReflectance(0, { scale: 0.0001, offset: -0.1, nodata: 0 }), null);
    assert.ok(Math.abs((calibrateReflectance(2000, { scale: 0.0001, offset: -0.1, nodata: 0 }) ?? 0) - 0.1) < 1e-6);
    assert.equal(calibrateReflectance(500, { scale: 0.0001, offset: -0.1, nodata: 0 }), 0);
    assert.ok(Math.abs((calibrateReflectance(2000, { scale: 0.0001, offset: 0, nodata: 0 }) ?? 0) - 0.2) < 1e-6);
  });

  it('computes real NDVI, NDWI, NBR with SCL cloud/shadow exclusion on synthetic rasters', async () => {
    clearSentinelCogCache();
    // 4x4 10m grid (2x2 20m grid):
    // Top-left 2x2: vegetation (SCL=4) -> red DN=1500 (0.05), nir DN=5500 (0.45), green DN=1800 (0.08), swir22 DN=2000 (0.10)
    // Top-right 2x2: cloud (SCL=9) -> excluded!
    // Bottom-left 2x2: dark/shadow (SCL=2) -> excluded from means, counted in darkShadowPixels!
    // Bottom-right 2x2: bare/built (SCL=5) -> red DN=3000 (0.20), nir DN=3500 (0.25), green DN=2800 (0.18), swir22 DN=3000 (0.20)
    const make4x4 = (tl: number, tr: number, bl: number, br: number) =>
      new Uint16Array([
        tl, tl, tr, tr,
        tl, tl, tr, tr,
        bl, bl, br, br,
        bl, bl, br, br,
      ]);

    const reader: BandWindowReader = async (url) => {
      if (url.endsWith('B04.tif')) return { data: make4x4(1500, 9000, 1200, 3000), width: 4, height: 4, origin: [261800, 6243260], resolution: [10, -10], epsg: 32734, imageWidth: 10980, imageHeight: 10980 };
      if (url.endsWith('B08.tif')) return { data: make4x4(5500, 9000, 1300, 3500), width: 4, height: 4, origin: [261800, 6243260], resolution: [10, -10], epsg: 32734, imageWidth: 10980, imageHeight: 10980 };
      if (url.endsWith('B03.tif')) return { data: make4x4(1800, 9000, 1200, 2800), width: 4, height: 4, origin: [261800, 6243260], resolution: [10, -10], epsg: 32734, imageWidth: 10980, imageHeight: 10980 };
      if (url.endsWith('B12.tif')) return { data: new Uint16Array([2000, 9000, 1200, 3000]), width: 2, height: 2, origin: [261800, 6243260], resolution: [20, -20], epsg: 32734, imageWidth: 5490, imageHeight: 5490 };
      return { data: new Uint8Array([4, 9, 2, 5]), width: 2, height: 2, origin: [261800, 6243260], resolution: [20, -20], epsg: 32734, imageWidth: 5490, imageHeight: 5490 };
    };

    const res = await sampleSentinelCogParcel(
      { bbox: [18.4237, -33.9252, 18.4242, -33.9248], scene: TEST_SCENE },
      { readBandWindow: reader },
    );

    assert.equal(res.indexComputed, true);
    assert.equal(res.status, 'measured');
    assert.equal(res.scl?.validPixels, 8);
    assert.equal(res.scl?.totalPixels, 16);
    assert.equal(res.scl?.cloudMaskedPixels, 4);
    assert.equal(res.scl?.darkShadowPixels, 4);
    // Expected NDVI: avg of 4x (0.45-0.05)/(0.45+0.05)=0.8 and 4x (0.25-0.20)/(0.25+0.20)=0.1111 -> ~0.4556
    assert.ok(Math.abs((res.ndvi?.mean ?? 0) - 0.4556) < 0.01, `got ndvi=${res.ndvi?.mean}`);
    assert.ok(res.ndwi !== null && res.ndwi.mean < 0, `expected negative NDWI, got ${res.ndwi?.mean}`);
    assert.ok(res.nbr !== null && res.nbr.mean > 0, `expected positive NBR, got ${res.nbr?.mean}`);
    assert.equal(res.radiometricOffsetApplied, -0.1);
  });

  it('fails closed on 100% cloud-masked scenes and rejects non-allowlisted COG URLs', async () => {
    clearSentinelCogCache();
    const cloudyReader: BandWindowReader = async (url) => {
      if (url.endsWith('SCL.tif')) {
        return { data: new Uint8Array([9, 9, 8, 3]), width: 2, height: 2, origin: [261800, 6243260], resolution: [20, -20], epsg: 32734, imageWidth: 5490, imageHeight: 5490 };
      }
      return { data: new Uint16Array(16).fill(5000), width: 4, height: 4, origin: [261800, 6243260], resolution: [10, -10], epsg: 32734, imageWidth: 10980, imageHeight: 10980 };
    };
    const masked = await sampleSentinelCogParcel(
      { bbox: [18.4237, -33.9252, 18.4242, -33.9248], scene: TEST_SCENE },
      { readBandWindow: cloudyReader },
    );
    assert.equal(masked.indexComputed, false);
    assert.equal(masked.status, 'cloud_masked');
    assert.equal(masked.ndvi, null);

    const evilScene = {
      ...TEST_SCENE,
      id: 'EVIL_TEST',
      assets: { ...TEST_SCENE.assets, red: 'https://evil.test/B04.tif' },
    };
    const ssrf = await sampleSentinelCogParcel(
      { bbox: [18.4237, -33.9252, 18.4242, -33.9248], scene: evilScene },
      { readBandWindow: cloudyReader },
    );
    assert.equal(ssrf.indexComputed, false);
    assert.match(ssrf.indexUnavailableReason ?? '', /allowlist/i);
  });

  it('validates /api/raster/stac/sample queries and enforces Cache-Control contract', async () => {
    assert.throws(() => validateSpectralSampleQuery({ lng: '0', lat: '0' }));
    const parsed = validateSpectralSampleQuery({ lng: '18.4241', lat: '-33.9249', bufferMeters: '50' });
    assert.equal(parsed.bbox.length, 4);

    const okState = makeMockRes();
    await createSpectralSampleHandler(async () => ({
      status: 'measured',
      indexComputed: true,
      bbox: parsed.bbox,
      sceneId: 'S2B_TEST',
      acquisitionDate: '2026-12-25T08:49:55Z',
      cloudCoverPercent: 0.2,
      ndvi: { mean: 0.45, min: 0.2, max: 0.7, p25: 0.3, p75: 0.6, validPixels: 10 },
      ndwi: null,
      nbr: null,
      scl: { totalPixels: 12, validPixels: 10, cloudMaskedPixels: 2, darkShadowPixels: 0 },
      radiometricOffsetApplied: -0.1,
      provenance: {
        evidenceTier: 1,
        provider: 'Element84 Earth Search',
        collection: 'sentinel-2-l2a',
        attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
        retrievedAt: '2026-12-26T04:00:00Z',
        sceneId: 'S2B_TEST',
        acquisitionDate: '2026-12-25T08:49:55Z',
        assetUrls: {},
      },
    }))({ query: { lng: '18.4241', lat: '-33.9249' } } as unknown as Request, okState.res);
    assert.equal(okState.out.statusCode, 200);
    assert.equal(okState.out.headers['cache-control'], 'public, max-age=3600');

    const failState = makeMockRes();
    await createSpectralSampleHandler(async () => ({
      status: 'cloud_masked',
      indexComputed: false,
      indexUnavailableReason: 'All pixels cloud-masked',
      bbox: parsed.bbox,
      ndvi: null,
      ndwi: null,
      nbr: null,
      scl: { totalPixels: 12, validPixels: 0, cloudMaskedPixels: 12, darkShadowPixels: 0 },
      provenance: {
        evidenceTier: 1,
        provider: 'Element84 Earth Search',
        collection: 'sentinel-2-l2a',
        attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
        retrievedAt: '2026-12-26T04:00:00Z',
        sceneId: 'S2B_TEST',
        acquisitionDate: '2026-12-25T08:49:55Z',
        assetUrls: {},
      },
    }))({ query: { lng: '18.4241', lat: '-33.9249' } } as unknown as Request, failState.res);
    assert.equal(failState.out.statusCode, 200);
    assert.equal(failState.out.headers['cache-control'], 'no-store');
  });
});

// ============================================================
// Phase 4 — GeoAI agent-core Expansion (19 -> 21 Tools)
// ============================================================

import { REGISTERED_TOOL_NAMES, createDefaultRegistry } from '@/agent-core/tools/registry';
import { LLM_PLANNER_SYSTEM_PROMPT } from '@/agent-core/planner/llmPlanner';
import { classifyIntent, plan } from '@/agent-core/planner/deterministicPlanner';
import { validateDagPlan } from '@/agent-core/planner/dagValidator';
import { createStacSentinelNdviTool } from '@/agent-core/tools/stacSentinelNdvi';
import type { AgentEngineDeps } from '@/agent-core/types';

describe('Beyond Limits Cycle 3 — Phase 4: GeoAI agent-core (21 Tools & Disambiguation)', () => {
  const ctx = {
    userId: 'u1',
    tenantId: 't1',
    sessionId: 's1',
    traceId: 'trace-c3',
    budgetRemainingCent: 500,
  };

  it('registers >= 21 tools including development_pipeline and grid_capacity and syncs LLM prompt', () => {
    assert.ok(REGISTERED_TOOL_NAMES.size >= 21, `expected >= 21 tools, got ${REGISTERED_TOOL_NAMES.size}`);
    assert.ok(REGISTERED_TOOL_NAMES.has('development_pipeline'));
    assert.ok(REGISTERED_TOOL_NAMES.has('grid_capacity'));
    assert.ok(REGISTERED_TOOL_NAMES.has('stac_sentinel_ndvi'));

    for (const toolName of REGISTERED_TOOL_NAMES) {
      assert.ok(
        LLM_PLANNER_SYSTEM_PROMPT.includes(toolName),
        `LLM_PLANNER_SYSTEM_PROMPT missing "${toolName}"`,
      );
    }
    assert.ok(
      !LLM_PLANNER_SYSTEM_PROMPT.includes('the index is not computed'),
      'LLM prompt must reflect real Sentinel-2 COG NDVI/NDWI/NBR sampling',
    );
  });

  it('routes new intents cleanly without colliding with existing intents', () => {
    const cases: Array<[string, string]> = [
      ['Check active land use pipeline near here', 'development_pipeline'],
      ['List submitted building plan cases within 250m', 'development_pipeline'],
      ['Check electrical grid capacity and 132kV substation MVA', 'grid_capacity'],
      ['Run Sentinel-2 NDVI and burn scar NBR check', 'spectral_vegetation'],
      ['what is the zoning at this point', 'zoning_at_point'],
      ['Check building plan precedent for erf 20488-RE in Hunters Creek', 'development_precedent'],
      ['500m buffer around Cape Town Station with land parcels', 'parcels_in_buffer'],
      ['Find comparable parcels within 800m', 'comparable_sales'],
    ];

    for (const [q, expected] of cases) {
      assert.equal(classifyIntent(q), expected, `query="${q}"`);
    }
  });

  it('builds 7-step and 8-step parcel_due_diligence DAGs within MAX_STEPS = 8', () => {
    const withoutErf = plan({
      query: 'Full planning due diligence here',
      center: [18.408, -33.910],
    });
    assert.equal(withoutErf.intent, 'parcel_due_diligence');
    assert.equal(withoutErf.steps.length, 7);
    assert.ok(withoutErf.steps.some((s) => s.toolName === 'development_pipeline'));
    assert.ok(withoutErf.steps.some((s) => s.toolName === 'grid_capacity'));
    assert.equal(withoutErf.steps[withoutErf.steps.length - 1].toolName, 'evidence_compile');
    assert.equal(validateDagPlan(withoutErf).valid, true);

    const withErf = plan({
      query: 'Full planning due diligence for erf 20488-RE in Hunters Creek built in 1950',
      center: [18.408, -33.910],
    });
    assert.equal(withErf.intent, 'parcel_due_diligence');
    assert.equal(withErf.steps.length, 8);
    assert.ok(withErf.steps.some((s) => s.toolName === 'development_precedent'));
    assert.ok(withErf.steps.some((s) => s.toolName === 'development_pipeline'));
    assert.ok(withErf.steps.some((s) => s.toolName === 'grid_capacity'));
    assert.equal(withErf.steps[withErf.steps.length - 1].toolName, 'evidence_compile');
    assert.equal(validateDagPlan(withErf).valid, true);
  });

  it('soft-fails development_pipeline and grid_capacity on upstream outages and rejects [0,0]', async () => {
    clearDevelopmentPipelineCache();
    clearGridCapacityCache();
    const deps: AgentEngineDeps = {
      fetch: (async () => new Response('down', { status: 503 })) as unknown as typeof fetch,
      now: () => new Date('2026-12-26T04:00:00Z'),
      newId: () => 'c3-soft',
    };
    const registry = createDefaultRegistry(deps);
    const devTool = registry.find((t) => t.name === 'development_pipeline');
    const gridTool = registry.find((t) => t.name === 'grid_capacity');
    assert.ok(devTool, 'development_pipeline tool missing from registry');
    assert.ok(gridTool, 'grid_capacity tool missing from registry');

    await assert.rejects(() => Promise.resolve(devTool.handler({ center: [0, 0] }, ctx)));
    await assert.rejects(() => Promise.resolve(gridTool.handler({ center: [0, 0] }, ctx)));

    const devRes = await devTool.handler({ center: [18.408, -33.910] }, ctx);
    assert.equal(devRes.evidence.length, 0);
    assert.match(JSON.stringify(devRes.content), /UPSTREAM_UNAVAILABLE/);

    const gridRes = await gridTool.handler({ center: [18.48, -33.92] }, ctx);
    assert.equal(gridRes.evidence.length, 0);
    assert.match(JSON.stringify(gridRes.content), /UPSTREAM_UNAVAILABLE/);
  });

  it('upgrades stac_sentinel_ndvi to accept center + bufferMeters and fail closed on empty/outage', async () => {
    const tool = createStacSentinelNdviTool({
      fetch: (async () => new Response(JSON.stringify({ features: [] }), { status: 200 })) as unknown as typeof fetch,
      now: () => new Date('2026-12-26T04:00:00Z'),
      newId: () => 'c3-ndvi',
    });
    assert.ok(tool.egress.includes('sentinel-cogs.s3.us-west-2.amazonaws.com'));
    assert.ok(tool.egress.includes('ai4edataeuwest.blob.core.windows.net'));

    await assert.rejects(() =>
      Promise.resolve(tool.handler({ center: [0, 0], bufferMeters: 40 }, ctx)),
    );

    const empty = await tool.handler({ center: [18.4241, -33.9249], bufferMeters: 40 }, ctx);
    assert.equal(empty.evidence.length, 0);
    assert.match(JSON.stringify(empty.content), /indexComputed":false/);
  });
});

describe('Beyond Limits Cycle 3 — Phase 5: Client-Bundle Isolation Guard', () => {
  it('excludes geotiff and sentinelCogSampler from dist/assets/*.js when built', () => {
    const assetsDir = resolve(process.cwd(), 'dist/assets');
    if (!existsSync(assetsDir)) return;
    const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
    assert.ok(files.length > 0, 'expected built JS bundles in dist/assets');
    const leaks: string[] = [];
    for (const file of files) {
      const content = readFileSync(resolve(assetsDir, file), 'utf8');
      if (content.includes('sentinelCogSampler') || content.includes('fromCustomClient') || /["']geotiff["']/.test(content)) {
        leaks.push(file);
      }
    }
    assert.deepEqual(leaks, [], `server-only COG sampler leaked into client chunks: ${leaks.join(', ')}`);
  });
});

describe('Beyond Limits Cycle 3 — Review Hardening Regressions', () => {
  it('rejects empty-string lng/lat params instead of coercing to 0', async () => {
    assert.throws(() => validateSpectralSampleQuery({ lng: '', lat: '-33.92' }));
    const pipeBad = makeMockRes();
    await handleDevelopmentPipelineRequest(
      { params: { sg26: 'X' }, query: { lng: '', lat: '-33.92' }, auth: { uid: 'u1' } } as unknown as Request,
      pipeBad.res,
    );
    assert.equal(pipeBad.out.statusCode, 400);

    const gridBad = makeMockRes();
    await handleGridCapacityRequest(
      { query: { lng: '18.42', lat: '' }, auth: { uid: 'u1' } } as unknown as Request,
      gridBad.res,
    );
    assert.equal(gridBad.out.statusCode, 400);
  });

  it('fails closed when SCL cloud-mask band is missing or misaligned and returns real measuredReflectance', async () => {
    clearSentinelCogCache();
    const baseUrl = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/34/H/BH/2026/12/S2B_REV';
    const scene = {
      id: 'S2B_REV_SCL_TEST',
      acquisitionDate: '2026-12-25T08:49:55Z',
      cloudCoverPercent: 0.1,
      projEpsg: 32734,
      processingBaseline: '05.11',
      assets: {
        red: `${baseUrl}/B04.tif`,
        nir: `${baseUrl}/B08.tif`,
        scl: `${baseUrl}/SCL.tif`,
      },
      rasterBands: {
        red: { scale: 0.0001, offset: -0.1, nodata: 0 },
        nir: { scale: 0.0001, offset: -0.1, nodata: 0 },
        scl: { nodata: 0 },
      },
    };

    const missingSclReader: BandWindowReader = async (url) => {
      if (url.endsWith('SCL.tif')) return null;
      return {
        data: new Uint16Array(16).fill(2000),
        width: 4,
        height: 4,
        origin: [261800, 6243260],
        resolution: [10, -10],
        epsg: 32734,
        imageWidth: 10980,
        imageHeight: 10980,
      };
    };

    const failedScl = await sampleSentinelCogParcel(
      { bbox: [18.4237, -33.9252, 18.4242, -33.9248], scene },
      { readBandWindow: missingSclReader },
    );
    assert.equal(failedScl.indexComputed, false);
    assert.equal(failedScl.status, 'upstream_unavailable');

    clearSentinelCogCache();
    const validReader: BandWindowReader = async (url) => {
      if (url.endsWith('B04.tif')) {
        return { data: new Uint16Array(16).fill(1500), width: 4, height: 4, origin: [261800, 6243260], resolution: [10, -10], epsg: 32734, imageWidth: 10980, imageHeight: 10980 };
      }
      if (url.endsWith('B08.tif')) {
        return { data: new Uint16Array(16).fill(5500), width: 4, height: 4, origin: [261800, 6243260], resolution: [10, -10], epsg: 32734, imageWidth: 10980, imageHeight: 10980 };
      }
      return { data: new Uint8Array(4).fill(4), width: 2, height: 2, origin: [261800, 6243260], resolution: [20, -20], epsg: 32734, imageWidth: 5490, imageHeight: 5490 };
    };
    const measured = await sampleSentinelCogParcel(
      { bbox: [18.4237, -33.9252, 18.4242, -33.9248], scene },
      { readBandWindow: validReader },
    );
    assert.equal(measured.indexComputed, true);
    assert.ok(measured.measuredReflectance);
    assert.ok(Math.abs(measured.measuredReflectance.red - 0.05) < 1e-4);
    assert.ok(Math.abs(measured.measuredReflectance.nir - 0.45) < 1e-4);
  });

  it('blocks HTTP 3xx redirects on COG range fetches', async () => {
    clearSentinelCogCache();
    const baseUrl = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/34/H/BH/2026/12/S2B_REDIR';
    const scene = {
      id: 'S2B_REDIR_TEST',
      acquisitionDate: '2026-12-25T08:49:55Z',
      cloudCoverPercent: 0.1,
      projEpsg: 32734,
      assets: { red: `${baseUrl}/B04.tif`, nir: `${baseUrl}/B08.tif` },
    };
    const redirectFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(init?.redirect, 'manual', 'COG range fetches must disable automatic redirect following');
      return new Response('', { status: 302, headers: { Location: 'https://evil.test/steal' } });
    }) as unknown as typeof fetch;

    const blocked = await sampleSentinelCogParcel(
      { bbox: [18.4237, -33.9252, 18.4242, -33.9248], scene },
      { fetchImpl: redirectFetch },
    );
    assert.equal(blocked.indexComputed, false);
    assert.equal(blocked.status, 'upstream_unavailable');
  });
});

describe('Beyond Limits Cycle 3 — Optional Band Isolation, Abort Propagation & Lookback Deduplication', () => {
  const ALLOWED_BASE = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/34/H/BH/2026/12/S2B_ISO';
  const BBOX: [number, number, number, number] = [18.4237, -33.9252, 18.4242, -33.9248];
  const SCENE = {
    id: 'S2B_34HBH_20261231_ISO_L2A',
    acquisitionDate: '2026-12-31T08:49:55Z',
    cloudCoverPercent: 0.05,
    projEpsg: 32734,
    processingBaseline: '05.11',
    assets: {
      red: `${ALLOWED_BASE}/B04.tif`,
      nir: `${ALLOWED_BASE}/B08.tif`,
      green: `${ALLOWED_BASE}/B03.tif`,
      swir22: `${ALLOWED_BASE}/B12.tif`,
      scl: `${ALLOWED_BASE}/SCL.tif`,
    },
    rasterBands: {
      red: { scale: 0.0001, offset: -0.1, nodata: 0 },
      nir: { scale: 0.0001, offset: -0.1, nodata: 0 },
      green: { scale: 0.0001, offset: -0.1, nodata: 0 },
      swir22: { scale: 0.0001, offset: -0.1, nodata: 0 },
      scl: { nodata: 0 },
    },
  };

  const healthyReader: BandWindowReader = async (url) => {
    if (url.endsWith('B04.tif')) {
      return { data: new Uint16Array(16).fill(1500), width: 4, height: 4, origin: [261800, 6243260], resolution: [10, -10], epsg: 32734, imageWidth: 10980, imageHeight: 10980 };
    }
    if (url.endsWith('B08.tif')) {
      return { data: new Uint16Array(16).fill(5500), width: 4, height: 4, origin: [261800, 6243260], resolution: [10, -10], epsg: 32734, imageWidth: 10980, imageHeight: 10980 };
    }
    if (url.endsWith('B03.tif')) {
      return { data: new Uint16Array(16).fill(1800), width: 4, height: 4, origin: [261800, 6243260], resolution: [10, -10], epsg: 32734, imageWidth: 10980, imageHeight: 10980 };
    }
    if (url.endsWith('B12.tif')) {
      return { data: new Uint16Array(4).fill(2000), width: 2, height: 2, origin: [261800, 6243260], resolution: [20, -20], epsg: 32734, imageWidth: 5490, imageHeight: 5490 };
    }
    return { data: new Uint8Array(4).fill(4), width: 2, height: 2, origin: [261800, 6243260], resolution: [20, -20], epsg: 32734, imageWidth: 5490, imageHeight: 5490 };
  };

  it('returns measured NDVI and skips caching when optional green (B03) or swir22 (B12) band rejects', async () => {
    clearSentinelCogCache();
    const failGreenReader: BandWindowReader = async (url, bbox, opts) => {
      if (url.endsWith('B03.tif')) throw new Error('S3 503 SlowDown on B03');
      return healthyReader(url, bbox, opts);
    };

    const resGreenFail = await sampleSentinelCogParcel(
      { bbox: BBOX, scene: SCENE },
      { readBandWindow: failGreenReader },
    );
    assert.equal(resGreenFail.status, 'measured');
    assert.equal(resGreenFail.indexComputed, true);
    assert.ok(resGreenFail.ndvi !== null && resGreenFail.ndvi.mean > 0.7);
    assert.equal(resGreenFail.ndwi, null);
    assert.ok(resGreenFail.nbr !== null);

    // Must not have cached the degraded result with ndwi: null.
    const resRecovered = await sampleSentinelCogParcel(
      { bbox: BBOX, scene: SCENE },
      { readBandWindow: healthyReader },
    );
    assert.equal(resRecovered.status, 'measured');
    assert.ok(resRecovered.ndwi !== null, 'subsequent healthy read must not receive cached ndwi: null');

    clearSentinelCogCache();
    const failSwirReader: BandWindowReader = async (url, bbox, opts) => {
      if (url.endsWith('B12.tif')) throw new Error('S3 503 SlowDown on B12');
      return healthyReader(url, bbox, opts);
    };

    const resSwirFail = await sampleSentinelCogParcel(
      { bbox: BBOX, scene: SCENE },
      { readBandWindow: failSwirReader },
    );
    assert.equal(resSwirFail.status, 'measured');
    assert.equal(resSwirFail.indexComputed, true);
    assert.ok(resSwirFail.ndvi !== null && resSwirFail.ndvi.mean > 0.7);
    assert.ok(resSwirFail.ndwi !== null);
    assert.equal(resSwirFail.nbr, null);

    const resSwirRecovered = await sampleSentinelCogParcel(
      { bbox: BBOX, scene: SCENE },
      { readBandWindow: healthyReader },
    );
    assert.ok(resSwirRecovered.nbr !== null, 'subsequent healthy read must not receive cached nbr: null');
  });

  it('still fails closed when required red (B04), nir (B08), or requested scl rejects', async () => {
    for (const failingSuffix of ['B04.tif', 'B08.tif', 'SCL.tif'] as const) {
      clearSentinelCogCache();
      const failRequired: BandWindowReader = async (url, bbox, opts) => {
        if (url.endsWith(failingSuffix)) throw new Error(`S3 500 on ${failingSuffix}`);
        return healthyReader(url, bbox, opts);
      };
      const res = await sampleSentinelCogParcel(
        { bbox: BBOX, scene: SCENE },
        { readBandWindow: failRequired },
      );
      assert.equal(res.status, 'upstream_unavailable', `${failingSuffix} rejection must fail closed`);
      assert.equal(res.indexComputed, false);
      assert.equal(res.ndvi, null);
    }
  });

  it('aborts pre-aborted and mid-flight COG reads and stops searchAndSampleSentinelCog scene iteration', async () => {
    clearSentinelCogCache();
    const preAborted = new AbortController();
    preAborted.abort();
    let readerCalls = 0;
    await assert.rejects(
      () =>
        sampleSentinelCogParcel(
          { bbox: BBOX, scene: SCENE },
          {
            signal: preAborted.signal,
            readBandWindow: async (...args) => {
              readerCalls++;
              return healthyReader(...args);
            },
          },
        ),
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );
    assert.equal(readerCalls, 0, 'pre-aborted signal must not start COG band reads');

    // Mid-flight abort inside searchAndSampleSentinelCog with 3 candidate scenes.
    clearSentinelCogCache();
    const midFlight = new AbortController();
    const scenesAttempted: string[] = [];
    let observedInternalSignalAborted = false;

    const makeFeature = (id: string) => ({
      id,
      properties: {
        datetime: '2026-12-30T08:49:55Z',
        'eo:cloud_cover': 1.0,
        'proj:epsg': 32734,
        's2:processing_baseline': '05.11',
      },
      assets: {
        red: { href: `${ALLOWED_BASE}/${id}_B04.tif` },
        nir: { href: `${ALLOWED_BASE}/${id}_B08.tif` },
        scl: { href: `${ALLOWED_BASE}/${id}_SCL.tif` },
      },
    });

    const mockStacFetch = (async () =>
      new Response(
        JSON.stringify({
          features: [makeFeature('SCENE_1'), makeFeature('SCENE_2'), makeFeature('SCENE_3')],
        }),
        { status: 200 },
      )) as unknown as typeof fetch;

    const abortAwareReader: BandWindowReader = async (url, _bbox, opts) => {
      const match = url.match(/(SCENE_\d)/);
      if (match && !scenesAttempted.includes(match[1])) {
        scenesAttempted.push(match[1]);
      }
      return await new Promise((_resolve, reject) => {
        const onAbort = () => {
          observedInternalSignalAborted = opts.signal?.aborted === true;
          const abortErr = new Error('aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        };
        if (opts.signal?.aborted) {
          onAbort();
          return;
        }
        opts.signal?.addEventListener('abort', onAbort, { once: true });
        if (url.endsWith('SCENE_1_B04.tif')) {
          queueMicrotask(() => midFlight.abort());
        }
      });
    };

    await assert.rejects(
      () =>
        searchAndSampleSentinelCog(
          { bbox: BBOX, maxCloudCover: 25, daysLookback: 60 },
          { fetchImpl: mockStacFetch, readBandWindow: abortAwareReader, signal: midFlight.signal },
        ),
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );
    assert.equal(observedInternalSignalAborted, true, 'internal COG reader AbortSignal must be aborted');
    assert.deepEqual(scenesAttempted, ['SCENE_1'], 'must stop iterating remaining scenes after abort');
  });

  it('does not cancel an unrelated concurrent caller when a signal-bearing caller aborts', async () => {
    clearSentinelCogCache();
    let releaseShared!: () => void;
    const sharedGate = new Promise<void>((resolve) => {
      releaseShared = resolve;
    });

    const gatedReader: BandWindowReader = async (url, bbox, opts) => {
      await new Promise<void>((resolve, reject) => {
        if (opts.signal?.aborted) {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
          return;
        }
        const onAbort = () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        };
        opts.signal?.addEventListener('abort', onAbort, { once: true });
        void sharedGate.then(() => {
          opts.signal?.removeEventListener('abort', onAbort);
          resolve();
        });
      });
      return healthyReader(url, bbox, opts);
    };

    const unrelatedPromise = sampleSentinelCogParcel(
      { bbox: BBOX, scene: SCENE },
      { readBandWindow: gatedReader },
    );

    const callerAbort = new AbortController();
    const cancellablePromise = sampleSentinelCogParcel(
      { bbox: BBOX, scene: SCENE },
      { readBandWindow: gatedReader, signal: callerAbort.signal },
    );

    callerAbort.abort();
    await assert.rejects(
      () => cancellablePromise,
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );

    releaseShared();
    const unrelatedResult = await unrelatedPromise;
    assert.equal(unrelatedResult.status, 'measured');
    assert.equal(unrelatedResult.indexComputed, true);
  });

  it('wires request-scoped AbortSignal in createSpectralSampleHandler and aborts on premature req close', async () => {
    const reqEmitter = new EventEmitter();
    const req = Object.assign(reqEmitter, {
      query: { lng: '18.4241', lat: '-33.9249' },
    }) as unknown as Request;

    const mockResState = makeMockRes();
    const res = Object.assign(mockResState.res, { writableEnded: false });

    let receivedSignal: AbortSignal | undefined;
    const handler = createSpectralSampleHandler(async (_query, deps) => {
      receivedSignal = deps?.signal;
      return await new Promise((_resolve, reject) => {
        deps?.signal?.addEventListener(
          'abort',
          () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true },
        );
        queueMicrotask(() => reqEmitter.emit('close'));
      });
    });

    await handler(req, res as unknown as ExpressResponse);
    assert.ok(receivedSignal, 'sampleSpectra must receive a request-scoped AbortSignal');
    assert.equal(receivedSignal.aborted, true, 'AbortSignal must be aborted on premature req close');
    assert.equal(mockResState.out.statusCode, 0, 'must skip writing 502 error response after request closed');
    assert.equal(reqEmitter.listenerCount('close'), 0, 'close listener must be removed in finally');
  });

  it('reports real daysLookback on singleWindowOnly empty results and deduplicates >= 120d STAC searches', async () => {
    clearSentinelCogCache();
    let stacCalls = 0;
    const emptyStacFetch = (async () => {
      stacCalls++;
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const singleWindow = await searchAndSampleSentinelCog(
      { bbox: BBOX, maxCloudCover: 25, daysLookback: 45 },
      { fetchImpl: emptyStacFetch, singleWindowOnly: true },
    );
    assert.equal(stacCalls, 1);
    assert.equal(singleWindow.status, 'no_clear_scene');
    assert.ok(
      singleWindow.indexUnavailableReason?.includes('within 45 days.'),
      `unexpected reason: ${singleWindow.indexUnavailableReason}`,
    );
    assert.ok(!singleWindow.indexUnavailableReason?.includes('undefined'));

    stacCalls = 0;
    const lookback120 = await searchAndSampleSentinelCog(
      { bbox: BBOX, maxCloudCover: 25, daysLookback: 120 },
      { fetchImpl: emptyStacFetch },
    );
    assert.equal(stacCalls, 1, 'daysLookback: 120 must issue exactly one STAC search');
    assert.ok(lookback120.indexUnavailableReason?.includes('within 120 days.'));

    stacCalls = 0;
    const lookback180 = await searchAndSampleSentinelCog(
      { bbox: BBOX, maxCloudCover: 25, daysLookback: 180 },
      { fetchImpl: emptyStacFetch },
    );
    assert.equal(stacCalls, 1, 'daysLookback: 180 must issue exactly one STAC search');
    assert.ok(lookback180.indexUnavailableReason?.includes('within 180 days.'));

    stacCalls = 0;
    const lookback60 = await searchAndSampleSentinelCog(
      { bbox: BBOX, maxCloudCover: 25, daysLookback: 60 },
      { fetchImpl: emptyStacFetch },
    );
    assert.equal(stacCalls, 2, 'daysLookback: 60 must still fall back to 120d window');
    assert.ok(lookback60.indexUnavailableReason?.includes('within 120 days.'));
  });
});

// ============================================================
// Shared ArcGIS ODP Client — Degraded TTL, Circuit Breaker,
// Pagination, Exact-Parcel Preservation & Confidence Downgrades
// ============================================================

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  COCT_AGSEXT_FAILOVER_BASE,
  COCT_AGSEXT_THEME_BASE,
  COCT_ODP_SPLIT_SERVERS,
  fetchWithCoctFailover,
  getActiveCoctThemeBase,
  isCoctHostCircuitOpen,
  resetCoctFailoverState,
} from '@/registry/gisEndpoints';
import { DEGRADED_CACHE_TTL_MS } from '@/services/coctOdpQueryClient';
import { DevelopmentPipelineCard } from '@/components/planning/DevelopmentPipelineCard';

describe('Shared CoCT ODP ArcGIS Client — Degraded TTL, Circuit Breaker & Pagination', () => {
  it('registers ODP_SPLIT_11 in COCT_ODP_SPLIT_SERVERS and trips circuit breaker on HTTP-200 Esri errors', async () => {
    resetCoctFailoverState();
    assert.equal(
      COCT_ODP_SPLIT_SERVERS.split11,
      `${COCT_AGSEXT_THEME_BASE}/ODP_SPLIT_11/FeatureServer`,
    );

    const t0 = 1_760_000_000_000;
    const seenUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.startsWith(COCT_AGSEXT_THEME_BASE)) {
        return new Response(
          JSON.stringify({ error: { code: 500, message: 'ArcGIS busy' } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ features: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const first = await fetchWithCoctFailover(
      `${COCT_AGSEXT_THEME_BASE}/ODP_SPLIT_11/FeatureServer/1/query?f=json`,
      undefined,
      mockFetch,
      t0,
    );
    assert.equal(first.status, 200);
    assert.equal(seenUrls.length, 2);
    assert.ok(seenUrls[0].startsWith(COCT_AGSEXT_THEME_BASE));
    assert.ok(seenUrls[1].startsWith(COCT_AGSEXT_FAILOVER_BASE));
    assert.equal(getActiveCoctThemeBase(t0 + 60_000), COCT_AGSEXT_FAILOVER_BASE);

    // Subsequent call within 5-min cooldown skips esapqa completely.
    seenUrls.length = 0;
    const second = await fetchWithCoctFailover(
      `${COCT_AGSEXT_THEME_BASE}/ODP_SPLIT_11/FeatureServer/1/query?f=json`,
      undefined,
      mockFetch,
      t0 + 60_000,
    );
    assert.equal(second.status, 200);
    assert.equal(seenUrls.length, 1);
    assert.ok(seenUrls[0].startsWith(COCT_AGSEXT_FAILOVER_BASE));

    resetCoctFailoverState();
  });

  it('routes gridCapacity and developmentPipeline through shared circuit breaker on HTTP-200 Esri errors', async () => {
    resetCoctFailoverState();
    clearDevelopmentPipelineCache();
    clearGridCapacityCache();

    let nowMs = 1_760_001_000_000;
    const hostsHit: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      hostsHit.push(new URL(url).hostname);
      if (url.includes('citymaps.capetown.gov.za')) {
        return new Response(
          JSON.stringify({ error: { code: 503, message: 'citymaps overloaded' } }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
      });
    };

    const first = await queryDevelopmentPipeline(
      { center: [18.421, -33.921] },
      { fetchImpl: mockFetch, now: () => new Date(nowMs) },
    );
    assert.equal(first.evidenceTier, 'NO_ACTIVE_CASES_RECORDED');
    assert.ok(hostsHit.includes('citymaps.capetown.gov.za'));
    assert.ok(hostsHit.includes('esapqa.capetown.gov.za'));
    assert.equal(isCoctHostCircuitOpen(COCT_AGSEXT_FAILOVER_BASE, nowMs + 10_000), true);

    // Next request on gridCapacityService (shared circuit breaker) skips citymaps completely.
    hostsHit.length = 0;
    nowMs += 10_000;
    const grid = await queryGridCapacity(
      { coordinates: [18.422, -33.922] },
      { fetchImpl: mockFetch, now: () => new Date(nowMs) },
    );
    assert.equal(grid.evidenceTier, 'NO_MAPPED_CAPACITY_ZONE');
    assert.ok(hostsHit.length > 0);
    assert.ok(
      hostsHit.every((h) => h === 'esapqa.capetown.gov.za'),
      `expected shared circuit breaker to skip citymaps, saw: ${hostsHit.join(', ')}`,
    );

    // After 5-minute cooldown expires, citymaps is probed again.
    hostsHit.length = 0;
    nowMs += 6 * 60 * 1000;
    await queryGridCapacity(
      { coordinates: [18.423, -33.923] },
      { fetchImpl: mockFetch, now: () => new Date(nowMs) },
    );
    assert.ok(hostsHit.includes('citymaps.capetown.gov.za'));

    resetCoctFailoverState();
  });

  it('expires partial-outage responses after 30s degraded TTL while keeping healthy hits cached', async () => {
    resetCoctFailoverState();
    clearDevelopmentPipelineCache();
    clearGridCapacityCache();

    let nowMs = 1_760_002_000_000;
    let bdmOutage = true;
    let pipelineFetches = 0;
    const pipelineFetch: typeof fetch = async (input) => {
      pipelineFetches++;
      const url = String(input);
      if (url.includes('FeatureServer/1') && bdmOutage) {
        return new Response('down', { status: 503 });
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.431, -33.931] },
              properties: {
                SL_PSRM_CASE_KEY: url.includes('FeatureServer/1') ? 8001 : 8002,
                CASE_CAT: url.includes('FeatureServer/1') ? 'BDM' : 'LUM',
                CASE_STS: 'Submitted',
                SL_LAND_PRCL_SG_KEY: 12345,
              },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const degraded = await queryDevelopmentPipeline(
      { center: [18.431, -33.931] },
      { fetchImpl: pipelineFetch, now: () => new Date(nowMs) },
    );
    assert.ok(degraded.provenance.partialWarning);
    assert.deepEqual(degraded.provenance.failedSources, ['ODP_SPLIT_11/FeatureServer/1:spatial']);

    // Within 30s degraded TTL: served from cache without refetching.
    const fetchesAfterDegraded = pipelineFetches;
    nowMs += DEGRADED_CACHE_TTL_MS - 5_000;
    const stillCached = await queryDevelopmentPipeline(
      { center: [18.431, -33.931] },
      { fetchImpl: pipelineFetch, now: () => new Date(nowMs) },
    );
    assert.equal(pipelineFetches, fetchesAfterDegraded);
    assert.ok(stillCached.provenance.partialWarning);

    // After 30s degraded TTL: automatically refreshes and recovers.
    bdmOutage = false;
    nowMs += 6_000;
    const recovered = await queryDevelopmentPipeline(
      { center: [18.431, -33.931] },
      { fetchImpl: pipelineFetch, now: () => new Date(nowMs) },
    );
    assert.ok(pipelineFetches > fetchesAfterDegraded, 'degraded entry must expire after 30s');
    assert.equal(recovered.provenance.partialWarning, undefined);
    assert.equal(recovered.provenance.failedSources, undefined);
    assert.equal(recovered.parcelCases.length, 2);

    // Healthy entry stays cached well beyond 30s (e.g. +5 minutes).
    const fetchesAfterHealthy = pipelineFetches;
    nowMs += 5 * 60 * 1000;
    await queryDevelopmentPipeline(
      { center: [18.431, -33.931] },
      { fetchImpl: pipelineFetch, now: () => new Date(nowMs) },
    );
    assert.equal(pipelineFetches, fetchesAfterHealthy, 'healthy entry must stay cached for full TTL');

    // Verify same 30s degraded TTL behavior on gridCapacityService.
    let txOutage = true;
    let gridFetches = 0;
    const gridFetch: typeof fetch = async (input) => {
      gridFetches++;
      const url = String(input);
      if (url.includes('FeatureServer/36') && txOutage) {
        return new Response('down', { status: 503 });
      }
      if (url.includes('FeatureServer/36')) {
        return new Response(
          JSON.stringify({
            features: [{ attributes: { OBJECTID: 1, Substation: 'Athlone', Voltage_kV: 132 } }],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          features: [{ attributes: { OBJECTID: 2, MAINSUBSTATION: 'Athlone Main', VOLTAGE: '132/11' } }],
        }),
        { status: 200 },
      );
    };

    const gridDegraded = await queryGridCapacity(
      { coordinates: [18.491, -33.951] },
      { fetchImpl: gridFetch, now: () => new Date(nowMs) },
    );
    assert.ok(gridDegraded.provenance.partialWarning);
    assert.deepEqual(gridDegraded.provenance.failedSources, ['ODP_SPLIT_12/FeatureServer/36']);

    const gridFetchesAfterDegraded = gridFetches;
    nowMs += DEGRADED_CACHE_TTL_MS - 5_000;
    await queryGridCapacity(
      { coordinates: [18.491, -33.951] },
      { fetchImpl: gridFetch, now: () => new Date(nowMs) },
    );
    assert.equal(gridFetches, gridFetchesAfterDegraded);

    txOutage = false;
    nowMs += 6_000;
    const gridRecovered = await queryGridCapacity(
      { coordinates: [18.491, -33.951] },
      { fetchImpl: gridFetch, now: () => new Date(nowMs) },
    );
    assert.ok(gridFetches > gridFetchesAfterDegraded);
    assert.equal(gridRecovered.provenance.partialWarning, undefined);
    assert.equal(gridRecovered.transmissionZones.length, 1);

    resetCoctFailoverState();
  });

  it('paginates on exceededTransferLimit (root and GeoJSON properties), deduplicates, sorts by distance, and marks truncation at maxPages cap', async () => {
    resetCoctFailoverState();
    clearDevelopmentPipelineCache();

    const offsetsSeen: string[] = [];
    const paginatedFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.includes('FeatureServer/2')) {
        return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 });
      }
      const offset = Number(url.searchParams.get('resultOffset') ?? '0');
      offsetsSeen.push(String(offset));
      if (offset === 0) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            exceededTransferLimit: true,
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4415, -33.9415] },
                properties: { SL_PSRM_CASE_KEY: 9001, CASE_CAT: 'BDM', CASE_STS: 'Submitted' },
              },
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4414, -33.9414] },
                properties: { SL_PSRM_CASE_KEY: 9002, CASE_CAT: 'BDM', CASE_STS: 'Submitted' },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (offset === 2) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            properties: { exceededTransferLimit: true },
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4414, -33.9414] },
                properties: { SL_PSRM_CASE_KEY: 9002, CASE_CAT: 'BDM', CASE_STS: 'Submitted' },
              },
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4413, -33.9413] },
                properties: { SL_PSRM_CASE_KEY: 9003, CASE_CAT: 'BDM', CASE_STS: 'In Circulation' },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          exceededTransferLimit: false,
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4412, -33.9412] },
              properties: { SL_PSRM_CASE_KEY: 9004, CASE_CAT: 'BDM', CASE_STS: 'Submitted' },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const complete = await queryDevelopmentPipeline(
      { center: [18.441, -33.941], radiusMeters: 500 },
      { fetchImpl: paginatedFetch, maxPages: 4 },
    );
    assert.deepEqual(offsetsSeen, ['0', '2', '4']);
    assert.equal(complete.provenance.truncated, undefined);
    assert.equal(complete.provenance.partialWarning, undefined);
    assert.equal(complete.parcelCases.length + complete.nearbyCases.length, 4);
    assert.equal(complete.nearbyCases[0].caseKey, '9004', 'closest later-page case must sort first');
    for (let i = 1; i < complete.nearbyCases.length; i++) {
      assert.ok(
        (complete.nearbyCases[i - 1].distanceMeters ?? 0) <= (complete.nearbyCases[i].distanceMeters ?? 0),
        'merged nearbyCases must remain sorted by distance',
      );
    }

    // Exhausting maxPages sets truncated = true and partialWarning.
    clearDevelopmentPipelineCache();
    const truncated = await queryDevelopmentPipeline(
      { center: [18.441, -33.941], radiusMeters: 500 },
      { fetchImpl: paginatedFetch, maxPages: 2 },
    );
    assert.equal(truncated.provenance.truncated, true);
    assert.ok(truncated.provenance.partialWarning, 'truncated response must include partialWarning');
    assert.equal(truncated.parcelCases.length + truncated.nearbyCases.length, 3);

    resetCoctFailoverState();
  });

  it('preserves exact SL_LAND_PRCL_SG_KEY parcel hits when both spatial envelope queries fail', async () => {
    resetCoctFailoverState();
    clearDevelopmentPipelineCache();

    const spatialFailExactOk: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const where = url.searchParams.get('where') ?? '';
      if (where === '1=1') {
        return new Response('spatial timeout', { status: 503 });
      }
      if (url.pathname.includes('FeatureServer/1')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.451, -33.951] },
                properties: {
                  SL_PSRM_CASE_KEY: 70777777,
                  CASE_CAT: 'BDM',
                  CASE_TYPE: 'Additions & Alterations',
                  CASE_STS: 'In Circulation',
                  SL_LAND_PRCL_SG_KEY: 424242,
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 });
    };

    const result = await queryDevelopmentPipeline(
      { center: [18.451, -33.951], parcelKey: 424242, radiusMeters: 250 },
      { fetchImpl: spatialFailExactOk },
    );
    assert.equal(result.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
    assert.equal(result.parcelCases.length, 1);
    assert.equal(result.parcelCases[0].caseKey, '70777777');
    assert.equal(result.parcelCases[0].matchScope, 'PARCEL_EXACT');
    assert.ok(result.provenance.partialWarning);
    assert.deepEqual(result.provenance.failedSources, [
      'ODP_SPLIT_11/FeatureServer/1:spatial',
      'ODP_SPLIT_11/FeatureServer/2:spatial',
    ]);

    resetCoctFailoverState();
  });

  it('records failed exact lookups, downgrades agent confidence to medium, and warns in DevelopmentPipelineCard', async () => {
    resetCoctFailoverState();
    clearDevelopmentPipelineCache();
    clearGridCapacityCache();

    const exactFailFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const where = url.searchParams.get('where') ?? '';
      if (where.includes('SL_LAND_PRCL_SG_KEY=')) {
        return new Response('exact lookup down', { status: 503 });
      }
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 });
    };

    const toolCtx = {
      userId: 'u1',
      tenantId: 't1',
      sessionId: 's1',
      traceId: 'trace-exact-fail',
      budgetRemainingCent: 500,
    };
    const registry = createDefaultRegistry({
      fetch: exactFailFetch,
      now: () => new Date('2026-12-31T10:00:00Z'),
      newId: () => 'id-exact-fail',
    });
    const devTool = registry.find((t) => t.name === 'development_pipeline');
    assert.ok(devTool);

    const toolRes = await devTool.handler(
      { center: [18.461, -33.961], parcelKey: 998877, radiusMeters: 250 },
      toolCtx,
    );
    assert.equal(toolRes.evidence.length, 1);
    assert.equal(toolRes.evidence[0].confidence, 'medium');
    assert.match(toolRes.evidence[0].assertions[0], /Incomplete coverage/i);

    const jsonBlock = toolRes.content.find((c) => c.type === 'json') as
      | { type: 'json'; data: import('@/types/developmentPipeline').DevelopmentPipelineResult }
      | undefined;
    assert.ok(jsonBlock);
    assert.ok(jsonBlock.data.provenance.partialWarning);
    assert.deepEqual(jsonBlock.data.provenance.failedSources, [
      'ODP_SPLIT_11/FeatureServer/1:exact',
      'ODP_SPLIT_11/FeatureServer/2:exact',
    ]);

    // Verify DevelopmentPipelineCard does not present an unwarned empty parcel claim.
    const emptyMarkup = renderToStaticMarkup(
      React.createElement(DevelopmentPipelineCard, { result: jsonBlock.data }),
    );
    assert.ok(
      !emptyMarkup.includes('No active cases recorded'),
      'Card must not show verified empty badge when exact lookup failed',
    );
    assert.match(emptyMarkup, /Partial register coverage/);
    assert.match(emptyMarkup, /Exact parcel lookup/);

    // Also verify when nearby cases exist (TIER_1_OFFICIAL_REGISTER) but parcelCases is empty due to exact failure.
    const nearbyOnlyWithExactFailure = {
      ...jsonBlock.data,
      evidenceTier: 'TIER_1_OFFICIAL_REGISTER' as const,
      nearbyCases: [
        {
          caseKey: '70111111',
          category: 'BDM' as const,
          caseType: 'Minor Works',
          status: 'Submitted',
          updatedAt: '2026-12-01',
          parcelKey: 555555,
          matchScope: 'NEARBY_CONTEXT' as const,
          distanceMeters: 45,
          coordinates: [18.4612, -33.9612] as [number, number],
        },
      ],
    };
    const nearbyMarkup = renderToStaticMarkup(
      React.createElement(DevelopmentPipelineCard, { result: nearbyOnlyWithExactFailure }),
    );
    assert.ok(
      !nearbyMarkup.includes('No submitted cases matched this exact parcel record.'),
      'Card must not claim verified empty parcel when exact lookup failed',
    );
    assert.match(nearbyMarkup, /absence of on-parcel cases is not verified/);

    // Verify grid_capacity agent tool also downgrades confidence to medium and notes incomplete coverage on partial outage.
    const partialGridFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('FeatureServer/36')) {
        return new Response('tx down', { status: 503 });
      }
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    };
    const gridRegistry = createDefaultRegistry({
      fetch: partialGridFetch,
      now: () => new Date('2026-12-31T10:00:00Z'),
      newId: () => 'id-grid-partial',
    });
    const gridTool = gridRegistry.find((t) => t.name === 'grid_capacity');
    assert.ok(gridTool);
    const gridToolRes = await gridTool.handler({ center: [18.462, -33.962] }, toolCtx);
    assert.equal(gridToolRes.evidence.length, 1);
    assert.equal(gridToolRes.evidence[0].confidence, 'medium');
    assert.match(gridToolRes.evidence[0].assertions[0], /Incomplete coverage/i);

    resetCoctFailoverState();
  });
});
